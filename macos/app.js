'use strict';
const $=s=>document.querySelector(s);
const icons={
 compass:'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 1 1 19 0ZM16.5 7.5l-2.9 6.1-6.1 2.9 2.9-6.1z',
 eye:'M2 12Q12-4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
 download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
 photo:'M3 4h18v16H3zM3 17l5-5 4 4 4-6 5 7M8 8h.1',
 table:'M4 4h16v16H4zM4 10h16M4 15h16M10 10v10',
 disk:'M4 4h16l2 10v5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5L4 4ZM2 14h20M6 17h.1M10 17h.1',
 home:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
 folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM3 10h18',
 time:'M3 12a9 9 0 1 1 2 6M3 5v7h6M12 7v5l4 2',
 clock:'M3 12a9 9 0 1 1 18 0 9 9 0 0 1-18 0ZM12 7v5l4 2',
 auto:'M12 3c1 6 3 8 9 9-6 1-8 3-9 9-1-6-3-8-9-9 6-1 8-3 9-9ZM19 2v5m-2.5-2.5h5M5 17v5m-2.5-2.5h5',
 shield:'M12 2 4 5v7c0 5 5 9 8 10 3-1 8-5 8-10V5zM8.5 12l2.5 2.5 5-5',
 ok:'M4 12l5 5L20 6',scan:'M4 9a8.6 8.6 0 0 1 14-4l3 4m0-6v6h-6m5 6a8.6 8.6 0 0 1-14 4l-3-4m0 6v-6h6',
 right:'M9 5l7 7-7 7',code:'m8 6-6 6 6 6m8-12 6 6-6 6m-2-15-4 18',
 log:'M5 3h10l4 4v14H5zM9 12h6M9 16h6M14 3v5h5',
 find:'M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h7m3-1h6v6m0-6L10 14',
 chart:'M4 20V9m8 11V4m8 16v-7'
};
function svg(name,size=18,cls=''){return '<svg class="'+cls+'" width="'+size+'" height="'+size+'" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>'}
const esc=t=>String(t).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const size=b=>Math.abs(b)>=1e9?(b/1e9).toFixed(2)+' GB':Math.abs(b)>=1e6?(b/1e6).toFixed(1)+' MB':Math.abs(b)>=1000?(b/1000).toFixed(1)+' KB':b+' B';
const gb=n=>(n/1e9).toFixed(2);
const short=p=>esc(p.replace(/^\/Users\/[^/]+/,'~'));
const icon=(s,c='')=>'<span class="icon '+c+'">'+svg(s,21)+'</span>';
const data={rules:[],groups:[],warnings:[],history:[],selected:new Set(),tab:0};
const tabs=[['home','磁盘概览','查看真实可用空间与清理建议'],['folder','项目占用','按目录占用排序，可在访达中定位。共享空间可能重复统计。'],['auto','自动清理','只在本机运行，可随时关闭。'],['time','清理记录','保留最近 90 次清理记录，数据仅存于本机。'],['shield','项目规则','按项目管理自动清理范围，点击项目查看规则和保护项。'],['log','一次性文件','选择项目或文件夹，点击文件名查看详情。'],['log','空间日报','每天 09:00 汇总昨天的变化，查看用途和清理建议。']];
const pending=new Map();let seq=0;
function call(op,arg=null){return new Promise((resolve,reject)=>{let token=++seq;pending.set(token,{resolve,reject});window.webkit.messageHandlers.care.postMessage({op,arg,token})})}
window.receive=(token,payload)=>{let c=pending.get(token);if(!c)return;pending.delete(token);payload.error?c.reject(Error(payload.error)):c.resolve(payload)};
let timer;
function info(msg){clearTimeout(timer);$('#toast').hidden=false;$('#toast').textContent=msg;timer=setTimeout(()=>$('#toast').hidden=true,5500)}
function modal(title,body,buttons=''){let d=$('dialog');$('#dialogbody').innerHTML='<h2>'+title+'</h2>'+body+'<div class="buttons"><button class="btn" data-do="close">'+(buttons?'取消':'知道了')+'</button>'+buttons+'</div>';if(!d.open)d.showModal()}
function warningText(delta){
 if(delta===0)return '正好达到预警线';
 return (delta<0?'低于预警线 ':'高于预警线 ')+(Math.abs(delta)<5e6?'不足 0.01':gb(Math.abs(delta)))+' GB'
}
function warningState(){
 const field=$('#warningField');
 if(!field)return;
 const raw=field.value.trim(),n=Number(raw),max=Math.floor(data.disk.total/1e7)/100;
 const ok=/^[0-9]{1,10}(?:[.][0-9]{1,2})?$/.test(raw)&&n>0&&n<=max;
 const delta=data.disk.free-Math.round(n*100)*1e7;
 $('#warningSave').disabled=!ok||data.savingWarning;
 field.setAttribute('aria-invalid',String(!ok));
 $('#warningPreview').className=!ok||delta<0?'warn':'good';
 $('#warningPreview').textContent=ok?'当前可用 '+gb(data.disk.free)+' GB，'+warningText(delta):'请输入 0.01 至 '+max+' GB，最多两位小数。';
 $('#warningPresets').querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(ok&&+b.dataset.i===n)));
 return ok?raw:null
}
window.showWarning=()=>{
 if($('#coach').open||$('dialog').open){if($('#warningField')&&$('dialog').open)$('#warningField').focus();else info('请先关闭当前对话框');return}
 const max=Math.floor(data.disk.total/1e7)/100;
 modal('设置可用空间预警值','<p>可用空间低于这个值时，首页与桌面卡片会变为橙色。清理计划和范围保持不变。</p>'+
  '<label class="warningInput"><input id="warningField" type="text" inputmode="decimal" aria-label="可用空间预警值，单位 GB" aria-describedby="warningPreview" value="'+data.warningGB+'"><strong>GB</strong></label>'+
  '<div id="warningPresets">'+[20,50,80,100].filter(n=>n<=max).map(n=>'<button class="btn" data-do="presetWarning" data-i="'+n+'">'+n+' GB'+(n===80?' · 默认':'')+'</button>').join('')+'</div>'+
  '<p id="warningPreview" aria-live="polite"></p>','<button id="warningSave" class="primary" data-do="saveWarning">保存预警值</button>');
 const field=$('#warningField');
 field.oninput=warningState;
 field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('#warningSave').click()}};
 warningState();field.focus();field.select()
};
async function saveWarning(){
 const input=warningState();
 if(!input||data.savingWarning)return;
 data.savingWarning=true;$('#warningSave').disabled=true;
 try{
  const res=await call('saveWarning',input);
  data.warningGB=res.warningGB;hero();
  if($('#warningField'))$('dialog').close();
  info('预警值已设为 '+data.warningGB+' GB')
 }finally{data.savingWarning=false;if($('#warningSave'))$('#warningSave').disabled=false}
}
function hero(){
 drawWatch();
 let d=data.disk;if(!d)return;
 let pct=100*d.free/d.total,margin=d.free-Math.round(data.warningGB*100)*1e7,low=margin<0;
 let waves=Array.from({length:20},(_,i)=>'<path d="M 280 '+(236+i*3)+' C 470 '+(155+i*6)+' 474 '+(12+i*8)+' 625 '+(38+i*8)+' S 745 '+(70+i*5)+' 890 '+(-42+i*9)+'"/>').join('');
 $('#hero').innerHTML='<svg class="waves" viewBox="0 0 840 210" preserveAspectRatio="none" stroke="#73ddbc" stroke-width=".85" fill="none">'+waves+'</svg><div class="left"><div class="flex"><small>磁盘可用空间</small><span class="pill '+(low?'low':'')+'">'+warningText(margin)+'</span></div><div class="number">'+gb(d.free)+' <span>GB</span></div><div class="metrics">'+[['总容量',gb(d.total)],['已使用',gb(d.total-d.free)]].map(x=>'<div><small>'+x[0]+'</small><strong>'+x[1]+' GB</strong></div>').join('')+'<div><button id="editWarning" data-do="warning" aria-label="设置可用空间预警值"><small>预警线 <span>设置</span></small><strong>'+data.warningGB+' GB</strong></button></div></div></div><div class="gauge"><svg viewBox="0 0 156 156" fill="none"><circle cx="78" cy="78" r="66" stroke="#ffffff24" stroke-width="12"/><circle cx="78" cy="78" r="66" stroke="'+(low?'#ffca80':'#85efbe')+'" stroke-width="12" stroke-linecap="round" transform="rotate(-90 78 78)" pathLength="100" stroke-dasharray="'+pct+' 100"/><circle cx="78" cy="78" r="54" stroke="#ffffff4a" stroke-dasharray="1 5"/></svg><div><b>'+pct.toFixed(1)+'%</b><small>可用比例</small></div></div>';
 $('#device').innerHTML=svg('disk',21)+'<div><b>启动磁盘</b>'+esc(d.method)+' · '+d.at.slice(11,16)+' 更新</div>';
}
function controls(){
 const n=data.selected.size,a=data.groups.filter(g=>data.selected.has(g.id));
 $('#chosen').innerHTML='已选 '+n+' 项　·　磁盘占用 <b>'+size(a.reduce((v,g)=>v+g.size,0))+'</b>';
 $('#clear').disabled=!n||data.working||data.scanning;
 $('#selectall').textContent=n===data.groups.length?'取消全选':'全选';
 $('#selectall').hidden=!data.groups.length||data.scanning;
 $('#refresh').disabled=!!(data.scanning||data.working||data.tab===6&&data.reporting||data.tab===1&&data.loading||data.tab===4&&data.fetchingProjects||data.tab===5&&data.fetchingOutputs);
 $('#refresh').innerHTML=svg('scan',16,$('#refresh').disabled?'spin':'')+(['重新扫描','刷新排行','刷新状态','刷新记录','刷新项目','刷新文件','刷新日报'][data.tab]);
}
function retention(days){return days===2?'保留 2 个自然日':days===0?'次日到期':'闲置超过 '+days+' 天'}
function ruleIcon(k){return k==='web'?icon('disk','purple'):k==='output_image'?icon('photo','blue'):k.endsWith('log')?icon('log','gold'):k==='temp'?icon('folder','blue'):icon('code',k==='swift'?'purple':'blue')}
function list(){
 let a=data.groups;
 $('#scaninfo').textContent=data.scanning?'正在核对文件和进程…':data.scanAt?'扫描于 '+data.scanAt.slice(11):'';
 let body=a.map((g,i)=>'<div class="row"><input aria-label="选择'+esc(g.name)+'" type="checkbox" data-index="'+i+'" '+(data.selected.has(g.id)?'checked':'')+'>'+ruleIcon(g.key)+'<div class="info"><b>'+esc(g.name)+'<span class="tag '+(!g.auto?'grey':'')+'">'+(g.project&&g.key!=='release'?'项目规则':g.auto?'可自动':'仅手动')+'</span></b><p class="clip" title="'+esc(g.root)+'">'+short(g.root)+'</p></div><div class="size"><strong>'+size(g.size)+'</strong><p>'+g.count+' 个文件</p></div><button class="plain" aria-label="查看清单" data-do="detail" data-i="'+i+'">'+svg('right')+'</button></div>').join('');
 if(data.scanning)body='<div class="row empty">'+svg('scan',23,'spin')+'<div class="info"><b>正在检查本地缓存</b><p>扫描期间不会删除任何文件。</p></div></div>';
 else if(data.scanError)body='<div class="row empty"><div class="info"><b>本次扫描未完成</b><p>'+esc(data.scanError)+'</p></div></div>';
 else if(!body)body='<div class="row empty">'+icon('ok')+'<div class="info"><b>暂无符合条件的文件</b><p>近期使用的缓存和受保护的文件会保留。</p></div><button class="text" data-do="tab" data-i="2">查看规则 '+svg('right',15)+'</button></div>';
 $('#groups').innerHTML=body;
 $('#notice').innerHTML=svg('shield',16)+'<div>只处理符合规则的缓存、日志和一次性文件，跳过源码、数据库、备份和废纸篓。'+(data.warnings.length?'<br>'+esc(data.warnings.join(' · ')):'')+'</div>';
 if(!data.scanning&&!data.scanError&&!body.includes('未完成')&&!a.length)$('#notice').innerHTML+='<button class="text" style="flex-shrink:0" data-do="tab" data-i="1">查看项目占用 '+svg('right',15)+'</button>';
 const last=data.history[0];
 $('#last').innerHTML=data.scanning&&!last?'':'<div class="row panel">'+icon(last?'time':'clock','blue')+'<div class="info"><b>'+esc(last?receiptTitle(last):data.enabled?'已开启每日清理':'每日清理已关闭')+'</b><p>'+esc(last?last.at+' · '+receiptBrief(last):data.enabled?'每天 08:00 检查已开启的规则。':'可以在自动清理中设置每日任务。')+'</p></div><button class="text" data-do="tab" data-i="'+(last?3:2)+'">'+(last?'查看记录':'管理计划')+svg('right',15)+'</button></div>';
 controls()
}
function details(i){
 const g=data.groups[i];
 modal(esc(g.name)+' · '+size(g.size),'<p class="path">'+esc(g.root)+'</p><p>'+esc(g.desc)+'，'+retention(g.days)+'。共 '+g.count+' 个文件。</p><div class="filelist">'+g.files.map(([p,n])=>'<div><span>'+esc(p)+'</span><small>'+size(n)+'</small></div>').join('')+'</div>','<button class="btn" data-do="locate" data-i="'+i+'">在访达中查看</button><button class="primary" data-do="choose" data-i="'+i+'">'+(data.selected.has(g.id)?'移出选择':'加入选择')+'</button>')
}
function delta(row){
 if(row.action==='trash')return '未永久删除';
 if(row.delta==null)return row.count?'无可比读数':'未删除';
 return row.delta===0?'净变化为零':(row.delta>0?'净增 ':'净减 ')+size(Math.abs(row.delta))
}
function receiptTitle(r){
 if(r.action==='trash')return '已移到废纸篓 · '+r.details[0][0]+' 1 项';
 const result=r.skipped?(r.count?'部分完成':'全部跳过'):r.count?'完成':'没有符合条件的文件';
 return (r.auto?'自动清理':'手动清理')+' · '+result
}
function receiptBrief(r){
 if(r.action==='trash')return '「'+r.details[0][1].split('/').at(-1)+'」可恢复，清空前仍占用空间';
 const images=(r.details||[]).reduce((sum,[kind,path,n])=>sum+(/输出图片|日报图/.test(kind)||/\.(png|gif|webp|jpe?g)$/i.test(path)?n:0),0);
 return '永久删除 '+r.count+' 个文件'+(images?'（含 '+images+' 张图片）':'')+'，跳过 '+r.skipped+' 个'+(r.processed!=null?'，已删除文件占用 '+size(r.processed):'')
}
function receiptMessage(r){
 const lines=[receiptTitle(r)+' · '+r.at,receiptBrief(r)];
 if(r.action==='trash')lines.push('文件占用 '+size(r.processed)+'，不计入已释放空间。');
 else{
  lines.push('可用空间 '+gb(r.before)+' GB → '+gb(r.after)+' GB，'+delta(r)+'。');
  if(r.skipped)lines.push('跳过原因 · '+((r.skipDetails||r.skips||[])[0]?.reason||'旧回执未记录具体原因'));
  if(r.warnings?.length)lines.push('扫描有范围限制，详见清理记录。')
 }
 if(r.recordError)lines.push(r.recordError);
 return lines.join('\n')
}
function receiptDetails(row){
 const files=(row.details||[]).map(([kind,path,n])=>'<div><span>'+esc(kind)+' · '+short(path)+'</span><small>'+n+' 个</small></div>');
 for(const x of row.skipDetails||[])files.push('<div><span>跳过 · '+short(x.path)+' · '+esc(x.reason)+'</span><small>'+x.count+' 个</small></div>');
 return '<div class="filelist">'+files.join('')+'</div><p>'+esc((row.warnings||[]).join(' · '))+'</p>'+(row.notes||[]).map(n=>'<p class="path">'+esc(n)+'</p>').join('')
}
function showReceipt(r){
 modal(esc(receiptTitle(r)),'<p>'+esc(receiptMessage(r).split('\n').slice(1).join('\n')).replace(/\n/g,'<br>')+'</p><p>'+esc(r.at)+'</p>'+receiptDetails(r))
}
function renderUsage(query=''){
 let rows=data.rows||[],max=rows[0]?.size||1;
 $('#usage').innerHTML=rows.map((r,i)=>![r.name,...(r.paths||[r.path])].some(v=>v.toLowerCase().includes(query.toLowerCase()))?'':'<div class="row">'+icon(i===0?'disk':'folder',r.kind.includes('保护')?'purple':'blue')+'<div class="info"><b class="clip" title="'+esc(r.path)+'">'+esc(r.name)+'</b><p class="clip">'+esc(r.kind)+(r.paths?.length>1?'':(' · '+short(r.path)))+'</p><div class="bar"><i style="width:'+Math.max(.3,r.size*100/max)+'%"></i></div></div><div class="size"><strong>'+(r.partial?'≥ ':'')+size(r.size)+'</strong><p>'+(r.change==null?'首次统计':(r.change===0?'无变化':(r.change>0?'+':'−')+size(Math.abs(r.change))))+'</p></div><button data-do="locate" data-i="'+i+'" class="plain" aria-label="在访达中显示">'+svg('find')+'</button></div>').join('')||'<div class="block">没有匹配的项目</div>'
}
const modes={auto:'自动清缓存',manual:'仅手动',protect:'全部保护'};
function projectList(){
 const el=$('#projects');
 if(!el)return;
 const query=$('#projectQuery').value.trim().toLowerCase();
 const filter=$('#projectFilter').value;
 el.innerHTML=data.projects.map((r,i)=>{
  const m=r.members,review=m.some(x=>x.review.length);
  if(![r.name,...m.map(x=>x.path)].some(x=>x.toLowerCase().includes(query)) || filter && (filter==='review'?!review:filter!==r.mode))return '';
  const blocked=m.filter(x=>x.reason).length,matched=m.filter(x=>x.found.length).length;
  const note=r.mode==='protect'?'本项目不参与清理':blocked?blocked+' 个目录暂时跳过':matched?matched+' 个目录有对应规则':'暂无匹配缓存';
  const label=m.length===1?short(m[0].path):m.length+' 个目录 · 含 '+m.filter(x=>x.worktree).length+' 个工作树 · 共用一条规则';
  return '<button class="row project" data-do="project" data-i="'+i+'">'+icon(r.mode==='protect'?'shield':'folder',r.mode==='auto'?'blue':'purple')+
    '<div class="info"><b class="clip">'+esc(r.name)+'</b><p class="clip">'+label+'</p></div>'+
    '<div class="size"><span class="tag '+(r.mode==='auto'?'':'grey')+'">'+modes[r.mode]+'</span><p class="'+(blocked?'warn':'')+'">'+esc(note)+'</p></div>'+svg('right',16)+'</button>'
 }).join('')||'<div class="block">没有匹配的项目</div>';
}
function projectPage(){
 const sec=$('#secondary');
 if(!data.projects){sec.innerHTML='<div class="panel busy">'+svg('scan',24,'spin')+'<p>正在核实 Git 忽略规则和本机挂载…</p></div>';return}
 const rows=data.projects;
 sec.innerHTML='<div class="policy-banner"><div><h2>'+rows.length+' 个项目 · '+rows.reduce((n,r)=>n+r.members.length,0)+' 个目录</h2><p>每日任务'+(data.enabled?'已开启 · 08:00':'已关闭')+'　新仓库自动发现，同一项目共用规则。</p></div><button class="btn" data-do="plan">'+svg('clock',17)+'预览下次清理</button></div>'+
 '<div class="toolbar"><input id="projectQuery" class="filter" placeholder="按项目名称或路径搜索" aria-label="搜索项目"><select id="projectFilter" aria-label="筛选项目"><option value="">全部项目</option>'+Object.entries(modes).map(([k,v])=>'<option value="'+k+'">'+v+' · '+rows.filter(r=>r.mode===k).length+'</option>').join('')+'<option value="review">有只读提醒</option></select><button class="text" data-do="roots">扫描目录</button><button class="text" data-do="guide">'+svg('shield',16)+'规则说明</button></div>'+
 (data.projectWarnings.length?'<p class="warn">'+esc(data.projectWarnings.join(' · '))+'</p>':'')+
 '<div class="panel" id="projects"></div>';
 $('#projectQuery').value=data.query||'';$('#projectFilter').value=data.filter||'';
 $('#projectQuery').oninput=e=>{data.query=e.target.value;projectList()};
 $('#projectFilter').onchange=e=>{data.filter=e.target.value;projectList()};
 projectList()
}
async function loadProjects(){
 if(data.fetchingProjects)return;
 data.fetchingProjects=true;controls();
 try{
  let res=await call('projects');
  data.roots=res.roots;data.extra=res.extra;data.projects=res.projects;data.projectWarnings=res.warnings;
  if(data.tab===4)projectPage()
 }catch(e){if(data.tab===4)$('#secondary').innerHTML='<div class="note">项目核对失败，请刷新重试。'+esc(e.message)+'</div>';info(e.message)}
 finally{data.fetchingProjects=false;controls()}
}
function projectDetail(i){
 const r=data.projects[i];data.currentProject=r;
 const members=r.members.map((m,j)=>{
  const items=m.found.map(f=>{
   const state=r.mode==='protect'?'已保护':f.reason||(r.mode==='auto'&&f.days!==null?'自动 '+retention(f.days)+' · ':'')+'手动 '+retention(f.manual);
   return '<div class="rule"><div><b>'+esc(f.path)+'</b><p>'+esc(f.desc)+'</p></div><span class="tag '+(f.reason||r.mode!=='auto'?'grey':'')+'">'+esc(state)+'</span></div>'
  }).join('')||'<p>没有匹配的缓存目录</p>';
  const review=m.review.map(([name,reason])=>'<div class="rule"><b>'+esc(name)+'</b><p>'+esc(reason)+'</p></div>').join('');
  return '<details class="member" '+(r.members.length===1?'open':'')+'><summary>'+esc(m.name)+(m.worktree?' · 工作树':'')+(m.reason?' · 暂时跳过':'')+'</summary>'+
   '<div class="flex"><p class="path">'+short(m.path)+'</p><button class="text" data-do="revealProject" data-i="'+j+'">访达</button></div>'+
   (m.reason?'<p class="warn">'+esc(m.reason)+'</p>':'')+items+review+(m.guide?'<p>开发时请遵循该目录的 AGENTS.md</p>':'')+'</details>'
 }).join('');
 const relevant=data.groups.some(g=>r.members.some(m=>m.path===g.project));
 modal(esc(r.name),'<p>统一管理 '+r.members.length+' 个目录。同一仓库新增的工作树也将继承这条规则。</p><div class="choices">'+Object.entries(modes).map(([k,v])=>'<label><input type="radio" name="mode" value="'+k+'" '+(r.setting===k?'checked':'')+'>'+v+'</label>').join('')+'</div>'+
 '<p>生效方式 · '+modes[r.mode]+(r.changed?'（仓库来源有变，请核实后重新保存）':r.setting!==r.mode?'（上级项目或 Git 异常限制）':'')+'。仅手动排除每日任务，全部保护同时排除手动清理。</p>'+
 '<div class="policies"><h3>目录与工作树 · 展开核对</h3>'+members+'</div>'+
 '<p>按目录检查占用与 Git 状态。只清理指定的过期文件，保留源码、备份和工作树。</p>',
 (relevant?'<button class="btn" data-do="pickProject">选中项目待清理项</button>':'')+'<button class="primary" data-do="save">保存项目规则</button>')
}
function rootList(msg=''){
 const builtin=data.roots.map(p=>'<p class="path">'+short(p)+'</p>').join('');
 const extra=data.extra.map((p,i)=>'<div class="rule"><p class="path">'+short(p)+'</p><button class="text" data-do="dropRoot" data-i="'+i+'">停止扫描</button></div>').join('');
 modal('自动发现项目','<p>打开工具、刷新项目和执行每日计划时，检查下列目录及其向下四层的 Git 仓库。新增目录默认仅手动，同一仓库已有的明确设置优先。</p><div class="policies"><h3>自选开发目录</h3>'+(extra||'<p>可以添加存放多个项目的父目录，也可直接选择 Git 项目。</p>')+'<h3>默认目录</h3>'+builtin+'</div><p id="rootMessage">'+esc(msg||'停止扫描仅移除自选入口，不删除文件。默认范围仍然有效。')+'</p>','<button class="primary" data-do="addRoot">添加开发目录</button>')
}
async function rootAction(op,i){
 if(op==='roots')return rootList();
 if(data.working)return;
 data.working=true;controls();
 try{
  const res=await call(op,op==='dropRoot'?data.extra[i]:null);
  if(res.cancelled)return;
  data.rows=null;await loadProjects();
  rootList(op==='addRoot'?'已添加，今后会自动发现新项目。':'已移除自选入口。')
 }catch(e){rootList(e.message)}
 finally{data.working=false;controls();scan()}
}
function guide(){
 modal('开发与清理规则','<div class="policies"><h3>每天 08:00 · 检查昨天及更早的文件</h3><p>仅在 Git 忽略、没有跟踪文件且项目空闲时，清理 .tmp 根目录内指定的调试日志和编译缓存、.build/swiftcache 模块、pytest 的 nodeids 和 stepwise。系统级 Go 和 Python 缓存独立管理。</p><h3>一次性文件</h3><p>output 和 outputs 的图片保留今天和昨天两天，.tmp 下的日报图保留 3 天，其他一次性文件保留 7 天。查看「一次性文件」可核对判断理由或设置保留。</p><h3>开发结束立即收尾</h3><p>临时内容写进 .tmp/，子任务与发布结束时核实并清除本次产物。复用依赖，单文件超过 100 MB 先确认。Git 管理版本，不复制生产包。</p><h3>仅提示，不会代替你删除</h3><p>发布前合并至 GitHub 主线。上线、推送与工作区状态未核实前保留工作树。依赖、构建目录、发布包和备份需人工核对。数据库、锁文件、配置、源码、上传资料、Colima 和废纸篓受保护。</p><button class="text" data-do="readme">在访达中显示 README.md →</button></div>')
}
async function policyAction(op,i){
 if(op==='guide')guide();
 if(op==='readme')window.webkit.messageHandlers.care.postMessage({op:'readme',token:0});
 if(op==='project'){if(data.fetchingProjects)return info('正在刷新项目，请稍候');projectDetail(i)}
 if(op==='revealProject')window.webkit.messageHandlers.care.postMessage({op:'finder',arg:data.currentProject.members[i].path,token:0});
 if(op==='pickProject'){
  const paths=new Set(data.currentProject.members.map(m=>m.path));
  data.selected=new Set(data.groups.filter(g=>paths.has(g.project)).map(g=>g.id));$('dialog').close();action('tab',0)
 }
 if(op==='save'&&!data.working){
  const selected=$('input[name=mode]:checked').value;
  data.working=true;controls();
  try{
   const res=await call('policy',[data.currentProject.id,selected]);$('dialog').close();
   info('生效方式 · '+modes[res.mode]);await loadProjects()
  }catch(e){$('dialog').close();info(e.message)}
  finally{data.working=false;controls();scan()}
 }
 if(op==='plan'&&!data.planning){
  data.planning=true;
  modal('自动清理预览','<p>正在核对文件、保留期和使用状态…</p>');
  const target=$('#dialogbody h2');
  try{
   const r=await call('plan');
   if(!$('dialog').open||target!==$('#dialogbody h2'))return;
   modal('自动清理预览 · '+size(r.groups.reduce((v,g)=>v+g.size,0)),
    '<p>'+(data.enabled?'每天 08:00 执行。':'每日任务当前关闭。')+'按此刻条件计算，实际执行时会重新核验。本次预览不删除文件。</p>'+
    (r.groups.length?'<div class="filelist">'+r.groups.map(g=>'<details><summary>'+esc(g.name)+' · '+g.count+' 个 · '+size(g.size)+'</summary><p class="path">'+short(g.root)+'</p>'+g.files.map(([p,n])=>'<div><span>'+esc(p)+'</span><small>'+size(n)+'</small></div>').join('')+'</details>').join('')+'</div>':'<div class="note">目前没有满足自动清理条件的文件。</div>')+
    '<p>'+esc(r.warnings.join(' · '))+'</p>'+(r.notes||[]).map(n=>'<p class="path">'+esc(n)+'</p>').join(''))
  }catch(e){if(target===$('#dialogbody h2'))modal('无法预览','<p>'+esc(e.message)+'</p>')}
  finally{data.planning=false}
 }
}

