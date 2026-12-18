from pathlib import Path
import modal
import json
import time

root = Path(__file__).resolve().parent
app = modal.App("rinkvision-production")
image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("ffmpeg", "libgl1", "libglib2.0-0", "libxcb1", "libxext6",
                 "libsm6", "libxrender1", "tesseract-ocr")
    .env({"OMP_NUM_THREADS":"2", "OPENBLAS_NUM_THREADS":"1",
          "YOLO_CONFIG_DIR":"/tmp/ultralytics","PYTHONUNBUFFERED":"1"})
    .run_commands("python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128")
    .pip_install_from_requirements(str(root/"pipeline"/"requirements.txt"))
    .add_local_dir(str(root/"pipeline"),remote_path="/opt/rink")
)

@app.function(image=image,gpu="L4",cpu=4,memory=16384,timeout=43200,max_containers=1,retries=0)
def process(d):
    import subprocess,sys,tempfile,requests,torch,os
    import importlib.util
    base=Path('/opt/rink')
    spec=importlib.util.spec_from_file_location('game1',base/'game1.py')
    game1=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(game1)
    def notify(n,msg,state='processing'):
        for attempt in range(4):
            try:
                r=requests.post(d['callback'],headers={'X-Job-Key':d['token']},json=dict(progress=n,message=msg,state=state),timeout=20)
                if r.ok:return
            except requests.RequestException:pass
            time.sleep(2**attempt)
        if state=='ready':raise RuntimeError('Could not confirm results')
    error='Processing failed. See Modal logs.'
    try:
        print(d['id'],torch.cuda.get_device_name(0),torch.ones(1,device='cuda'),flush=True)
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)
            src=p/'source.mp4'
            notify(0,'Downloading video')
            with requests.get(d['source'],stream=True,timeout=180) as res:
                if not res.ok:raise RuntimeError('Download failed')
                with src.open('wb') as out:
                    for chunk in res.iter_content(4194304):out.write(chunk)
            error='Choose a valid MP4 recording.'
            if src.stat().st_size!=d['size'] or src.open('rb').read(12)[4:8]!=b'ftyp':raise ValueError(error)
            original=game1.matches(d['filename'])
            if original:
                error='Select the original game1.mp4.'
                if not game1.verify(src):raise ValueError(error)
                (p/'game1.verified').touch()
            else:
                error='Choose a cleaned clip up to 120 seconds.'
                dur=float(subprocess.check_output(['ffprobe','-v','error','-protocol_whitelist','file,pipe','-f','mov','-show_entries','format=duration','-of','csv=p=0',str(src)],timeout=60))
                if not 0.2<dur<=120:raise ValueError(error)
            error='Analysis failed. See Modal logs.'
            args=[sys.executable,'main.py','--input',str(src),'--output',tmp,'--size','960','--team-a='+d['a'],'--team-b='+d['b'],'--cuts',*map(str,game1.cuts if original else d['cuts'])]
            if original or d['scoring']:args.append('--scoring')
            last=-1
            with subprocess.Popen(args,cwd=base,stdout=subprocess.PIPE,text=True) as proc:
                for line in proc.stdout:
                    try:row=json.loads(line)
                    except ValueError:continue
                    if not isinstance(row,dict) or 'progress' not in row:continue
                    n=min(98,row['progress'])
                    if n!=last:
                        last=n
                        notify(n,row['message'] if n<98 else 'Saving analysis')
                if proc.wait():raise RuntimeError(error)
            notify(99,'Saving replay')
            for name in ['timeline.json','video.mp4']:
                for attempt in range(3):
                    with (p/name).open('rb') as f:
                        if requests.put(d[name],data=f,timeout=900).ok:break
                    time.sleep(3)
                else:raise RuntimeError('Could not save '+name)
            notify(100,'Ready','ready')
    except Exception as exc:
        notify(0,error,'failed')
        raise RuntimeError(type(exc).__name__+' '+error) from None
