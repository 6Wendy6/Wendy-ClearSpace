"""Local disk accounting. Never removes a measured file or starts a cleanup."""
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import plistlib
import stat
import time

LABEL='local.diskcare.report'
TIMES=[dict(Hour=h,Minute=0) for h in range(24)]+[dict(Hour=23,Minute=55)]
STORE='reports.json'
# Classification explains a directory's usual purpose. Only the engine can clear a file.
TYPES={
 'go':('Go 编译缓存','加快下次编译','复扫','编译结束后可重建，只清理管家匹配的缓存。'),
 'cache':('应用缓存','缓存页面、包索引或编译结果','复扫','退出相关应用后复扫，保留未识别内容。'),
 'logs':('运行日志','排查应用和服务问题','复扫','仅清理已关闭且命中保留规则的日志。'),
 'output':('项目输出','报表、截图、导出或交付资料','核对','只清理到期且未受保护的临时产物，保留验收依据和原件。'),
 'tmp':('项目临时目录','调试、测试和临时导出','复扫','任务结束后复扫，保留未确认的文件。'),
 'build':('构建目录','编译、打包或作为服务运行目录','核对','确认服务停用且能重建后，由所属项目收尾。'),
 'deps':('开发依赖','项目运行、构建和测试使用的包','保留','移除会影响项目，先确认是否仍有引用。'),
 'git':('版本记录','代码历史和工作树状态','保留','不可手工删除 Git 内部文件。'),
 'vm':('虚拟机与容器','容器镜像、数据库卷和虚拟磁盘','保留','先备份并验证恢复，仅凭占用变化无法判断卷是否闲置。'),
 'runtime':('工具运行环境','开发工具、模型或浏览器的运行依赖','保留','先核实版本和引用，避免破坏运行环境。'),
 'sessions':('Codex 会话','对话历史与任务上下文','保留','删除可能丢失对话或恢复能力。'),
 'codex':('Codex 数据','工作环境、本地状态及工具数据','保留','不能直接清空工具目录。'),
 'backup':('备份与恢复点','用于故障回退或恢复数据','保留','保留唯一备份，核验其他副本后再决定。'),
 'package':('安装包与压缩包','安装软件或传递文件','核对','确认安装完成或已有可靠原件。唯一交付包和备份应保留。'),
 'downloads':('下载内容','下载的文档、安装包等','核对','确认已安装或另有可靠副本后再处理。'),
 'update':('软件更新','应用更新包或安装暂存','核对','确认安装完成后复扫，保留待安装版本。'),
 'app':('应用数据','应用、设置、本地资料或索引','保留','通过应用管理，勿直接删除数据目录。'),
 'project':('项目与文稿','源码、业务资料或未分类文件','保留','用途不明确，需由项目负责人核实。'),
 'system':('系统管理','交换文件或系统更新资源','保留','交由 macOS 管理。'),
}
SPECIAL={'.git':'git','node_modules':'deps','.venv':'deps','venv':'deps','vendor':'deps',
         '.pnpm-store':'deps','output':'output','outputs':'output','.tmp':'tmp','__pycache__':'cache',
         '.pytest_cache':'cache','.build':'build','build':'build','.next':'build','dist':'build',
         'backups':'backup','backup':'backup','备份':'backup','go-build':'go',
         'codex-runtimes':'runtime','googleupdater':'update','org.sparkle-project.sparkle':'update'}

def targets(e):
    h=e.HOME
    items=[
        ('Desktop','project'),('Documents/ChatGPT','project'),('Documents/Codex','project'),
        ('Downloads','downloads'),('Applications','app'),('.codex','codex'),('.colima','vm'),
        ('.docker','vm'),('.cache','cache'),('.npm','cache'),('go/pkg','deps'),
        ('Library/Caches','cache'),('Library/Logs','logs'),('Library/Application Support','app'),
        ('Library/Developer','build'),('Library/pnpm','deps'),('Library/Containers/com.docker.docker','vm')]
    roots={h/p:k for p,k in items}
    roots.update({p:'backup' for p in h.glob('colima-backup-*')})
    for p in list(e.ROOTS)+e.custom_roots():
        if p not in roots and not any(q in roots for q in p.parents):roots[p]='project'
    roots.update({Path('/Applications'):'app',Path('/Library/Updates'):'system',Path('/private/var/vm'):'system'})
    # A custom parent may also contain a default location.
    return roots

def label(e,p):
    try:return '~/'+str(p.relative_to(e.HOME))
    except ValueError:return str(p)

