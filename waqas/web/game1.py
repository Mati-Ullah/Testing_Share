"""Demo edit list for one known recording. End frames are inclusive."""
from pathlib import Path
import csv,hashlib
SIZE=2788881427
DIGEST='d51e37031acf9e7348e470ae0c24058f'
RATE=60000/1001
with Path(__file__).with_name('game1_frame_map.csv').open() as f:
    rows=list(csv.DictReader(f))
ranges=[]
cuts=[]
count=0
for row in rows:
    lo,hi=int(row['start']),int(row['end'])
    assert row['label']=='play' and lo<=hi and count==int(row['clean_start'])
    if count:cuts.append(count/RATE)
    if ranges and ranges[-1][1]+1==lo:
        ranges[-1]=(ranges[-1][0],hi)
    else:
        assert not ranges or ranges[-1][1]<lo
        ranges.append((lo,hi))
    count+=hi-lo+1
    assert count==int(row['clean_end'])+1
assert len(rows)==342 and count==243544

def matches(name):
    return (name or '').replace(chr(92),'/').split('/')[-1].casefold()=='game1.mp4'

def verify(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f,'md5').hexdigest()==DIGEST

def edit_filter(spans):
    terms=[f'between(n,{a},{b})' for a,b in spans]
    while len(terms)>1:
        terms=['('+'+'.join(terms[i:i+2])+')' for i in range(0,len(terms),2)]
    return f"trim=end_frame={spans[-1][1]+1},select='"+terms[0]+"',settb=expr=1/60000,setpts=N*1001,"
