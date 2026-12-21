"""Read-only queries for the local guide. Only the explicit highlight preference writes."""
from collections import Counter
import datetime as dt
import os
from pathlib import Path
import stat
import statistics
import time
import investigate as inv
import reports

def projects(e,rank):
    warnings=set()
    groups,owners=e.catalog(warnings,e.modes())
    totals={}
    if rank:
        for p in owners:
            n=e.measure(p)
            if n is None:warnings.add(reports.label(e,p)+' 无法完整读取')
            else:totals[p]=n
    rows=e.project_sizes(groups,totals)
    for row in rows:
        g=groups[row['id']]
        row.update(paths=[reports.label(e,p) for p in g['paths']],mode=g['mode'])
        row.pop('path')
        if not rank:row.update(partial=False,size=None)
    return dict(projects=sorted(rows,key=lambda x:(x['partial'],-(x['size'] or 0),x['name'])),warnings=sorted(warnings),at=e.stamp())

PARTS={'node_modules':'依赖','.venv':'依赖','venv':'依赖','vendor':'依赖','dist':'构建','build':'构建',
       '.next':'构建','.build':'构建','.git':'Git 版本记录','output':'项目输出','outputs':'项目输出',
       '.tmp':'临时文件','.pytest_cache':'临时文件','__pycache__':'临时文件'}
def breakdown(e,uid):
    warnings=set()
    groups,owners=e.catalog(warnings,e.modes())
    if uid not in groups:raise ValueError('项目已移动，请重新选择')
    g=groups[uid]
    sizes=Counter();buckets=Counter();seen=set()
    deadline=time.monotonic()+60
    for root in g['paths']:
        if not e.regular_dir(root):
            warnings.add(reports.label(e,root)+' 无法读取');continue
        dev=root.stat().st_dev
        stack=[(root,None,root)]
        while stack:
            p,kind,group=stack.pop()
            if time.monotonic()>deadline:
                warnings.add('统计超时，仅显示可读部分');break
            try:
                with os.scandir(p) as files:
                    for f in files:
                        if f.is_symlink():continue
                        st=f.stat(follow_symlinks=False)
                        if st.st_dev!=dev or getattr(st,'st_flags',0)&0x40000000:continue
                        if stat.S_ISDIR(st.st_mode):
                            sub=Path(f.path)
                            if sub in owners:continue
                            child=kind or PARTS.get(f.name)
                            stack.append((sub,child,sub if p==root or kind!=child else group))
                        elif stat.S_ISREG(st.st_mode):
                            if st.st_nlink>1:
                                key=(st.st_dev,st.st_ino)
                                if key in seen:continue
                                seen.add(key)
                            category=kind or '源码、资料及其他'
                            sizes[category]+=st.st_blocks*512
                            buckets[(category,group)]+=st.st_blocks*512
            except OSError:warnings.add(reports.label(e,p)+' 无法完整读取')
    return dict(name=g['name'],mode=g['mode'],size=sum(sizes.values()),parts=sizes.most_common(),
                paths=[reports.label(e,p) for p in g['paths']],at=e.stamp(),warnings=sorted(warnings)[:20],
                items=[dict(title=t,path=reports.label(e,p),size=n) for (t,p),n in buckets.most_common(25)])

def owner(path,paths):
    return next((v for p,v in paths if path==p or path.startswith(p+'/')),None)

