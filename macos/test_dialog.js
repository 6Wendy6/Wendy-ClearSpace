// Run from macos with the existing Playwright installation. The bridge passes
// actual typed queries to engine.main in an isolated Python test environment.
'use strict';
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
const path=require('node:path');
const tmp=path.join(__dirname,'.tmp');
process.env.TMPDIR=tmp;
async function run(browser,mode){
 const page=await browser.newPage({viewport:{width:1150,height:820}});
 page.setDefaultTimeout(5000);
 const calls=[],errors=[];
 page.on('pageerror',err=>errors.push(err.message));
 await page.exposeFunction('bridge',(op,arg)=>{
  calls.push(op);
  const disk={free:88e9,total:250e9,method:'APFS',at:'2026-12-20 23:59:59'};
  if(op==='agent'&&arg[0]==='highlight')return {};
  if(op==='status')return {disk,history:[],rules:[],warningGB:80};
  if(op==='scan')return {groups:[],disk,warnings:[],at:disk.at};
  if(!['investigate','investigateScan'].includes(op))throw Error('Unexpected operation '+op);
  return JSON.parse(execFileSync('python3',['-B','test_investigate.py',mode,op,JSON.stringify(arg)],{cwd:__dirname,encoding:'utf8'}))
 });
 await page.addInitScript(()=>{
  window.webkit={messageHandlers:{care:{postMessage:async({op,arg,token})=>{
   try{window.receive(token,await window.bridge(op,arg))}catch(e){window.receive(token,{error:e.message})}
  }}}}
 });
 await page.goto(pathToFileURL(path.join(__dirname,'index.html')).href);
 await page.click('nav [data-do="coach"]');
 async function ask(q){
  const n=await page.locator('.reply').count();
  await page.fill('#question',q);await page.press('#question','Enter');
  await page.waitForFunction(n=>document.querySelectorAll('#messages .reply').length>n,n);
  const answer=(await page.locator('#messages .reply').allTextContents()).slice(n).join('\n');
  console.log(mode,q,answer);return answer
 }
 const first=await ask('帮我弄清楚这周为什么少了 20 GB');
 assert.match(first,/2026-12-14 00:00/);
 if(mode==='full'){
  assert.match(first,/减少 12.00 GB/);assert.match(first,/20.00 GB 不符/);
  assert.match(first,/go-build/);
  await page.locator('.investigation summary').first().click();
  assert.match(await page.locator('.investigation').innerText(),/100.00 → 99.00 GB/);
  assert.match(await ask('最大的一项是哪天涨的？'),/2026-12-16.*5.00 GB/);
  assert.match(await ask('这里面哪些现在能清？'),/1 个候选文件/);
  assert.equal(await page.locator('#items input:checked').count(),0);
  await ask('选第1项');await ask('清理选中');
  assert.equal(await page.locator('#confirmSlot button').count(),1);
  await ask('确认');await ask('取消');
  assert.match(await ask('最近七天呢？'),/2026-12-13 23:59/);
 }else if(mode==='four'){
  assert.match(first,/4 个有记录日期/);assert.match(first,/9.00 GB/);assert.match(first,/无法核实/);
  assert.match(await page.locator('.investigation').innerText(),/2026-12-15/);
 }else{
  assert.match(first,/没有两次可比/);
  assert.match(await ask('这里面哪些现在能清？'),/没有已核实的增长目录/);
  assert(!calls.includes('investigateScan'))
 }
 assert(!calls.includes('clean'));assert.deepEqual(errors,[]);
 console.log('bridge',calls.join(','));
 await page.close()
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--disable-background-networking']});
 try{for(const mode of ['full','four','empty'])await run(browser,mode)}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
