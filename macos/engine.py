"""DiskCare. Local, fail-closed file selection. Python 3.9+, no package dependencies."""
import datetime as dt
import fcntl
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import stat
import subprocess as sp
import sys
import time

HOME = Path.home()
LIB = HOME / 'Library'
DATA = LIB / 'Application Support/DiskCare'
LABEL = 'local.diskcare.daily'
AGENT = LIB / 'LaunchAgents' / (LABEL + '.plist')
BINARY = HOME / 'Applications/空间管家.app/Contents/MacOS/DiskCare'
DOMAIN = 'gui/' + str(os.getuid())
DAY = 86400
ROOTS = [HOME/'Desktop', HOME/'Documents/ChatGPT', HOME/'Documents/Codex', HOME/'.codex/worktrees']
EXTRA_ROOTS = [HOME/'Developer', HOME/'Projects', HOME/'Code', HOME/'Documents/Projects']
ROOTS += EXTRA_ROOTS
# Global cache rules are separate from project rules.
RULES = {
 'output_image':('输出图片','项目 output / outputs 下的图片，跳过长期保留、原件和交付资料',2,False),
 'pnpm':('pnpm 元数据','仅 npm 公共源的包信息缓存，不动依赖与锁文件',0,True),
 'devlog':('开发工具旧日志','已关闭的 Codex 桌面日志和指定 Claude 日志',0,True),
 'updaterlog':('更新历史日志','仅 GoogleUpdater 已轮换的两种旧日志',0,True),
 'chrome_download':('Chrome 更新下载缓存','仅能核实已安装版本的下载包',0,True),
 'jarvis':('江湖贾维斯更新缓存','仅已安装版本的归档包，不动待安装文件',0,True),
 'daily_image':('日报图片','.tmp 下按文件名识别的日报图片',3,False),
 'oneoff':('其他一次性文件','其他预览图、明确的一次性输出及手动标记文件',7,False),
 'go':('Go 编译缓存','仅匹配 Go 生成的哈希文件',0,True),
 'python':('Python 字节码','仅限用户缓存目录内的 .pyc',0,True),
 'swift':('Swift 编译缓存','仅 .build/swiftcache 和 Xcode 模块缓存',1,False),
 'temp':('项目临时文件','仅 Git 已忽略的 .tmp 内的调试日志和缓存',3,False),
 'testcache':('pytest 测试缓存','仅 nodeids 和 stepwise',3,False),
 'release':('发布步骤日志','仅 release-flow 下的数字步骤日志，保留回执和发布包',7,False),
 'web':('浏览器页面缓存','仅在 Chrome、Codex 或 Claude 退出后识别对应缓存',0,True),
 'log':('开发工具日志','仅保留期外的 Codex 和 Claude 普通日志',7,False),
}
AUTO = {k for k,v in RULES.items() if v[3]}
EXCLUDE = {'.git','.svn','.hg','.env','node_modules','venv','.venv','.pnpm-store','vendor',
           'backups','backup','uploads','userdata','database','.data','secrets','.ssh','.aws',
           '.trash','data','db','databases','archives','备份','用户数据','数据库','dist','build'}
def cmd(argv,timeout=20):
    return sp.run([str(a) for a in argv],capture_output=True,timeout=timeout,env={**os.environ,'GIT_OPTIONAL_LOCKS':'0','GIT_NO_LAZY_FETCH':'1'})
def stamp():
    return dt.datetime.now().strftime('%Y-%m-%d %H:%M:%S')
def disk():
    try:
        info=plistlib.loads(cmd(['/usr/sbin/diskutil','info','-plist','/System/Volumes/Data']).stdout)
        containers=plistlib.loads(cmd(['/usr/sbin/diskutil','apfs','list','-plist']).stdout)['Containers']
        c=next(i for i in containers if i['ContainerReference']==info['APFSContainerReference'])
        return dict(free=c['CapacityFree'],total=c['CapacityCeiling'],method='APFS',at=stamp())
    except (KeyError,ValueError,StopIteration,sp.TimeoutExpired,plistlib.InvalidFileException):
        fs=os.statvfs('/')
        return dict(free=fs.f_bavail*fs.f_frsize,total=fs.f_blocks*fs.f_frsize,method='statvfs',at=stamp())
def regular_dir(p):
    try:return p.is_dir() and p.resolve()==p and p.stat().st_uid==os.getuid()
    except (RuntimeError,OSError):return False