def growth(e,period):
    state=e.read_settings(reports.STORE,{})
    live=e.disk()
    investigation=inv.investigate(e,period,live,state)
    groups=projects(e,False)
    paths=sorted(((p,x) for x in groups['projects'] for p in x['paths']),key=lambda x:-len(x[0]))
    changes=Counter()
    history={}
    if investigation['more'] or len(investigation['down'])==60:groups['warnings'].append('目录明细有上限，仅统计返回的记录')
    for x in investigation['up']+investigation['down']:
        project=owner(x['path'],paths)
        if not project:continue
        uid=project['id']
        changes[uid]+=x['amount']
        history.setdefault(uid,[]).append(x)
    ranked=[]
    periods=[d['period'] for d in investigation['days'] if d['period']]
    for uid,n in changes.most_common():
        if n<=0:continue
        project=next(x for x in groups['projects'] if x['id']==uid)
        baseline=[]
        # Compare the same wall-clock window on earlier days only. Never treat
        # a missing directory or an incomplete scan as a zero-growth day.
        if len(periods)==1:
            a,b=map(inv.parse,periods[0])
            p=[x for x in state.get('points',[]) if 'sizes' in x and inv.valid(x,live)]
            for offset in range(1,8):
                def match(t):
                    want=t-offset*inv.DAY
                    return next((x for x in p if abs((inv.parse(x['at'])-want).total_seconds())<90),None)
                l,r=match(a),match(b)
                if not l or not r or l['at']>=r['at']:continue
                def belongs(key):
                    return owner(key.split('|',1)[1],paths)==project
                if not all(any(belongs(k) for k in x['sizes']) for x in (l,r)):continue
                if any(y==z or y.startswith(z+'/') or z.startswith(y+'/') for y in project['paths']
                       for z in l['issues']+r['issues']+list(set(l['roots'])^set(r['roots']))):continue
                baseline.append([l['at'],r['at'],sum(v for k,v in reports.differences(l,r).items() if belongs(k))])
        ranked.append(dict(**project,change=n,baseline=baseline,median=statistics.median(x[2] for x in baseline) if len(baseline)>=2 else None,items=history[uid]))
    return dict(ranked=ranked,periods=periods,evidence=investigation,warnings=groups['warnings'])

def receipt(e):
    rows=e.history()
    if not rows:return dict(receipt=None)
    r=rows[0]
    if r.get('action')=='trash':return dict(receipt=r)
    methods=r.get('methods')
    delta=r.get('delta')
    if methods and methods[0]!=methods[1]:delta=None
    return dict(receipt=dict(at=r['at'],before=r['before'],after=r['after'],count=r['count'],
                             planned=r.get('planned'),processed=r.get('processed'),delta=delta,
                             skipped=r.get('skipped'),skips=r.get('skipDetails',[]),methods=methods,
                             details=r.get('details',[])[:30],warnings=r.get('warnings',[])[:10]))

def colima(e):
    root=e.HOME/'.colima'
    items=[]
    if e.regular_dir(root):
        for sub in (root/'_lima',root):
            if not e.regular_dir(sub):continue
            for folder in sub.iterdir():
                if not e.regular_dir(folder):continue
                for name in ('diffdisk','basedisk','datadisk','disk.raw','disk.qcow2'):
                    p=folder/name
                    try:st=p.lstat()
                    except OSError:continue
                    if stat.S_ISREG(st.st_mode):items.append(dict(path=reports.label(e,p),size=st.st_blocks*512,logical=st.st_size,title='虚拟磁盘'))
    return dict(size=e.measure(root),items=sorted(items,key=lambda x:-x['size'])[:10],at=e.stamp())

def packages(e,uid):
    groups,owners=e.catalog(set(),e.modes())
    if uid and uid not in groups:raise ValueError('项目范围已失效')
    items=[];warnings=[]
    folders=[] if uid else [(e.HOME/'Downloads','下载目录')]
    for k,g in groups.items():
        if uid and k!=uid:continue
        folders.extend((p/d,g['name']) for p in g['paths'] for d in ('releases','release-artifacts','artifacts','dist','output','outputs'))
    for folder,title in folders:
        if not e.regular_dir(folder):continue
        try:
            with os.scandir(folder) as it:
                for f in it:
                    if not f.name.lower().endswith(('.tar.gz','.tgz','.zip','.dmg','.pkg','.xip')):continue
                    st=f.stat(follow_symlinks=False)
                    if not stat.S_ISREG(st.st_mode):continue
                    items.append(dict(title=title,path=reports.label(e,Path(f.path)),size=st.st_blocks*512))
        except OSError:warnings.append(reports.label(e,folder))
    return dict(items=sorted(items,key=lambda x:-x['size'])[:25],warnings=warnings)

def highlight(e):
    if not e.read_settings('highlight.json',{}).get('enabled') or not reports.live(e):return {}
    entries=e.read_settings(reports.STORE,{}).get('reports',[])
    if not entries:return {}
    r=entries[0]
    return dict(day=r['day'],top=next(iter(r['up']),None),period=r['period'],enabled=True)

