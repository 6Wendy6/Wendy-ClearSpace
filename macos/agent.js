'use strict';
const localQuery=(...args)=>call('agent',args);
function agentIntent(text,s,selected,history){
 const q=text.toLowerCase().replace(/\s/g,'');
 const request=(task,extra={})=>({op:'agent',task,label:'本机调查',text,...extra});
 const period=spaceIntent(q,null)?.period;
 if(/每天|每日|天天|提醒|推送/.test(q)&&/增长|增量|变大|涨|提醒/.test(q))return request('remind',{off:/停|关|取消|不要/.test(q)});
 if(/跳过|漏掉|没清掉|没删掉/.test(q)&&!period&&s.last!=='plan')return request('skips');
 if(s.object&&/这项|这个|为何|为什么|保护|它|能删/.test(q)&&!period&&!/项目|colima|发布包|清完|清了|可用|多了|清理后/.test(q))return request('explain',{object:s.object});
 if(s.receipt?.skips.length>1&&/为什么|为何|保护/.test(q)&&!period)return request('skips');
 if(/上次清|上回清|前一次清|上回删|刚刚?才?.*(清|删)|清理效果|清理回执|清理结果|清完|删完|清过|清理后|清了|删除后|刚才.*多了/.test(q))return request('receipt');
 if(/这份|这个|这一项|选中|这张/.test(q)&&selected.length)return request('selected',{selected});
 if(/colima|虚拟机.*(文件|占|大小|是什么|能删)/.test(q))return request('colima');
 if(/发布包|安装包|压缩包/.test(q)&&!period)return request('packages');
 if(/平时|往常|日常水平|平常|基线/.test(q)&&s.growth&&!period)return request('baseline');
 if((/项目/.test(q)||s.project&&period)&&/涨|异常|突增|增长|增加|变大|增多|变胖|膨胀/.test(q))
  return request('growth',{period:period||'today',project:/它|这个项目|该项目/.test(q)?s.project:null});
 const amount=q.match(/(\d+(?:\.\d+)?)\s*(gb|g|吉|mb|兆)/);
 const exclude=/(?:不动|保留|不要清|排除|别碰|留着|不算|先留|不碰|去掉|不考虑|不清|除外|跳过)/.test(q);
 const target=/达到|剩余.*到|可用.*到|保持|还剩|至少有|有.*可用|可用空间.*\d/.test(q);
 const extra=/腾|释放|再多|多出|额外|清出|空出|再清/.test(q);
 const follow=s.last==='plan'&&(exclude||/缺口|重算|还差|还能|够吗|额外|达到|恢复全部/.test(q));
 if((amount&&!period&&(extra||target||/需要|想要|帮我清|清理|空间不够|想要有|还要|空余/.test(q)))||follow||
   (s.project&&!period&&/可清|能清|能删|能腾|可以清|可以删|只看.*清/.test(q))){
  const old=follow?s.plan:null;
  return {op:'plan',label:'核实候选',goal:amount?Number(amount[1])*(/m|兆/.test(amount[2])?1e6:1e9):old?.goal||0,
   kind:target?'target':extra?'extra':old?.kind,project:/全盘|所有项目|全部项目/.test(q)?null:s.project,
   dirs:old?.dirs,excluded:/恢复全部/.test(q)?[]:old?.excluded||[],exclude:exclude?q:'',scope:old?.scope||(!s.project&&history?history.up.map(x=>x.path):null),text}
 }
 if(/哪个.*项目|项目.*(排行|最大|最占|占用最多|前几|排第一|排个)|项目占用$|项目排名/.test(q)&&!period)return request('rank');
 if(!period&&(/下钻|展开|拆开|项目.*(详情|构建|资料|依赖)|主要花|只看|具体占|分布|看下.*项目|依赖.*构建|最大.*项目/.test(q)||s.project&&/大头|依赖|构建|资料|具体|里面是/.test(q)))return request('drill');
 return null
}
const pathLabel=p=>p.replace(/^\/Users\/[^/]+(?=\/)/,'~');
function agentRows(ui,list,fn){
 for(const row of list){
  const b=ui.next(row.title+'　'+(row.size!=null?size(row.size):'')+'\n'+row.path,()=>fn(row),'fileChoice',ui.items);
  if(row.reason)b.textContent+='\n'+row.reason
 }
}
async function agentView(r,ui){
 const {s,step,items,say,next,live,phase,run}=ui,task=r.task;
 s.last=task;s.plan=null;
 if(!['drill','baseline','packages'].includes(task))s.project=null;
 if(!['baseline','drill'].includes(task))s.growth=null;
 if(!['receipt','skips','explain'].includes(task))s.receipt=null;
 s.object=null;
 items.replaceChildren();phase('scan');
 const start=(task,extra={})=>run({op:'agent',task,text:'',...extra});
 const show=(title,message,html='',warnings=[])=>{
  if(!live())return;
  phase('agent');step.textContent=title;say(message+(warnings.length?'\n部分范围未读到，见右侧。':''));
  items.innerHTML='<section class="investigation"><div class="finding">'+esc(message).replace(/\n/g,'<br>')+'</div>'+html+
   warnings.map(w=>'<p>'+esc(w)+'</p>').join('')+'</section>'
 };
 const explain=object=>start('explain',{object});
 const projectRows=rows=>agentRows(ui,rows.map(p=>({title:p.name+(p.partial?' · 统计不完整':''),path:p.paths.join('、'),size:p.size,p})),v=>start('drill',{project:v.p}));
 if(task==='rank'||task==='drill'){
  const rank=task==='rank';
  let p=r.project,res;
  if(!p){
   res=await localQuery('projects',rank?'rank':'');
   if(!live())return;
   const all=res.projects;
   if(rank)p=all.find(x=>!x.partial);
   else{
    const matches=all.filter(x=>canonical(r.text).includes(canonical(x.name)));
    const longest=matches.filter(x=>!matches.some(y=>y.name.length>x.name.length&&y.name.includes(x.name)));
    if(longest.length===1)p=longest[0];
    else if(longest.length||/只看(?!这个|它|最大|第一)|查看.+项目/.test(r.text)){
     s.project=null;show('选择项目',longest.length?'项目名称重复，你要查看哪个目录？':'没有核实到指定项目，请选择目录。','',res.warnings);
     return projectRows(longest.length?longest:all)
    }else p=s.project
   }
   if(!p){show('项目占用','没有明确且可完整统计的项目，请从可读目录中选择。','',res.warnings);return projectRows(all)}
  }
  s.project=null;
  const d=await localQuery('breakdown',p.id);
  if(!live())return;
  s.project=p;
  if(!s.growth?.ranked.some(row=>row.id===p.id))s.growth=null;
  const text=(rank?'完整读数中最大的是 ':'')+d.name+'，当前文件占用 '+size(d.size)+'。\n'+
    d.parts.map(([t,n])=>t+' '+size(n)).join('，')+'。这是当前占用，不能直接当作增长或可清理量。';
  show('项目占用 · '+d.at,text,'<p>'+esc(d.paths.join('、'))+'</p>'+d.items.map(x=>'<p>'+esc(x.title)+'　'+size(x.size)+'　'+esc(x.path)+'</p>').join(''),[...(res?.warnings||[]),...d.warnings]);
  next('复核可清项',()=>ui.ask('这里面哪些能清？'));
  if(rank)projectRows(res.projects);
  return
 }
 if(task==='growth'||task==='baseline'){
  const a=task==='growth'?await localQuery('growth',r.period):s.growth;
  if(!live())return;
  s.growth=a;
  const chosen=task==='baseline'?s.project:r.project;
  const named=a.ranked.filter(x=>canonical(r.text).includes(canonical(x.name)));
  if(named.length>1){
   show('选择项目','存在多个同名项目，请选一个目录。');
   for(const x of named)next(x.paths.join('、'),()=>start('growth',{project:x,period:r.period}),'fileChoice',items);
   return
  }
  const p=chosen?a.ranked.find(x=>x.id===chosen.id):named[0]||a.ranked[0];
  s.project=p||null;
  const text=spaceSpan(a.evidence)+'\n'+(p?
   '有记录的项目中，'+p.name+' 净增 '+size(p.change)+'。'+(p.median==null?'同一时段的历史样本不足，无法判定异常。':
    '此前 '+p.baseline.length+' 个同段样本的中位数为 '+signedSize(p.median)+'，本次相差 '+signedSize(p.change-p.median)+'。'):'没有核实到可归属该范围的项目增长。')+
   '\n观测时段 '+(a.periods.map(x=>x.join(' 至 ')).join('、')||'无可比目录采样');
  show('项目变化',text,(p?p.baseline.map(([a,b,n])=>'<p>'+esc(a+' → '+b)+' '+signedSize(n)+'</p>').join(''):'')+spacePanel(a.evidence),a.warnings);
  if(p)next('展开 '+p.name,()=>start('drill',{project:p}));
  return
 }
 if(task==='receipt'||task==='skips'){
  const x=s.receipt=task==='skips'&&s.receipt?s.receipt:(await localQuery('receipt')).receipt;
  if(!live())return;
  if(!x)return show('清理回执','没有找到清理回执，无法核实。');
  if(x.action==='trash')return show('最近一次操作',receiptMessage(x),'<p>'+esc(x.details[0][1])+'</p>');
  const b=n=>n==null?'未记录':size(n);
  const info=x.at+' · 选中占用 '+b(x.planned)+'，处理 '+x.count+' 个文件（'+b(x.processed)+'）。\n可用空间 '+b(x.before)+' → '+b(x.after)+'，净变化 '+signedSize(x.delta)+'。'+
   (x.processed!=null&&x.delta!=null?'处理量与净变化相差 '+signedSize(x.processed-x.delta)+'。':'')+'现有回执无法认定并发写入或快照等原因。';
  const skips='跳过 '+(x.skipped??'未知')+' 项。'+(x.skips[0]?.reason||((x.skipped||x.skipped==null)?'缺少逐项原因。':''));
  show('最近清理 · '+x.at,(task==='skips'?'':info+'\n')+skips,'<p>'+esc(x.methods?.join(' → ')||'旧回执未记录口径')+'</p>'+x.details.map(([k,p,n])=>'<p>'+esc(k+' · '+p+' · '+n+' 项')+'</p>').join(''),x.warnings);
  if(x.skips.length===1)s.object=x.skips[0];
  agentRows(ui,x.skips.map(y=>({...y,title:'跳过 '+y.count+' 项'})),explain);return
 }
 if(task==='remind'){
  const h=await localQuery('preference');if(!live())return;
  show('空间日报',(!h.live?'请先在「空间日报」开启日报。':h.enabled?'提醒已开启。':'提醒尚未开启。')+'每天 09:00 随本机日报更新，在概览显示昨天记录中增长最大的目录。可在「空间日报」关闭提示。不会新建任务或执行清理。');
  if((h.live||r.off)&&h.enabled===r.off)next(r.off?'确认关闭提示':'确认开启提示',async ev=>{
   ev.target.disabled=true;
   try{await localQuery('setHighlight',r.off?'off':'on');refreshHighlight();if(live())say(r.off?'已关闭提示。':'已开启日报提示。')}catch(e){if(live())say(e.message)}
  });return
 }
 if(task==='colima'||task==='packages'){
  const vm=task==='colima',a=await localQuery(task,vm?'':s.project?.id||'');
  if(!live())return;
  const advice=vm?'Colima 为本地容器提供虚拟机。磁盘可能包含数据库和卷，整盘受保护。需核实归属并验证恢复，向导不删虚拟机或卷。':'只查指定发布目录和下载目录的顶层常见包。文件名和闲置时间不足以确认已上线、可重建或另有副本，清理规则只含部分发布日志。';
  const rows=a.items.map(x=>({...x,reason:advice+(x.logical?' 文件标称 '+size(x.logical)+'。':'')}));
  show(vm?'Colima · 当前占用':'发布包 · 仅线索',(vm?'目录占用 '+(a.size==null?'无法读取':size(a.size))+'。':'')+advice+(rows.length?'请点选具体文件核对。':'没有读到匹配文件。'),'',a.warnings);
  if(rows.length===1)s.object=rows[0];
  agentRows(ui,rows,explain);return
 }
 if(task==='selected'){
  const rows=r.selected.map(g=>({title:g.name,path:g.file?.path||g.root,size:g.size,reason:g.file?.why||g.desc}));
  if(rows.length!==1){show('选择对象','请点选要核对的一项。');return agentRows(ui,rows,explain)}
  r.object=rows[0]
 }
 const x=s.object=r.object;
 show('对象依据',x.path+'\n'+(x.size!=null?'占用 '+size(x.size)+'。':'')+x.reason+'。'+(x.reason.includes('保护')?'为避免误删，无法确认授权或项目状态时会跳过。':'仅凭名称不能判断实际用途。'))
}
async function makePlan(r,ui){
 const {s,say,phase,items,next,live,step}=ui;
 s.last='plan';s.receipt=s.object=null;s.plan=r;
 function stop(message){
  phase('agent');items.textContent=message;say(message);step.textContent='核对范围'
 }
 if(r.goal&&!r.kind){
  stop('你要额外腾出 '+size(r.goal)+'，还是让可用空间达到 '+size(r.goal)+'？');
  for(const label of ['额外释放','达到可用目标'])next(label,()=>ui.ask(label),'btn');return
 }
 const all=(await localQuery('projects','')).projects;
 if(!live())return;
 const ex=new Set(r.excluded);
 if(r.exclude){
  const known=[['下载','下载目录'],['缓存','缓存'],['日志','日志'],['临时','临时文件'],['图片','图片']];
  const matches=all.filter(p=>r.exclude.includes(p.name.toLowerCase()));
  const kinds=known.filter(([term])=>r.exclude.includes(term));
  const dirs=(r.dirs||[]).filter(n=>r.exclude.includes(n.toLowerCase()));
  for(const d of dirs)ex.add(d);
  if(!kinds.length&&!matches.length&&!dirs.length)return stop('未核实要排除的目录，请说项目全名或下载目录、缓存、日志、图片、临时文件。');
  for(const [,name] of kinds)ex.add(name);
  for(const p of matches)ex.add(p.name)
 }
 const named=r.exclude?[]:all.filter(p=>canonical(r.text).includes(canonical(p.name)));
 if(!r.exclude&&!named.length&&/只看.+项目|只清.+项目|只在.+项目/.test(r.text)&&!/这个项目|该项目|当前项目/.test(r.text))
  return stop('没有核实具体项目，未扩大查询范围。请先从「项目占用排行」选择目录。');
 if(named.length>1){
  stop('你要核对哪一个项目？');
  for(const p of named)next(p.name+' · '+p.paths[0],()=>ui.run({...r,project:p,text:''}),'fileChoice',items);
  return
 }
 const project=s.project=named.length?named[0]:r.project;
 if(project&&!all.some(v=>v.id===project.id))return stop('项目范围已变化，请重新选择。');
 const focus=project?.paths||r.scope;
 if(focus&&!focus.length)return stop('没有可核实的范围，未扩大扫描。');
 const a=focus?await call('investigateScan',focus):await call('scan');
 if(!live())return;
 const excludedPath=g=>[g.root,...g.files.map(([n])=>g.root+'/'+n)].some(path=>path.split('/').some(n=>n&&ex.has(n)));
 const groups=a.groups.filter(g=>{
  const owner=all.find(p=>p.paths.includes(pathLabel(g.project||'')));
  if(project&&project.id!==owner?.id||ex.has(owner?.name)||excludedPath(g))return false;
  return !(ex.has('下载目录')&&/(^|\/)Downloads(\/|$)/.test(g.root)||ex.has('缓存')&&/缓存|元数据|字节码/.test(g.name)||
   ex.has('日志')&&/log|release/.test(g.key)||ex.has('临时文件')&&g.root.includes('/.tmp')||ex.has('图片')&&/image/.test(g.key))
 });
 r.dirs=[...new Set(a.groups.flatMap(g=>g.root.split('/').slice(3)).filter(n=>n.length>1))];r.excluded=[...ex];r.project=project;
 const disk=a.disk||await call('disk'),b=groups.reduce((n,g)=>n+g.size,0);
 if(!live())return;
 const need=r.kind==='target'?Math.max(0,r.goal-disk.free):r.goal;
 const label=(project?.name||(focus?'增长目录':'现有清理规则'))+' · '+a.at;
 say(label+(ex.size?'\n已排除 '+[...ex].join('、'):'')+'\n当前可用 '+size(disk.free)+'。'+
  (r.goal?(r.kind==='target'?'目标可用 '+size(r.goal)+'，还需 ':'额外目标 ')+size(need)+'。':'')+
  '复核通过 '+groups.length+' 组，占用 '+size(b)+'。'+(need?'按文件占用估算还差 '+size(Math.max(0,need-b))+'。':'')+
  '实收以清理前后整盘读数为准。'+(a.warnings.length?'部分目录未能核实。':''));
 return {groups,warnings:a.warnings,label}
}
async function refreshHighlight(){
 const b=$('#dailyHighlight');
 try{
  const a=await localQuery('highlight');
  b.hidden=!a.enabled;
  if(a.enabled)b.textContent=a.day+' · '+(a.top?'最大增长 '+a.top.path+' '+signedSize(a.top.change):'没有可核实的增长目录')+'　查看日报'
 }catch{b.hidden=true}
}