def locked():
    os.umask(0o077)
    DATA.mkdir(mode=0o700,parents=True,exist_ok=True)
    if not regular_dir(DATA):raise ValueError('记录目录不安全，已停止操作')
    fd=os.open(DATA/'run.lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    try:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
    except BlockingIOError:raise ValueError('其他清理任务正在执行')
    return fd
def history():
    p=DATA/'history.json'
    if not p.exists() or p.is_symlink():return []
    return json.loads(p.read_text())
def record(row):
    items=[row]+history()[:89]
    temp=DATA/'history.writing'
    fd=os.open(temp,os.O_CREAT|os.O_WRONLY|os.O_NOFOLLOW|os.O_EXCL,0o600)
    with os.fdopen(fd,'w') as f:
        json.dump(items,f,ensure_ascii=False)
    os.replace(temp,DATA/'history.json')
def record_trash(entry):
    # Moving to Trash is recoverable. No deletion or reclaimed bytes are implied.
    path=Path(entry['path'])
    if not path.is_relative_to(HOME) or '..' in path.parts or entry['type'] not in ONE_TYPES.values():
        raise ValueError('无法核实移动记录')
    if type(entry['size']) is not int or entry['size']<0:raise ValueError('文件占用无效')
    fd=locked()
    try:
        row=dict(at=stamp(),auto=False,action='trash',count=1,skipped=0,
                 details=[[entry['type'],str(path),1]],processed=entry['size'],
                 before=None,after=None,delta=None,warnings=[])
        record(row)
        return row
    finally:os.close(fd)

def opened():
    r=cmd(['/usr/sbin/lsof','-nP','-u',str(os.getuid()),'-Fn'],35)
    names={os.fsdecode(x[1:]) for x in r.stdout.splitlines() if x.startswith(b'n/')}
    if r.returncode or len(names)<5:raise ValueError('未能核对正在使用的文件，已跳过清理')
    return names
MORNING={'Hour':8,'Minute':0}
CHROME_APP=Path('/Applications/Google Chrome.app')
JARVIS_APP=Path('/Applications/江湖贾维斯.app')
def chrome_downloads():
    return LIB/'Application Support/Google/GoogleUpdater/crx_cache'
def jarvis_downloads():
    return LIB/'Caches/cn.meimengai.jianghujarvis/org.sparkle-project.Sparkle/PersistentDownloads'

def bounded_file(path,limit):
    if path.resolve()!=path or not path.is_file() or path.stat().st_size>limit:
        raise ValueError('无法核对文件')
    with path.open('rb') as src:return src.read(limit+1)

def installed_chrome_download(p):
    # A hash alone is not evidence that this is Chrome or that installation succeeded.
    try:
        root=chrome_downloads()
        if p.parent!=root or not re.fullmatch('[0-9a-f]{64}',p.name):return False
        meta=json.loads(bounded_file(root/'metadata.json',1024*1024))
        if meta['hashes'][p.name]['appid'].lower()!='com.google.chrome':return False
        info=CHROME_APP/'Contents/Info.plist'
        pl=plistlib.loads(bounded_file(info,1024*1024))
        version=pl['CFBundleShortVersionString']
        current=CHROME_APP/'Contents/Frameworks/Google Chrome Framework.framework/Versions/Current'
        if pl['CFBundleIdentifier']!='com.google.Chrome' or not re.fullmatch(r'\d+(\.\d+){3}',version):return False
        if os.readlink(current)!=version or not (current/'Google Chrome Framework').is_file():return False
        if info.stat().st_ctime<p.stat().st_mtime:return False
        for name in ('updater.log','updater.log.old'):
            log=root.parent/name
            if not log.exists():continue
            for line in bounded_file(log,4*1024*1024).splitlines():
                if p.name.encode() in line and version.encode() in line:return True
    except (OSError,ValueError,TypeError,AttributeError,KeyError,RuntimeError,plistlib.InvalidFileException):pass
    return False

def jarvis_completed(p):
    # Only versioned archives whose build is already installed. Never enter Installation.
    try:
        match=re.fullmatch(r'(?:JarvisMac|江湖贾维斯)[-_](\d{1,9})\.(?:zip|dmg)',p.name)
        if not match:return False
        info=plistlib.loads(bounded_file(JARVIS_APP/'Contents/Info.plist',1024*1024))
        return (info['CFBundleIdentifier'].lower()=='cn.meimengai.jianghujarvis' and
                int(info['CFBundleVersion'])>=int(match[1]))
    except (OSError,TypeError,ValueError,KeyError,AttributeError,RuntimeError,plistlib.InvalidFileException):return False

def extra_checks(k,p):
    if k=='chrome_download':return installed_chrome_download(p)
    if k=='jarvis':return jarvis_completed(p)
    return True

def dependency_notes(owners):
    # Equal lockfiles signal a review opportunity, not identical runtime state.
    groups={}
    for repo in owners:
        if not regular_dir(repo/'node_modules'):continue
        for lock in ('pnpm-lock.yaml','package-lock.json','yarn.lock'):
            if not (repo/lock).is_file():continue
            try:
                key=(lock,hashlib.sha256(bounded_file(repo/lock,16*1024*1024)).digest(),
                     hashlib.sha256(bounded_file(repo/'package.json',1024*1024)).digest())
                groups.setdefault(key,[]).append(repo)
            except (OSError,ValueError,RuntimeError):pass
            break
    return [paths for paths in groups.values() if len(paths)>1]

def maintenance_notes(owners):
    notes=[]
    for paths in dependency_notes(owners):
        notes.append('依赖清单和锁文件相同，保留各自安装 · '+'、'.join(str(p.relative_to(HOME)) for p in paths))
    runtime=HOME/'.cache/codex-runtimes'
    try:
        if regular_dir(runtime):
            names=[p.name for p in runtime.iterdir() if not p.name.startswith('.') and regular_dir(p)]
            if names:notes.append('Codex 运行环境保留 · '+'、'.join(sorted(names)))
        versions=CHROME_APP/'Contents/Frameworks/Google Chrome Framework.framework/Versions'
        if versions.is_dir():
            current=os.readlink(versions/'Current')
            old=[p.name for p in versions.iterdir() if re.fullmatch(r'\d+(\.\d+){3}',p.name) and p.name!=current]
            if old:notes.append('Chrome 历史版本由更新程序管理 · '+'、'.join(sorted(old)))
        staging=jarvis_downloads().parent/'Installation'
        if regular_dir(staging) and any(staging.iterdir()):notes.append('江湖贾维斯有安装暂存目录，保留待更新程序处理')
    except (OSError,RuntimeError):notes.append('部分软件版本无法核实，已保留')
    return notes


def busy_rules():
    r=cmd(['/bin/ps','-axo','comm'])
    if r.returncode:raise ValueError('无法核实编译进程')
    names={os.path.basename(os.fsdecode(v).strip()) for v in r.stdout.splitlines()}
    blocked=set()
    args=cmd(['/bin/ps','-axo','args='])
    if args.returncode or not args.stdout.strip() or not names:raise ValueError('无法核实缓存使用状态')
    if names & {'pnpm','pnpx','pnpm.cjs'} or any(re.search(rb'(?:^|[/ ])pnpm(?:[.]c?js)?(?: |$)',line[:512]) for line in args.stdout.splitlines()):blocked.add('pnpm')
    if any(n.startswith(('GoogleUpdater','Google Updater','GoogleSoftwareUpdate','ksinstall')) for n in names):
        blocked.update(('chrome_download','updaterlog'))
    if names & {'Updater','Autoupdate','JarvisMac','江湖贾维斯','Installer Launcher'}:blocked.add('jarvis')
    if any(n.startswith(('ChatGPT','Codex Helper')) for n in names):blocked.add('Codex')
    if names & {'go','compile','gopls','link','cgo'}:blocked.add('go')
    if any(n.startswith(('swift','clang','xcodebuild')) for n in names):blocked.add('swift')
    if names & {'com.docker.backend','Docker Desktop'}:blocked.add('desktop')
    for name in ('Google Chrome','Codex','Claude'):
        if any(n==name or n.startswith(name+' Helper') for n in names):blocked.add(name)
    return blocked
def browser_active(root,blocked):
    for part,name in [('Chrome','Google Chrome'),('Codex','Codex'),('Claude','Claude')]:
        if part in root.parts and name in blocked:return True
    return False
def projects(warnings):
    """Discover known dev folders only, never follow links or descend into personal directories."""
    for top in ROOTS+custom_roots():
        if not regular_dir(top):continue
        def failed(e):
            if len(warnings)<8:warnings.add('有部分目录无权读取')
        for d,sub,files in os.walk(top,onerror=failed):
            p=Path(d)
            depth=len(p.relative_to(top).parts)
            if '.git' in sub or '.git' in files:
                yield p
            sub[:]=[s for s in sub if depth<4 and not s.startswith('.') and s.casefold() not in EXCLUDE
                    and not s.endswith(('.app','.framework','.bundle','.photoslibrary','.xcodeproj'))
                    and not (p/s).is_symlink()]
# The UI, dry run and launchd worker share this policy.
PROJECT_RULES = (
    ('temp','.tmp',0,'仅自动处理明确命名的编译缓存与调试日志'),
    ('swift','.build/swiftcache',0,'仅 .pcm 和 .swiftmodule'),
    ('testcache','.pytest_cache/v/cache',0,'仅 nodeids 和 stepwise，不清除失败记录'),
    ('release','artifacts/release-flow',None,'仅手动处理发布步骤的数字日志'),
)
AUTO_DAYS = {k:days for k,rel,days,desc in PROJECT_RULES if days is not None}
MODES = ('auto','manual','protect')
REVIEW = {
    'node_modules':'保留依赖，先核实主项目、锁文件及运行引用',
    'dist':'先核对源码、构建脚本与部署状态',
    'build':'只由生成它的开发任务收尾',
    '.next':'可能是运行中的服务，不自动删除',
    'releases':'先核对上线与主线合并，保留唯一交付物',
    'release-artifacts':'需核对发布记录与是否可重建',
    'output/deployment':'保留验收回执、补丁及部署依据',
    '.runtime/backups':'保护备份，遵循项目原有保留和恢复验证规则',
    '.local/backups':'保护本地恢复点',
    '.runtime/migration/baselines':'保护迁移基线',
    '.runtime/products/backups':'保护业务快照',
    'backups':'不清理业务备份',
}
def key_for(repo):
    return hashlib.sha256(os.fsencode(repo)).hexdigest()
def modes():
    p=DATA/'projects.json'
    if p.is_symlink():raise ValueError('项目规则文件异常，已停止清理')
    if not p.exists():return {}
    result=json.loads(p.read_text())
    if not isinstance(result,dict) or any(v not in MODES for v in result.values()):
        raise ValueError('项目规则无法识别，已停止清理')
    return result
def read_settings(name,default):
    path=DATA/name
    if path.is_symlink():raise ValueError('设置文件路径异常，已暂停')
    if not path.exists():return default
    return json.loads(path.read_text())

def write_settings(name,value):
    tmp=DATA/(name+'.writing')
    with tmp.open('x') as f:json.dump(value,f,ensure_ascii=False)
    os.replace(tmp,DATA/name)

def allowed_root(p):
    return (p!=HOME and p.is_relative_to(HOME) and not any(
        s.startswith('.') or s.casefold() in EXCLUDE or s.casefold()=='library'
        or s.endswith(('.app','.photoslibrary','.bundle')) for s in p.relative_to(HOME).parts))

def custom_roots():
    roots=read_settings('roots.json',[])
    if not isinstance(roots,list) or not all(isinstance(s,str) and allowed_root(Path(s)) for s in roots):
        raise ValueError('开发目录设置异常，已停止扫描')
    return [Path(s) for s in roots]

def change_root(path,add):
    p=Path(path)
    fd=locked()
    try:
        roots=custom_roots()
        if add:
            if not allowed_root(p) or not regular_dir(p):
                raise ValueError('请选择个人目录内的开发文件夹，避开个人主目录、隐藏目录、资源库和链接')
            if p in ROOTS or p in roots:raise ValueError('该目录已在扫描范围内')
            roots.append(p)
        else:
            if p not in roots:raise ValueError('仅可移除自行添加的扫描目录')
            roots.remove(p)
        write_settings('roots.json',list(map(str,roots)))
        return dict(ok=True)
    finally:os.close(fd)

def remote_id(url):
    # Resolve only ordinary Git transports. Never return a URL, credential or query to the UI.
    from urllib.parse import urlsplit
    if re.fullmatch(r'(?:[^/@: ]+@)?[\w.-]+:[^/].*',url):
        url='ssh://'+url.replace(':','/',1)
    parsed=urlsplit(url)
    if parsed.scheme not in ('ssh','git','https','http') or not parsed.hostname:return None
    host=parsed.hostname.lower()
    if parsed.port and parsed.port!={'ssh':22,'git':9418,'https':443,'http':80}[parsed.scheme]:
        host+=':'+str(parsed.port)
    name=parsed.path.strip('/').removesuffix('.git')
    if not name or any(x in ('','.','..') for x in name.split('/')):return None
    if host=='github.com':name=name.lower()
    return key_for('remote:'+host+'/'+name)

def identity(repo,cache):
    # Follow local clone chains and common Git directories without contacting a server.
    from urllib.parse import urlsplit,unquote
    chain=[]
    p=repo
    try:
        for _ in range(14):
            if p in cache:
                result=cache[p]
                break
            if p in chain or not regular_dir(p) or (p/'.git').is_symlink():return None
            chain.append(p)
            if (p/'.git').is_file():
                r=git_read(p,'rev-parse','--path-format=absolute','--git-common-dir')
                if r.returncode:return None
                common=Path(os.fsdecode(r.stdout.rstrip(b'\n')))
                if not common.is_relative_to(HOME) or not regular_dir(common):return None
                if common.name=='.git' and common.parent!=p:
                    p=common.parent
                    continue
            if not regular_dir(p/'.git'):return None
            r=git_read(p,'config','--local','--get','remote.origin.url')
            if r.returncode==1:
                result=key_for(p)
                break
            if r.returncode:return None
            url=os.fsdecode(r.stdout.rstrip(b'\n'))
            remote=remote_id(url)
            if remote:
                result=remote
                break
            if url.startswith('file://') and not urlsplit(url).netloc:
                url=unquote(urlsplit(url).path)
            if not url or ':' in url:return None
            target=p/Path(url)
            if target.name=='.git':target=target.parent
            target=Path(os.path.abspath(target))
            if not target.is_relative_to(HOME) or not regular_dir(target):
                # A vanished temporary origin cannot prove two clones are related.
                result=key_for(p)
                break
            p=target
        else:return None
    except (OSError,RuntimeError,ValueError,sp.TimeoutExpired):return None
    for q in chain:cache[q]=result
    return result

def group_config():
    config=read_settings('identities.json',{})
    if not isinstance(config,dict):raise ValueError('项目分组无法读取')
    for k,v in config.items():
        if not (re.fullmatch('[a-f0-9]{64}',k) and isinstance(v,dict)
                and re.fullmatch('[a-f0-9]{64}',v.get('id','')) and isinstance(v.get('name'),str)):
            raise ValueError('项目分组无效，已停止处理')
    return config

def title_for(repo):
    if repo.name in ('source','src','repo','repository'):return repo.parent.name
    return repo.name

def default_mode(repo):
    return 'manual' if any(repo.is_relative_to(top) for top in EXTRA_ROOTS) else 'auto'

def catalog(warnings,prefs):
    # One identity, one setting. Legacy per-path rules are folded conservatively.
    aliases=group_config()
    extra=custom_roots()
    by_id={}
    cache={}
    owners={}
    pins=read_settings('protected-paths.json',{})
    if not isinstance(pins,dict) or any(not isinstance(v,str) or not re.fullmatch('[a-f0-9]{64}',v) for v in pins.values()):
        raise ValueError('无法核实项目历史归属')
    for repo in dict.fromkeys(projects(warnings)):
        key=identity(repo,cache)
        alias=aliases.get(key or key_for(repo),{})
        uid=alias.get('id',key or key_for(repo))
        group=by_id.setdefault(uid,dict(id=uid,paths=[],invalid=set(),name=alias.get('name','')))
        if alias:group['name']=alias['name']
        if not key:group['invalid'].add(repo)
        old=pins.get(key_for(repo))
        if old and old!=uid and prefs.get(old) in ('manual','protect'):
            group['changed']=True
        group['paths'].append(repo)
        owners[repo]=group
    for uid,g in by_id.items():
        paths=g['paths']
        paths.sort(key=lambda p:((p/'.git').is_file(),len(p.parts),str(p)))
        if not g['name']:
            main=next((p for p in paths if p.name not in ('source','repo','src','repository','probe-source')),paths[0])
            g['name']=title_for(main)
        prior=[prefs[key_for(p)] for p in paths if key_for(p) in prefs]
        defaults=['manual' if any(p.is_relative_to(t) for t in extra) else default_mode(p) for p in paths]
        base=prefs.get(uid)
        g['setting']=max(([base] if base else defaults)+prior,key=MODES.index)
        g['mode']=g['setting']
        g['parents']={owners[q]['id'] for p in paths for q in p.parents if q in owners and owners[q]!=g}
        inherited=[prefs[key_for(q)] for p in paths for q in p.parents if q not in owners and key_for(q) in prefs]
        if inherited:g['mode']=max([g['mode']]+inherited,key=MODES.index)
        if g.get('changed') or len(g['invalid'])==len(paths):g['mode']='protect'
    # Propagate stricter parent settings even if several repositories contain each other.
    for _ in range(len(by_id)):
        changed=False
        for g in by_id.values():
            mode=max([g['mode']]+[by_id[key]['mode'] for key in g['parents']],key=MODES.index)
            if mode!=g['mode']:g['mode']=mode;changed=True
        if not changed:break
    return by_id,owners

def set_mode(key,mode):
    if mode not in MODES:raise ValueError('未知清理方式')
    fd=locked()
    try:
        prefs=modes()
        groups,_=catalog(set(),prefs)
        if key not in groups:raise ValueError('项目已变更，请刷新')
        pins=read_settings('protected-paths.json',{})
        for p in groups[key]['paths']:
            prefs.pop(key_for(p),None)
            if mode=='auto':pins.pop(key_for(p),None)
            else:pins[key_for(p)]=key
        prefs[key]=mode
        write_settings('protected-paths.json',pins)
        write_settings('projects.json',prefs)
        return dict(mode=catalog(set(),prefs)[0][key]['mode'])
    finally:os.close(fd)
def git_read(repo,*args):
    return cmd(['/usr/bin/git','--no-optional-locks','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null','-C',repo,*args],8)
def verified(repo,rel):
    d=repo/rel
    if not regular_dir(repo) or not regular_dir(d) or (repo/'.git').is_symlink():return False
    parent=d
    while parent!=repo:
        if (parent/'.git').exists() or (parent/'.git').is_symlink():return False
        parent=parent.parent
    try:
        root=git_read(repo,'rev-parse','--show-toplevel')
        if root.returncode or os.fsdecode(root.stdout.rstrip(b'\n'))!=str(repo):return False
        ignored=git_read(repo,'check-ignore','-q','--',rel+'/')
        if ignored.returncode:return False
        tracked=git_read(repo,'ls-files','-z','--',rel)
        return tracked.returncode==0 and not tracked.stdout
    except (OSError,sp.TimeoutExpired):return False
def bind_paths():
    # Do not send inspect requests to a remote Docker context.
    mounts=socket_mounts(HOME/'.colima/default/docker.sock')
    if mounts is None:return None
    if 'desktop' in busy_rules():
        desktop=HOME/'.docker/run/docker.sock'
        if not desktop.is_socket():return None
        other=socket_mounts(desktop)
        if other is None:return None
        mounts.update(other)
    return mounts
def socket_mounts(sock):
    try:sock.lstat()
    except FileNotFoundError:return set()
    except OSError:return None
    tools=[Path('/Applications/Docker.app/Contents/Resources/bin/docker'),Path('/opt/homebrew/bin/docker'),
           Path('/usr/local/bin/docker'),HOME/'.local/bin/docker']
    cli=next((tool for tool in tools if tool.is_file() and os.access(tool,os.X_OK)),None)
    if not sock.is_socket() or not cli:return None
    try:
        base=[cli,'--host','unix://'+str(sock)]
        result=cmd(base+['ps','--no-trunc','-q'],6)
        if result.returncode:return None
        ids=result.stdout.decode().split()
        if not ids:return set()
        if not all(re.fullmatch('[a-f0-9]{12,64}',x) for x in ids):return None
        result=cmd(base+['inspect','--format','{{json .Mounts}}',*ids],10)
        if result.returncode or len(result.stdout.splitlines())!=len(ids):return None
        return {Path(m['Source']).resolve() for line in result.stdout.splitlines()
                for m in json.loads(line) if m['Type']=='bind' and m['Source'].startswith('/')}
    except (OSError,ValueError,TypeError,KeyError,AttributeError,RuntimeError,sp.TimeoutExpired):return None
def project_block(repo,active,mounts):
    if mounts is None:return '无法核实本机容器挂载'
    if any(repo.is_relative_to(p) or p.is_relative_to(repo) for p in mounts):return '容器正在挂载'
    if any(v==str(repo) or v.startswith(str(repo)+'/') for v in active):return '项目正在使用'
    return ''
def project_dirs(repo):
    for k,rel,days,desc in PROJECT_RULES:
        root=repo/rel
        if regular_dir(root):yield k,rel,days,desc
def nested_safe(p,root):
    for d in p.parents:
        if (d/'.git').exists() or (d/'.git').is_symlink():return False
        if d==root:return True
    return False
def project_auto(k,rel):
    if k=='temp':
        return (len(rel.parts)==1 and
                bool(re.fullmatch(r'(?:test|build|compile|debug|trace|lint|preview)(?:[-_][0-9]{1,14})?[.](?:log|pcm|tsbuildinfo)',rel.name)))
    if k=='testcache':return len(rel.parts)==1 and rel.name in ('nodeids','stepwise')
    return k=='swift' and rel.suffix in ('.pcm','.swiftmodule')
def project_report():
    warnings=set()
    groups,_=catalog(warnings,modes())
    active=opened()
    mounts=bind_paths()
    blocked=busy_rules()
    rows=[]
    for g in groups.values():
        members=[]
        for repo in g['paths']:
            reason='Git 来源无法核对，已保护' if repo in g['invalid'] else project_block(repo,active,mounts)
            found=[]
            for k,rel,days,desc in project_dirs(repo):
                ok=verified(repo,rel)
                state='未忽略、已跟踪或 Git 异常' if not ok else reason or ('编译进行中' if k in blocked else '')
                found.append(dict(path=rel,kind=k,reason=state,desc=desc,manual=RULES[k][2],days=days))
            review=[(k,v) for k,v in REVIEW.items() if regular_dir(repo/k)]
            worktree=(repo/'.git').is_file()
            if worktree:
                review.append(('worktree','先核对远端主线、上线状态、未提交内容及进程。工具不移除工作树。'))
            title=repo.parent.name if worktree else title_for(repo)
            members.append(dict(path=str(repo),name=title,reason=reason,found=found,review=review,
                                worktree=worktree,guide=(repo/'AGENTS.md').is_file()))
        rows.append(dict(id=g['id'],name=g['name'],mode=g['mode'],setting=g['setting'],members=members,
                         reason=members[0]['reason'] if len(members)==1 else '',invalid=len(g['invalid']),changed=g.get('changed',False)))
    rows.sort(key=lambda r:(-len(r['members']),r['name']))
    return dict(projects=rows,warnings=sorted(warnings),roots=list(map(str,ROOTS)),extra=list(map(str,custom_roots())))

# Output inspection never reads the contents of an image or a business document.
ONE_TYPES={'.png':'图片','.jpg':'图片','.jpeg':'图片','.webp':'图片','.gif':'图片',
           '.xlsx':'表格','.xls':'表格','.csv':'表格','.docx':'文档','.doc':'文档',
           '.pdf':'文档','.txt':'文档','.pptx':'文档'}
KEEP_WORDS=re.compile(r'验收|证据|用户资料|原图|输入|素材|签章|签名|身份证|银行卡|保留|凭证|回执|合同|发票|签字|签收|盖章|定稿|终稿|正式版|交付|存档|归档|原件|原始|源文件|密钥|密码|备份|上传|附件|模板|审计|审批|配置|数据库|'
                      r'backup|archive|upload|attachment|settings|database|userdata|input|raw[-_]|source[-_]|export-final|\.sql|\.db|\.bak|\.key|\.pem|\.orig|receipt|evidence|approval|credential|private|secret|password|token|certificate|fixture|template|deliverable|signed|final|original|config|license|readme|changelog|requirements|manifest|\.env|\.lock',re.I)
BUSINESS=re.compile(r'核对|统计|对账|结算|明细|清单|通知|订单|消账|台账|客户|账单|工资|财务|报销|invoice|payroll|ledger|reconciliation|statement|balance',re.I)
PREVIEW=re.compile(r'(?:^|[-_ .])(?:preview|test-screenshot|debug-screenshot|temp-preview)(?:[-_ .][0-9-]{1,16})?$|(?:预览图?|临时截图|调试截图|测试截图)(?:[-_ ]?[0-9-]{1,16})?$',re.I)
ONCE_NAME=re.compile(r'^(?:一次性|临时预览|临时导出|one[-_]?off|temp[-_]preview)[-_ ]',re.I)

OUTPUT_RULES = {'output_image','daily_image','oneoff'}
# Only the image name can establish that it is a daily report, never a parent folder.
DAILY_IMAGE = re.compile(
    r'(?:日报|(?:^|[-_ .])daily[-_ ]report)(?:图|卡片)?'
    r'(?:[-_ ]?(?:20[0-9]{2}[-_.]?)?(?:0[1-9]|1[0-2])[-_.]?(?:0[1-9]|[12][0-9]|3[01]))?'
    r'(?:[-_ ]?(?:归还|速览|四卡合并|合并)?(?:预览图?|preview))?$',re.I)

def output_rule(rel,root=None):
    if root and root.name in ('outputs','output') and ONE_TYPES.get(rel.suffix.lower())=='图片':
        return 'output_image'
    if (ONE_TYPES.get(rel.suffix.lower())=='图片' and DAILY_IMAGE.search(rel.stem)
        and not BUSINESS.search(str(rel))):
        return 'daily_image'
    return 'oneoff'

def once_settings():
    cfg=read_settings('oneoff.json',{})
    if (not isinstance(cfg,dict) or type(cfg.get('enabled',False)) is not bool
        or not all(isinstance(cfg.get(k,{}),dict) for k in ('marks','links'))):
        raise ValueError('一次性文件设置异常，已暂停')
    ui=cfg.get('uiProjects',[])
    if not isinstance(ui,list) or not all(isinstance(v,str) and re.fullmatch('[0-9a-f]{64}',v) for v in ui):
        raise ValueError('无法核实界面预览图设置')
    for k in ('marks','links'):
        for key,v in cfg.get(k,{}).items():
            if not (re.fullmatch('[0-9a-f]{64}',key) and isinstance(v,str)
                    and (k=='marks' and v=='keep' or re.fullmatch('[0-9a-f]{64}',v))):
                raise ValueError('无法核实一次性文件标记，已暂停')
    return cfg

def workspace_has_git(base):
    return any((p/'.git').exists() or (p/'.git').is_symlink() for p in (base,*base.parents))

def output_roots(owners,cfg,warnings):
    # A sibling outputs directory must have a verified association with its project.
    known=set()
    for repo,g in owners.items():
        for rel in ('.tmp','outputs','output'):
            root=repo/rel
            if not regular_dir(root):continue
            known.add(root)
            problem='' if repo not in g['invalid'] and verified(repo,rel) else 'Git 未忽略、已跟踪或来源异常'
            yield root,repo,g,problem
    for top,pattern in ((HOME/'Documents/ChatGPT','*/outputs'),(HOME/'Documents/Codex','*/*/outputs'),
                        (HOME/'Documents/ChatGPT','*/output'),(HOME/'Documents/Codex','*/*/output')):
        if not regular_dir(top):continue
        for root in top.glob(pattern):
            if root in known or not regular_dir(root) or any(
                    s.startswith('.') or s.casefold() in EXCLUDE for s in root.relative_to(top).parts):continue
            base=root.parent
            if workspace_has_git(base):continue
            candidates={p:g for p,g in owners.items() if p.is_relative_to(base) and not p.is_relative_to(root)}
            allowed=cfg.get('links',{}).get(key_for(root))
            ids={g['id'] for g in candidates.values()}
            if not allowed and len(ids)==1:allowed=next(iter(ids))
            repo=next((p for p,g in candidates.items() if g['id']==allowed and p not in g['invalid']),None)
            yield root,repo,owners.get(repo),'' if repo else '未核实所属项目，仅展示'

def ui_preview(rel):
    # Only a generated variant in a task-ID folder can opt out of a name-only hold.
    if len(rel.parts)!=2 or rel.suffix.lower()!='.png':return False
    if not re.fullmatch(r'[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}',rel.parts[0],re.I):return False
    m=re.fullmatch(r'(.+?)_(图表验收_(?:20\d{2})?\d{4}|验收(?:全表)?|原图微调版)',rel.stem)
    if not m or re.search(r'正式|生产|上线|提交|报告|签批|留档|证明|凭据|original|logo|favicon|appicon|水印|图标|商标|标识',rel.stem,re.I):return False
    if m[2].startswith('验收') and not re.search('部门|统计|映射|归属|界面|图表',m[1]):return False
    return not KEEP_WORDS.search(m[1])

def oneoff_class(rel,tag,version,rule,ui_enabled=False):
    variant=rule=='output_image' and ui_preview(rel)
    if KEEP_WORDS.search(str(rel)) and not (variant and ui_enabled):return 'protected','验收、交付或受保护资料'
    if rule=='output_image':
        if re.search(r'logo|favicon|appicon|水印|图标|商标|标识',rel.stem,re.I) or any(part.lower() in ('assets','static','logo','logos','icon','icons','deployment','deploy','release','releases','dist','图标','标识','发布','生产','原图','产品图','attachments','source-images','resources','public','src','source','raw','originals','photos','images-source','inputs','attachments','deliverables','evidence','原始数据','资源','交付物') for part in rel.parts[:-1]):
            return 'protected','素材或源文件目录'
    if tag=='keep':return 'keep','已设为长期保留'
    if tag:
        if tag==version:return 'once','已手动标记为一次性'
        return 'review','标记后文件已变化，需重新核对'
    if rule=='output_image':
        return 'once',('已授权的界面预览图' if variant else '项目输出图片')+'，保留两个自然日，查看不延期'
    if BUSINESS.search(str(rel)):return 'review','可能是业务资料，需确认用途'
    if rule=='daily_image':return 'once','文件名匹配日报图片或日报预览图'
    if rel.parts[0] in ('one-off','一次性') or ONCE_NAME.search(rel.stem):
        return 'once','位于一次性目录或有明确的一次性前缀'
    if ONE_TYPES[rel.suffix.lower()]=='图片' and PREVIEW.search(rel.stem):
        return 'once','文件名明确标识预览图或临时截图'
    return 'review','仅凭名称不能确定是否为一次性'

# These formats exist only in the browser, never in the cleanup or tagging pipeline.
BROWSE_TYPES={'.md':'文档','.json':'数据'}
def output_files(owners,active,mounts,warnings,cfg,browse=False,focus=None):
    now=time.time()
    for root,repo,g,problem in output_roots(owners,cfg,warnings):
        if focus is not None and not any(root.is_relative_to(p) or p.is_relative_to(root) for p in focus):continue
        mode=g['mode'] if g else 'protect'
        if mode=='protect':problem=problem or '项目已全部保护'
        busy=project_block(root,active,mounts) or (project_block(repo,active,mounts) if repo else '')
        def fail(e):warnings.add('部分输出目录无法读取，已跳过')
        for d,sub,files in os.walk(root,onerror=fail):
            folder=Path(d)
            if '.git' in sub+files or not regular_dir(folder):
                sub.clear()
                continue
            sub[:]=[n for n in sub if (root.name!='.tmp' or len(folder.relative_to(root).parts)<5) and not n.startswith('.')
                    and n.casefold() not in EXCLUDE and not n.endswith(('.app','.bundle','.framework','.db','.photoslibrary'))
                    and not (folder/n).is_symlink()]
            for name in files:
                p=folder/name
                suffix=p.suffix.lower()
                view_only=browse and suffix in BROWSE_TYPES
                if name.startswith(('.','~$')) or (not view_only and suffix not in ONE_TYPES):continue
                if len(folder.relative_to(root).parts)>5 and ONE_TYPES.get(suffix)!='图片':continue
                if view_only and re.search(r'private|token|secret|credential|password|account|cookie|session|auth|config|settings|package(-lock)?[.]json|密钥|密码|账号',str(p.relative_to(root)),re.I):continue
                try:st=p.lstat()
                except OSError:continue
                if not stat.S_ISREG(st.st_mode) or st.st_nlink!=1 or st.st_uid!=os.getuid():continue
                rel=p.relative_to(root)
                pathkey=key_for(p)
                version=key_for(str(ident(st)[:-1])+(g['id'] if g else ''))
                tag=cfg.get('marks',{}).get(pathkey)
                rule=output_rule(rel,root)
                days=RULES[rule][2]
                ui_enabled=bool(g and g['id'] in cfg.get('uiProjects',[]))
                kind,why=('protected','仅供浏览，不参与清理') if view_only else oneoff_class(rel,tag,version,rule,ui_enabled)
                if problem:kind,why='protected',problem
                offline=bool(getattr(st,'st_flags',0)&0x40000000)
                if offline:kind,why='protected','未下载的云端文件'
                uid=key_for('once:'+pathkey+str(ident(st))+(g['id'] if g else '')+mode)
                last=last_change(st,rule)
                old=old_enough(st,now,days,rule)
                ready=kind=='once' and old and not busy and not problem
                row=dict(id=uid,project=g['name'] if g else root.parent.name,mode=mode,path=str(p),name=name,
                         type=BROWSE_TYPES[suffix] if view_only else ONE_TYPES[suffix],kind=kind,why=why,busy=busy,ready=ready,marked=bool(tag),
                         rule=rule,days=days,old=old,age=max(0,int((now-last)//DAY)),size=st.st_blocks*512,
                         automatic=ready and mode=='auto' and cfg.get('enabled',False))
                if browse:
                    if rule=='output_image':
                        row.update(uiOption=not problem and not offline and ui_preview(rel),
                                   expires=image_due(st).isoformat() if kind=='once' else '')
                    block=(why if kind in ('protected','keep') else busy or
                           ('标记失效，请先重新核对' if tag and kind=='review' else '') or
                           ('临时目录只支持明确的一次性文件' if root.name=='.tmp' and kind!='once' else '') or
                           ('受保护的资料目录' if any(part.lower() in ('uploads','assets','source','src','originals','evidence','deployment','deliverables','raw','inputs','用户上传','交付','素材') for part in rel.parts[:-1]) else '') or
                           ('配置或敏感文件' if re.search(r'config|password|secret|token|credential|密钥|密码|账号',str(rel),re.I) else ''))
                    row.update(created=dt.datetime.fromtimestamp(st.st_birthtime).isoformat(timespec='seconds') if hasattr(st,'st_birthtime') else '',
                               modified=dt.datetime.fromtimestamp(st.st_mtime).isoformat(timespec='seconds'),
                               manualBlock=block,manualID=key_for(pathkey+version+mode),
                               projectID=g['id'] if g else key_for('workspace:'+str(root.parent)),
                               root=str(root),offline=offline,bytes=st.st_size,birth=int(getattr(st,"st_birthtime",0)),
                               fingerprint=':'.join(map(str,ident(st)[:-1])))
                yield row,p,st,repo,root,version

def output_report():
    cfg=once_settings()
    warnings=set()
    owners=catalog(warnings,modes())[1]
    roots=[str(x[0]) for x in output_roots(owners,cfg,warnings)]
    rows=[a[0] for a in output_files(owners,opened(),bind_paths(),warnings,cfg,browse=True)]
    rows.sort(key=lambda r:(not r['ready'],r['kind']!='once',r['kind']!='review',-r['age'],r['path']))
    enabled=set(cfg.get('uiProjects',[]))
    options={g['id']:g['name'] for g in owners.values() if g['id'] in enabled}
    options.update({r['projectID']:r['project'] for r in rows if r.get('uiOption')})
    today=dt.date.today()
    monday=today-dt.timedelta(days=today.weekday())
    return dict(roots=roots,previousWeek=[(monday-dt.timedelta(days=7)).isoformat(),monday.isoformat()],
                items=rows,enabled=cfg.get('enabled',False),warnings=sorted(warnings),at=stamp(),
                uiProjects=[dict(id=k,name=v,enabled=k in enabled) for k,v in options.items()])

def verify_output(token):
    if not re.fullmatch('[a-f0-9]{64}',token):raise ValueError('无效的文件编号')
    for row in output_report()['items']:
        if row['manualID']!=token:continue
        if row['manualBlock']:raise ValueError('已保留。'+row['manualBlock'])
        if not os.access(Path(row['path']).parent,os.W_OK):raise ValueError('没有移动这个文件的权限')
        return row
    raise ValueError('文件已变更、移动或授权范围变化，请重新查询')

def output_preference(uid,choice):
    fd=locked()
    try:
        cfg=once_settings()
        if uid=='schedule' and choice in ('on','off'):
            cfg['enabled']=choice=='on'
        elif choice in ('ui-on','ui-off'):
            enabled=set(cfg.get('uiProjects',[]))
            if choice=='ui-on':
                if not any(p['id']==uid for p in output_report()['uiProjects']):
                    raise ValueError('未识别到本项目的临时界面图')
                enabled.add(uid)
            else:enabled.discard(uid)
            cfg['uiProjects']=sorted(enabled)
        elif choice in ('keep','once','reset'):
            warnings=set()
            owners=catalog(warnings,modes())[1]
            match=next((item for item in output_files(owners,opened(),bind_paths(),warnings,cfg)
                        if item[0]['id']==uid),None)
            if not match or match[0]['kind']=='protected':raise ValueError('文件已变化或受保护，请刷新后核对')
            key=key_for(match[1])
            marks=cfg.setdefault('marks',{})
            if choice=='reset':marks.pop(key,None)
            else:marks[key]='keep' if choice=='keep' else match[5]
        else:raise ValueError('未识别的文件设置')
        write_settings('oneoff.json',cfg)
        return dict(ok=True)
    finally:os.close(fd)

def output_entries(owners,active,mounts,warnings,auto,focus=None):
    cfg=once_settings()
    if auto and not cfg.get('enabled',False):return {}
    return {row['id']:(row['rule'],root,repo,[(p,st)]) for row,p,st,repo,root,_ in
            output_files(owners,active,mounts,warnings,cfg,focus=focus) if row['automatic' if auto else 'ready'] and (focus is None or any(p.is_relative_to(f) for f in focus))}

def scopes(auto,warnings,owners,mounts):
    yield 'go',LIB/'Caches/go-build',None
    yield 'python',LIB/'Caches/com.apple.python',None
    yield 'pnpm',LIB/'Caches/pnpm',None
    yield 'chrome_download',chrome_downloads(),None
    yield 'jarvis',jarvis_downloads(),None
    yield 'updaterlog',chrome_downloads().parent,None
    for name in ('com.openai.codex','Claude'):
        yield 'devlog',LIB/'Logs'/name,None
        if not auto:yield 'log',LIB/'Logs'/name,None
    if not auto:yield 'swift',LIB/'Developer/Xcode/DerivedData/ModuleCache.noindex',None
    chrome=LIB/'Caches/Google/Chrome'
    profiles=[chrome/'Default',LIB/'Caches/Codex/Default',LIB/'Caches/Codex/Default/Partitions/codex-browser-app',
              LIB/'Application Support/Claude']
    if regular_dir(chrome):profiles.extend(p for p in chrome.glob('Profile *') if re.fullmatch(r'Profile [0-9]+',p.name))
    for profile in profiles:
        for suffix in ('Cache/Cache_Data','Code Cache/js','Code Cache/wasm','Cache.noindex/Cache_Data'):
            yield 'web',profile/suffix,None
    if mounts is None:
        warnings.add('无法核实本机容器挂载，已跳过项目文件')
        return
    for repo,g in owners.items():
        if repo in g['invalid']:continue
        mode=g['mode']
        if mode=='protect' or (auto and mode!='auto'):continue
        for k,rel,days,desc in project_dirs(repo):
            if auto and days is None:continue
            if verified(repo,rel):yield k,repo/rel,repo
def format_ok(k,rel):
    name=rel.name
    if name.startswith('.') or any(part.casefold() in EXCLUDE for part in rel.parts):return False
    if k=='pnpm':return bool(re.fullmatch(r'v[0-9]+/(?:metadata|metadata-full)/registry[.]npmjs[.]org/(?:@[a-zA-Z0-9._-]+/)?[a-zA-Z0-9_@-][a-zA-Z0-9._-]*[.]jsonl',str(rel)))
    if k=='devlog':return (str(rel) in ('main.log','swift.log','ssh.log','cowork_vm_node.log','claude.ai-web.log','remote-control.log')
                           or bool(re.fullmatch(r'20[0-9]{2}/[01][0-9]/[0-3][0-9]/codex-desktop-[a-zA-Z0-9._-]+[.]log',str(rel))))
    if k=='updaterlog':return str(rel) in ('updater.log.old','updater_history.jsonl.old')
    if k=='chrome_download':return len(rel.parts)==1 and bool(re.fullmatch('[0-9a-f]{64}',name))
    if k=='jarvis':return name.endswith(('.zip','.dmg'))
    if k=='go':return bool(re.fullmatch(r'[a-f0-9]{2}/[a-f0-9]{64}-[ad]',str(rel))) and rel.parts[0]==name[:2]
    if k=='python':return bool(re.fullmatch(r'.+[.]cpython-[0-9]+(?:[.]opt-[0-9]+)?[.]pyc',name))
    if k=='swift':return name.endswith(('.pcm','.swiftmodule'))
    if k=='temp':
        if len(rel.parts)!=1:return False
        return bool(re.fullmatch(r'(?:debug|build|test|trace|compile|preview|lint)(?:[-_][0-9]{1,14})?[.](?:log|tmp|pyc|pcm|tsbuildinfo)',name))
    if k=='testcache':return project_auto(k,rel)
    if k=='release':return len(rel.parts)==2 and bool(re.fullmatch(r'[0-9]{1,3}[.]log',name))
    if k=='web':return len(rel.parts)==1 and bool(re.fullmatch(r'[a-f0-9]{16}_[0-9s]',name))
    if k=='log':return name.endswith('.log')
    return False
def ident(st):
    return (st.st_dev,st.st_ino,st.st_size,st.st_mtime_ns,st.st_ctime_ns,st.st_atime_ns)
def last_change(st,k):
    if k=='output_image':return max(st.st_mtime,st.st_ctime,getattr(st,'st_birthtime',0))
    return max(st.st_mtime,st.st_atime,st.st_ctime)
def image_due(st):
    return dt.datetime.fromtimestamp(last_change(st,'output_image')).date()+dt.timedelta(days=RULES['output_image'][2])
def old_enough(st,now,days,k=None):
    if k=='output_image':return dt.datetime.fromtimestamp(now).date()>=image_due(st)
    # Zero denotes the preceding local calendar day, including across DST changes.
    cutoff=now-days*DAY if days else dt.datetime.fromtimestamp(now).replace(hour=0,minute=0,second=0,microsecond=0).timestamp()
    return last_change(st,k)<cutoff
def eligible(st,k,now):
    return (stat.S_ISREG(st.st_mode) and st.st_nlink==1 and st.st_uid==os.getuid()
            and old_enough(st,now,RULES[k][2],k))
def scan(auto=False,notes=None,focus=None):
    warnings=set()
    seen=set()
    entries={}
    now=time.time()
    blocked=busy_rules()
    active=opened()
    project_scope=focus is None or any(x.is_relative_to(p) or p.is_relative_to(x) for x in focus for p in ROOTS+custom_roots())
    mounts=bind_paths() if project_scope else set()
    owners=catalog(warnings,modes())[1] if project_scope else {}
    if auto and notes is not None:notes.extend(maintenance_notes(owners))
    if project_scope:entries.update(output_entries(owners,active,mounts,warnings,auto,focus))
    for k,root,repo in scopes(auto,warnings,owners,mounts):
        if focus is not None and not any(root.is_relative_to(p) for p in focus):continue
        if not regular_dir(root):continue
        if k=='web' and browser_active(root,blocked):
            warnings.add('浏览器或应用运行中，已跳过对应页面缓存')
            continue
        if k in blocked:
            warnings.add(RULES[k][0]+'正在使用，已跳过')
            continue
        if k not in ('log','devlog','updaterlog') and any(v==str(root) or v.startswith(str(root)+'/') for v in active):
            warnings.add(RULES[k][0]+'有文件正在使用，已跳过该目录')
            continue
        if repo and project_block(repo,active,mounts):continue
        matches=[]
        def fail(e):warnings.add('部分缓存无法读取，已跳过')
        for d,sub,files in os.walk(root,onerror=fail):
            folder=Path(d)
            if k in ('updaterlog','chrome_download'):sub.clear()
            if '.git' in sub+files:
                sub.clear()
                continue
            sub[:]=[n for n in sub if not n.startswith('.') and n.casefold() not in EXCLUDE and not n.startswith('.env') and
                    not n.endswith(('.app','.bundle','.framework','.db')) and not (folder/n).is_symlink()]
            for name in files:
                p=folder/name
                if p in seen or str(p) in active or not format_ok(k,p.relative_to(root)):continue
                try:st=p.lstat()
                except OSError:continue
                if not eligible(st,k,now) or not extra_checks(k,p):continue
                if k=='devlog' and (root.name=='Claude')!=(p.parent==root):continue
                if repo and auto and (k not in AUTO_DAYS or not project_auto(k,p.relative_to(root)) or not old_enough(st,now,AUTO_DAYS[k])):continue
                seen.add(p)
                matches.append((p,st))
        if not matches:continue
        matches.sort(key=lambda a:str(a[0]))
        h=hashlib.sha256()
        for p,st in matches:h.update(os.fsencode(p)+str(ident(st)).encode())
        entries[h.hexdigest()]=(k,root,repo,matches)
    return entries,sorted(warnings)
def preview(auto=False,focus=None):
    notes=[]
    entries,warnings=scan(auto,notes,focus)
    result=[]
    for uid,(k,root,repo,files) in entries.items():
        name,desc,days,global_auto=RULES[k]
        if k in OUTPUT_RULES:name+=' · '+files[0][0].name
        elif repo and auto:days=AUTO_DAYS[k]
        result.append(dict(id=uid,key=k,name=name,desc=desc,days=days,auto=global_auto or auto,project=str(repo) if repo else None,root=str(root),count=len(files),
           size=sum(s.st_blocks*512 for p,s in files),files=[[str(p.relative_to(root)),s.st_blocks*512] for p,s in files]))
    return dict(groups=sorted(result,key=lambda g:-g['size']),warnings=warnings,notes=notes,disk=disk(),at=stamp())
def unlink_checked(p,expected,k,now):
    # Walk by directory descriptors so a replaced ancestor cannot redirect a removal.
    flags=os.O_RDONLY|os.O_NOFOLLOW|os.O_DIRECTORY
    parts=p.relative_to(HOME).parts
    fd=os.open(HOME,flags)
    try:
        for part in parts[:-1]:
            if part in ('..','.',''):return False
            child=os.open(part,flags,dir_fd=fd)
            os.close(fd)
            fd=child
        st=os.stat(parts[-1],dir_fd=fd,follow_symlinks=False)
        if not extra_checks(k,p) or ident(st)!=ident(expected) or not eligible(st,k,now):return False
        os.unlink(parts[-1],dir_fd=fd)
        return True
    finally:os.close(fd)
def cleanup(ids=None,auto=False):
    lock=locked()
    try:
        if auto and not morning_schedule():return dict(status='已关闭')
        if (DATA/'history.writing').exists():raise ValueError('上次记录未写完，已暂停清理')
        notes=[]
        entries,warnings=scan(auto,notes)
        warnings=set(warnings)
        wanted=set(entries) if auto else set(ids or [])
        if not auto and (not wanted or not wanted.issubset(entries)):
            raise ValueError('清单已改变或有文件正在使用，请重新扫描后选择。')
        active=opened() if wanted else set()
        busy=busy_rules()
        mounts=bind_paths() if any(entries[x][2] for x in wanted) else set()
        owners=catalog(warnings,modes())[1] if any(entries[x][2] for x in wanted) else {}
        fresh=output_entries(owners,active,mounts,warnings,auto) if any(entries[x][0] in OUTPUT_RULES for x in wanted) else {}
        before=disk()
        count=skipped=0
        summary=[]
        planned=sum(s.st_blocks*512 for uid in wanted for p,s in entries[uid][3])
        processed=0
        skips=[]
        def skip(path,reason,n=1):
            if len(skips)<40:skips.append(dict(path=str(path),reason=reason,count=n))
        for uid in sorted(wanted):
            k,root,repo,files=entries[uid]
            if auto and not repo and k not in AUTO:continue
            if k in OUTPUT_RULES:
                if uid not in fresh or fresh[uid][:3]!=(k,root,repo):
                    skip(files[0][0],'输出状态、占用或授权已变化',len(files))
                    skipped+=len(files)
                    continue
            elif repo:
                g=owners.get(repo)
                mode=g['mode'] if g and repo not in g['invalid'] else 'protect'
                if (mode=='protect' or (auto and mode!='auto') or project_block(repo,active,mounts)
                    or not verified(repo,str(root.relative_to(repo)))):
                    skip(root,'项目保护、占用或 Git 复核未通过',len(files))
                    skipped+=len(files)
                    continue
            focus=str(repo or root)
            if k in busy or (k=='web' and browser_active(root,busy)) or (k not in ('log','devlog','updaterlog') and any(n==focus or n.startswith(focus+'/') for n in active)):
                skip(root,'目录或对应程序正在使用',len(files))
                skipped+=len(files)
                continue
            n=0
            for p,s in files:
                try:
                    if repo and not nested_safe(p,root):
                        skip(p,'检测到嵌套仓库或路径异常');continue
                    if repo and auto and k not in OUTPUT_RULES and (k not in AUTO_DAYS or not project_auto(k,p.relative_to(root)) or not old_enough(s,time.time(),AUTO_DAYS[k])):
                        skip(p,'不符合自动规则');continue
                    if str(p) in active:skip(p,'文件正在使用')
                    elif unlink_checked(p,s,k,time.time()):
                        n+=1
                        processed+=s.st_blocks*512
                    else:skip(p,'文件身份、保留期或安装状态复核未通过')
                except OSError as err:skip(p,'文件访问失败，错误码 '+str(err.errno))
            summary.append([RULES[k][0],str(files[0][0] if k in OUTPUT_RULES else root),n])
            count+=n
            skipped+=len(files)-n
        if count:time.sleep(1)
        after=disk()
        row=dict(at=stamp(),auto=auto,count=count,skipped=skipped,details=summary,before=before['free'],
                 after=after['free'],delta=after['free']-before['free'] if count and before['method']==after['method'] else None,
                 warnings=sorted(warnings),notes=notes,planned=planned,processed=processed,
                 skipDetails=skips,methods=[before['method'],after['method']])
        try:record(row)
        except (OSError,ValueError):
            row['recordError']='本次结果未写入清理记录，请保留当前回执。'
        return row
    finally:os.close(lock)
def agent_owned():
    if not AGENT.is_file() or AGENT.is_symlink() or AGENT.stat().st_nlink!=1 or AGENT.stat().st_uid!=os.getuid():return False
    pl=plistlib.loads(AGENT.read_bytes())
    return pl.get('Label')==LABEL and pl.get('ProgramArguments')==[str(BINARY),'--daily']
def morning_schedule():
    return agent_owned() and plistlib.loads(AGENT.read_bytes()).get('StartCalendarInterval')==MORNING
def scheduled():
    return morning_schedule() and cmd(['/bin/launchctl','print',DOMAIN+'/'+LABEL]).returncode==0
def toggle(enable):
    fd=locked()
    try:
        if AGENT.is_symlink() or (AGENT.exists() and not agent_owned()):raise ValueError('同名计划已存在，未改动')
        loaded=cmd(['/bin/launchctl','print',DOMAIN+'/'+LABEL]).returncode==0
        if loaded and not agent_owned():raise ValueError('发现未知的同名任务')
        if enable:
            if not BINARY.is_file() or BINARY.resolve()!=BINARY:raise ValueError('请先将空间管家安装到个人应用程序文件夹')
            AGENT.parent.mkdir(mode=0o700,exist_ok=True)
            if not regular_dir(AGENT.parent):raise ValueError('无法验证计划任务目录')
            if AGENT.exists() and not morning_schedule():
                if loaded and cmd(['/bin/launchctl','bootout',DOMAIN+'/'+LABEL]).returncode:
                    raise ValueError('无法更新旧清理计划')
                loaded=False
                pl=plistlib.loads(AGENT.read_bytes())
                pl['StartCalendarInterval']=MORNING
                with AGENT.open('wb') as f:plistlib.dump(pl,f)
            if not AGENT.exists():
                with AGENT.open('xb') as f:
                    plistlib.dump(dict(Label=LABEL,ProgramArguments=[str(BINARY),'--daily'],
                      StartCalendarInterval=MORNING,ProcessType='Background',LowPriorityIO=True),f)
            if not loaded and cmd(['/bin/launchctl','bootstrap',DOMAIN,AGENT]).returncode:
                raise ValueError('无法启动每日任务，请检查系统设置中的登录项与扩展')
        else:
            if loaded and cmd(['/bin/launchctl','bootout',DOMAIN+'/'+LABEL]).returncode:
                raise ValueError('无法关闭每日任务')
            if agent_owned():AGENT.unlink()
        return dict(enabled=scheduled())
    finally:os.close(fd)
def project_sizes(groups,totals):
    # Exclude the nearest nested checkout from its parent to avoid counting it twice.
    owners={p:g for g in groups.values() for p in g['paths']}
    nested={p:[] for p in owners}
    for p in owners:
        parent=next((q for q in p.parents if q in owners),None)
        if parent:nested[parent].append(p)
    rows=[]
    for g in groups.values():
        size=0
        partial=False
        for p in g['paths']:
            raw=totals.get(p)
            if raw is None or any(q not in totals for q in nested[p]):
                partial=True
                continue
            own=raw-sum(totals[q] for q in nested[p])
            if own<0:partial=True
            size+=max(0,own)
        paths=[str(p) for p in g['paths']]
        rows.append(dict(name=g['name'],path=paths[0],paths=paths,id=g['id'],size=size,partial=partial,
                         kind='开发项目 · '+str(len(paths))+' 个目录'))
    return rows

def measure(p):
    if not regular_dir(p):return None
    try:
        r=cmd(['/usr/bin/du','-skx',p],30)
        if not r.returncode and r.stdout:return int(r.stdout.split()[0])*1024
    except (OSError,ValueError,sp.TimeoutExpired):pass
    return None

def usage():
    groups,owners=catalog(set(),modes())
    totals={}
    for p in owners:
        size=measure(p)
        if size is not None:totals[p]=size
    rows=project_sizes(groups,totals)
    targets=[(HOME/'.colima','Colima 虚拟机','保护 · 包含数据库卷'),
             (HOME/'.codex/sessions','Codex 会话','保护 · 会话记录'),(HOME/'go/pkg/mod','Go 模块','只读 · 依赖库')]
    targets.extend((p,p.name,'保护 · 数据库恢复备份') for p in HOME.glob('colima-backup-*'))
    for p,title,kind in targets:
        size=measure(p)
        if size is not None:rows.append(dict(name=title,path=str(p),size=size,kind=kind,partial=False))
    # Retain visibility of task artifacts outside Git without counting checkout sizes again.
    for top in ROOTS:
        if not regular_dir(top):continue
        try:
            for p in top.iterdir():
                if p in owners or top in owners or p.name.startswith('.') or not regular_dir(p):continue
                inside=[q for q in owners if p in q.parents and not any(a in owners for a in q.parents if a!=p and p in a.parents)]
                if top==ROOTS[0] and not inside and not any((p/m).exists() for m in ('package.json','go.mod','AGENTS.md','prototype','output','pyproject.toml')):continue
                if top==HOME/'.codex/worktrees' and inside:continue
                size=measure(p)
                if size is None or any(q not in totals for q in inside):continue
                size-=sum(totals[q] for q in inside)
                if size>0:rows.append(dict(name=p.name+' · 仓库外文件',path=str(p),size=size,kind='只读 · 其他文件',partial=False))
        except OSError:pass
    # Keep only the last successful directory measurements.
    path=DATA/'sizes.json'
    tmp=DATA/'sizes.writing'
    try:
        fd=locked()
        try:
            prior=json.loads(path.read_text()) if path.is_file() and not path.is_symlink() else {}
            snapshot={}
            for row in rows:
                key=row.get('id',row['path'])
                if not row['partial']:
                    if key in prior:row['change']=row['size']-prior[key]
                    snapshot[key]=row['size']
            with tmp.open('x') as f:json.dump(snapshot,f)
            os.replace(tmp,path)
        finally:os.close(fd)
    except (OSError,ValueError):pass
    return dict(rows=sorted(rows,key=lambda a:-a['size']))
def finish_intro():
    # This marks an introduction as seen. It never authorizes cleanup or creates a schedule.
    fd=locked()
    try:
        path=DATA/'intro-v1'
        if path.is_symlink():raise ValueError('无法保存引导状态')
        if not path.exists():
            with path.open('x') as f:f.write('seen')
        return dict(first=False)
    finally:os.close(fd)
def status():
    previous=history()
    enabled=scheduled()
    first=not previous and not enabled and not (DATA/'intro-v1').exists()
    return dict(disk=disk(),history=previous,enabled=enabled,legacy=agent_owned() and not morning_schedule(),first=first,rules=[(k,)+v for k,v in RULES.items()])
def main():
    op=sys.argv[1]
    if op in ('investigate','investigateScan','agent'):
        sys.path.insert(0,str(Path(__file__).resolve().parent))
        import investigate
        arg=json.loads(sys.argv[2])
        if op=='agent':
            import agent
            return agent.run(sys.modules[__name__],arg)
        if op=='investigateScan':return investigate.scoped(sys.modules[__name__],arg)
        if not isinstance(arg,list) or len(arg)!=1:raise ValueError('无效调查范围')
        return investigate.investigate(sys.modules[__name__],arg[0])
    if op in ('reports','reportsOn','reportsOff','reportTick'):
        # The app runs with python -I, which omits the script directory.
        sys.path.insert(0,str(Path(__file__).resolve().parent))
        import reports
        return reports.run(sys.modules[__name__],op)
    if op=='recordTrash':return record_trash(json.loads(sys.argv[2]))
    if op=='verifyOutput':return verify_output(sys.argv[2])
    if op=='status':return status()
    if op=='finishIntro':return finish_intro()
    if op=='handbook':return dict(text=Path(__file__).with_name('HANDBOOK.md').read_text(encoding='utf-8'))
    if op=='scan':return preview()
    if op=='plan':return preview(True)
    if op=='projects':return project_report()
    if op=='outputs':return output_report()
    if op=='outputPref':
        args=json.loads(sys.argv[2])
        if not isinstance(args,list) or len(args)!=2 or not all(isinstance(v,str) for v in args):raise ValueError('无效设置')
        return output_preference(*args)
    if op in ('addRoot','dropRoot'):return change_root(sys.argv[2],op=='addRoot')
    if op=='policy':
        args=json.loads(sys.argv[2])
        if not isinstance(args,list) or len(args)!=2 or not all(isinstance(v,str) for v in args):raise ValueError('无效设置')
        return set_mode(*args)
    if op=='usage':return usage()
    if op=='monitor':
        sys.path.insert(0,str(Path(__file__).resolve().parent))
        import monitor
        return monitor.tick(sys.modules[__name__])
    if op=='disk':return disk()
    if op=='clean':
        ids=json.loads(sys.argv[2])
        if not isinstance(ids,list) or any(not isinstance(x,str) or not re.fullmatch('[a-f0-9]{64}',x) for x in ids):raise ValueError('无效清单')
        return cleanup(ids)
    if op=='daily':return cleanup(auto=True)
    if op in ('enable','disable'):return toggle(op=='enable')
    raise ValueError('未知操作')
if __name__=='__main__':
    try:print(json.dumps(main(),ensure_ascii=False))
    except Exception as e:
        print(json.dumps(dict(error=str(e)[:240]),ensure_ascii=False))
        sys.exit(1)