def run(e,args):
    if not isinstance(args,list) or not 1<=len(args)<=2 or not all(isinstance(v,str) for v in args):
        raise ValueError('请重新选择问题')
    op=args[0];param=args[1] if len(args)>1 else ''
    if op=='find':return search(e,param)
    if op=='projects':return projects(e,param=='rank')
    if op=='breakdown':return breakdown(e,param)
    if op=='growth':return growth(e,param)
    if op=='receipt':return receipt(e)
    if op=='colima':return colima(e)
    if op=='packages':return packages(e,param)
    if op=='highlight':return highlight(e)
    if op=='preference':return dict(live=reports.live(e),enabled=e.read_settings('highlight.json',{}).get('enabled',False))
    if op=='setHighlight' and param in ('on','off'):
        if param=='on' and not reports.live(e):raise ValueError('请先在「空间日报」开启日报，再设置提醒。')
        fd=e.locked()
        try:e.write_settings('highlight.json',dict(enabled=param=='on'))
        finally:os.close(fd)
        return dict(enabled=param=='on')
    raise ValueError('不支持的本机操作')

def search(e,query):
    """Name-only search. A match never creates a new right to remove a file."""
    import unicodedata
    norm=lambda v:unicodedata.normalize('NFC',v).casefold()
    key=norm(query.strip()).lstrip('*')
    if not key or len(key)>180 or '/' in key:raise ValueError('请输入文件名或扩展名')
    warnings=set()
    owners=e.catalog(warnings,e.modes())[1]
    results=[];roots=[];seen=set();matches=0
    start=time.monotonic()
    def failed(err):
        warnings.add(str(err.filename or '')+' 无法读取')
    for root in dict.fromkeys(e.ROOTS+e.custom_roots()+[e.HOME/'Downloads']):
        if not e.regular_dir(root):
            if root.exists():warnings.add(str(root)+' 不可用')
            continue
        roots.append(str(root))
        dev=root.stat().st_dev
        for d,subs,files in os.walk(root,onerror=failed):
            if time.monotonic()-start>35:
                warnings.add('查询超时，部分目录未检查');break
            folder=Path(d)
            if d in seen or not e.regular_dir(folder) or folder.stat().st_dev!=dev:
                subs.clear();continue
            seen.add(d)
            subs[:]=[n for n in subs if (not n.startswith('.') or n=='.tmp') and n.casefold() not in e.EXCLUDE
                     and not n.lower().endswith(('.app','.bundle','.framework','.photoslibrary'))]
            for name in files:
                if key not in norm(name) or name.startswith(('.','~$')):continue
                p=folder/name
                try:s=p.lstat()
                except OSError as err:failed(err);continue
                if not stat.S_ISREG(s.st_mode) or s.st_nlink!=1 or s.st_uid!=os.getuid():continue
                if not os.access(p,os.R_OK):
                    warnings.add(d+' 中有匹配文件无读取权限');continue
                matches+=1
                tier=0 if norm(name)==key else 1 if norm(p.stem)==key else 2
                results.append((tier,-s.st_mtime,str(p),s))
                if len(results)>800:results=sorted(results)[:400]
    if matches>400:warnings.add('匹配 '+str(matches)+' 项，显示前 400 项，请细化名称')
    hits=sorted(results)[:400]
    # Reuse the output classifier only where an actual match could be eligible.
    focus={Path(path) for _,_,path,_ in hits if set(Path(path).parts)&{'.tmp','output','outputs'}}
    outputs={}
    if focus:
        for x,p,*_ in e.output_files(owners,e.opened(),e.bind_paths(),warnings,e.once_settings(),browse=True,focus=focus):
            if p in focus:outputs[p]=x
    items=[]
    for _,_,path,s in hits:
        p=Path(path)
        fingerprint=':'.join(map(str,e.ident(s)[:-1]))
        if p in outputs and outputs[p]['fingerprint']==fingerprint:
            items.append(outputs[p]);continue
        project=next((owners[a] for a in p.parents if a in owners),{})
        items.append(dict(id=e.key_for('find:'+path+fingerprint),fingerprint=fingerprint,path=path,name=p.name,
                          project=project.get('name','未关联项目'),projectID=project.get('id',''),
                          type=e.ONE_TYPES.get(p.suffix.lower(),e.BROWSE_TYPES.get(p.suffix.lower(),'其他')),
                          modified=dt.datetime.fromtimestamp(s.st_mtime).isoformat(timespec='seconds'),
                          size=s.st_blocks*512,bytes=s.st_size,birth=int(getattr(s,"st_birthtime",0)),offline=bool(getattr(s,'st_flags',0)&0x40000000),
                          manualBlock='仅供查看，未核实为允许手动处置的项目输出'))
    return dict(items=items,roots=roots,warnings=sorted(warnings)[:20],at=e.stamp())