def inventory(e,yesterday,roots=None):
    """Non-overlapping on-disk allocation totals. No reads of document contents."""
    roots=targets(e) if roots is None else roots
    sizes={}; born={}; issues=set(); links=set()
    dev=e.HOME.stat().st_dev
    start=dt.datetime.combine(yesterday,dt.time()).timestamp()
    end=dt.datetime.combine(yesterday+dt.timedelta(days=1),dt.time()).timestamp()
    deadline=time.monotonic()+300
    for root,initial in roots.items():
        base=label(e,root)
        sums={}; recent={}
        try:
            if not root.exists():continue
            if root.resolve()!=root or root.stat().st_dev!=dev or not root.is_dir():
                issues.add(base);continue
            stack=[(str(root),initial,base,0)]
            while stack:
                folder,kind,bucket,depth=stack.pop()
                if time.monotonic()>deadline:raise TimeoutError()
                scope=base if depth==0 else label(e,root/Path(folder).relative_to(root).parts[0])
                try:
                    with os.scandir(folder) as entries:
                        for entry in entries:
                            try:
                                if entry.is_symlink():continue
                                st=entry.stat(follow_symlinks=False)
                                if st.st_dev!=dev or getattr(st,'st_flags',0)&0x40000000:continue
                                name=entry.name
                                if stat.S_ISDIR(st.st_mode):
                                    path=entry.path
                                    if depth>=80:
                                        issues.add(base);continue
                                    if Path(path) in roots or path==str(e.DATA):continue
                                    child=kind; group=bucket
                                    if depth==0 and initial not in ('vm','system','backup'):
                                        group=label(e,Path(path))
                                    if initial=='codex' and depth==0:
                                        child={'sessions':'sessions','archived_sessions':'sessions','worktrees':'project','plugins':'runtime'}.get(name,kind)
                                    if child in ('codex','project','cache','app','logs') and not (initial=='app' and root.name=='Applications'):
                                        special=SPECIAL.get(name.lower())
                                        if special:
                                            child=special;group=label(e,Path(path))
                                    stack.append((path,child,group,depth+1))
                                elif stat.S_ISREG(st.st_mode):
                                    if st.st_nlink>1:
                                        if st.st_ino in links:continue
                                        links.add(st.st_ino)
                                    n=st.st_blocks*512
                                    if not n:continue
                                    key=kind+'|'+bucket
                                    if initial=='downloads' and depth==0 and name.lower().endswith(('.dmg','.pkg','.zip','.tar.gz','.xip')):
                                        key='package|'+label(e,Path(entry.path))
                                    sums[key]=sums.get(key,0)+n
                                    if start<=getattr(st,'st_birthtime',0)<end:
                                        recent[key]=recent.get(key,0)+n
                            except FileNotFoundError:continue
                            except OSError:issues.add(scope)
                except OSError:issues.add(scope)
        except (OSError,RuntimeError):
            issues.add(base)
        sizes.update(sums)
        for k,v in recent.items():born[k]=born.get(k,0)+v
    return dict(sizes=sizes,born=born,issues=sorted(set(issues)),roots=[label(e,p) for p in roots])

def comparable(a,b):
    return a['method']==b['method'] and a['total']==b['total']

def differences(first,last):
    left,right=first['sizes'],last['sizes']
    excluded=set(first['issues']+last['issues']) | (set(first['roots'])^set(last['roots']))
    result={}
    for key in left.keys()|right.keys():
        path=key.split('|',1)[1]
        if any(path==p or path.startswith(p+'/') for p in excluded):continue
        value=right.get(key,0)-left.get(key,0)
        if value:result[key]=value
    return result

def describe(key,value):
    k,path=key.split('|',1)
    title,purpose,action,why=TYPES[k]
    return dict(path=path,change=value,title=title,purpose=purpose,action=action,why=why)

