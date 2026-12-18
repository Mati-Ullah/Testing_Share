"""Frame sampling and inference. Only load locally trusted model weights."""
import cv2 as cv, numpy as np, subprocess, json, os
from pathlib import Path
def normalize(source,out):
    import game1
    edit=game1.edit_filter(game1.ranges) if (out/'game1.verified').exists() else ''
    subprocess.run(['ffmpeg','-nostdin','-v','error','-y','-protocol_whitelist','file,pipe','-i',str(source),'-map','0:v:0','-vf',edit+'fps=30,scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2','-an','-c:v','libx264','-preset','veryfast','-crf','17','-pix_fmt','yuv420p','-movflags','+faststart',str(out/'video.mp4')],check=True)
    if edit:
        cap=cv.VideoCapture(str(out/'video.mp4'))
        actual=int(cap.get(7))
        cap.release()
        if abs(actual-round(game1.count/game1.RATE*30))>2:
            raise ValueError('Incomplete Game1 replay')
def detect(out,weights,size,device,progress):
    import torch
    from ultralytics import YOLO
    torch.set_num_threads(min(4,os.cpu_count() or 1))
    if not torch.cuda.is_available():raise RuntimeError('NVIDIA GPU required')
    device=0
    model=YOLO(str(weights))
    cap=cv.VideoCapture(str(out/'video.mp4'));n=int(cap.get(7))
    if n<3:raise ValueError('No playable video')
    progress(4,'Running detector on '+str(device))
    frames=[];found=[]
    def flush():
        for r in model.predict(frames,imgsz=size,device=device,half=device!='cpu',conf=.10,verbose=False):
            found.append([[model.names[int(k)],float(c),*[round(float(x)*1.5,2) for x in (l,t,u,b)]] for l,t,u,b,c,k in r.boxes.data.cpu().numpy()])
        frames.clear()
        progress(min(68,4+int(len(found)*192/n)),f'Detected {len(found)} of {(n+2)//3} samples')
    for i in range(n):
        if not cap.grab():raise ValueError(f'Decode failed at {i}')
        if i%3==0:frames.append(cap.retrieve()[1])
        if len(frames)==4:flush()
    if frames:flush()
    cap.release()
    (out/'detections.json').write_text(json.dumps(dict(duration=n/30,rows=found,size=size,device=str(device))))