const outputKinds={once:'一次性',review:'待确认',keep:'已保留',protected:'受保护'};
function outputLabel(x){
 if(x.kind!=='once')return outputKinds[x.kind];
 if(x.busy)return '暂时跳过';
 if(!x.old)return '保留期内';
 return x.automatic&&data.enabled?'下次自动清理':'可手动清理'
}
// Tree identity comes from the project group and full folder, never its display name.
const browserState={expanded:new Set(),selected:'',collapsed:false,nodes:[],lookup:new Map()};
function indexOutputs(items){
 const tree=browserState;
 tree.lookup.clear();tree.nodes=[];
 function node(key,label,path,parent){
  if(!tree.lookup.has(key)){
   const n={key,label,path,parent,index:tree.nodes.length,children:[],ids:[]};
   tree.lookup.set(key,n);tree.nodes.push(n);
   if(parent)parent.children.push(n);
  }
  return tree.lookup.get(key)
 }
 const all=node('','全部项目','',null);
 items.forEach((x,i)=>{
  let n=node(x.projectID,x.project,x.root,all);
  all.ids.push(i);n.ids.push(i);
  const start=x.root.lastIndexOf('/');
  let path=x.root.slice(0,start);
  const parts=x.path.slice(start+1).split('/').slice(0,-1);
  for(const part of parts){
   path+='/'+part;
   n=node(JSON.stringify([x.projectID,path]),part,path,n);
   n.ids.push(i);
  }
 });
 for(const n of tree.nodes){
  // Different worktrees often have identically named output roots.
  const names=new Map();
  for(const child of n.children){
   if(!names.has(child.label))names.set(child.label,[]);
   names.get(child.label).push(child)
  }
  for(const siblings of names.values()){
   if(siblings.length<2)continue;
   const parents=siblings.map(child=>child.path.split('/').slice(0,-1));
   for(let depth=1;;depth++){
    const labels=parents.map(parts=>parts.slice(-depth).join('/'));
    if(new Set(labels).size===labels.length||parents.every(parts=>depth>=parts.length)){
     siblings.forEach((child,i)=>child.label+=' · '+labels[i].replace(/^\/Users\/[^/]+/,'~'));
     break
    }
   }
  }
  n.children.sort((a,b)=>a.label.localeCompare(b.label,'zh-CN',{numeric:true}))
 }
 if(!tree.lookup.has(tree.selected))tree.selected='';
 for(const key of tree.expanded)if(!tree.lookup.has(key))tree.expanded.delete(key)
}
function renderTree(){
 const tree=browserState,el=$('#projectTree'),open=!tree.collapsed;
 el.hidden=data.tab!==5;
 document.body.classList.toggle('treeClosed',!el.hidden&&tree.collapsed);
 if(el.hidden)return;
 const top=el.querySelector('.branches')?.scrollTop||0;
 function branch(n,depth){
  const children=n.parent&&n.children.length>0,expanded=tree.expanded.has(n.key);
  return '<div class="branch '+(tree.selected===n.key?'chosen':'')+'" style="padding-left:'+Math.min(13*depth,68)+'px">'+
   (children?'<button class="caret" aria-label="'+(expanded?'折叠':'展开')+esc(n.label)+'" aria-expanded="'+expanded+'" data-do="outExpand" data-i="'+n.index+'">'+svg('right',13)+'</button>':'<span class="caret"></span>')+
   '<button class="folderLink" data-do="outFolder" data-i="'+n.index+'" title="'+esc(n.label)+'　'+short(n.path)+'" aria-current="'+(tree.selected===n.key)+'">'+svg(n.parent?'folder':'home',16)+'<span class="clip">'+esc(n.label)+'</span><small>'+n.ids.length+'</small></button></div>'+
   (expanded?n.children.map(child=>branch(child,depth+1)).join(''):'')
 }
 const root=tree.nodes[0];
 const toggle=open?'收起项目栏':'展开项目栏';
 el.innerHTML='<button class="treeTitle" data-do="outTree" aria-label="'+toggle+'" title="'+toggle+'" aria-expanded="'+open+'">'+
 (open?'项目'+(root?'<small>'+root.children.length+'</small>':''):'')+svg('right',16)+'</button>'+
 (open?'<div class="branches">'+(root?branch(root,0)+root.children.map(n=>branch(n,0)).join(''):'正在读取…')+'</div>':'');
 if(open)el.querySelector('.branches').scrollTop=top
}
function folderAction(op,i){
 const tree=browserState;
 if(op==='outTree'){
  tree.collapsed=!tree.collapsed;renderTree();return
 }
 const n=tree.nodes[i];
 if(!n)return;
 if(op==='outExpand'){
  if(tree.expanded.has(n.key))tree.expanded.delete(n.key);else tree.expanded.add(n.key);
  renderTree();return
 }
 tree.selected=n.key;tree.collapsed=false;
 for(let parent=n;parent?.parent;parent=parent.parent)tree.expanded.add(parent.key);
 outputPage();window.scrollTo(0,0);
 $('#projectTree .chosen')?.scrollIntoView({block:'nearest'})
}
function breadcrumbs(n){
 const links=[];
 for(let p=n;p;p=p.parent)links.unshift('<button class="clip" title="'+esc(p.label)+'" data-do="outFolder" data-i="'+p.index+'">'+esc(p.label)+'</button>');
 return '<div class="crumbs">'+links.join(svg('right',13))+'<span id="scopeSize"></span></div>'
}
function fileButtons(x,i,detail=false){
 const button=(op,symbol,label)=>'<button class="'+(detail?'btn':'fileAction')+'" data-do="'+op+'" data-i="'+i+'" title="'+label+'" aria-label="'+label+' '+esc(x.name)+'">'+svg(symbol,17)+(detail?label:'')+'</button>';
 return x.offline?button('outFetch','download','从 iCloud 下载'):button('outPreview','eye','预览')+button('outSave','download','下载副本')
}
function outputList(){
 const q=data.outputSearch?.trim().toLowerCase()||'',filter=data.outputFilter||'';
 const tree=browserState,scope=tree.lookup.get(tree.selected),groups=new Map();
 let count=0,bytes=0;
 for(const i of scope.ids){
  const x=data.outputs.items[i];
  if(q&&![x.path,x.project,x.type,x.why].join(' ').toLowerCase().includes(q))continue;
  if(filter&&!(filter==='ready'?x.ready:x.kind===filter))continue;
  count++;bytes+=x.size;
  if(!groups.has(x.projectID))groups.set(x.projectID,[]);
  const age=x.expires?esc(x.expires.slice(5))+' 到期':x.rule==='output_image'?'保留中':x.age?'闲置 '+x.age+' 天':'最近 24 小时';
  const type=x.type==='图片'?'photo':x.type==='表格'?'table':'log';
  const parent=x.path.slice(0,-x.name.length-1);
  const folder=parent.slice(x.root.lastIndexOf('/')+1);
  groups.get(x.projectID).push('<div class="row outputRow"><button class="project" data-do="outInfo" data-i="'+i+'" title="'+short(x.path)+'">'+
   icon(type,type==='photo'?'blue':type==='table'?'':'gold')+
   '<div class="info"><b class="clip">'+esc(x.name)+'</b><p class="clip">'+esc(folder)+' · '+esc(x.offline?'等待下载':x.busy||x.why)+'</p></div><div class="size"><span class="tag '+(x.kind==='once'?'':'grey')+'">'+outputLabel(x)+'</span><p>'+age+' · '+size(x.size)+'</p></div></button>'+fileButtons(x,i)+'</div>')
 }
 $('#scopeSize').textContent=count+' 个文件 · '+size(bytes);
 $('#outputRows').innerHTML=Array.from(groups,([id,rows])=>{
  const n=tree.lookup.get(id);
  return (scope.parent?'':'<button class="groupHead" data-do="outFolder" data-i="'+n.index+'">'+svg('folder',16)+'<span class="clip">'+esc(n.label)+'</span><small>'+rows.length+'</small>'+svg('right',13)+'</button>')+rows.join('')
 }).join('')||'<div class="block">当前没有符合筛选条件的文件</div>'
}
function outputPage(){
 const el=$('#secondary'),r=data.outputs;
 if(!r||data.fetchingOutputs){el.innerHTML='<div class="panel busy">'+svg('scan',24,'spin')+'正在核对输出目录和文件时间…</div>';return}
 renderTree();
 const scope=browserState.lookup.get(browserState.selected);
 const list=scope.ids.map(i=>r.items[i]),ready=list.filter(x=>x.ready);
 el.innerHTML='<div class="policy-banner"><div><h2>输出图片 2 天 · 临时日报图 3 天 · 其他 7 天</h2><p>一次性文件规则'+(r.enabled?'已开启':'已关闭')+' · 每日任务'+(data.enabled?'已开启':'已关闭')+' · 全部项目到期 '+r.items.filter(x=>x.ready).length+' 个</p></div><button class="btn" data-do="outSwitch">'+(r.enabled?'关闭此规则':'开启此规则')+'</button></div>'+
 (r.uiProjects||[]).map((p,i)=>'<p class="outputHint">'+esc(p.name)+' · 临时界面图 '+(p.enabled?'已纳入 2 天规则':'默认保留')+'　<button class="text" data-do="outUI" data-i="'+i+'">'+(p.enabled?'停止纳入':'设置范围')+'</button></p>').join('')+
 breadcrumbs(scope)+'<div class="toolbar"><input class="filter" id="outputSearch" aria-label="搜索文件" placeholder="在当前范围搜索文件、路径或类型"><select id="outputFilter" aria-label="文件状态"><option value="">全部 '+list.length+' 个</option>'+Object.entries(outputKinds).map(([k,t])=>'<option value="'+k+'">'+t+' · '+list.filter(x=>x.kind===k).length+'</option>').join('')+'<option value="ready">已到期 · '+ready.length+'</option></select><button class="text" data-do="plan">预览下次清理</button></div>'+
 '<p class="outputHint">眼睛图标可预览，向下箭头可下载。待确认和受保护的文件不会清理。</p>'+
 (r.warnings.length?'<p class="warn">'+esc(r.warnings.join(' · '))+'</p>'+(r.notes||[]).map(n=>'<p class="path">'+esc(n)+'</p>').join(''):'')+'<div class="panel" id="outputRows"></div>';
 $('#outputSearch').value=data.outputSearch||'';$('#outputFilter').value=data.outputFilter||'';
 $('#outputSearch').oninput=e=>{data.outputSearch=e.target.value;outputList()};
 $('#outputFilter').onchange=e=>{data.outputFilter=e.target.value;outputList()};
 outputList()
}
async function loadOutputs(quiet=false){
 if(data.fetchingOutputs)return;
 data.fetchingOutputs=true;controls();if(!quiet&&data.tab===5)outputPage();
 try{data.outputs=await call('outputs');indexOutputs(data.outputs.items)}
 catch(e){data.outputs=null;indexOutputs([]);renderTree();if(data.tab===5)$('#secondary').textContent=e.message;info(e.message)}
 finally{data.fetchingOutputs=false;controls();if(data.tab===5&&data.outputs)outputPage()}
}
function outputDetail(x,i){
 data.currentOutput=x;
 const keep=x.kind!=='protected'&&x.kind!=='keep',once=x.kind==='review';
 modal(esc(x.name),'<p class="path">'+short(x.path)+'</p><div class="note"><b>'+outputLabel(x)+' · '+esc(x.project)+' · '+size(x.size)+'</b><br>'+esc(x.why)+'<br>项目规则 · '+modes[x.mode]+(keep?' · '+retention(x.days):'')+(x.busy?'<br>'+esc(x.busy):'')+'</div>'+
 '<div class="fileOptions">'+fileButtons(x,i,true)+'</div><p>'+(x.rule==='output_image'?(x.expires?esc(x.expires)+' 到期，每日任务 08:00 检查，查看不延期。':'受保护图片没有自动清理日期。'):'访问、修改或属性变化都会重新计时。')+(keep?'符合项目设置且到期时可被永久清理。':'当前文件不会清理。')+'</p>',
 '<button data-do="outFind" class="btn">访达</button>'+(x.marked&&x.kind!=='protected'?'<button data-do="outReset" class="btn">恢复识别</button>':'')+(keep?'<button data-do="outKeep" class="btn">长期保留</button>':'')+(once?'<button data-do="outMark" class="primary">标为一次性</button>':''))
}
async function outputAction(op,i){
 if(data.working||data.fetchingOutputs)return;
 if(['outTree','outExpand','outFolder'].includes(op))return folderAction(op,i);
 if(op==='outInfo')return outputDetail(data.outputs.items[i],i);
 const fileOp={outPreview:'outputPreview',outSave:'outputSave',outFetch:'outputFetch'}[op];
 if(fileOp){
  const item=data.outputs.items[i],dialog=$('dialog'),details=dialog.open;
  data.working=true;controls();
  try{
   const result=await call(fileOp,item.id);
   if(result.cancelled)return;
   if(result.fetching){info('已请求下载，完成后请刷新列表。');return}
   if(details)dialog.close();
   if(result.saved)info('已保存到 '+result.saved);
   await loadOutputs(true);
   if(details&&data.tab===5&&data.outputs){
    const next=data.outputs.items.findIndex(x=>x.path===item.path&&x.fingerprint===item.fingerprint);
    if(next>=0)outputDetail(data.outputs.items[next],next)
   }
  }catch(e){if(details)dialog.close();info(e.message)}
  finally{data.working=false;controls()}
  return
 }
 const x=data.currentOutput;
 if(op==='outFind')return window.webkit.messageHandlers.care.postMessage({op:'finder',arg:x.path,token:0});
 if(op==='outSwitch'&&!data.outputs.enabled)return modal('开启一次性文件规则？','<p>每日计划会永久删除前天及更早的 output 和 outputs 图片（含子目录，不检查是否已另存）、闲置超过 3 天的 .tmp 日报图片和超过 7 天的其他一次性文件。此操作不会开启每日任务总开关。待确认与受保护文件会保留。</p>','<button data-do="outEnable" class="primary">开启此规则</button>');
 if(op==='outMark'||op==='outReset')return modal(op==='outMark'?'确认标为一次性？':'恢复按文件名识别？','<p class="path">'+short(x.path)+'</p><p>按现有文件时间计算，'+retention(x.days)+'。符合规则时下次每日任务就可能永久删除。现在不会删除。</p>','<button data-do="'+(op==='outMark'?'outOnce':'outDefault')+'" class="primary">确认设置</button>');
 const project=data.outputs?.uiProjects?.[i];
 if(op==='outUI'&&project&&!project.enabled)return modal('将临时界面图纳入 2 天规则？','<p>'+esc(project.name)+' · 仅适用于 output 和 outputs 的任务编号目录。匹配图表验收、部门界面验收和原图微调版 PNG。部分文件名有“验收”，请确认这些是临时截图。</p><p>启用后，前天及更早的匹配图片可被每日计划永久删除。正式交付、原件、证据目录和长期保留项继续受保护。</p>','<button data-do="outUIEnable" data-i="'+i+'" class="primary">纳入此项目</button>');
 const args={outUI:[project?.id,'ui-off'],outUIEnable:[project?.id,'ui-on'],outSwitch:['schedule','off'],outEnable:['schedule','on'],outOnce:[x?.id,'once'],outDefault:[x?.id,'reset'],outKeep:[x?.id,'keep']}[op];
 if(!args)return;
 data.working=true;controls();
 try{await call('outputPref',args);$('dialog').close();info('设置已保存，没有删除文件。');await loadOutputs()}
 catch(e){$('dialog').close();info(e.message)}
 finally{data.working=false;controls();scan()}
}

