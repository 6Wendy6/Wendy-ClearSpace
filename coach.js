'use strict';
// The dialogue is local. Text input can only produce a reply, never call a native operation.
function answer(question,groups,disk){
 const q=question.toLowerCase();
 const bytes=groups.reduce((n,g)=>n+g.size,0);
 const largest=groups[0];
 if(/虚拟机|docker|colima|数据库|数据卷|容器/.test(q))return '我会保留虚拟机、数据库和所有卷。未挂载的卷也可能有数据。先查项目来源、停用时间与恢复测试，再逐卷决定。开发手册里有维护流程。';
 if(/新项目|添加项目|扫描目录|发现项目|增加项目|合并项目|项目规则/.test(q))return '在「项目规则 → 扫描目录」添加常用的开发文件夹。打开工具、刷新项目或执行每日计划时，会自动查找四层内的 Git 项目。相同仓库的工作树共用一条规则。新增扫描目录默认仅手动。';
 if(/main|提交|推送|github|分支|发布|上线|worktree/.test(q))return '每次更新测试通过后推送代码，按仓库流程合并到 main，确认远端版本再上线。核实上线、工作区及运行进程后才移除专用工作树。向导不会替你更改 Git。';
 if(/一次性|日报|图片|excel|表格|预览|3天|三天|7天|七天/.test(q))return '在「一次性文件」查看识别结果。日报图闲置超过 3 天，其他一次性文件超过 7 天才到期。项目允许且两个开关都打开时才自动清理。普通表格需手动标记，验收与审批资料受保护。';
 if(/临时|一次性|中间|项目|\.tmp|依赖|node_modules/.test(q))return '调试日志、临时截图、测试报告和中间包统一放在已忽略的 .tmp/。任务结束只清本次产物。这里仅列出指定的旧缓存与日志，保留依赖、源码、回执和备份。';
 if(/自动|每天|定时/.test(q))return '本次操作不会开启定时任务。在「自动清理」中可以先预览，再单独授权每天 10:30 清除闲置超过 10 天的指定缓存。';
 if(/不删|取消|退出|跳过|不清/.test(q))return '可以直接点「结束向导」。即使勾选过文件，退出也不会删除。';
 if(/隐私|上传|权限|联网|安全|保护|恢复|回收|废纸篓/.test(q))return '对话与扫描都在本机完成。保留源码、设置、备份、数据库和废纸篓。清理会永久删除，无法从废纸篓还原。不确定时请取消勾选整组。';
 if(/可用|空间|多少|最大|大头|为什么|没有|容量|磁盘/.test(q))return '启动盘可用 '+gb(disk.free)+' GB。'+(largest?'本次清单占用 '+size(bytes)+'，最大一组为'+largest.name+'（'+size(largest.size)+'）。共享磁盘块和其他写入会影响实测净变化。':'没有匹配的闲置文件。可在「项目占用」查看大目录，或检查读取权限。');
 if(/建议|缓存|选|清|删|确认|执行|怎么/.test(q))return groups.length?'建议先看可重新生成的编译缓存，展开每组可看路径和保留天数。手动勾选，再点「核对清单」。输入任何文字都不会删除文件。':'没有符合条件的文件，无需清理。可以结束向导，查看项目规则。';
 return '我能根据这次扫描解释占用、缓存、保护范围、Git 和虚拟机维护。试试问「哪一组最大」或「哪些文件能删」。';
}
function fileRows(g){
 return '<details><summary>'+esc(g.name)+' · '+g.count+' 个 · '+size(g.size)+'</summary><p class="path">'+short(g.root)+'</p><p>'+esc(g.desc)+' · 闲置超过 '+g.days+' 天</p>'+
 g.files.map(([name,n])=>'<p class="path">'+esc(name)+' · '+size(n)+'</p>').join('')+'</details>';
}
async function openCoach(){
 const d=$('#coach');
 if(d.open||data.working||data.scanning){info('扫描或操作尚未结束，请稍候');return}
 const picked=new Set();
 let phase='scan',groups=[],approved=[];
 d.innerHTML='<div class="coachTop"><div class="flex">'+icon('auto')+'<div><h2>清理向导</h2><p>本机问答 · 只读扫描 · 由你确认</p></div></div><button class="btn" id="leave">结束向导</button></div>'+
 '<div class="split"><section id="talk"><div id="messages" role="log" aria-live="polite"></div><div id="prompts"></div><form id="ask"><input id="question" maxlength="160" placeholder="问问本次扫描或开发习惯…" aria-label="输入问题" autocomplete="off"><button class="primary">发送</button></form></section>'+
 '<section id="check"><h3 id="step">1 / 3　正在检查</h3><div id="items"></div><div id="decision"></div></section></div>';
 d.showModal();
 const feed=$('#messages'),items=$('#items'),buttons=$('#decision'),leave=$('#leave');
 function say(text,user=false){
  const p=document.createElement('p');p.textContent=text;p.className=user?'mine':'reply';
  feed.append(p);if(feed.children.length>40)feed.firstChild.remove();feed.scrollTop=feed.scrollHeight
 }
 function ask(text){
  if(!text.trim())return;
  say(text,true);say(phase==='scan'?'正在核对本机文件，请等扫描完成后再提问。':answer(text,groups,data.disk))
 }
 $('#ask').onsubmit=ev=>{ev.preventDefault();ask($('#question').value);$('#question').value=''};
 for(const title of ['能清多少？','哪些受保护？','虚拟机怎么维护？']){
  const b=document.createElement('button');b.textContent=title;b.onclick=()=>ask(title);$('#prompts').append(b)
 }
 async function done(){
  if(phase==='busy'||phase==='closing')return;
  phase='closing';leave.disabled=true;buttons.replaceChildren();
  if(data.first)try{await call('finishIntro');data.first=false}catch(e){info(e.message)}
  d.close();d.replaceChildren();data.selected.clear();list()
 }
 leave.onclick=done;
 d.oncancel=e=>{e.preventDefault();if(phase==='review')choose();else done()};
 function next(title,action,css='primary'){
  const b=document.createElement('button');b.className=css;b.textContent=title;b.onclick=action;buttons.append(b);return b
 }
 function totals(rows){return rows.reduce((s,g)=>[s[0]+g.count,s[1]+g.size],[0,0])}
 function choose(){
  phase='choose';approved=[];buttons.replaceChildren();
  $('#step').textContent='2 / 3　选择待清理项';
  items.innerHTML=groups.map((g,i)=>'<div class="option"><input type="checkbox" aria-label="选择 '+esc(g.name)+'" data-n="'+i+'" '+(picked.has(g.id)?'checked':'')+'>'+fileRows(g)+'</div>').join('')+
   '<p class="warn">'+esc(data.warnings.join(' · '))+'</p>';
  const check=next('核对清单',review);
  function count(){
   const [n,b]=totals(groups.filter(g=>picked.has(g.id)));
   check.disabled=!n;check.textContent=n?'核对清单 · '+size(b):'请先勾选'
  }
  items.onchange=e=>{
   if(phase!=='choose'||!e.target.matches('input[data-n]'))return;
   const id=groups[+e.target.dataset.n].id;e.target.checked?picked.add(id):picked.delete(id);count()
  };count()
 }
 function review(){
  if(phase!=='choose'||!picked.size)return;
  phase='review';approved=groups.filter(g=>picked.has(g.id));const [n,b]=totals(approved);
  $('#step').textContent='3 / 3　最后核对';
  items.innerHTML='<p class="warn">将永久删除 '+n+' 个文件，占用 '+size(b)+'。无法从废纸篓恢复。</p>'+approved.map(fileRows).join('');items.scrollTop=0;
  items.querySelector('details').open=true;
  buttons.replaceChildren();next('返回调整',choose,'btn');next('确认永久删除',execute,'primary danger');
  say('请核对右侧具体文件。只有点击红色确认按钮才会清理。')
 }
 async function execute(){
  if(phase!=='review'||!approved.length)return;
  phase='busy';leave.disabled=true;buttons.replaceChildren();data.working=true;controls();
  $('#step').textContent='正在重新核对文件…';
  try{
   const r=await call('clean',approved.map(g=>g.id));
   const text='已清理 '+r.count+' 个文件，跳过 '+r.skipped+' 个。可用空间 '+gb(r.before)+' GB → '+gb(r.after)+' GB。'+delta(r);
   say(text);$('#step').textContent='清理结果';items.textContent=text;
  }catch(e){
   $('#step').textContent='清理未完成';items.textContent=e.message;say('请重新扫描核对状态，旧清单已失效。')
  }finally{
   data.working=false;approved=[];picked.clear();groups=[];
   try{await status();await scan();groups=data.groups}catch(e){say(e.message)}
   phase='result';leave.disabled=false;buttons.replaceChildren();next('完成',done)
  }
 }
 async function inspect(){
  phase='scan';items.innerHTML='<div class="busy">'+svg('scan',24,'spin')+'核对缓存和使用状态…</div>';buttons.replaceChildren();
  await scan();
  if(!d.open||phase!=='scan'||feed!==$('#messages'))return;
  groups=data.groups;
  if(data.scanError){
   phase='error';$('#step').textContent='扫描未完成';items.textContent=data.scanError;say('本次扫描遇到问题。请检查权限后重试。');next('重新扫描',inspect);return
  }
  const [n,b]=totals(groups);
  say('目前可用 '+gb(data.disk.free)+' GB。'+(n?'有 '+n+' 个候选文件，占用 '+size(b)+'。展开各组可看路径，默认全部不选。':'没有符合清理条件的文件。无需删除，可以结束向导。'));
  if(n)choose();
  else{
   phase='empty';$('#step').textContent='扫描完成';
   items.innerHTML='<div class="busy">'+icon('ok')+'<b>没有待清理文件</b></div><p class="warn">'+esc(data.warnings.join(' · '))+'</p>';
   next('查看项目占用',async()=>{await done();action('tab',1)},'btn');next('完成',done)
  }
 }
 say('我会检查这台 Mac 的开发缓存与日志。扫描不会删除文件。可以随时问我有哪些文件需要保留。');
 await inspect()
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