def day_report(day,points,history,created,seen_at):
    daystr=day.isoformat()
    tomorrow=(day+dt.timedelta(days=1)).isoformat()
    samples=sorted((p for p in points if p['at'][:10]==daystr or p['at'].startswith(tomorrow+' 00:00:')),key=lambda p:p['at'])
    clean=sorted((r for r in history if r['at'][:10]==daystr),key=lambda r:r['at'])
    # Don't splice old history readings (unknown disk method) into live samples.
    graph=[dict(at=p['at'],free=p['free']) for p in samples if comparable(samples[0],p)]
    readings=[r for r in clean if r.get('after') is not None]
    legacy=len(graph)<2 and len(readings)>=2
    if legacy:graph=[dict(at=r['at'],free=r['after']) for r in readings]
    full=bool(len(graph)>1 and not legacy and graph[0]['at'].startswith(daystr+' 00:00:') and graph[-1]['at'].startswith(tomorrow+' 00:00:'))
    change=graph[-1]['free']-graph[0]['free'] if len(graph)>1 else None
    scans=[p for p in samples if 'sizes' in p and comparable(samples[0],p)]
    delta={};period=[];gap=None;issues=set()
    if len(scans)>1:
        a,b=scans[0],scans[-1]
        delta=differences(a,b)
        period=[a['at'],b['at']]
        issues.update(a['issues']+b['issues'])
        gap=a['free']-b['free']-sum(delta.values())
    if created and (not full or not period):
        issues.update(created['issues'])
    def rows(values,sign):
        order=sorted(((k,v) for k,v in values.items() if sign*v>0),key=lambda item:(-sign*item[1],item[0]))
        return [describe(k,v) for k,v in order[:60]]
    survivors=created['born'] if created and (not full or not period) else {}
    events=[]
    for r in clean:
        kinds={}
        for title,path,n in r.get('details',[]):
            if n:kinds[title]=kinds.get(title,0)+n
        events.append(dict(at=r['at'],count=r['count'],auto=r['auto'],delta=r.get('delta'),kinds=kinds,trash=r.get('action')=='trash'))
    return dict(day=daystr,generated=seen_at,full=full,legacy=legacy,graph=graph,change=change,
                exclusive=True,total=samples[0]["total"] if samples else None,
                method='历史记录' if legacy else samples[0]['method'] if samples else '',
                period=period,issues=sorted(issues),gap=gap,events=events,
                up=rows(delta,1),down=rows(delta,-1),created=rows(survivors,1),
                added=sum(v for v in delta.values() if v>0),reduced=-sum(v for v in delta.values() if v<0),
                netCount=len(delta),bornCount=len(survivors))


def annotate(e,report):
    # Reuse the read-only manual scanner. Counts refer to the report time, never to a deletion.
    candidates={}
    for row in report['up']+report['created']:
        if row['action']!='保留' and row['title']!=TYPES['package'][0]:
            candidates.setdefault(row['path'],[]).append(row)
    if not candidates:return
    try:
        entries,warnings=e.scan()
        totals={}
        for key,root,repo,files in entries.values():
            for p,st in files:
                parent=p.parent
                while parent!=e.HOME and parent!=parent.parent:
                    path=label(e,parent)
                    if path in candidates:
                        totals[path]=totals.get(path,0)+st.st_blocks*512
                        break
                    parent=parent.parent
        for path,rows in candidates.items():
            for row in rows:row['eligible']=totals.get(path,0)
        report['checks']=warnings[:6]
    except Exception:
        report['checks']=['未能核对当时可清理的文件，请在磁盘概览复扫。']

def owned(e):
    p=e.LIB/'LaunchAgents'/(LABEL+'.plist')
    if not p.is_file() or p.is_symlink() or p.stat().st_nlink!=1 or p.stat().st_uid!=os.getuid():return False
    cfg=plistlib.loads(p.read_bytes())
    return cfg.get('Label')==LABEL and cfg.get('ProgramArguments')==[str(e.BINARY),'--report'] and cfg.get('StartCalendarInterval')==TIMES

def live(e):
    return owned(e) and e.cmd(['/bin/launchctl','print',e.DOMAIN+'/'+LABEL]).returncode==0

def configure(e,enable):
    path=e.LIB/'LaunchAgents'/(LABEL+'.plist')
    if path.is_symlink() or (path.exists() and not owned(e)):raise ValueError('同名任务来源不明，未改动')
    loaded=e.cmd(['/bin/launchctl','print',e.DOMAIN+'/'+LABEL]).returncode==0
    if loaded and not owned(e):raise ValueError('发现未知的同名任务')
    if enable:
        if not e.BINARY.is_file() or e.BINARY.resolve()!=e.BINARY:raise ValueError('请先安装到个人应用程序文件夹')
        path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        if not e.regular_dir(path.parent):raise ValueError('日报计划目录异常')
        if not path.exists():
            with path.open('xb') as f:
                plistlib.dump(dict(Label=LABEL,ProgramArguments=[str(e.BINARY),'--report'],
                                   ProcessType='Background',LowPriorityIO=True,RunAtLoad=True,
                                   StartCalendarInterval=TIMES),f)
        if not loaded and e.cmd(['/bin/launchctl','bootstrap',e.DOMAIN,path]).returncode:
            raise ValueError('日报未能启动，请检查登录项与扩展设置')
    else:
        if loaded and e.cmd(['/bin/launchctl','bootout',e.DOMAIN+'/'+LABEL]).returncode:raise ValueError('无法停用日报')
        if owned(e):path.unlink()

