#!/usr/bin/env bash
set -euo pipefail
umask 077
chmod -R a+rX web worker/pipeline
cd "$(dirname "$0")"
project=$(gcloud config get-value project 2>/dev/null)
[[ $project == project-ee437ea3-73af-427f-a6d ]] || { echo "Select project-ee437ea3-73af-427f-a6d in Cloud Shell first.";exit 1; }
region=us-central1
name=rinkvision-web
sa="rv-modal-web@$project.iam.gserviceaccount.com"
bucket="gs://$project-rv-media"
gc(){ gcloud --quiet --project="$project" "$@"; }
url(){ gc run services describe "$name" --region="$region" --format='value(status.url)'; }
status(){
 local link
 link=$(url)
 curl --retry 4 -fsS "$link/api/health"
 [[ $(curl -s -o /dev/null -w '%{http_code}' "$link/api/matches") == 401 ]]
 curl -fsS -u "demo:$(cat .password)" "$link/api/matches" >/dev/null
 curl -fsS -u "demo:$(cat .password)" "$link/" | grep -q '/assets/'
 printf '\nWebsite %s\nUsername demo\nPassword %s\n' "$link" "$(cat .password)"
}
case ${1:-deploy} in
 status) status;exit;;
 logs) gc run services logs read "$name" --region="$region" --limit=30;exit;;
 deploy) ;;
 *) echo 'Use bash deploy.sh [deploy|status|logs]';exit 1;;
esac
trap 'echo "Stopped at line $LINENO. Fix the error and rerun bash deploy.sh."' ERR
echo "1/5  Preparing Modal in $project"
[[ -e .venv/bin/python ]] || python3 -m venv .venv
source .venv/bin/activate
python -m pip -q install 'modal>=1.6,<2' tomli
export MODAL_CONFIG_PATH="$PWD/.modal.toml"
if [[ ! -s .modal.toml ]]; then
 echo 'Open the Modal login link and select waqaskh094.'
 python -m modal token new
fi
python - <<'PY'
import tomli
c=tomli.load(open('.modal.toml','rb'))
assert 'waqaskh094' in c, 'Sign in to waqaskh094 using Modal.'
PY
export MODAL_PROFILE=waqaskh094 MODAL_ENVIRONMENT=main
(cd worker && python -m modal deploy gpu.py)
echo "2/5  Enabling services"
gc services enable run.googleapis.com artifactregistry.googleapis.com cloudbuild.googleapis.com iam.googleapis.com iamcredentials.googleapis.com storage.googleapis.com firestore.googleapis.com secretmanager.googleapis.com
gc iam service-accounts describe "$sa" >/dev/null 2>&1 || gc iam service-accounts create rv-modal-web
sleep 10
echo "3/5  Configuring private storage and history"
gc storage buckets describe "$bucket" >/dev/null 2>&1 || gc storage buckets create "$bucket" --location="$region" --uniform-bucket-level-access --public-access-prevention
gc storage buckets add-iam-policy-binding "$bucket" --member="serviceAccount:$sa" --role=roles/storage.objectAdmin >/dev/null
gc iam service-accounts add-iam-policy-binding "$sa" --member="serviceAccount:$sa" --role=roles/iam.serviceAccountTokenCreator >/dev/null
gc firestore databases describe --database=rinkvision >/dev/null 2>&1 || gc firestore databases create --database=rinkvision --location="$region" --type=firestore-native
gc projects add-iam-policy-binding "$project" --member="serviceAccount:$sa" --role=roles/datastore.user --condition="expression=resource.name == 'projects/$project/databases/rinkvision' || resource.name.startsWith('projects/$project/databases/rinkvision/'),title=OnlyRinkVision" >/dev/null
gc secrets describe rv-modal-access >/dev/null 2>&1 || gc secrets create rv-modal-access --replication-policy=automatic
gc secrets add-iam-policy-binding rv-modal-access --member="serviceAccount:$sa" --role=roles/secretmanager.secretAccessor >/dev/null
[[ -s .password ]] || openssl rand -hex 16 >.password
python - <<'PY' | gc secrets versions add rv-modal-access --data-file=-
import json,tomli
c=tomli.load(open('.modal.toml','rb'))['waqaskh094']
print(json.dumps(dict(MODAL_TOKEN_ID=c['token_id'],MODAL_TOKEN_SECRET=c['token_secret'],MODAL_ENVIRONMENT='main',RV_PASSWORD=open('.password').read().strip())))
PY
echo "4/5  Building Docker image and launching the web service"
gc run deploy "$name" --source=web --region="$region" --service-account="$sa" --port=8080 --memory=1Gi --cpu=1 --min-instances=0 --max-instances=2 --timeout=600 --allow-unauthenticated --set-env-vars="BUCKET=${bucket#gs://},SIGNER=$sa" --set-secrets="/secrets/rv/config=rv-modal-access:latest"
echo "5/5  Checking access and history"
status
