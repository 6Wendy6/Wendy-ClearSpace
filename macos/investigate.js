'use strict';
// Only an enumerated local time window crosses the bridge. Follow-ups keep the
// original evidence and never parse a path or a deletion instruction from chat.
function spaceIntent(text,context){
 const q=text.toLowerCase().replace(/\s/g,'');
 const day=q.match(/(?:周|星期|礼拜)([一二三四五六日天])/);
 const period=/(最近|近|过去|前)(7|七)天|过去一周|最近一周/.test(q)?'seven':day?'weekday-'+Math.min(6,'一二三四五六日天'.indexOf(day[1])):/本周|这周|这个星期|本星期|这星期|这一周/.test(q)?'week':/今天|今日/.test(q)?'today':/昨天|昨日/.test(q)?'yesterday':null;
 if(period){
  const m=q.match(/(\d+(?:\.\d+)?)(gb|g|吉|mb|兆)/);
  return {op:'investigate',period,causal:/装|导致|引起|造成|是它|升级/.test(q),estimate:m?Number(m[1])*(/m|兆/.test(m[2])?1e6:1e9):null}
 }
 if(!context)return null;
 if(/^(重新调查|重新分析|再查一次|重新查一下)[？?。]*$/.test(q))return {op:'investigate',period:context.period,estimate:context.estimate};
 if(/哪天|什么时候|几号|哪一天|何时|最大.*(一项|目录|哪个)|涨得最多/.test(q))return {op:'when'};
 if(/^(查看|显示|回到)?(刚才的)?(调查结果|调查详情|证据|依据)[？?。]*$/.test(q))return {op:'evidence'};
 if(/(清|删)/.test(q)&&/这里|里面|这些|这项|这一项|其中|刚才|最大|现在|哪些能|能清多少|可以清多少/.test(q))
  return {op:'scopeScan',largest:/最大|这项|这一项/.test(q)};
 return null
}
function spaceLoss(n){
 return n===0?'没有净变化':(n>0?'减少 ':'增加 ')+size(Math.abs(n))
}
function spaceSpan(r){
 return ({week:'本周',seven:'最近七天',today:'今天',yesterday:'昨天'}[r.period]||'最近的周'+'一二三四五六日'[r.period.at(-1)])+' '+r.start.slice(0,16)+' 至 '+r.end.slice(0,16)
}
function spaceName(x){
 const parts=x.path.split('/');
 return (parts.at(-1)==='node_modules'?parts.slice(-2).join('/'):parts.at(-1))+'（'+x.title+'）'
}
function spaceSummary(r){
 const lines=[spaceSpan(r)], measured=r.days.filter(d=>d.first);
 if(r.loss==null){
  lines.push('没有两次可比的历史读数，无法核实'+(r.estimate!=null?'是否少了 '+size(r.estimate):'净变化')+'，也无法计算差额。当前可用 '+gb(r.free)+' GB。');
  return lines.join('\n')
 }
 lines.push((r.complete?'整盘可用空间':'仅 '+measured.length+' 个有记录日期的可比时段，合计可用空间')+spaceLoss(r.loss)+'。');
 if(r.estimate!=null)lines.push(!r.complete?'记录不全，无法核实整段是否少了 '+size(r.estimate)+'。':
  Math.abs(r.loss-r.estimate)<5e6?'与估计的 '+size(r.estimate)+' 相符。':'与估计的 '+size(r.estimate)+' 不符。');
 const peak=measured.reduce((a,b)=>a.loss>=b.loss?a:b);
 if(peak.loss>0&&measured.length>1)lines.push(peak.day+' 减少最多，少了 '+size(peak.loss)+'。');
 if(peak.loss>0&&peak.main?.length)lines.push('降幅最大当天的目录记录 '+peak.main.slice(0,3).map(x=>spaceName(x)+' '+signedSize(x.change)).join('，')+'。');
 if(r.causal)lines.push('没有安装前后逐文件写入记录，时间相近不足以认定由安装造成。');
 if(r.up.length){
  const top=r.up[0];
  lines.push('目录记录中增长最多的是 '+spaceName(top)+'，净增 '+size(top.amount)+'。');
 }
 if(r.days.some(d=>d.period.length))lines.push('可比目录增长 '+size(r.growth)+'，缩减 '+size(r.shrink)+'。');
 if(r.gap==null)lines.push('目录和整盘读数未覆盖相同时段，无法计算未解释的差额。');
 else if(r.gap<0)lines.push('目录净增比整盘占用变化多 '+size(-r.gap)+'，有反向差额，不能当作额外占用。');
 else lines.push(r.gap?'同期尚有 '+size(r.gap)+' 占用增加无法归因。':'同期目录净变化与整盘读数相符。');
 if(!r.complete)lines.push('未覆盖时段没有计入，右侧可查日期。');
 return lines.join('\n')
}
function spaceWhen(r){
 const top=r.up[0];
 if(!top)return '这段记录里没有可核实的增长目录，无法判断哪天增加。';
 const events=top.events.filter(v=>v.amount>0).sort((x,y)=>y.amount-x.amount);
 const v=events[0];
 return '沿用'+spaceSpan(r)+'。\n'+spaceName(top)+' 在 '+v.day+' 增长最多。'+v.period[0].slice(11,16)+' 至 '+v.period[1].slice(5,16)+' 增加 '+size(v.amount)+'，依据是'+v.source+'。'+(events.length>1?'另有 '+(events.length-1)+' 天也有增长。':'')
}
function spacePanel(r){
 const measured=r.days.filter(d=>d.first);
 const peaks=measured.filter(d=>d.peakLoss>0).sort((a,b)=>b.peakLoss-a.peakLoss);
 const range=(a,b)=>esc(a.slice(5))+' → '+esc(b.slice(5));
 const line=(label,value)=>'<p><b>'+label+'</b> '+esc(value)+'</p>';
 let html='<div class="investigation">'+line('核对范围',spaceSpan(r));
 if(peaks.length){
  const p=peaks[0];
  html+='<div class="finding">相邻读数中降幅最大<br><b>'+range(...p.peak)+' · '+size(p.peakLoss)+'</b></div>';
  if(p.period.length&&p.period[1]<=p.peak[0])html+=line('采样缺口','该日目录只统计到 '+p.period[1].slice(11)+'，不能解释之后的下降。')
 }
 const missed=r.days.filter(d=>!d.covered).map(d=>d.day);
 if(missed.length)html+=line('缺少完整读数',missed.join('、'));
 const limited=r.days.filter(d=>d.notes.some(n=>n.includes('权限')||n.includes('间隔')));
 if(limited.length)html+=line('范围有限','有目录读取受限或记录间隔过长，详见每日读数。');
 html+='<details><summary>每日读数与缺口 · '+esc(r.method)+'</summary>'+r.days.map(d=>'<article><b>'+esc(d.day)+'</b>'+
 (d.first?'<p>'+range(d.first,d.last)+'</p>'+line('整盘可用',gb(d.before)+' → '+gb(d.after)+' GB · '+d.sources.join('、')):'')+
 (d.period.length?'<p>'+esc(d.source)+' '+range(...d.period)+'</p>'+d.main.map(x=>line(signedSize(x.change),x.path)).join(''):'')+esc(d.notes.join('。'))+'</article>').join('')+'</details>';
 for(const [label,rows] of [['增长目录',r.up],['缩减目录',r.down]]){
  if(!rows.length)continue;
  html+='<h4>'+label+' · 最多显示 60 项</h4>';
  for(const x of rows){
   const check=r.checks.find(c=>c.path===x.path);
   html+='<details><summary>'+esc(spaceName(x))+'　'+(x.amount>0?'＋':'−')+size(Math.abs(x.amount))+'</summary>'+
    '<article>'+line('路径',x.path)+line('常见用途',x.purpose)+line('建议',x.why)+
    x.events.map(v=>'<p>'+range(...v.period)+' · '+esc(v.source)+' · '+(v.amount>0?'+':'−')+size(Math.abs(v.amount))+'</p>').join('')+
    (check?check.hits.map(([t,n])=>line('目录采样',t+' · '+size(n))).join('')+check.events.map(([t,k,n])=>line('清理记录',t+' '+k+' × '+n)).join('')+
     (check.clue?line('仅供参考',check.clue):''):'')+'</article></details>'
  }
 }
 if(r.checks.length)html+=line('追查过的目录',r.checks.map(c=>c.path).join('、'));
 return html+'<p>目录占用受文件移动、共享块和系统快照影响。现有大小和可清理量都不代表历史增量。</p></div>'
}
