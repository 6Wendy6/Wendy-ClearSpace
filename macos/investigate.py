"""Read-only space investigation. Never schedules a task or runs a cleanup."""
import datetime as dt
import os
from pathlib import Path
from collections import defaultdict

import reports

FMT='%Y-%m-%d %H:%M:%S'
parse=dt.datetime.fromisoformat
DAY=dt.timedelta(days=1)
def stamp(t):
    return t.strftime(FMT)

def window(period,now):
    if period in ('today','yesterday'):
        return dt.datetime.combine(now.date()-(DAY if period=='yesterday' else dt.timedelta()),dt.time())
    if isinstance(period,str) and period.startswith('weekday-') and period[-1] in '0123456':
        return dt.datetime.combine(now.date(),dt.time())-DAY*((now.weekday()-int(period[-1]))%7)
    if period=='week':
        return dt.datetime.combine(now.date()-dt.timedelta(days=now.weekday()),dt.time())
    if period=='seven':
        return dt.datetime.fromtimestamp(now.timestamp()-7*86400)
    raise ValueError('请指定这周或最近七天')

def slices(begin,end):
    while begin<end:
        stop=min(end,dt.datetime.combine(begin.date()+DAY,dt.time()))
        yield begin,stop
        begin=stop

def valid(point,live):
    return (point.get('method')==live['method'] and point.get('total',live['total'])==live['total']
            and type(point.get('free')) is int and 0<=point['free']<=live['total'])

def read_day(start,stop,end,points,daily,live):
    # A midnight sample belongs to both adjacent endpoints, never to two intervals.
    key=start.date().isoformat()
    midnight=stop.time()==dt.time()
    limit=min(parse(live["at"]),stop+dt.timedelta(seconds=59)) if midnight else stop
    day=dict(day=key,start=stamp(start),stop=stamp(stop),notes=[],period=[],rows=[],trace=[])
    samples={}
    dirs={}
    bad=set()
    def take(p,source):
        t=parse(p['at'])
        if not start<=t<=limit:return
        if not valid(p,live):
            bad.add(source);return
        samples[t]=(p['free'],source)
        if 'sizes' in p:dirs[t]=p
    if daily:
        if daily.get('legacy'):
            day['notes'].append('旧清理读数没有可核实的整盘口径，未计入')
        else:
            for p in daily.get('graph',[]):
                take(dict(p,method=daily['method'],total=daily.get('total',live['total'])),'日报')
    for p in points:take(p,'原始采样')
    if stop==end and parse(live['at'])==end:take(live,'本次整盘读数')
    if bad:day['notes'].append('已排除口径或容量不同的读数')
    if len(samples)<2 or min(samples)>=stop:
        day['notes'].append('缺少两次可比的整盘读数')
        return day
    times=sorted(samples)
    a,b=times[0],times[-1]
    day.update(first=stamp(a),last=stamp(b),before=samples[a][0],after=samples[b][0],
               loss=samples[a][0]-samples[b][0],sources=list(dict.fromkeys(x[1] for x in samples.values())),
               covered=(a-start).total_seconds()<60 and abs((b-stop).total_seconds())<60)
    if not day['covered']:day['notes'].append('仅统计有读数的时段')
    breaks=[(l,r) for l,r in zip(times,times[1:]) if (r-l).total_seconds()>7200]
    if breaks:
        day['notes'].append('有超过 2 小时的记录间隔，无法还原期间波动')
    peak=max(zip(times,times[1:]),key=lambda pair:samples[pair[0]][0]-samples[pair[1]][0])
    day.update(peak=[stamp(t) for t in peak],peakLoss=samples[peak[0]][0]-samples[peak[1]][0])
    # Choose one directory comparison only. Never add the archive to its source samples.
    period=daily.get('period',[]) if daily and not daily.get('legacy') and daily.get('method')==live['method'] and daily.get('total',live['total'])==live['total'] else []
    archive=False
    if len(period)==2:
        p,q=map(parse,period)
        archive=a<=p<q<=b and p in samples and q in samples
    raw=sorted(dirs)
    if len(raw)>=2 and (not archive or raw[-1]-raw[0]>=q-p):
        p,q=raw[0],raw[-1]
        left,right=dirs[p],dirs[q]
        changes=reports.differences(left,right)
        rows=[reports.describe(k,v) for k,v in changes.items()]
        issues=set(left['issues']+right['issues']) | (set(left['roots'])^set(right['roots']))
        source='目录采样'
    elif archive:
        rows=daily['up']+daily['down']
        issues=set(daily['issues'])
        source='日报目录明细'
        if daily.get('netCount',len(rows))!=len(rows):day['notes'].append('日报仅列出部分目录')
    else:
        day['notes'].append('缺少同一时段的目录基线')
        return day
    if issues:day['notes'].append('有 %d 处权限或目录范围缺口'%len(issues))
    # Inventory buckets are exclusive. Older/foreign summaries without that guarantee
    # are conservatively treated as inclusive when parent and child coexist.
    unique={}
    for row in rows:
        path=row['path']
        if any(path==x or path.startswith(x+'/') for x in issues):continue
        if path in unique:
            day['notes'].append('同路径明细有重复，跳过重复项')
            continue
        unique[path]=row
    exclusive=source=='目录采样' or daily.get('exclusive',False)
    if not exclusive:
        for path in list(unique):
            if any(str(x) in unique for x in Path(path).parents):
                unique.pop(path)
                day['notes'].append('上级目录已统计，未再累加子目录')
    day.update(period=[stamp(p),stamp(q)],source=source,aligned=p==a and q==b,
               rows=list(unique.values()),dirLoss=samples[p][0]-samples[q][0])
    if not day['aligned']:day['notes'].append('目录与整盘时段不同，不相减')
    day['notes']=list(dict.fromkeys(day['notes']))
    return day

