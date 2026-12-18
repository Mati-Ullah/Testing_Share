RinkVision | L4 cloud deployment

Use Google Cloud Shell with project project-ee437ea3-73af-427f-a6d selected.
Upload RinkVision-Cloud.zip to your Cloud Shell home directory, then run

cd ~
unzip -o RinkVision-Cloud.zip -d rv-live
cd rv-live
bash deploy.sh

Follow the Modal sign-in link for waqaskh094, main environment. The installer deploys the new rinkvision-production worker and the rinkvision-web Cloud Run service in us-central1. Reruns update these names. It leaves hockey-tracker alone. Google billing, API activation, IAM, Cloud Build and Cloud Run access are required. Cloud services and transfers can incur charges. No Google GPU is requested.

The website accepts HTTPS connections from the internet. A generated shared demo password protects match history and the ability to start paid jobs. All users share one history. Keep credentials private. The Modal token is stored in Cloud Shell and Google Secret Manager. Never send the installed folder, .modal.toml, .password, or secret values to anyone. The bucket is private. A worker gets temporary signed access to the files of one match. Uploads and results remain in cloud storage until removed. Local Docker history stays on the laptop.

After the checks pass, open the URL, log in as demo and choose New analysis. Select web/demo/video.mp4 from the ZIP on your computer, use MTL for light and BUF for dark and start. The home page demo uses stored results and does not test the GPU. Keep the tab open until uploading ends. After the job starts, return to History any time. Open the completed match and check playback, map and seeking. Use the original game1.mp4 for the full recording. Other cleaned MP4s are limited to 120 seconds and 300 MiB. The worker handles one job at a time with a 12 hour timeout. Counts and possession remain estimates.

From ~/rv-live use bash deploy.sh status for login details and bash deploy.sh logs for web logs. Use the Modal dashboard for worker logs. If deployment fails, fix the reported issue and rerun bash deploy.sh. A forcibly terminated job can remain marked as processing. Check Modal before submitting it again.

To retire the demo, remove rinkvision-web in Cloud Run and stop rinkvision-production in Modal. Revoke the dedicated Modal token and remove rv-modal-access from Secret Manager. Back up wanted results before deleting the dedicated storage bucket and rinkvision Firestore database. Check Cloud Build and Artifact Registry for remaining build artifacts. Do not delete shared repositories.

The web folder contains the Docker build context and prebuilt dashboard. To rebuild from the ui folder, use npm ci, npm test and npm run build, then replace web/frontend/dist with ui/dist before redeploying.