def update(e,state,now):
    today=now.date()
    yesterday=today-dt.timedelta(days=1)
    due=yesterday if now.hour>=9 else yesterday-dt.timedelta(days=1)
    points=state.setdefault('points',[])
    reports=state.setdefault('reports',[])
    last=points[-1]['at'] if points else ''
    key=now.strftime('%Y-%m-%d %H')
    # Reserve both midnight and the last check before midnight even on a busy day.
    final=now.hour==23 and now.minute>=55
    fresh=not last.startswith(key) or (final and last[14:16]<'55')
    nextDay=dt.date.fromisoformat(reports[0]['day'])+dt.timedelta(days=1) if reports else due
    missing=nextDay<=due
    if not fresh and not missing:return False
    point=e.disk()
    # A late login gets a new baseline. The 09:00 report normally needs no tree walk.
    last_scan=next((p for p in reversed(points) if 'sizes' in p),None)
    should_scan=(not last_scan or final or now.hour in (0,6,12,18) or
                 (now-dt.datetime.fromisoformat(last_scan['at'])).total_seconds()>=6*3600)
    daypoints=[p for p in points if 'sizes' in p and
               (p['at'].startswith(yesterday.isoformat()+' 00:00:') or p['at'].startswith(today.isoformat()+' 00:00:'))]
    evidence=missing and due==yesterday and len(daypoints)<2
    measured=None
    if should_scan or evidence:
        measured=inventory(e,yesterday)
        point.update({k:v for k,v in measured.items() if k!='born'})
        point['finished']=e.stamp()
    if fresh or measured:points.append(point)
    if missing:
        history=e.history()
        d=max(nextDay,due-dt.timedelta(days=29))
        while d<=due:
            report=day_report(d,points,history,measured if d==yesterday else None,e.stamp())
            if d==yesterday:annotate(e,report)
            reports.insert(0,report)
            d+=dt.timedelta(days=1)
    state['reports']=reports[:30]
    state['points']=[p for p in points if p['at'][:10]>=(today-dt.timedelta(days=3)).isoformat()][-112:]
    return True

def write(e,state):
    raw=json.dumps(state,ensure_ascii=True,separators=(',',':')).encode()
    if len(raw)>16*1024*1024:raise ValueError('日报超过本地容量限制，已停止写入')
    p=e.DATA/(STORE+'.writing')
    if p.is_symlink():raise ValueError('日报文件路径异常')
    # Reuse only an interrupted private write owned by this task under its exclusive lock.
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_NOFOLLOW|os.O_NONBLOCK,0o600)
    with os.fdopen(fd,'wb') as out:
        st=os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.getuid() or st.st_nlink!=1:raise ValueError('日报暂存文件异常')
        out.truncate(0);out.write(raw);out.flush();os.fsync(fd)
    os.replace(p,e.DATA/STORE)

def page(e,state):
    points=state.get('points',[])
    return dict(enabled=live(e),reports=state.get('reports',[]),last=points[-1]['at'] if points else None,
                lastScan=next((p['at'] for p in reversed(points) if 'sizes' in p),None))

def run(e,op):
    if op=='reports':return page(e,e.read_settings(STORE,{}))
    if op=='reportTick' and not owned(e):return dict(enabled=False)
    os.umask(0o077)
    e.DATA.mkdir(mode=0o700,parents=True,exist_ok=True)
    if not e.regular_dir(e.DATA):raise ValueError('日报目录异常')
    fd=os.open(e.DATA/'report.lock',os.O_RDWR|os.O_NOFOLLOW|os.O_CREAT,0o600)
    try:
        try:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            if op=='reportTick':return dict(busy=True)
            raise ValueError('日报正在统计，请稍后刷新')
        if op in ('reportsOn','reportsOff'):configure(e,op=='reportsOn')
        state=e.read_settings(STORE,{})
        if op in ('reportTick','reportsOn') and owned(e):
            if update(e,state,dt.datetime.now()):write(e,state)
        if op=='reportTick':return dict(ok=True)
        return page(e,state)
    finally:os.close(fd)