function render(){
 const t=data.tab,sec=$('#secondary');
 $('#home').hidden=t!==0;$('footer').hidden=t!==0;sec.hidden=t===0;
 $('h1').textContent=tabs[t][1];$('#sub').textContent=tabs[t][2];
 $('nav').innerHTML='<button data-do="coach" aria-haspopup="dialog">'+svg('compass',19)+'清理向导</button>'+
  [0,6,1,2,3,4,5].map(i=>[...tabs[i],i]).map(([s,name,sub,i])=>'<button data-do="tab" data-i="'+i+'" class="'+(i===t?'on':'')+'">'+svg(s,19)+name+'</button>').join('');
 document.body.classList.toggle('filesOpen',t===5);renderTree();
 $('#auto').innerHTML='<span class="dot '+(data.enabled?'live':'')+'"></span>'+(data.enabled?'自动清理 · 每天 08:00':'自动清理已关闭');
 hero();list();
 if(t===1){
  sec.innerHTML=data.loading?'<div class="panel busy">'+svg('scan',25,'spin')+'<p>正在统计项目占用，请稍候…</p></div>':'<input class="filter" placeholder="搜索项目或目录" aria-label="搜索项目"><div class="panel" id="usage"></div><p style="margin-top:12px">比较上次查看时的占用。部分目录可能受访问权限限制。这里仅提供只读查看。</p>';
  if(!data.loading){renderUsage();$('.filter').oninput=e=>renderUsage(e.target.value)}
 }
 if(t===2)sec.innerHTML=(data.legacy&&!data.enabled?'<div class="note">旧版任务已暂停。请先预览新范围，确认后开启 08:00 计划。</div>':'')+'<div class="panel row block">'+icon('clock')+'<div class="info"><b>每日自动清理</b><p>每天 08:00 · 系统缓存与已启用的项目规则 · 无需打开窗口</p></div><button class="switch '+(data.enabled?'enabled':'')+'" role="switch" aria-label="每日自动清理" aria-checked="'+!!data.enabled+'" data-do="toggle"><i></i></button></div><div class="line"><h2>清理范围</h2><button data-do="plan">预览下次清理</button><button data-do="tab" data-i="4">管理项目规则 →</button></div><div class="panel">'+data.rules.map(([k,n,desc,days,auto])=>'<div class="row">'+ruleIcon(k)+'<div class="info"><b>'+esc(n)+'</b><p>'+esc(desc)+'</p></div><span class="muted">'+(['temp','swift','testcache'].includes(k)?'手动 '+days+' 天 · 自动次日':retention(days))+'</span><span class="tag '+(auto?'':'grey')+'">'+(['output_image','daily_image','oneoff'].includes(k)?'一次性规则':['temp','swift','testcache'].includes(k)?'项目规则':auto?'可自动':'仅手动')+'</span></div>').join('')+'</div><div class="note"><b>安全边界</b><br>仅处理已过保留期的指定文件。输出图片保留今天和昨天两个自然日。查看输出图片不延长保留期，修改、新建或更改属性会重新计时。其他文件同时检查最近访问时间。不会清空废纸篓、移除依赖、停止服务或清理 Docker 数据。自动清理会永久删除符合条件的文件。输出图片、日报图和其他一次性文件共用「一次性文件」开关。低于自定义预警值时仅提示，不扩大删除范围。</div>';
 if(t===6)reportPage();
 if(t===4)projectPage();
 if(t===5)outputPage();
 if(t===3)sec.innerHTML='<div class="panel">'+(data.history.map((row,i)=>'<div class="row">'+icon(row.auto?'auto':'time',row.auto?'':'blue')+'<div class="info"><b>'+esc(receiptTitle(row))+'</b><p>'+esc(row.at+' · '+receiptBrief(row))+'</p></div><div class="size"><strong class="'+(row.delta>0?'good':'')+'">'+delta(row)+'</strong><p>'+(row.action==='trash'?'占用 '+size(row.processed):'可用 '+gb(row.after)+' GB')+'</p></div><button data-do="record" data-i="'+i+'" class="plain">'+svg('right')+'</button></div>').join('')||'<div class="busy">'+icon('time','blue')+'<p>尚无清理记录。首次执行后会显示实际空间变化。</p></div>')+'</div><div class="note">净变化取自清理前后的磁盘读数。共享文件块和其他程序的并发写入都可能影响结果。</div>';
}
let scanInProgress=null;
function scan(){
 if(scanInProgress)return scanInProgress;
 if(data.working)return;
 scanInProgress=scanOverview().finally(()=>{scanInProgress=null});
 return scanInProgress
}
async function scanOverview(){
 data.scanning=true;data.selected.clear();data.scanError='';data.warnings=[];data.groups=[];list();
 try{const res=await call('scan');Object.assign(data,{groups:res.groups,warnings:res.warnings,disk:res.disk,scanAt:res.at})}
 catch(e){data.scanError=e.message}finally{data.scanning=false;hero();list()}
}
async function usage(){
 if(data.loading)return;data.loading=true;render();
 try{data.rows=(await call('usage')).rows}catch(e){info(e.message)}finally{data.loading=false;render()}
}
async function status(){Object.assign(data,await call('status'));render()}
async function action(op,i){
 if(op==='watchDetail')return showWatch();
 if(op==='watchScan')return watchScan();
 if(op==='watchWps')return window.webkit.messageHandlers.care.postMessage({op:'finder',arg:data.watch.paths.wps,token:0});
 if(op==='warning')return window.showWarning();
 if(op==='presetWarning'){$('#warningField').value=i;warningState();$('#warningField').focus();return}
 if(op==='saveWarning')return saveWarning();
 if(op.startsWith('report'))return reportAction(op,i);
 if(op.startsWith('out'))return outputAction(op,i);
 if(['roots','addRoot','dropRoot'].includes(op))return rootAction(op,i);
 if(['guide','readme','project','revealProject','pickProject','save','plan'].includes(op))return policyAction(op,i);
 if(op==='coach')return openCoach();
 if(op==='book')return handbook();
 if(op==='copyRules'){
  const result=await call('copyRules');$('#copyResult').textContent=result.copied?'已复制，可粘贴到项目约定中':'未复制，请手动选择文字'
 }
 if(op==='close')$('dialog').close();
 if(op==='tab'){if(i===5)browserState.collapsed=false;data.tab=i;window.scrollTo(0,0);if(i===1)usage();else render();if(i===0)scan();if(i===4)loadProjects();if(i===5)loadOutputs();if(i===6)loadReports()}
 if(op==='detail')details(i);
 if(op==='locate'&&data.tab===1&&data.rows[i].paths?.length>1){
  data.locations=data.rows[i].paths;
  modal(esc(data.rows[i].name)+' · 项目目录','<div class="policies">'+data.locations.map((p,j)=>'<div class="rule"><p class="path">'+short(p)+'</p><button class="text" data-do="location" data-i="'+j+'">访达</button></div>').join('')+'</div>');return
 }
 if(op==='location')window.webkit.messageHandlers.care.postMessage({op:'finder',arg:data.locations[i],token:0});
 if(op==='locate')window.webkit.messageHandlers.care.postMessage({op:'finder',arg:data.tab===1?data.rows[i].path:data.groups[i].root,token:0});
 if(op==='choose'){let id=data.groups[i].id;data.selected.has(id)?data.selected.delete(id):data.selected.add(id);$('dialog').close();list()}
 if(op==='toggle'&&!data.working&&!data.enabled){
  modal('允许每天自动清理？','<p>每天 08:00，在你登录期间永久删除昨天及更早的指定 Go、Python、pnpm 和已退出应用的页面缓存、已安装的更新下载包、已关闭的指定日志和允许自动清理的项目缓存。若已开启一次性文件规则，也会清理前天及更早的 output 和 outputs 图片（含子目录，不检查是否已另存）、闲置超过 3 天的 .tmp 日报图片和超过 7 天的其他一次性文件。以后执行时不会逐次询问。可随时关闭。</p><p>建议先预览下次清理，核对项目规则。首次手动清理不会开启此计划。</p>','<button class="primary" data-do="allowSchedule">允许每天自动清理</button>');return
 }
 if((op==='toggle'&&data.enabled||op==='allowSchedule'&&!data.enabled)&&!data.working){
  if(op==='allowSchedule')$('dialog').close();
data.working=true;try{data.enabled=(await call(data.enabled?'disable':'enable')).enabled;info(data.enabled?'已开启每日清理':'已关闭每日清理')}finally{data.working=false;render()}}
 if(op==='record')showReceipt(data.history[i]);
 if(op==='execute'&&!data.working){
  $('dialog').close();data.working=true;controls();$('#clear').textContent='正在核验…';
  try{
   const row=await call('clean',[...data.selected]);
   showReceipt(row);
   await status().catch(()=>info('记录刷新失败，请稍后刷新。'))
  }catch(e){modal('清理未确认完成','<p>'+esc(e.message)+'</p><p>请刷新清单核实状态。</p>')}
  finally{data.working=false;$('#clear').textContent='查看并清理';scan()}
 }
}
document.addEventListener('click',e=>{let b=e.target.closest('button[data-do]');if(b)action(b.dataset.do,+b.dataset.i).catch(e=>info(e.message))});
$('#groups').onchange=e=>{let id=data.groups[+e.target.dataset.index].id;e.target.checked?data.selected.add(id):data.selected.delete(id);controls()};
$('#selectall').onclick=()=>{data.selected=data.selected.size===data.groups.length?new Set():new Set(data.groups.map(g=>g.id));list()};
$('#refresh').onclick=()=>{if(data.tab===0)scan();else if(data.tab===1)usage();else if(data.tab===4)loadProjects();else if(data.tab===5)loadOutputs();else if(data.tab===6)loadReports();else status().catch(e=>info(e.message))};
$('#clear').onclick=()=>{
 let a=data.groups.filter(g=>data.selected.has(g.id));
 modal('核对待清理内容','<p>永久删除 '+a.reduce((v,g)=>v+g.count,0)+' 个文件，磁盘占用 '+size(a.reduce((v,g)=>v+g.size,0))+'。实际释放空间以清理后的读数为准。</p><div class="filelist">'+a.map(g=>'<div><span>'+esc(g.name)+' · '+short(g.root)+'</span><small>'+size(g.size)+'</small></div>').join('')+'</div><p>执行前会重新核验，清单改变时将取消操作。</p>','<button class="primary danger" data-do="execute">永久清理所选文件</button>')
};
$('#logo').innerHTML=svg('disk',24);
window.addEventListener('focus',()=>{
 if(data.tab===0)refreshHighlight();
 if(data.tab===6&&!data.reporting&&!document.querySelector('dialog[open]'))loadReports();
 if(data.tab===4&&!data.working&&!document.querySelector('dialog[open]'))loadProjects()
});
$('#help').innerHTML='<button data-do="book">'+svg('log',18)+'开发手册</button>';
status().then(()=>{
 refreshHighlight();
 window.warningReady=true;
 if(data.warningRequested)window.showWarning();
 return scan()
}).catch(e=>info(e.message));
window.reopenOverview=()=>{
 // A pending file request may finish in the background. Keep active dialogs intact.
 if(document.querySelector('dialog[open]'))return;
 action('tab',0);
 scan()
};
window.updateSpace=sample=>{if(sample.watch)data.watch=sample.watch;data.disk=sample;hero();if($("dialog").open&&$("#warningField"))warningState()};

