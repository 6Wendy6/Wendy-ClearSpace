'use strict';
// Metadata-only UI fixtures. Native file actions have a separate macOS smoke test.
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const {execFileSync}=require('node:child_process');
const disk={free:81e9,total:250e9,method:'APFS',at:'2026-12-20 23:59:59'};
const p={id:'a',name:'样本甲',paths:['~/Desktop/Sample A'],size:12e9};
const project='/Users/example/Desktop/Sample A';
const rows=['首项.png','中文 #& 1.png','报表.xlsx','审批.pdf','重复.png','重复.png','周一.png','界外.png','上周修改.pdf'].map((name,i)=>{
 const created=['2026-12-13T23:59:59','2026-12-12T11:55:03','2026-12-10T00:00:00','2026-12-09T12:00:00','2026-12-08T12:00:00','2026-12-08T11:00:00','2026-12-07T00:00:00','2026-12-14T00:00:00','2025-10-01T00:00:00'][i];
 return {name,id:'id'+i,fingerprint:'fp'+i,created,modified:i===8?'2026-12-08T02:00:00':created,
  type:name.endsWith('png')?'图片':i===2?'表格':'文档',manualBlock:i===3?'审批资料受保护':'',size:1024,
  project:i===5?'样本乙':p.name,projectID:i===5?'b':'a',path:(i===5?'/Users/example/Desktop/B':project)+'/outputs/'+name}
});
const result={items:rows,previousWeek:['2026-12-07','2026-12-14'],roots:['~/Desktop/Sample A/outputs','~/Desktop/B/outputs'],warnings:[]};
const calls=[],errors=[];
let stale=false;
function bridge(op,arg){
 calls.push([op,arg]);
 if(op==='status')return {disk,history:[],rules:[],warningGB:80};
 if(op==='scan'||op==='investigateScan')return {at:disk.at,disk,warnings:[],groups:['测试缓存','项目临时文件'].map((name,i)=>({
  name,key:i?'temp':'testcache',days:1,root:project+(i?'/.tmp':'/.pytest_cache'),project,id:i+'',size:(i+1)*1e9,files:[['demo',10]],desc:'示范',count:1}))};
 if(op==='investigate')return JSON.parse(execFileSync('python3',['-B','test_investigate.py','full',op,JSON.stringify(arg)],{encoding:'utf8'}));
 if(op==='agent'){
  switch(arg[0]){
   case 'highlight':return {};
   case 'projects':return {projects:[p,{...p,id:'b',name:'样本乙',paths:['~/Desktop/B'],size:2e9}],warnings:[]};
   case 'growth':return {evidence:{period:'today',start:'2026-12-20 00:00',end:disk.at,days:[],method:'APFS',up:[],down:[],checks:[]},ranked:[{...p,change:5e9,baseline:[['12-18','12-19',1e9],['12-19','12-20',1e9]],median:1e9}],periods:[['2026-12-20 00:00','2026-12-20 06:00']],warnings:[]};
   case 'breakdown':return {...p,name:arg[1]==='b'?'样本乙':p.name,at:disk.at,parts:[['依赖',10e9],['构建',2e9]],items:[],warnings:['子目录 Z 无权限']};
   case 'receipt':return {receipt:{at:disk.at,planned:5e9,processed:4e9,count:3,skipped:1,skips:[{reason:'项目已保护',count:1,path:'~/Desktop/B'}],before:80e9,after:81e9,delta:1e9,methods:['APFS','APFS'],details:[],warnings:[]}};
   case 'preference':return {enabled:false,live:true};
   case 'colima':return {size:18e9,items:[{title:'虚拟磁盘',path:'~/.colima/default/datadisk',size:18e9}]};
   case 'find':return {...result,items:rows.filter(x=>x.name.includes(arg[1]))};
  }
 }
 if(op==='outputs')return result;
 if(op==='outputLarge'||op==='outputThumb')return {png:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=='};
 if(op==='outputPreview'||op==='outputOpen'||op==='outputReveal')return {};
 if(op==='outputTrash')return stale?{error:'文件已变更，请重新查询'}:{trashed:true};
 throw Error(op+' forbidden')
}
async function run(browser){
 const page=await browser.newPage({viewport:{width:1080,height:760}});page.setDefaultTimeout(3000);
 page.on('pageerror',e=>{console.log(e.message);errors.push(e.message)});
 await page.exposeFunction('fixture',bridge);
 await page.addInitScript(()=>{window.webkit={messageHandlers:{care:{postMessage:async({op,arg,token})=>{
  try{window.receive(token,await window.fixture(op,arg))}catch(e){window.receive(token,{error:e.message})}
 }}}}});
 await page.goto(pathToFileURL(path.join(__dirname,'index.html')).href);
 const button=name=>page.getByRole('button',{name,exact:true});
 const last=()=>page.locator('#messages .reply').last().textContent();
 const reopen=async()=>{
  if(await page.locator('#coach[open]').count())await page.click('#leave');
  await page.click('nav [data-do="coach"]')
 };
 async function ask(text,match){
  await page.evaluate(()=>document.querySelectorAll('#messages .reply').forEach(v=>v.dataset.earlier='1'));
  await page.fill('#question',text);await page.press('#question','Enter');
  await page.waitForSelector('#messages .reply:not([data-earlier])');
  const answer=(await page.locator('#messages .reply:not([data-earlier])').allTextContents()).join(' ');
  console.log(text,'→',answer.slice(0,180));assert.match(answer,match)
 }
 await reopen();
 await ask('周五装完工具后是不是它吃了12GB？',/不足以认定/);
 await ask('今日开发项目有什么突增吗',/样本甲.*5.00 GB/);
 await ask('对比一下平常呢',/中位数.*1.00 GB/);
 await ask('展开看看里面是些什么',/依赖 10.00 GB/);
 await ask('只看可清项，我还想腾8G',/还差 5.00 GB/);
 await ask('缓存先留着还差多少',/还差 6.00 GB/);
 await ask('下载目录也不要清',/缓存、下载目录/);
 await ask('可用空间达到82GB呢',/还需 1.00 GB/);
 await ask('我现在需要 9GB 空间',/额外腾出.*还是/);
 await ask('额外释放',/还差 6.00 GB/);
 await ask('哪个工程项目占用最多',/样本甲/);
 await ask('只看样本乙，主要花在哪里',/样本乙/);
 await ask('昨天磁盘少了多少',/昨天 2026-12-19/);
 await ask('上次清完怎么只多了一点空间',/处理量与净变化相差 \+3.00 GB/);
 await ask('刚才什么被跳过',/项目已保护/);
 await ask('这个为什么受保护',/Desktop\/B/);
 await ask('帮我解释一下18GB的Colima磁盘',/数据库和卷/);
 await ask('每天提醒我最大的增量',/09:00/);
 assert.equal(await button('确认开启提示').count(),1);
 await reopen();
 await ask('上周产出的图片和文档帮我找出来',/2026-12-07 至 2026-12-13.*7 项/);
 assert.equal(await page.locator('.fileCard').count(),7);
 await ask('预览第二项',/中文 #& 1/);
 await ask('把正在看的这张删掉',/核对.*中文/);
 await ask('取消',/已取消/);
 await ask('删除这张',/核对.*中文/);
 await button('确认移到废纸篓').click();
 await page.waitForFunction(()=>document.querySelector('#items').innerText.includes('报表.xlsx'));
 assert.equal(calls.filter(x=>x[0]==='outputPreview').at(-1)[1],'id2');
 console.log('确认后',await last());
 await ask('这份在哪个项目',/样本甲/);
 await ask('下一张',/审批.pdf/);
 await ask('把这份删掉',/审批资料受保护/);
 await ask('帮我把重复.png文件删除了',/2 个文件/);
 await page.locator('.fileChoice').last().click();
 assert.match(await page.locator('#items').innerText(),/Desktop\/B/);
 await ask('取消',/已取消/);
 await ask('帮我把周一.png文件删除了',/核对.*周一/);
 stale=true;await button('确认移到废纸篓').click();
 await page.waitForFunction(()=>document.querySelector('#messages').innerText.includes('文件已变更'));
 await ask('只看表格',/1 项/);
 await ask('看上周修改的',/8 项/);
 await reopen();
 await ask('帮我找到 中文 #& 1.png 文件',/1 项/);
 async function add(i){
  await page.locator('.fileCard').nth(i).click({button:'right'});
  await button('添加到对话').click()
 }
 await add(0);
 await ask('打开它',/默认应用/);
 await ask('在 Finder 中显示',/Finder 选中/);
 await ask('预览它',/中文 #& 1/);
 await ask('删除我刚添加的 中文 #& 1.png',/核对.*中文/);
 await ask('取消',/已取消/);
 await page.locator('.ref').click();
 await ask('帮我找到重复.png文件',/2 项/);
 await add(0);await add(1);
 await ask('删掉它',/2 个文件/);
 assert.deepEqual(calls.filter(x=>['outputTrash','outputOpen','outputReveal'].includes(x[0])),[['outputTrash','id1'],['outputTrash','id6'],['outputOpen','id1'],['outputReveal','id1']]);
 assert(!calls.find(([op,arg])=>op==='clean'||op==='agent'&&arg[0]==='setHighlight'));
 assert.deepEqual(errors,[]);
 console.log('Interaction suite passed')
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--disable-background-networking']});
 try{await run(browser)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
