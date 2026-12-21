"""Short-lived local measurements. No file contents, deletion or scheduling."""
import datetime as dt
import fcntl
import json
import os
import re
import stat
import subprocess
import tempfile
from pathlib import Path

WINDOW=600
THRESHOLD=500_000_000
STORE='drops.json'
SWAP=Path('/System/Volumes/VM')
NAMES={'swap':'macOS 交换文件','go':'Go 编译缓存','wps':'WPS 待安装更新','chrome_download':'Chrome 更新下载',
       'jarvis':'江湖贾维斯更新下载','vm':'Colima 数据盘','codex':'Codex 对话数据库'}

def roots(e):
    return {'swap':SWAP,'go':e.LIB/'Caches/go-build',
            'wps':e.LIB/'Containers/com.kingsoft.wpsoffice.mac/Data/.kingsoft/WpsUpdate/Bundle',
            'chrome_download':e.chrome_downloads(),'jarvis':e.jarvis_downloads(),
            'vm':e.HOME/'.colima/_lima/_disks/colima/datadisk',
            'codex':e.HOME/'.codex/thread_history_1.sqlite'}

def measure(e,path):
    # Distinguish an absent item from a blocked or incomplete measurement.
    try:
        if path.resolve()!=path:return None
        st=path.lstat()
        if path==SWAP:
            with os.scandir(path) as files:
                return sum(entry.stat(follow_symlinks=False).st_blocks*512 for entry in files
                           if re.fullmatch('swapfile[0-9]+',entry.name) and entry.is_file(follow_symlinks=False))
        if st.st_dev!=e.DATA.stat().st_dev or st.st_uid!=os.getuid():return None
        if stat.S_ISREG(st.st_mode):return st.st_blocks*512
        if stat.S_ISDIR(st.st_mode):
            r=e.cmd(['/usr/bin/du','-skx',path],timeout=2)
            if not r.returncode:return int(r.stdout.split()[0])*1024
    except FileNotFoundError:return 0
    except (OSError,ValueError,IndexError,RuntimeError,subprocess.TimeoutExpired):pass
    return None

def seconds(t):
    return int(dt.datetime.fromisoformat(t).timestamp())

def update(state,point):
    now=seconds(point['at'])
    events=state.get('events',[])[:12]
    samples=state.get('samples',[])
    if samples and (not 0<=now-seconds(samples[-1]['at'])<=150 or
                    any(point[k]!=samples[-1][k] for k in ('method','total'))):
        samples=[]
    samples=[s for s in samples if 0<=now-seconds(s['at'])<=WINDOW]
    if samples:
        start=max(reversed(samples),key=lambda s:s['free'])
        loss=start['free']-point['free']
        if loss>=THRESHOLD:
            changes=[];missing=[]
            for key,new in point['sizes'].items():
                old=start['sizes'].get(key)
                if new is None or old is None:
                    missing.append(key)
                elif abs(new-old)>=1_000_000:
                    changes.append(dict(key=key,before=old,after=new,change=new-old))
            changes.sort(key=lambda c:-abs(c['change']))
            wps_changed=bool(point.get('wpsTime') and start.get('wpsTime')!=point['wpsTime']
                             and seconds(start['at'])<=point['wpsTime']<=now)
            event=dict(wpsChanged=wps_changed,start=start['at'],end=point['at'],before=start['free'],after=point['free'],
                       loss=loss,method=point['method'],changes=changes,missing=missing)
            # One entry for the same falling edge. Preserve its lowest reading after recovery.
            if events and events[0]['start']==start['at'] and events[0]['method']==point['method']:
                if loss>events[0]['loss']:
                    events[0]=event
            elif not events or start['at']>=events[0]['end'] or loss>events[0]['loss']+THRESHOLD:
                events.insert(0,event)
    if samples and now-seconds(samples[-1]['at'])<20:
        if point['free']>samples[-1]['free']:samples[-1]=point
    else:samples.append(point)
    return dict(samples=samples[-32:],events=events[:12])

