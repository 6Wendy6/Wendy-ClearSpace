// Run with node test_coach.js. No bridge, real files or network needed.
'use strict';
const assert=require('node:assert/strict');
const vm=require('node:vm');
const ctx={size:String};
vm.runInNewContext(require('node:fs').readFileSync(__dirname+'/coach.js','utf8'),ctx);
const parse=text=>JSON.parse(JSON.stringify(ctx.coachCommand(text)));
assert.deepEqual(parse('选第 1、3 项'),{op:'pick',indexes:[0,2]});
assert.deepEqual(parse('清理第2项'),{op:'prepare',indexes:[1]});
assert.deepEqual(parse('取消第2项'),{op:'remove',indexes:[1]});
assert.equal(parse('清理选中').op,'review');
assert.equal(parse('全选可清理的').op,'all');
for(const text of ['确认','确认永久删除','清理第0项','不要删除第1项','清理第1项？','删除全部文件','删除1-3'])assert.equal(parse(text),null);
const image={project:'示例项目',root:'/demo/outputs',name:'图片.png',path:'/demo/outputs/图片.png',type:'图片',
             kind:'once',ready:true,old:true,mode:'manual',size:128,why:'测试',days:7,age:10};
const files=[image,{...image,project:'示例'},{...image,type:'表格'},
             ...[{old:false},{kind:'keep'},{kind:'review'},{kind:'protected'},{mode:'protect'},{busy:'使用中'},{offline:true},{ready:false}].map(v=>({...image,...v}))];
const results=text=>ctx.coachFiles({items:files},ctx.coachQuery(text)).rows;
const rows=results('你帮我看看有什么图片能删除的');
assert.equal(rows.length,10);
assert.equal(rows.filter(g=>g.allowed).length,2);
assert.equal(results('查询示例项目图片').filter(g=>g.allowed).length,1);
assert.equal(results('查表格').length,1);
assert.match(ctx.coachSummary(rows),/符合清理规则 2 个/);
assert.match(ctx.coachSummary(rows.slice(2)),/符合清理规则 0 个/);
assert.equal(ctx.coachQuery('你有扫描吗？怎么就没有待清理的？').label,'全部候选');
assert.equal(ctx.coachQuery('虚拟机怎么维护？'),null);
assert.equal(ctx.coachQuery('查缓存').keys.includes('log'),false);
assert(ctx.coachQuery('查日志').keys.includes('devlog'));
assert(ctx.coachQuery('查缓存').keys.includes('chrome_download'));
assert(ctx.coachQuery('查pnpm缓存').keys.includes('pnpm'));
const dated=ctx.coachFiles({items:[{...image,rule:'output_image',days:2,ready:false,old:false,expires:'2026-12-20'}]},ctx.coachQuery('查图片')).rows[0];
assert.match(dated.reason,/2026-12-20 到期/);
assert.equal(dated.allowed,false);
console.log('Coach commands, query scope and eligibility passed');
