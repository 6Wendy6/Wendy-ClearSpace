'use strict';
const signedSize=v=>v==null?'暂无可比读数':v===0?'无变化':(v>0?'+':'−')+size(Math.abs(v));
const clockRange=(a,b)=>esc(a.slice(5,16))+' → '+esc(b.slice(5,16));
function diskTrend(graph){
 if(graph.length<2)return '';
 const values=graph.map(x=>x.free),lo=Math.min(...values),hi=Math.max(...values);
 const times=graph.map(x=>Date.parse(x.at.replace(' ','T')));
 const dots=values.map((v,i)=>[6+308*(times[i]-times[0])/(times.at(-1)-times[0]||1),hi===lo?36:63-54*(v-lo)/(hi-lo)]);
 const points=dots.map(p=>p.join(',')).join(' ');
 return '<div class="trend"><svg role="img" aria-label="已记录的可用空间变化" viewBox="0 0 320 76"><path d="M6 70 L'+points+' L314 70Z" fill="#a1f3d920"/><polyline points="'+points+'" stroke="#a4f2d6" stroke-width="2.5" stroke-linejoin="round" fill="none"/>'+
 dots.map(([x,y],i)=>'<circle cx="'+x+'" cy="'+y+'" r="3" fill="#d5fff1"><title>'+esc(graph[i].at)+' · '+gb(values[i])+' GB</title></circle>').join('')+
 '</svg><div>最低 '+gb(lo)+' GB　最高 '+gb(hi)+' GB</div></div>'
}
function changeList(title,rows,mode){
 if(!rows.length)return '';
 return '<h3>'+title+' <small>按占用'+(mode==='born'?'':'变化')+'排序</small></h3><div class="panel reportList">'+rows.map((x,i)=>{
  const amount=mode==='born'?size(x.change):signedSize(x.change);
  const advice=mode==='down'?'该目录占用已减少，移动文件也可能导致变化。':esc(x.why);
  const check=mode==='down'||x.eligible==null?'':'<br>生成时同目录'+(x.eligible?'命中清理规则 '+size(x.eligible):'无匹配的可清理项');
  return '<article><div class="repName"><b>'+esc(x.title)+'</b><strong class="'+mode+'">'+amount+'</strong></div>'+
   '<div class="repPath">'+esc(x.path)+'</div><div class="repBar"><i class="'+mode+'" style="width:'+Math.max(.4,Math.abs(x.change/rows[0].change)*100)+'%"></i></div>'+
   '<div class="repExplain"><span>'+esc(x.purpose)+'</span><span><em class="'+(x.action==='复扫'?'check':'')+'">'+(mode==='down'?'已减少':esc(x.action))+'</em>'+advice+check+'</span></div></article>'
 }).join('')+'</div>'
}
function reportBody(r){
 const g=r.graph,a=g[0],b=g.at(-1),hasDelta=r.change!=null;
 let html='<section class="repHero"><div><div class="repKicker">'+(r.full?'全天':'部分时段')+' · 可用空间净变化</div><strong>'+signedSize(r.change)+'</strong><div>'+
 (hasDelta?gb(a.free)+' GB → '+gb(b.free)+' GB':a?'仅有一次读数 '+gb(a.free)+' GB':'未记录可比的可用空间读数')+'</div><p>'+
 (g.length?clockRange(a.at,b.at)+' · '+esc(r.method):'等待下一次采样')+'</p></div>'+diskTrend(g)+'</section>';
 if(!r.full)html+='<p class="repWarn">'+(r.legacy?'仅有清理记录中的读数。':'缺少午夜读数。')+'无法核实全天净变化，未采样时段不作推算。</p>';
 if(g.length)html+='<details class="repDetail"><summary>查看 '+g.length+' 次可用空间读数</summary>'+g.map((s,i)=>'<p>'+esc(s.at)+'　'+gb(s.free)+' GB　'+(i?signedSize(s.free-g[i-1].free):'起点')+'</p>').join('')+'</details>';
 if(r.period.length){
  html+='<h3>目录占用变化 <small>'+clockRange(...r.period)+'</small></h3><section class="repTotals panel">'+
   [['增加',size(r.added)],['减少',size(r.reduced)],['未归因差额',signedSize(r.gap)]].map(([t,v])=>'<div>'+t+'<b>'+v+'</b></div>').join('')+'</section>'+
   '<p>差额按同期整盘已用增量减去可比目录净增量计算。系统快照、共享块、移动文件和未覆盖目录都会影响结果。</p>'+
   (r.netCount?'':'<p>可比目录中没有测得变化。</p>')+changeList('哪些目录占用增加了',r.up,'up')+changeList('哪些目录占用减少了',r.down,'down');
 }else html+='<p class="note">还没有两次可比的目录记录，暂不能计算各目录净增减。</p>';
 if(r.created.length)html+='<h3>新增线索</h3><p>以下文件在当天创建，生成日报时仍然存在。大小按当时占用统计，包含后来修改的内容，不能当作当天净增量。</p>'+changeList('新建文件所在目录',r.created,'born');
 html+='<h3>当天清理记录</h3><div class="panel reportList">'+(r.events.length?r.events.map(x=>
 '<article><div class="repName"><b>'+esc(x.at.slice(11,16))+' · '+(x.trash?'移到废纸篓':x.auto?'自动清理':'手动清理')+' '+x.count+' 项</b><span>'+(x.trash?'可恢复，未永久删除':'可用变化 '+signedSize(x.delta))+'</span></div><p>'+
 (Object.entries(x.kinds).map(([k,n])=>esc(k)+' × '+n).join('　')||'没有删除文件')+'</p></article>').join(''):'<article>当天没有管家清理记录。</article>')+'</div>';
 const notes=[...(r.checks||[])];
 if(r.issues.length)notes.push('以下目录读取受限，无法完整归因。'+r.issues.join('、'));
 return html+'<details class="repDetail"><summary>统计范围与限制'+(notes.length?' · '+notes.length+' 条提示':'')+'</summary>'+
 '<p>每类最多展示前 60 条。对比开发目录、工具数据、已选应用目录、下载、缓存和虚拟机的磁盘占用。按目录推断用途，无法确定具体写入进程。同目录命中量可能包含旧文件，清理前请重新扫描。</p>'+
 notes.map(n=>'<p>'+esc(n)+'</p>').join('')+'</details><p>生成于 '+esc(r.generated)+' · 仅存本机 · 保留最近 30 份</p>';
}
function reportPage(){
 const el=$('#secondary'),d=data.reportData;
 if(data.reporting||!d){
  el.innerHTML='<div class="panel busy">'+(data.reportError?esc(data.reportError):svg('scan',23,'spin')+' 正在读取日报…')+'</div>';return
 }
 const r=d.reports.find(v=>v.day===data.reportDay)||d.reports[0];
 el.innerHTML='<div class="repPage"><section class="repTools">'+(r?'<select id="reportDay" aria-label="选择日报日期">'+d.reports.map(v=>'<option '+(v.day===r.day?'selected ':'')+'value="'+esc(v.day)+'">'+esc(v.day)+'</option>').join('')+'</select>':'')+
 '<span>'+(d.enabled?'每天 09:00 · 已开启':'自动日报已关闭')+'</span><button class="text" data-do="reportToggle">'+(d.enabled?'关闭日报':'开启日报')+'</button><button class="text" data-do="reportHide">关闭增长提示</button></section>'+
 (d.last?'<p>最近采样 '+esc(d.last.slice(5,16))+'　目录统计 '+esc(d.lastScan?.slice(5,16)||'等待首次统计')+'</p>':'')+
 (r?reportBody(r):'<div class="panel block">开启后记录空间变化，每天早上 9 点汇总前一天的增减、用途和清理建议。日报不会删除文件。</div>')+'</div>';
 if(r)$('#reportDay').onchange=ev=>{data.reportDay=ev.target.value;reportPage()}
}
async function loadReports(op='reports'){
 if(data.reporting)return;
 data.reporting=true;data.reportError='';controls();
 if(data.tab===6)reportPage();
 try{
  const latest=data.reportData?.reports[0]?.day;
  data.reportData=await call(op);refreshHighlight();
  if(data.reportDay===latest)data.reportDay=null
 }catch(e){data.reportData=null;data.reportError=e.message}
 finally{data.reporting=false;controls();if(data.tab===6)reportPage()}
}
function reportAction(op){
 if(op==='reportHide')return localQuery('setHighlight','off').then(()=>{refreshHighlight();info('概览增长提示已关闭')}).catch(e=>info(e.message));
 if(op==='reportToggle'&&!data.reportData.enabled)return modal('开启本机空间日报？','<p>每小时记录可用空间，分时统计开发项目、下载、应用数据和缓存等目录的占用。每天 09:00 出具前一天的日报，保留最近 30 份。</p><p>仅在本机保存目录路径、下载包名称、大小和建议。不会上传文件或执行清理。首次统计可能需要一些时间。</p>','<button class="primary" data-do="reportEnable">开启日报</button>');
 if(op==='reportEnable')$('dialog').close();
 return loadReports(op==='reportEnable'?'reportsOn':'reportsOff')
}


// Refresh an already open report after the scheduled run.
setInterval(()=>{
 const now=new Date();
 if(now.getHours()===9&&now.getMinutes()<6&&!document.hidden)refreshHighlight();
 if(data.tab===6&&data.reportData?.enabled&&now.getHours()===9&&now.getMinutes()<6&&!document.hidden&&!document.querySelector('dialog[open]'))loadReports()
},60000);