def details(path,day,points,history):
    """Look up the chosen path only, in past measurements and actual clean records."""
    start,stop=day['period']
    hits=[]
    for p in points:
        if not start<=p['at']<=stop or 'sizes' not in p:continue
        if any(path==x or path.startswith(x+'/') for x in p['issues']):continue
        sizes=[n for k,n in p['sizes'].items() if k.split('|',1)[1]==path]
        if sizes:hits.append([p['at'],sum(sizes)])
    events=[]
    for h in history:
        if h.get('action')=='trash' or not start<=h['at']<stop:continue
        for name,base,n in h.get('details',[]):
            if not n:continue
            if base==path or base.startswith(path+'/'):
                events.append([h['at'],name,n])
    return hits,events[:8]

def probe(e,path):
    # Only investigate historically identified, authorized cache/download locations.
    # No recursion, file reads, linked targets or user-supplied filesystem paths.
    p=local(e,path)
    if not p:return ''
    if not any(p.is_relative_to(root) for root in (e.HOME/'Downloads',e.LIB/'Caches',e.HOME/'.cache',e.HOME/'.npm')):
        return ''
    try:
        if p.resolve()!=p or not p.exists():return '当前路径已不存在或不可核对'
        if p.is_file():return '当前仍有此下载包，无法据此推算历史增量'
        if not e.regular_dir(p):return ''
        entries=[]
        with os.scandir(p) as listing:
            for i,item in enumerate(listing):
                if i>=120:return '当前目录项目较多，已停止查看'
                if item.is_symlink() or item.name.startswith('.'):continue
                if item.is_dir(follow_symlinks=False):entries.append(item.name)
        return '当前子目录示例：'+'、'.join(sorted(entries)[:3]) if entries else ''
    except (OSError,RuntimeError):return '当前目录不可读取'

def local(e,path):
    if not isinstance(path,str) or not path.startswith('~/') or '..' in path.split('/') or '\0' in path:return None
    p=e.HOME/path[2:]
    return p if p.is_relative_to(e.HOME) and p!=e.HOME else None

