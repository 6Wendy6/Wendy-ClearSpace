'use strict';
// Local queries only. Text can change a selection or prepare a review, never execute it.
function coachCommand(text){
 const q=text.trim().replace(/\s+/g,'').replace(/[。！!]+$/,'');
 if(/^(取消|取消选择|取消全部|清空选择|全不选|不删了|返回调整|返回)$/.test(q))return {op:'cancel'};
 if(/^(核对清单|清理选中(的|项|的文件)?|删除选中(的|项|的文件)?|清理所选|核对选中|清理这些)$/.test(q))return {op:'review'};
 if(/^(全选可清理(的|项)?|全选可删(的)?|全选符合条件的|全选到期(项|的)?)$/.test(q))return {op:'all'};
 const match=q.match(/^(?:请|帮我)?(选择|勾选|选中|选|取消选择|取消|清理|删除|删掉|删)第?([1-9]\d*(?:[、,，和]第?[1-9]\d*)*)(?:项|个|条)?$/);
 if(!match)return null;
 return {op:match[1].startsWith('取消')?'remove':/清理|删/.test(match[1])?'prepare':'pick',
         indexes:[...new Set(match[2].split(/[、,，和]第?/).map(n=>Number(n)-1))]}
}
function coachQuery(text,previous){
 const q=text.toLowerCase();
 if(/^(再扫一次|重新扫描|刷新|再查一次|重新检查)[。！!？?]*$/.test(q))return previous||{label:'全部候选'};
 if(/虚拟机|docker|colima|数据库|数据卷|容器|备份|git|worktree|node_modules|自动清理|设置|添加项目|新项目|扫描目录|怎么维护/.test(q))return null;
 const types=[];
 if(/图片|截图|照片|图像|日报图|缩略图|png|jpe?g|webp|gif/.test(q))types.push('图片');
 if(/excel|表格|xlsx?|csv/.test(q))types.push('表格');
 if(/文档|pdf|docx?|pptx?|报告/.test(q))types.push('文档');
 if(/json|数据文件/.test(q))types.push('数据');
 if(types.length||/一次性|日报|项目输出|哪些受保护|哪些不能删/.test(q)){
  const daily=/日报/.test(q);
  return {label:(daily?'日报':'')+(types.join('、')||'项目输出'),types,daily,text}
 }
 if(/缓存/.test(q)){
  const tool=[['pnpm','pnpm'],['python','python'],['pytest','testcache'],['swift','swift'],['xcode','swift'],['go','go'],['浏览器','web']].find(([term])=>q.includes(term));
  if(tool)return {label:tool[0]+' 缓存',keys:[tool[1]]}
 }
 if(/缓存|日志|临时文件/.test(q)){
  const keys=[];
  if(/缓存/.test(q))keys.push('go','python','swift','web','testcache','pnpm','chrome_download','jarvis');
  if(/日志/.test(q))keys.push('log','release','updaterlog','devlog','temp');
  if(/临时文件/.test(q))keys.push('temp');
  return {label:[/缓存/.test(q)?'缓存':'',/日志/.test(q)?'日志':'',/临时文件/.test(q)?'临时文件':''].filter(Boolean).join('、'),keys}
 }
 if(/清多少|清理一下|清理电脑|清理磁盘|能清理什么|查一下空间|扫[描了过吗]|查一下|清理空间|可清理|哪些文件|能删|能清|有什么.*删|没.*待清理|清理建议|清理垃圾|磁盘空间|剩余空间/.test(q))return {label:'全部候选'};
 return null
}
function coachStatus(x){
 if(x.ready&&x.kind==='once'&&x.old&&!x.busy&&!x.offline&&['auto','manual'].includes(x.mode))return '可清理';
 if(x.kind==='protected')return '受保护';
 if(x.kind==='keep')return '已保留';
 if(x.kind==='review')return '待确认';
 return x.busy?'暂时跳过':'保留期内'
}
function coachFiles(report,query){
 const projects=[...new Set(report.items.map(x=>x.project))];
 const matches=projects.filter(name=>name.length>=2&&query.text.toLowerCase().includes(name.toLowerCase()));
 const names=matches.filter(name=>!matches.some(other=>other!==name&&other.includes(name)));
 const rows=report.items.filter(x=>(!query.types.length||query.types.includes(x.type))&&
  (!query.daily||(x.path||x.name).includes('日报')||x.rule==='daily_image')&&(!names.length||names.includes(x.project)));
 return {scope:(names.length?names.join('、')+' · ':'全部项目 · ')+query.label,rows:rows.map(x=>{
  const state=coachStatus(x),allowed=state==='可清理';
  const reason=x.kind==='once'?x.why+' · '+(x.busy||(x.expires?x.expires+' 到期':'闲置 '+x.age+' 天，须超过 '+x.days+' 天')):x.why;
  return {id:x.id,name:x.name,size:x.size,root:x.root,count:1,desc:reason,days:x.days,
          files:[[x.path.slice(x.root.length+1),x.size]],state,allowed,reason,file:x}
 })}
}
function coachSummary(rows){
 const counts=new Map(),reasons=new Map();
 let amount=0;
 for(const row of rows){
  counts.set(row.state,(counts.get(row.state)||0)+1);
  if(row.allowed)amount+=row.size;
  else reasons.set(row.reason,(reasons.get(row.reason)||0)+1)
 }
 const eligible=counts.get('可清理')||0;
 counts.delete('可清理');
 const top=[...reasons].sort((a,b)=>b[1]-a[1])[0];
 return '找到 '+rows.length+' 个，符合清理规则 '+eligible+' 个'+(eligible?'，占用 '+size(amount):'')+'。'+
  (counts.size?'\n'+[...counts].map(([state,n])=>state+' '+n+' 个').join('，')+'。':'')+
  (top?'\n其中 '+top[1]+' 个因「'+top[0]+'」跳过。':'')
}
function answer(question,groups,disk){
 const q=question.toLowerCase();
 const bytes=groups.reduce((n,g)=>n+g.size,0);
 const largest=groups.reduce((best,g)=>!best||g.size>best.size?g:best,null);
 if(/虚拟机|docker|colima|数据库|数据卷|容器/.test(q))return '我会保留虚拟机、数据库和所有卷。未挂载的卷也可能有数据。先查项目来源、停用时间与恢复测试，再逐卷决定。开发手册里有维护流程。';
 if(/新项目|添加项目|扫描目录|发现项目|增加项目|合并项目|项目规则/.test(q))return '在「项目规则 → 扫描目录」添加常用的开发文件夹。打开工具、刷新项目或执行每日计划时，会自动查找四层内的 Git 项目。相同仓库的工作树共用一条规则。新增扫描目录默认仅手动。';
 if(/main|提交|推送|github|分支|发布|上线|worktree/.test(q))return '更新测试通过后先本地提交，按项目约定的时间统一推送，按仓库流程合并到 main，确认远端版本再上线。核实上线、工作区及运行进程后才移除专用工作树。向导不会替你更改 Git。';
 if(/预览|2天|两天|3天|三天|7天|七天/.test(q))return '在「一次性文件」查看识别结果。output 和 outputs 下的图片保留今天和昨天两天，.tmp 日报图闲置超过 3 天，其他一次性文件超过 7 天才到期。项目允许且两个开关都打开时才自动清理。普通表格需手动标记，正式验收与审批资料受保护，临时界面图可按项目单独开启。';
 if(/临时|中间|项目|\.tmp|依赖|node_modules/.test(q))return '调试日志、临时截图、测试报告和中间包统一放在已忽略的 .tmp/。任务结束只清本次产物。这里仅列出指定的旧缓存与日志，保留依赖、源码、回执和备份。';
 if(/自动|每天|定时/.test(q))return '本次操作不会开启定时任务。在「自动清理」中可以先预览，再单独授权每天 08:00 检查昨天及更早的指定缓存、日志，清理已启用的前天及更早的输出图片。';
 if(/不删|取消|退出|跳过|不清/.test(q))return '可以直接点「结束向导」。即使勾选过文件，退出也不会删除。';
 if(/隐私|上传|权限|联网|安全|保护|恢复|回收|废纸篓/.test(q))return '对话与扫描都在本机完成。保留源码、设置、备份、数据库和废纸篓。清理会永久删除，无法从废纸篓还原。不确定时请取消勾选整组。';
 if(/可用|空间|多少|最大|大头|为什么|没有|容量|磁盘/.test(q))return '启动盘可用 '+gb(disk.free)+' GB。'+(largest?'本次清单占用 '+size(bytes)+'，最大一组为'+largest.name+'（'+size(largest.size)+'）。共享磁盘块和其他写入会影响实测净变化。':'没有匹配的闲置文件。可在「项目占用」查看大目录，或检查读取权限。');
 if(/建议|选|清|删|确认|执行|怎么/.test(q))return groups.length?'本次清单中有 '+groups.length+' 项可选。按右侧编号选择，再输入「清理选中」核对。':'当前没有可选项。试试「查图片」「查表格」「查缓存」或「重新扫描」。';
 return '我能根据这次扫描解释占用、缓存、保护范围、Git 和虚拟机维护。试试问「哪一组最大」或「哪些文件能删」。';
}
function fileRows(g){
 return '<details><summary>'+esc(g.name)+' · '+g.count+' 个 · '+size(g.size)+'</summary><p class="path">'+short(g.root)+'</p><p>'+esc(g.desc)+(g.file?'':g.key==='output_image'?' · 保留 2 个自然日':g.days===0?' · 次日到期':' · 闲置超过 '+g.days+' 天')+'</p>'+
 g.files.map(([name,n])=>'<p class="path">'+esc(name)+' · '+size(n)+'</p>').join('')+'</details>';
}
async function openCoach(){
 const d=$('#coach');
 if(d.open||data.working){info('操作尚未结束，请稍候');return}
 const s={refs:new Map()};
 const ui={s,say,feedback,items:null,phase:v=>{phase=v},next,run:inspect,clear:clearPanel,live,ask};
 const picked=new Set();
 let phase='scan',groups=[],approved=[],query={label:'全部候选'},report=null,scope='',warnings=[];
 let investigation=null;
 let pendingQuery=null,visible=30,observer=null,showThumbs=false;
 const stale=new Set();
 d.innerHTML='<div class="coachTop"><div class="flex">'+icon('compass')+'<div><h2>清理向导</h2><p>本机查询 · 逐项核对 · 点击确认后清理</p></div></div><button class="btn" id="leave">结束向导</button></div>'+
 '<div class="split"><section id="talk"><div id="messages" role="log" aria-live="polite"></div><div id="confirmSlot" hidden></div><div id="fileRefs" hidden></div><div id="prompts"></div><form id="ask"><input id="question" maxlength="160" placeholder="问这周空间少在哪，或查可删图片" aria-label="输入问题" autocomplete="off"><button class="primary">发送</button></form></section>'+
 '<section id="check"><div id="outcome" role="status" hidden></div><h3 id="step">正在检查</h3><div id="items"></div><div id="decision"></div></section></div>';
 d.showModal();
 const feed=$('#messages'),items=$('#items'),buttons=$('#decision'),leave=$('#leave'),step=$('#step');
 Object.assign(ui,{items,step,buttons});
 d.onpointerdown=e=>{if(!e.target.closest("#fileMenu"))$("#fileMenu")?.remove()};
 function live(){return d.open&&feed===$('#messages')&&phase!=='closing'};
 const selectable=g=>g.allowed&&!stale.has(g.id);
 const selected=()=>groups.filter(g=>picked.has(g.id)&&selectable(g));
 const totals=rows=>rows.reduce((s,g)=>[s[0]+g.count,s[1]+g.size],[0,0]);
 function say(text,user=false){
  const p=document.createElement('p');p.textContent=text;p.className=user?'mine':'reply';
  feed.append(p);if(feed.children.length>40)feed.firstChild.remove();feed.scrollTop=feed.scrollHeight
 }
 function feedback(message,state='ok'){
  s.receipt=null;s.object=null;s.outcome=message;
  const box=$('#outcome');
  box.hidden=false;box.dataset.state=state;box.replaceChildren();
  next('×',()=>{box.hidden=true},'hideResult',box).ariaLabel='收起操作结果';
  const text=document.createElement('div');text.textContent=message;box.append(text);
  say(message)
 }
 function ask(text){
  if(!text.trim()||phase==='closing')return;
  if(phase==='busy')return say('正在复核并处理，收到结果后会显示回执，请勿重复操作。');
  say(text,true);
  const cmd=coachCommand(text);
  if(phase==='trashConfirm'){
   if(cmd?.op==='cancel')s.cancel();
   else say('请先点击确认移到废纸篓，或取消。文字不会执行删除。');
   return
  }
  if(phase==='review'){
   if(cmd?.op==='cancel'){picked.clear();choose();feedback('已取消，未删除任何文件。','notice')}
   else say('正在核对清单。请点击「确认永久删除」或「返回调整」。文字不会执行删除。');
   return
  }
  if(/(清理|删除|删|清完|处理|移到废纸篓).*(了吗|了没|完成没|好没|成功没|结果|完没|完了没|好了没|是否完成|成功了|完成了|干净了)|完成了吗|有没.*(清完|清理完成|清理成功|删掉|删了)/.test(text)){
   if(phase==='scan')return say('还在扫描，尚未执行清理。');
   if(s.outcome)return say(s.outcome);
   if(phase==='choose'||phase==='empty')return say('只完成了扫描，尚未删除文件。'+(groups.some(selectable)?'请先选择并核对清单，再点击最终确认。':'当前没有符合规则的可清理项。'));
   if(phase==='error')return say('上次查询未完成，没有执行清理。');
   return inspect({op:'agent',task:'receipt',text,label:'最近一次有记录的操作'})
  }
  if(cmd){
   if(phase!=='choose')return say('请先查询文件，等列表显示后按编号选择。');
   if(cmd.op==='review')return review();
   if(cmd.op==='cancel')picked.clear();
   else{
    const indexes=cmd.op==='all'?groups.slice(0,visible).map((g,i)=>selectable(g)?i:-1).filter(i=>i>=0):cmd.indexes;
    if(!indexes.length||indexes.some(i=>i>=visible||!groups[i]||!selectable(groups[i])))
     return say('选择未变。只能选择右侧已列出且标为「可清理」的编号。');
    if(cmd.op==='prepare')picked.clear();
    for(const i of indexes)cmd.op==='remove'?picked.delete(groups[i].id):picked.add(groups[i].id)
   }
   syncSelection();
   if(cmd.op==='prepare')return review();
   const [n,b]=totals(selected());
   return say(n?'已选 '+n+' 个文件，占用 '+size(b)+'。输入「清理选中」即可核对清单。':'已取消选择，没有删除。')
  }
  if(phase==='choose'&&report&&/^(显示|看|查看)?缩略图[。！!？?]*$/.test(text.trim())&&groups.some(g=>g.file.type==='图片')){
   showThumbs=true;choose();return
  }
  if(phase==='choose'&&report&&/^(为什么没有|为什么没(?:有)?可清理的|为什么不能删|怎么没有|为什么是0|原因)[？?。]*$/.test(text.trim()))
   return say(stale.size?'文件状态已变化，请重新扫描。':scope+'\n'+coachSummary(groups));
  const request=libraryIntent(text,s)||agentIntent(text,s,selected().length?selected():s.inspected?[s.inspected]:[],investigation)||spaceIntent(text,investigation)||coachQuery(text,query);
  if(request){
   if(phase==='scan'){
    pendingQuery=request;
    return say('当前扫描完成后，将查询最近一次请求「'+(request.label||'空间调查')+'」。')
   }
   return inspect(request)
  }
  if(/确认|清理选中|删除选中/.test(text))return say('文字不会执行删除。请按编号选择，再核对清单。');
  say(phase==='scan'?'正在扫描，请稍候。':answer(text,groups.filter(selectable),data.disk))
 }
 $('#ask').onsubmit=ev=>{ev.preventDefault();ask($('#question').value);$('#question').value=''};
 for(const title of ['这周空间少在哪？','上周产出的图片和文档','项目占用排行','腾出 8 GB']){
  const b=document.createElement('button');b.textContent=title;b.onclick=()=>ask(title);$('#prompts').append(b)
 }
 function clearPanel(){
  items.onscroll=items.onclick=items.onchange=null;$('#fileMenu')?.remove();
  observer?.disconnect();observer=null;
  buttons.replaceChildren();items.replaceChildren();items.scrollTop=0;
  $('#confirmSlot').replaceChildren();$('#confirmSlot').hidden=true;
  $('#prompts').hidden=false
 }
 async function done(){
  if(phase==='busy'||phase==='closing')return;
  phase='closing';leave.disabled=true;clearPanel();
  if(data.first)try{await call('finishIntro');data.first=false}catch(e){info(e.message)}
  d.close();d.replaceChildren();data.selected.clear();list()
 }
 leave.onclick=done;
 d.oncancel=e=>{e.preventDefault();if($('#fileMenu'))$('#fileMenu').remove();else if(phase==='trashConfirm')s.cancel();else if(phase==='review')choose();else done()};
 function next(title,action,css='primary',parent=buttons){
  const b=document.createElement('button');b.type='button';b.className=css;b.textContent=title;b.onclick=action;parent.append(b);return b
 }
 function syncSelection(){
  for(const input of items.querySelectorAll('input[data-n]')){
   const g=groups[+input.dataset.n];
   input.disabled=!selectable(g);input.checked=picked.has(g.id)
  }
  const [n,b]=totals(selected()),check=buttons.querySelector('.primary');
  if(check&&groups.some(g=>g.allowed)){check.disabled=!n;check.textContent=n?'核对 '+n+' 个 · '+size(b):'请先勾选'}
 }
 function invalidate(g){
  stale.add(g.id);picked.delete(g.id);
  const line=items.querySelector('[data-row="'+groups.indexOf(g)+'"]');
  if(line)line.querySelector('.reason').textContent='访问时间或文件状态可能变化，请重新查询。';
  if(line)line.querySelector('.tag').textContent='需复查';
  syncSelection()
 }
 async function loadThumb(button){
  const g=groups[+button.dataset.thumb];
  try{
   const result=await call('outputThumb',g.id);
   if(!button.isConnected)return;
   const image=document.createElement('img');image.alt=g.name;image.src='data:image/png;base64,'+result.png;
   button.replaceChildren(image);
   if(result.accessed&&g.allowed)invalidate(g)
  }catch(e){
   if(!button.isConnected)return;
   button.title=e.message;
   if(g.allowed)invalidate(g)
  }
 }
 function markup(g,i){
  const pick=g.allowed?'<input type="checkbox" data-n="'+i+'" aria-label="选择第 '+(i+1)+' 项 '+esc(g.name)+'">':'';
  const number='<span class="coachNum">'+(i+1)+'</span>';
  if(!g.file)return '<div class="option">'+number+pick+fileRows(g)+'</div>';
  const x=g.file;
  const preview=x.offline?icon('log','blue'):'<button class="mini" data-preview="'+i+'" '+(x.type==='图片'?'data-thumb="'+i+'"':'')+' title="快速查看" aria-label="预览 '+esc(x.name)+'">'+svg(x.type==='图片'?'photo':x.type==='表格'?'table':'log')+'</button>';
  return '<div class="match" data-row="'+i+'">'+number+pick+preview+'<div class="info"><b class="clip" title="'+short(x.path)+'">'+esc(x.name)+'</b>'+
   '<p class="clip">'+esc(x.project)+' · '+size(x.size)+'</p><p><span class="tag '+(selectable(g)?'':'grey')+'">'+(stale.has(g.id)?'需复查':g.state)+'</span><span class="reason">'+esc(stale.has(g.id)?'请重新查询':g.reason)+'</span></p></div></div>'
 }
 function choose(){
  phase='choose';approved=[];clearPanel();
  step.textContent=scope+' · '+totals(groups)[0]+' 个文件';
  if(warnings.length)items.innerHTML='<p class="warn">'+esc(warnings.join(' · '))+'</p>';
  if(report){
   const first=groups.find(g=>g.file.type==='图片'&&!g.file.offline);
   if(first){
    const toggle=next(showThumbs?'隐藏缩略图':'显示缩略图',()=>{showThumbs=!showThumbs;choose()},'thumbToggle',items);
    toggle.insertAdjacentHTML('afterend','<span class="accessNote">输出图片保留两个自然日，其他图片查看后可能延期</span>');
    if(showThumbs)observer=new IntersectionObserver(entries=>{
     for(const entry of entries)if(entry.isIntersecting&&entry.target.isConnected){
      observer.unobserve(entry.target);loadThumb(entry.target)
     }
    },{root:items})
   }
  }
  function append(start){
   items.insertAdjacentHTML('beforeend',groups.slice(start,visible).map((g,j)=>markup(g,start+j)).join(''));
   if(observer)for(const b of items.querySelectorAll('[data-thumb]'))if(+b.dataset.thumb>=start)observer.observe(b);
   if(visible<groups.length){
    const more=next('再显示 '+Math.min(groups.length-visible,30)+' 项',()=>{more.remove();const from=visible;visible+=30;append(from);syncSelection()},'btn moreFiles',items)
   }
  }
  append(0);
  next('重新扫描',()=>inspect(query),'btn');
  if(groups.some(g=>g.allowed))next('核对清单',review);
  else next('完成',done);
  items.onchange=e=>{
   if(phase!=='choose'||!e.target.matches('input[data-n]'))return;
   const g=groups[+e.target.dataset.n];
   if(selectable(g))e.target.checked?picked.add(g.id):picked.delete(g.id);
   syncSelection()
  };
  items.onclick=async e=>{
   const btn=e.target.closest('[data-preview]');
   if(!btn||phase!=='choose')return;
   const g=groups[+btn.dataset.preview];s.inspected=g;
   try{await call('outputPreview',g.id)}
   catch(error){if(live())say(error.message)}
   finally{if(btn.isConnected&&g.allowed){invalidate(g);say('请重新扫描后再选择这项。查看输出图片不会延长保留期。')}}
  };
  if(groups.some(g=>g.allowed))syncSelection()
 }
 function review(){
  if(phase!=='choose'||!selected().length)return say('请先选择标为「可清理」的文件。');
  phase='review';$('#outcome').hidden=true;approved=selected();const [n,b]=totals(approved);
  clearPanel();step.textContent='最后核对 · '+n+' 个文件';
  const warning='将永久删除 '+n+' 个文件，占用 '+size(b)+'。无法从废纸篓恢复。';
  items.innerHTML='<p class="warn">'+warning+'</p>'+approved.map(fileRows).join('');
  items.querySelector('details').open=true;
  next('返回调整',()=>{choose();feedback('已返回调整，未执行清理。','notice')},'btn');
  say(warning+'\n请核对右侧文件名和路径，再点击下方按钮。');
  $('#prompts').hidden=true;$('#confirmSlot').hidden=false;
  next('确认永久删除',execute,'primary danger chatConfirm',$('#confirmSlot'));
  feed.scrollTop=feed.scrollHeight
 }
 async function execute(){
  if(phase!=='review'||!approved.length)return;
  phase='busy';leave.disabled=true;clearPanel();data.working=true;controls();
  $('#step').textContent='正在重新核对文件…';
  try{
   const r=await call('clean',approved.map(g=>g.id));s.receipt=null;
   feedback(receiptMessage(r),r.skipped||r.recordError?'notice':'ok');
   step.textContent='处理明细';items.innerHTML=receiptDetails(r)
  }catch(e){
   step.textContent='请重新扫描核对状态';items.textContent=e.message;
   feedback('清理未确认完成。'+e.message+' 请重新扫描，旧清单已失效。','error')
  }finally{
   data.working=false;approved=[];picked.clear();groups=[];phase='result';leave.disabled=false;
   buttons.replaceChildren();next('重新扫描',()=>inspect(query),'btn');next('完成',done);
   try{
    await status();await scan();
    if(data.tab===5)await loadOutputs(true)
   }catch(e){if(live())say('回执已显示，刷新失败。'+e.message)}
  }
 }
 function evidence(r){
  phase='evidence';step.textContent='空间调查 · 只读';
  items.innerHTML=spacePanel(r);
  if(r.up.length){
   next('最大项哪天涨的？',()=>ask('最大的一项是哪天涨的？'),'btn');
   next('哪些现在能清？',()=>ask('这里面哪些现在能清？'),'btn')
  }
  next('重新调查',()=>ask('重新调查'),'btn')
 }
 async function investigateRequest(request){
  if(request.op==='investigate'){
   investigation=null;
   step.textContent='正在核实整盘读数和目录变化';
   items.textContent='仅查看本机历史记录和相关目录，不会清理文件。';
   const r=await call('investigate',[request.period]);
   if(!live())return;
   investigation={...r,estimate:request.estimate,causal:request.causal};
   say(spaceSummary(investigation))
  }else if(request.op==='when')say(spaceWhen(investigation));
  evidence(investigation)
 }
 async function inspect(request){
  phase='scan';clearPanel();picked.clear();approved=[];stale.clear();showThumbs=false;visible=30;
  groups=[];report=null;s.inspected=null;query=request;scope=request.label;warnings=[];
  step.textContent='正在扫描 · '+scope;
  items.innerHTML='<div class="busy">'+svg('scan',24,'spin')+'只读核对文件及使用状态…</div>';
  try{
   const other=!['agent','plan'].includes(request.op);
   if(other){s.project=s.plan=s.object=s.receipt=s.growth=null;s.last=request.op}
   if(request.op!=='library')s.lib=null;
   if(!['scopeScan','evidence','when','investigate'].includes(request.op))investigation=null;
   if(request.op==='library'){
    await libraryView(request,ui)
   }else if(request.op==='agent'){
    await agentView(request,ui)
   }else if(['investigate','when','evidence'].includes(request.op)){
    await investigateRequest(request)
   }else{
   s.outcome=null;$('#outcome').hidden=true;
   if(request.op==='plan'){
    const result=await makePlan(request,ui);
    if(!live()||!result){if(pendingQuery&&live()){const queued=pendingQuery;pendingQuery=null;return inspect(queued)}return}
    groups=result.groups.map(g=>({...g,allowed:true}));warnings=result.warnings;scope=result.label
   }else if(request.op==='scopeScan'){
    const r=investigation;
    const objects=request.largest?r.up.slice(0,1):r.up;
    if(!objects.length){
     say('没有已核实的增长目录，无法限定清理范围。没有扩大到全盘扫描。');
     evidence(r);return
    }
    scope='增长目录复核';step.textContent='正在重新核对增长目录';
    const res=await call('investigateScan',objects.map(x=>x.path));
    if(!live())return;
    warnings=res.warnings;
    groups=res.groups.map(g=>({...g,allowed:true}));
    const [n,b]=totals(groups);
    say('沿用'+spaceSpan(r)+' 的 '+objects.length+' 个增长目录。'+(r.more&&!request.largest?'仅复核排名前 60 的目录。':'')+
        '\n'+res.at+' 复核，'+(n?'当前有 '+n+' 个候选文件，占用 '+size(b)+'。':'当前没有核实到可清理项。')+
        '这是现在的清单，不计入历史增量，也不保证能释放同等空间。'+(warnings.length?'部分范围已跳过。':''))
   }else if(request.types){
    investigation=null;
    const result=await call('outputs');
    if(!live())return;
    report=result;warnings=result.warnings;
    const found=coachFiles(report,request);groups=found.rows;scope=found.scope;
    showThumbs=request.text.includes('缩略图');
    say('扫描完成，尚未删除文件。\n'+report.at+' · '+scope+'\n'+coachSummary(groups)+(warnings.length?'\n部分目录已跳过，详见右侧。':''))
   }else{
    investigation=null;
    await scan();
    if(!live())return;
    if(data.scanError)throw Error(data.scanError);
    warnings=data.warnings;
    groups=data.groups.filter(g=>!request.keys||request.keys.includes(g.key)).map(g=>({...g,allowed:true}));
    const [n,b]=totals(groups);
    say(data.scanAt+' · '+scope+'\n启动盘可用 '+gb(data.disk.free)+' GB。'+(n?'有 '+n+' 个候选文件，占用 '+size(b)+'。':'本次扫描没有匹配到可清理项。可以继续查图片或表格，了解跳过原因。')+(warnings.length?'\n部分目录已跳过，详见右侧。':''))
   }
   if(groups.length){
    choose();
    const first=groups.findIndex(selectable);
    if(first>=0)say((report?'右侧按文件编号。':'右侧按组编号，每组可能包含多个文件。')+'输入「选第 '+(first+1)+' 项」再说「清理选中」核对，或说「取消」。')
   }else{
    phase='empty';step.textContent=scope+' · 扫描完成';
    items.innerHTML='<div class="busy">'+icon('ok')+'<b>'+(report?'未找到匹配文件':'当前没有符合规则的清理项')+'</b></div><p class="warn">'+esc(warnings.join(' · '))+'</p>';
    next('重新扫描',()=>inspect(query),'btn');next('查看项目占用',async()=>{await done();action('tab',1)},'btn');next('完成',done)
   }
   }
  }catch(e){
   if(!live())return;
   phase='error';groups=[];step.textContent='扫描未完成';items.textContent=e.message;say('扫描未完成。'+e.message);
   next('重新扫描',()=>inspect(query))
  }
  if(pendingQuery&&live()){
   const queued=pendingQuery;pendingQuery=null;return inspect(queued)
  }
 }
 say('可以问空间变化、清理效果，或说「帮我找到 月报.xlsx」。右键文件可添加到对话。查看和输入文字都不会删除文件。');
 phase='idle';step.textContent='本机调查';
 items.innerHTML='<div class="busy">'+icon('compass')+'<b>输入问题后，调查依据会显示在这里</b></div>';
 next('扫描全部候选',()=>inspect({label:'全部候选'}),'btn')
}
async function handbook(){
 const r=await call('handbook');
 const sections=r.text.split(/^## /m).slice(1);
 const html=sections.map((s,i)=>{
  const [title,...lines]=s.trim().split('\n');
  return '<details '+(i===0?'open':'')+'><summary>'+esc(title)+'</summary>'+lines.filter(Boolean).map(line=>'<p>'+esc(line.replace(/^- /,'• '))+'</p>').join('')+'</details>'
 }).join('');
 modal('开发与虚拟机维护手册','<div class="policies manual">'+html+'</div><p id="copyResult">可复制后合并到项目的 AGENTS.md。请保留项目原有要求。</p>','<button class="btn" data-do="readme">查看 README</button><button class="primary" data-do="copyRules">复制全部规则</button>')
}