def writers(text,start,end):
    """Only accept counter pairs enclosing the drop, never a process lifetime total."""
    samples={}
    for block in re.finditer(r'^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\s+CoalitionUsage \{([^{}]*)^\}',text,re.M):
        at,body=block.groups()
        fields=dict(re.findall(r'^\s*"?([a-z_]+)"? = "?([^";\n]+)"?;',body,re.M))
        keys=('logical_immediate_writes','logical_deferred_writes')
        if not fields.get('cid','').isdigit() or not any(k in fields for k in keys):continue
        name=fields.get('guessed_bundle_identifier','')
        if not re.fullmatch(r'[A-Za-z0-9_.-]{1,120}',name):continue
        if not all(fields.get(k,'0').isdigit() for k in keys):continue
        samples.setdefault((fields['cid'],name),[]).append((at,[int(fields.get(k,0)) for k in keys]))
    out=[]
    for (_,name),rows in samples.items():
        first=max((s for s in rows if s[0]<=start),default=None)
        last=min((s for s in rows if s[0]>=end),default=None)
        if not first or not last or first[0]==last[0]:continue
        diffs=[b-a for a,b in zip(first[1],last[1])]
        if min(diffs)<0 or sum(diffs)<50_000_000:continue
        out.append(dict(name=name,start=first[0],end=last[0],written=sum(diffs)))
    return sorted(out,key=lambda r:-r['written'])[:4]

def investigate(e,event,now):
    start=dt.datetime.fromisoformat(event['start'])-dt.timedelta(minutes=12)
    try:
        result=e.cmd(['/usr/sbin/systemstats','--dump','--exclude-private-records',
                      '-s',str(start),'-e',now],timeout=4)
        if not result.returncode:
            return writers(result.stdout.decode(errors='replace'),event['start'],event['end'])
    except (OSError,subprocess.TimeoutExpired,ValueError):pass
    return []

def review(e,event,paths):
    # Review once per incident, and never expand the engine's eligibility rules.
    keys={c['key'] for c in event['changes'] if c['change']>0} & {'go','chrome_download','jarvis'}
    if not keys:return
    event['checkedAt']=event['end']
    try:
        entries,warnings=e.scan(focus=[paths[k] for k in sorted(keys)])
        event['eligible']=sum(st.st_blocks*512 for k,root,_,files in entries.values()
                              if k in keys and root==paths[k] for _,st in files)
        event['limited']=bool(warnings)
    except (OSError,ValueError,subprocess.TimeoutExpired):
        event['limited']=True

def tick(e):
    d=e.disk()
    try:
        e.DATA.mkdir(mode=0o700,parents=True,exist_ok=True)
        if not e.regular_dir(e.DATA):raise ValueError()
        fd=os.open(e.DATA/'drops.lock',os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW,0o600)
        try:
            fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
            path=e.DATA/STORE
            state=json.loads(e.bounded_file(path,200_000)) if path.exists() else {}
            paths=roots(e)
            sizes={k:measure(e,p) for k,p in paths.items()}
            try:wps_time=int(paths['wps'].lstat().st_mtime)
            except OSError:wps_time=None
            previous=state.get('events',[])[:1]
            state=update(state,dict(d,sizes=sizes,wpsTime=wps_time))
            if state['events'] and state['events'][0]['end']==d['at']:
                current=state['events'][0]
                if previous and previous[0]['start']==current['start'] and 'checkedAt' in previous[0]:
                    for key in ('eligible','limited','checkedAt'):
                        if key in previous[0]:current[key]=previous[0][key]
                else:review(e,current,paths)
            for event in state['events']:
                age=seconds(d['at'])-seconds(event['end'])
                if 660<=age<=1500 and 'writers' not in event:
                    event['writers']=investigate(e,event,d['at'])
                    break
            temp=None
            try:
                with tempfile.NamedTemporaryFile(dir=e.DATA,delete=False) as f:
                    temp=Path(f.name)
                    f.write(json.dumps(state,separators=(',',':')).encode())
                os.replace(temp,path)
            finally:
                if temp is not None and temp.exists():temp.unlink()
            if state['events']:
                last=state['events'][0]
                if 0<=seconds(d['at'])-seconds(last['end'])<600 and d['method']==last['method'] and last['before']-d['free']>=THRESHOLD:
                    d['recentLoss']=last['loss']
            d['watch']=dict(events=state['events'],sizes=sizes,names=NAMES,
                            paths={k:str(p) for k,p in paths.items()},threshold=THRESHOLD)
        finally:os.close(fd)
    except (OSError,ValueError,KeyError,TypeError,AttributeError,RuntimeError):
        d['watch']=dict(error='异常监测记录暂不可用，磁盘读数仍可查看。')
    return d
