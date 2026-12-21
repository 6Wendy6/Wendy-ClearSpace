'use strict';
// Reference scanned objects, never resolve a pronoun by searching the disk again.
const canonical=v=>v.normalize('NFC').toLowerCase();
function libraryIntent(text,s){
 const t=text.trim().replace(/[。？！!?]+$/,'');
 const make=(action,extra={})=>({op:'library',label:'文件浏览',action,...extra});
 const clean=v=>v.trim().replace(/^[“「『"‘]|[”」』"’]$/g,'').trim();
 const type=/表格|excel/i.test(t)?'表格':/文档/.test(t)?'文档':/图片|照片/.test(t)?'图片':'';
 if(/上周|上个星期|上星期/.test(t)&&/图|表格|文件|产出|文档|修改|生成/.test(t))
  return make('week',{modified:/改|更新/.test(t),type:/图/.test(t)&&/文档/.test(t)?'':type,text:t});
 const q=t.match(/^(?:请|麻烦|帮我|给我|你|再|能不能|一下)*(?:找到|找一下|查找|搜索|搜一下|找出|搜|找)(?:一下)?\s*(?:名叫|叫做|名为|文件名包含|文件名是|文件名为|文件名|扩展名为|后缀为)?\s*(.+?)\s*(?:这个文件|这份文件|文件|的文件)?$/);
 if(q&&!/^(图片|文件|文档|表格|缓存|日志|什么|哪些|项目)$/.test(q[1]))return make('search',{name:clean(q[1])});
 const active=s.last==='library'&&s.lib;
 if(active){
  if(/^(?:只看|筛选|只显示|切到|仅看|只要)/.test(t))return make('filter',{type,text:t});
  if(/^(?:返回|回到)(?:列表|结果|搜索结果|原位置)?$/.test(t))return make('list');
  if(/^(?:看看?|预览|再看|切到)?(?:下|上)一[张个项份页]|^继续看/.test(t))return make('move',{delta:t.includes('上')?-1:1});
  const m=t.match(/(?:看|预览|打开)第\s*([0-9一二三四五六七八九十两]+)\s*[张个项份]/);
  if(m)return make('nth',{index:(Number(m[1])||'零一二三四五六七八九十'.indexOf(m[1].replace('两','二')))-1});
 }
 if(/不要|别删|不删|不清|不打开|不预览|取消|勿删|先别|别打开|别预览|不想/.test(t))return null;
 let action=/finder|访达|所在位置|所在文件夹/i.test(t)?'outputReveal':/预览|快速查看/.test(t)?'preview':
  /打开/.test(t)?'outputOpen':/能删|能不能|可删|可以删|为什么|哪个项目|什么项目|在哪|什么用|是什么|受保护|没在清单/.test(t)?'describe':
  /删|移到废纸篓|移入废纸篓/.test(t)?'trash':null;
 if(/(?:删除|删掉|移到废纸篓|移入废纸篓)(?:了|吧)?$/.test(t)&&!/可不可以|能不能|能删|可以删|能否|哪些|什么|如何|怎样|怎么/.test(t))action='trash';
 if(!action||/哪些|什么文件能|多少|能清多少|能删多少|这里面|为什么少/.test(t))return null;
 const name=clean(t.replace(/^(?:请|帮我|给我|麻烦|你|把|将|删除|删掉|删了|删|我刚添加的|刚添加的|刚才添加的|打开|预览|文件名为|文件名叫|文件名是|\s)+/,'')
  .replace(/(?:这个文件|这份文件|文件|删除|删掉|移到废纸篓|移入废纸篓|删|了|吧|\s)+$/,''));
 if((active||s.refs.size)&&/它|这张|这份|这一个|这一|当前|正在看|这个|该文件|选中|刚添加的文件|^在\s*finder|^定位|^打开所在|^下一|^预览$|^打开$|^删除$|^删掉$|哪个项目/i.test(t))
  return make(action,{current:/正在看|当前预览/.test(t)||Boolean(active?.current&&/这张|这份/.test(t)&&!s.refs.size)});
 if(action==='trash'&&/^(?:删除?|删掉|帮我删掉|帮我删除|移到废纸篓)$/.test(t))return null;
 if(action==='trash'&&name&&!/哪|什么|怎么|多少|能否|清理|候选|删除选中|第\d+|可用|全部|里面|这些|项目$|缓存|目录$|虚拟机|colima/i.test(t))
  return make('named',{name,refs:/添加/.test(t)});
 return null
}
function renderRefs(ui){
 const el=$('#fileRefs');el.replaceChildren();
 for(const [key,x] of ui.s.refs){
  const b=ui.next(x.name+' ×',()=>{ui.s.refs.delete(key);renderRefs(ui)},'ref',el);
  b.title=x.path+' · 点击移除引用'
 }
 el.hidden=!ui.s.refs.size
}
async function libraryView(r,ui){
 const {s,phase,next,items,step,say,live,run}=ui;
 const go=(action,extra={})=>run({op:'library',label:'文件浏览',action,...extra});
 let l=s.lib;
 if(r.action==='week'||r.action==='search'||(r.action==='named'&&!l&&!r.refs&&!s.refs.size)){
  const week=r.action==='week';
  const result=week?await call('outputs'):await call('agent',['find',r.name]);
  if(!live())return;
  const field=week&&!r.modified?'created':'modified';
  let rows=result.items;
  let label='名称包含「'+r.name+'」';
  if(week){
   const [a,b]=result.previousWeek;
   const sunday=new Date(b+'T12:00:00');sunday.setDate(sunday.getDate()-1);
   label=a+' 至 '+sunday.toLocaleDateString('sv-SE')+(r.modified?' 修改':' 本机创建');
   rows=rows.filter(x=>x.type!=='数据'&&x[field]&&x[field].slice(0,10)>=a&&x[field].slice(0,10)<b)
    .sort((a,b)=>b[field].localeCompare(a[field]));
  }
  l=s.lib={...result,rows,week,label,field,initial:r,limit:20,type:r.type||'',project:r.project||'',day:'',scroll:0};
  if(r.action!=='named'){
   const match=rows.find(x=>x.project&&r.text?.includes(x.project));
   if(match)l.project=match.projectID;
   say(label+'，在 '+result.roots.length+' 个'+(week?'项目输出':'授权')+'目录中找到 '+filtered().length+' 项。'+
     (week?'按目录与本机时间筛选，复制或导入也可能计入。可切换为上周修改。':'可右键添加到对话。')+
     (result.warnings.length?'部分范围未读到。':'')+'右侧可查看查询范围。')
  }
 }
 if(!l)l=s.lib={rows:[...s.refs.values()],label:'对话引用',field:'modified',limit:20,scroll:0,roots:[],warnings:[]};
 function filtered(){return l.rows.filter(x=>(!l.type||x.type===l.type)&&(!l.project||x.projectID===l.project)&&(!l.day||x[l.field]?.startsWith(l.day)))}
 function meta(x){
  return '<b>'+esc(x.name)+'</b><p>'+esc(x.project)+' · '+size(x.size)+' · '+esc(x.type)+'</p><p>'+esc(x.path)+'</p>'+
   '<p>修改 '+esc(x.modified.replace('T',' '))+(x.created?' · 创建 '+esc(x.created.replace('T',' ')):'')+'</p>'+
   (l.week&&x.created&&x.modified<x.created?'<p>修改早于创建，可能由复制或导入产生</p>':'')+
   '<p>'+esc(x.manualBlock||'可单独核对后移到废纸篓')+'</p>'
 }
 function reference(x){
  s.refs.set(x.path+'\n'+x.fingerprint,x);renderRefs(ui);
  say('已引用「'+x.name+'」。可以说「打开它」「预览它」或「在 Finder 中显示」。')
 }
 function menu(x,ev){
  ev.preventDefault();ev.stopPropagation();$('#fileMenu')?.remove();
  const el=document.createElement('div');el.id='fileMenu';el.setAttribute('role','menu');$('#coach').append(el);
  const option=(title,action)=>next(title,()=>{el.remove();action()},'fileOption',el);
  option('添加到对话',()=>reference(x));
  for(const [a,title] of [['preview','预览'],['outputOpen','打开文件'],['outputReveal','在 Finder 中显示'],['trash','移到废纸篓…']]){
   if(a!=='trash'||!x.manualBlock)option(title,()=>go(a,{x}))
  }
  const rect=$('#coach').getBoundingClientRect();
  el.style.left=Math.max(2,Math.min(rect.width-el.offsetWidth-6,ev.clientX-rect.left))+'px';
  el.style.top=Math.max(2,Math.min(rect.height-el.offsetHeight-6,ev.clientY-rect.top))+'px'
 }
 function list(){
  ui.clear();phase('library');l.current=null;
  const rows=filtered();
  step.textContent=l.label+' · '+rows.length+' 项';
  items.innerHTML='<details class="ranges" '+(!rows.length?'open':'')+'><summary>查询范围与限制 · '+l.roots.length+' 个目录</summary>'+
   l.roots.map(v=>'<p>'+esc(v)+'</p>').join('')+'<p>'+(l.week?'仅支持的项目图片、表格和文档。':'跳过隐藏目录（.tmp 除外）、依赖、备份、数据目录和链接。')+'</p></details>'+
   (l.warnings.length?'<p class="warn">'+esc(l.warnings.join(' · '))+'</p>':'');
  const filters=document.createElement('div');filters.className='fileFilters';items.append(filters);
  for(const [key,title,values] of [['type','全部类型',l.rows.map(x=>[x.type,x.type])],['project','全部项目',l.rows.map(x=>[x.projectID,x.project])],['day','全部日期',l.rows.map(x=>[x[l.field].slice(0,10),x[l.field].slice(0,10)])]]){
   const select=document.createElement('select');select.ariaLabel=title;
   select.add(new Option(title,''));for(const [id,name] of new Map(values))if(id)select.add(new Option(name,id));
   select.value=l[key]||'';select.onchange=()=>{l[key]=select.value;l.scroll=0;l.limit=20;list()};filters.append(select)
  }
  if(!rows.length)items.insertAdjacentHTML('beforeend','<p>此范围没有匹配文件。</p>');
  for(const [i,x] of rows.slice(0,l.limit).entries()){
   const row=document.createElement('article');row.className='fileCard';
   row.innerHTML='<button class="mini" aria-label="预览第 '+(i+1)+' 项">'+(i+1)+'</button><div>'+meta(x)+'</div>';
   row.oncontextmenu=ev=>menu(x,ev);
   row.onclick=()=>go('preview',{x});
   const more=next('⋯',ev=>{ev.stopPropagation();menu(x,ev)},'btn',row);more.title='文件操作';
   items.append(row);
   if(l.week&&x.type==='图片'&&!x.offline){
    call('outputThumb',x.id).then(v=>{
     if(!row.isConnected)return;
     const img=new Image();img.alt=x.name;img.src='data:image/png;base64,'+v.png;row.firstChild.replaceChildren(img)
    }).catch(()=>{})
   }
  }
  if(rows.length>l.limit)next('再显示 20 项',()=>{l.limit+=20;list()},'btn',items);
  if(l.week)next(l.field==='created'?'看上周修改的':'看上周创建的',()=>go('week',{modified:l.field==='created',type:l.type,project:l.project}),'btn');
  else if(l.initial)next('添加扫描目录并重查',async()=>{
   try{const res=await call('addRoot');if(live()&&!res.cancelled)run({...l.initial,action:'search'})}catch(e){if(live())say(e.message)}
  },'btn').title='选中的目录会加入项目规则的扫描范围，默认仅手动';
  if(l.initial)next('重新查询',()=>run({...l.initial,action:l.week?'week':'search'}),'btn');
  items.onscroll=()=>{l.scroll=items.scrollTop};items.scrollTop=l.scroll;
 }
 function back(){go('list')}
 function choose(rows,action){
  phase('library');step.textContent='请选择一个文件';items.replaceChildren();
  say('匹配到 '+rows.length+' 个文件，你指哪一份？');
  for(const x of rows)next(x.project+' · '+x.path,()=>go(action,{x}),'fileChoice',items);
  next('返回列表',back,'btn')
 }
 const rows=filtered();let x=r.x;

 if(r.action==='filter'){
  const proj=l.rows.filter(v=>r.text.includes(v.project));
  if(r.type)l.type=r.type;
  else if(proj.length)l.project=proj[0].projectID;
  else if(/全部/.test(r.text))l.project=l.type=l.day='';
  else say('请在右侧选择项目、日期或文件类型。');
  l.limit=20;l.scroll=0;say('筛选后 '+filtered().length+' 项。');return list()
 }
 if(['week','search','list'].includes(r.action))return list();
 if(r.action==='named'){
  const pool=r.refs?[...s.refs.values()]:[...new Map([...rows,...s.refs.values()].map(x=>[x.path+'\n'+x.fingerprint,x])).values()];
  const matches=pool.filter(v=>[v.name,v.name.replace(/\.[^.]+$/,'')].some(n=>canonical(n)===canonical(r.name)));
  if(!matches.length){say('未找到同名文件「'+r.name+'」。请核对名称、筛选条件与查询范围。');return list()}
  if(matches.length>1)return choose(matches,'trash');
  x=matches[0];r.action='trash'
 }
 if(r.action==='nth'||r.action==='move'){
  const i=r.action==='nth'?r.index:(l.current?rows.indexOf(l.current): -1)+r.delta;
  if(!rows[i]){say('当前范围没有这一项。');return list()}
  x=rows[i];r.action='preview'
 }
 if(!x){
  const refs=[...s.refs.values()];
  if(!r.current&&refs.length>1)return choose(refs,r.action);
  if(!r.current&&refs.length===1&&l.current&&refs[0].path!==l.current.path&&r.action==='trash')
   return choose([l.current,...refs],r.action);
  x=r.current?l.current:refs[0]||l.current;
  if(!x){say('请先预览或右键添加一份文件到对话。');return list()}
 }
 const i=rows.findIndex(y=>y.path===x.path&&y.fingerprint===x.fingerprint);
 if(i>=0)x=rows[i];
 const resume=()=>l.current?go('preview',{x:l.current,silent:true}):back();
 if(r.action==='trash'){
  if(x.manualBlock){ui.feedback('已跳过「'+x.name+'」，没有移动。'+x.manualBlock,'notice');return resume()}
  $('#outcome').hidden=true;phase('trashConfirm');step.textContent='核对单个文件';
  items.innerHTML='<div class="investigation">'+meta(x)+'<div class="finding">移到 Mac 废纸篓，清空前可恢复。不会改变自动清理规则，也不会立即腾出磁盘空间。</div></div>';
  say('请核对「'+x.name+'」的完整路径。只有点击确认才移到废纸篓。');
  s.cancel=()=>{ui.feedback('已取消，文件未移动。','notice');resume()};
  next('取消',s.cancel,'btn');
  next('确认移到废纸篓',async()=>{
   phase('busy');ui.clear();step.textContent='正在复核文件身份、授权和保护规则';
   try{
    const v=await call('outputTrash',x.id);
    if(!v.trashed)throw Error('未收到移动成功的回执，请复查。');
    l.rows=l.rows.filter(y=>y.path!==x.path||y.fingerprint!==x.fingerprint);s.refs.delete(x.path+'\n'+x.fingerprint);renderRefs(ui);
    if(v.receipt){
     data.history=[v.receipt,...data.history].slice(0,90);
     if(data.tab===3)render()
    }
    data.selected.clear();
    data.groups=data.groups.filter(g=>g.id!==x.id);
    const text=v.receipt?receiptMessage(v.receipt):'操作完成 · 「'+x.name+'」已移到废纸篓，可恢复，未永久删除。';
    ui.feedback(text+(v.recordError?'\n历史记录保存失败。'+v.recordError:''),v.recordError?'notice':'ok');
    if(data.tab===5)loadOutputs(true);

    const following=filtered()[i];
    if(l.current?.path===x.path&&following)return go('preview',{x:following,silent:true});
    back()
   }catch(e){ui.feedback('未确认移到废纸篓。「'+x.name+'」'+e.message,'error');back()}
  },'primary danger');return
 }
 if(r.action==='describe'){
  say(x.name+' · '+x.project+'\n'+x.path+'\n'+(x.manualBlock||(x.why||'项目输出')+'。单次移到废纸篓需要确认，自动清理另按期限和规则执行。'));return resume()
 }
 if(r.action!=='preview'){
  try{await call(r.action,x.id);if(live())say((r.action==='outputOpen'?'已交给默认应用打开':'已请求 Finder 选中')+'「'+x.name+'」。')}
  catch(e){if(live())say(e.message)}
  if(live())resume();return
 }
 phase('library');l.current=x;l.limit=Math.max(l.limit,i+1);
 step.textContent='预览'+(i>=0?' · '+(i+1)+' / '+rows.length:' · 对话引用');
 items.innerHTML='<div class="investigation">'+meta(x)+'</div>';
 if(!r.silent)say('正在查看 '+x.project+' · '+x.name+'。');
 const view=document.createElement('div');items.append(view);
 next('返回列表',back,'btn');
 if(i>0)next('上一项',()=>go('move',{delta:-1}),'btn');
 if(i>=0&&i+1<rows.length)next('下一项',()=>go('move',{delta:1}),'btn');
 next('添加到对话',()=>reference(x),'btn');
 if(!x.manualBlock)next('移到废纸篓…',()=>go('trash',{x}),'btn');
 async function quick(){
  try{await call('outputPreview',x.id)}catch(e){if(view.isConnected)say(e.message)}
 }
 next('快速查看',quick,'btn',view);
 if(x.type==='图片')call('outputLarge',x.id).then(v=>{
  if(!view.isConnected)return;
  const img=new Image();img.className='fileLarge';img.src='data:image/png;base64,'+v.png;img.alt=x.name;view.prepend(img)
 }).catch(e=>{if(view.isConnected)say(e.message)});
 else if(!r.silent)quick()
}