// Keep monitoring independent from the selection, dialogs and manual scan.
function drawWatch(){
 const w=data.watch,el=$('#watch');
 if(!w||!el)return;
 el.hidden=false;
 if(w.error){el.textContent=w.error;return}
 const event=w.events[0];
 const low=event && data.disk.method===event.method && data.disk.free<=event.before-w.threshold;
 const active=low && data.disk.at>=event.end && Date.parse(data.disk.at.replace(' ','T'))-Date.parse(event.end.replace(' ','T'))<600000;
 el.classList.toggle('alert',!!active);
 const summary=event?((active?'可用空间骤降 ':'上次骤降 ')+size(event.loss)+' · '+event.end.slice(5,16)):'每分钟监测 · 10 分钟内减少 '+size(w.threshold)+' 时提醒';
 let changes=event?.changes.filter(c=>c.change>0).slice(0,2).map(c=>w.names[c.key]+' +'+size(c.change))||[];
 if(event?.wpsChanged&&event.missing.includes('wps'))changes.push('WPS 更新目录有变动，大小未读到');
 const hint=event?(changes.join(' · ')||'尚未定位到具体目录，查看系统写入线索'):'自动核对缓存和更新目录，清理前仍按规则复核。';
 el.innerHTML='<div class="watchTop"><div><b>'+esc(summary)+'</b><p>'+esc(hint)+'</p></div><button class="text" data-do="watchDetail">'+(event?'查看并处理':'监测范围')+'</button></div>'
}
function showWatch(){
 const w=data.watch;
 const labels={'com.kingsoft.wpsoffice.mac':'WPS Office','com.openai.codex':'Codex','com.apple.logd':'系统日志','com.google.Chrome':'Chrome'};
 const fmt=t=>esc(t.slice(5));
 let html='<p>每分钟检查一次。10 分钟内可用空间减少 '+size(w.threshold)+' 就记录，保留最近 12 次。磁盘变化、目录变化与写入量分别核对。</p>';
 for(const [i,r] of w.events.entries()){
  html+='<details class="watchRow" '+(!i?'open':'')+'><summary><b>'+fmt(r.start)+' → '+fmt(r.end)+' · 减少 '+size(r.loss)+'</b></summary>'+
   '<p>'+esc(r.method)+' 可用 '+gb(r.before)+' GB → '+gb(r.after)+' GB</p>';
  for(const c of r.changes)html+='<p>'+esc(w.names[c.key])+' '+(c.change>0?'+':'−')+size(Math.abs(c.change))+'（'+size(c.before)+' → '+size(c.after)+'）</p>';
  if(!r.changes.length)html+='<p>没有测到至少 1 MB 的目录变化，暂时无法定位。</p>';
  if(r.eligible!=null)html+='<p>'+fmt(r.checkedAt||r.end)+' 按规则核实的可清缓存 '+size(r.eligible)+'，处理前会重新检查。</p>';
  if(r.limited)html+='<p>部分项目正在使用或无法核实，已跳过。</p>';
  if(r.wpsChanged)html+='<p>WPS 更新目录的修改时间在这个区间内。</p>';
  if(r.missing.length)html+='<p>缺少可比读数或权限不足 · '+r.missing.map(k=>esc(w.names[k])).join('、')+'</p>';
  html+='<p><b>系统写入线索</b> · 可包含重复写入，统计区间可能更长，不能当作新增或可清空间。</p>';
  html+=(r.writers||[]).map(a=>'<p>'+esc(labels[a.name]||a.name)+' 写入 '+size(a.written)+' · '+fmt(a.start)+' → '+fmt(a.end)+'</p>').join('')||
   (r.writers?'<p>没有可核对的进程增量或系统统计不可用。</p>':'<p>暂无覆盖这段时间的进程读数。管家持续运行时会在下降约 11 分钟后尝试补查。</p>');
  html+='</details>'
 }
 html+='<h3>当前监测范围</h3>';
 for(const [k,n] of Object.entries(w.names)){
  const v=w.sizes[k];
  html+='<div class="watchRow"><b>'+esc(n)+' · '+(v==null?'未能读取':size(v))+'</b><p class="path">'+short(w.paths[k])+'</p>';
  if(k==='wps'&&v===0)html+='<p>当前没有测到待安装文件。</p>';
  else if(k==='wps')html+='<p>待安装版本保留，压缩包与解压副本可能同时存在。请先核实版本，移除可能导致重新下载。</p><button class="text" data-do="watchWps">在访达中核对更新</button>';
  else if(k==='vm'||k==='codex'||k==='swap')html+='<p>仅查看，受保护。</p>';
  else html+='<p>'+(k==='go'?'编译后会重新生成。当天或正在使用的文件保留。':'仅检查已安装版本。')+'</p>';
  html+='</div>'
 }
 html+='<p>复核会重新扫描，单列 Go、Chrome 和江湖贾维斯缓存。不会自动勾选、删除或更改每日任务。</p>';
 modal('空间异常与处理',html,'<button class="primary" data-do="watchScan">复核可清缓存</button>')
}
async function watchScan(){
 if(data.working)return;
 $('dialog').close();
 await scan();
 if(data.scanError)return info(data.scanError);
 const ids=data.groups.map((g,i)=>['go','chrome_download','jarvis'].includes(g.key)?i:-1).filter(i=>i>=0);
 const rows=ids.map(i=>'<div class="watchRow"><button class="text" data-do="detail" data-i="'+i+'">'+esc(data.groups[i].name)+' · '+size(data.groups[i].size)+' · 查看清单</button></div>').join('');
 modal('缓存复核结果',rows||'<p>当前没有符合条件的监测缓存。当天生成、使用中或版本无法核实的项目会保留。</p>')
}