def investigate(e,period,live=None,state=None):
    live=live or e.disk()
    end=parse(live['at'])
    start=window(period,end)
    state=e.read_settings(reports.STORE,{}) if state is None else state
    if period=='yesterday' or period.startswith('weekday-'):
        end=min(end,start+DAY)
    archived={r['day']:r for r in state.get('reports',[])}
    points=state.get('points',[])
    days=[read_day(a,b,end,points,archived.get(a.date().isoformat()),live) for a,b in slices(start,end)]
    measured=[d for d in days if 'loss' in d]
    complete=bool(measured) and all(d.get('covered') for d in days)
    # Do not bridge missing dates or silently change the disk capacity.
    loss=sum(d['loss'] for d in measured) if measured else None
    if any(a['last']!=b['first'] for a,b in zip(measured,measured[1:])):complete=False
    grouped=defaultdict(list)
    for d in measured:
        for row in d['rows']:
            grouped[row['path']].append(dict(day=d['day'],amount=row['change'],title=row['title'],
                                            purpose=row['purpose'],why=row['why'],source=d['source'],period=d['period']))
    objects=[]
    for path,events in grouped.items():
        objects.append(dict(path=path,title=events[0]['title'],purpose=events[0]['purpose'],why=events[0]['why'],
                            amount=sum(x['amount'] for x in events),events=events))
    objects.sort(key=lambda x:(-x['amount'],x['path']))
    up=[x for x in objects if x['amount']>0]
    down=[x for x in reversed(objects) if x['amount']<0]
    growth=sum(x['amount'] for x in up)
    shrink=-sum(x['amount'] for x in down)
    aligned=bool(measured) and all(d.get('aligned') for d in measured)
    gap=loss-growth+shrink if aligned else None
    # Prioritize the largest net contributor, then the steepest day and alternatives
    # until evidence covers the loss or three targeted lookups have been exhausted.
    checks=[]
    if up:
        history=e.history()
        index={d['day']:d for d in measured}
        steepest=max(measured,key=lambda d:d['loss'])
        priority=sorted(up[1:],key=lambda x:-sum(v['amount'] for v in x['events'] if v['day']==steepest['day']))
        covered=0
        for x in [up[0]]+priority[:2]:
            event=max(x['events'],key=lambda v:v['amount'])
            day=index[event['day']]
            hits,events=details(x['path'],day,[p for p in points if valid(p,live)],history)
            clue=probe(e,x['path']) if len(hits)<2 else ''
            checks.append(dict(path=x['path'],day=day['day'],hits=hits,events=events,clue=clue))
            covered+=x['amount']
            if len(hits)>=2 and covered>=max(loss,0)+shrink and aligned:break
    for d in days:
        rows=d.pop('rows')
        d['main']=sorted(rows,key=lambda x:-abs(x['change']))[:6]
        d['gains']=sum(x['change'] for x in rows if x['change']>0)
        d['drops']=-sum(x['change'] for x in rows if x['change']<0)
    return dict(period=period,start=stamp(start),end=stamp(end),method=live['method'],free=live['free'],
                days=days,complete=complete,loss=loss,growth=growth,shrink=shrink,gap=gap,
                up=up[:60],down=down[:60],checks=checks,more=max(0,len(up)-60))

def scoped(e,paths):
    if not isinstance(paths,list) or not paths or len(paths)>60:raise ValueError('没有可核对的增长目录')
    focus=set()
    for path in paths:
        p=local(e,path)
        if p and not any(n.lower() in ('.colima','.docker','.git','backup','backups','database','databases','db') or n.startswith('colima-backup-') for n in p.parts):
            focus.add(p)
    if not focus:return dict(groups=[],warnings=['这些目录不属于管家清理范围'],at=e.stamp())
    return e.preview(focus=focus)
