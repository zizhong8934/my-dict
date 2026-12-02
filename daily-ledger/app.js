(()=>{
'use strict';
const $=(s,r=document)=>r.querySelector(s),app=$('#app'),fmt=n=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(+n||0),ym=d=>(d||'').slice(0,7),date=()=>new Date().toLocaleDateString('sv-SE'),id=p=>p+Date.now().toString(36)+Math.random().toString(36).slice(2,6),e=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function emptyLedger(){
  const categories=[
    ['living','生活费','expense','♨'],['tools','工具费','expense','⌁'],['transport','交通','expense','◆'],
    ['personalTax','个人所得税','expense','税'],['home','居住','expense','⌂'],['study','学习','expense','▤'],['medical','医疗','expense','♥'],
    ['other','其他','expense','•'],['wage','工资','income','▣'],['otherIncome','其他收入','income','↓']
  ].map(([id,name,group,icon])=>({id,name,group,icon,active:true}));
  const start=ym(date());
  return {version:3,opening:0,accounts:[['checking','日常账户'],['savings','储蓄账户'],['cash','现金']],
    categories,budgets:[{id:'living',name:'生活费',limit:0,rule:'reset',carry:0,start},
    {id:'tools',name:'工具费',limit:0,rule:'accumulate',carry:0,start}],
    transactions:[],goals:[],plans:[],audit:[]};
}
let S,V='home',M=ym(date()),F='all',modal='',pick=null,detailId=null;
const clone=x=>JSON.parse(JSON.stringify(x)),cat=x=>S.categories.find(c=>c.id===x)||{name:'其他',icon:'•'},acct=x=>S.accounts.find(a=>a[0]===x)?.[1]||'未指定';
function db(){return new Promise((ok,no)=>{let r=indexedDB.open('daily_ledger_v3',1);r.onupgradeneeded=()=>r.result.createObjectStore('state');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}
function prepare(state){
  if(!state.categories.some(c=>c.id==='personalTax'))state.categories.push({id:'personalTax',name:'个人所得税',group:'expense',icon:'税',active:true});
  if(!state.categories.some(c=>c.id==='study'))state.categories.push({id:'study',name:'学习',group:'expense',icon:'▤',active:true});
  if(!state.categories.some(c=>c.id==='transport'))state.categories.push({id:'transport',name:'交通',group:'expense',icon:'◆',active:true});
  for(const budget of state.budgets) budget.start ||= '2026-11';
  if(!state.categories.some(c=>c.id==='otherIncome'))state.categories.push({id:'otherIncome',name:'其他收入',group:'income',icon:'↓',active:true});
  for(const goal of state.goals)for(const h of goal.history)if(!h.txId&&h.source==='transfer'){
    const tx=state.transactions.find(t=>t.goalId===goal.id&&t.date===h.date&&t.savingImpact===h.amount&&!goal.history.some(item=>item.txId===t.id));
    if(tx)h.txId=tx.id;
  }
  return state;
}
let database,lastRevision=0,pendingWrites=Promise.resolve(),saveConflict=false;
async function boot(){
  try{
    database=await db();
    const state=await new Promise((ok,no)=>{const q=database.transaction('state').objectStore('state').get('main');q.onsuccess=()=>ok(q.result);q.onerror=()=>no(q.error)});
    if(state!==undefined&&state?.version!==3)throw Error('version');
    S=state===undefined?emptyLedger():prepare(state); lastRevision=S.revision||0; if(applyDueCharges())save(); render();
  }catch{app.textContent='账本暂时无法读取。请检查浏览器存储权限后刷新重试。'}
}
function save(){
  const snapshot=clone(S);
  pendingWrites=pendingWrites.then(()=>new Promise(resolve=>{
    if(saveConflict){resolve();return}
    const tx=database.transaction('state','readwrite'),store=tx.objectStore('state');
    const read=store.get('main');
    read.onsuccess=()=>{
      if((read.result?.revision||0)!==lastRevision){saveConflict=true;tx.abort();return}
      snapshot.revision=lastRevision+1;store.put(snapshot,'main');
    };
    tx.oncomplete=()=>{lastRevision=snapshot.revision;resolve()};
    tx.onabort=()=>{
      if(saveConflict){
        app.innerHTML='<div class="app"><section class="card"><h1>另一个页面已修改账本</h1><p>当前修改还在此页，可导出副本，然后重新载入最新账本。</p><button class="secondary" data-export="json">导出此页副本</button> <button class="primary" id="reloadLedger">重新载入</button></section></div>';
        $('#reloadLedger').onclick=()=>location.reload();
      }else toast('保存失败，请导出当前备份');
      resolve();
    };
  }));
}
function done(a){S.audit.unshift({id:id('a'),at:new Date().toISOString(),action:a});S.audit=S.audit.slice(0,120);save();render()}
function toast(s){let n=$('#toast');n.textContent=s;n.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>n.classList.remove('show'),2200)}
const monthly=()=>S.transactions.filter(t=>ym(t.date)===M&&t.confirmed!==false);
function totals(){let t=monthly(),income=t.filter(x=>x.type==='income').reduce((a,x)=>a+Math.abs(x.amount),0),expense=t.filter(x=>x.type==='expense').reduce((a,x)=>a+Math.abs(x.amount),0),saved=t.filter(x=>x.type==='transfer').reduce((a,x)=>a+(x.savingImpact||0),0),all=S.transactions.reduce((a,x)=>a+(x.type==='income'?Math.abs(x.amount):x.type==='expense'?-Math.abs(x.amount):0),0);return{income,expense,saved,balance:S.opening+all}}
const spent=x=>monthly().filter(t=>t.category===x&&t.type==='expense').reduce((a,t)=>a+Math.abs(t.amount),0);
function budgetForMonth(b,m){let adjustment=S.plans.filter(p=>p.start<=m&&p.end>=m).reduce((a,p)=>a+(b.id==='living'?(+p.living||0):(+p.tools||0)),0);return Math.max(0,(b.overrides?.[m]??b.limit)+adjustment)}
function monthRange(from,to){let out=[],d=new Date(from+'-01T12:00:00');while(d.toISOString().slice(0,7)<=to){out.push(d.toISOString().slice(0,7));d.setMonth(d.getMonth()+1)}return out}
function binfo(b){let start=b.start||M,carry=b.carry||0,months=monthRange(start,M);for(let m of months.slice(0,-1)){let used=S.transactions.filter(t=>ym(t.date)===m&&t.category===b.id&&t.type==='expense').reduce((a,t)=>a+Math.abs(t.amount),0),left=budgetForMonth(b,m)+carry-used;carry=b.rule==='reset'?Math.min(0,left):left}let used=spent(b.id),available=budgetForMonth(b,M)+carry;return{...b,used,available,carry,left:available-used,pct:Math.min(100,used/Math.max(1,available)*100)}}
function month(){return '<input aria-label="账本月份" class="month" id="month" type="month" min="1900-01" max="2199-12" value="'+M+'">'} 
function head(t,s='',back=''){return '<header class="page-title">'+(back?'<button class="back" aria-label="返回上页" data-go="'+back+'">‹</button>':'')+'<div><h1>'+e(t)+'</h1><p>'+e(s)+'</p></div>'+month()+'</header>'}
function nav(){return '<nav class="nav">'+[['home','⌂','首页'],['ledger','▤','流水'],['add','＋',''],['budget','◷','预算'],['goals','⚑','目标']].map(x=>x[0]==='add'?'<button aria-label="记一笔" class="add" data-open="entry">＋</button>':'<button data-go="'+x[0]+'" class="'+(V===x[0]?'active':'')+'"><i>'+x[1]+'</i><span>'+x[2]+'</span></button>').join('')+'</nav>'}
function row(t){let c=cat(t.category),v=t.type==='transfer'?(t.savingImpact>0?'存入 ':t.savingImpact<0?'取出 ':'转账 ')+fmt(Math.abs(t.amount)):(t.type==='income'?'+':'-')+fmt(Math.abs(t.amount));return '<button class="row" data-tx="'+t.id+'" style="width:100%;border-left:0;border-right:0;border-top:0;text-align:left;color:inherit;background:transparent"><span class="row-icon '+(t.type==='income'?'green':t.type==='expense'?'red':'')+'">'+(t.type==='transfer'?'⇄':c.icon)+'</span><span class="row-main"><strong>'+e(t.title||c.name)+'</strong><small>'+e(t.merchant||c.name)+' · '+t.date+'</small></span><span class="row-value '+(t.type==='income'?'positive':t.type==='expense'?'negative':'')+'">'+v+'<small>'+(t.type==='transfer'&&t.from&&t.to?acct(t.from)+' → '+acct(t.to):t.type==='transfer'?'不计收支':acct(t.account))+'</small></span><span class="chev">›</span></button>'}
const expenseSections={transport:'交通费',study:'学习支出'};
function expenseShortcuts(){
  return '<div class="grid2 section">'+Object.entries(expenseSections).map(([key,title])=>'<button class="card metric expense-shortcut" data-go="'+key+'"><span class="eyebrow">'+title+'</span><strong>'+fmt(spent(key))+'</strong><small>本月支出 · 查看明细</small></button>').join('')+'</div><button class="card row section fixed-link" data-go="fixed"><span class="row-main"><strong>每月固定支出</strong><small>订阅、房租等按月记账</small></span><span class="chev">›</span></button>';
}
function expenseSectionPage(key){
  const title=expenseSections[key],entries=monthly().filter(t=>t.type==='expense'&&t.category===key).sort((a,b)=>b.date.localeCompare(a.date));
  const action=cat(key).active?'<button class="primary section fixed-link" data-open="'+key+'Entry">＋ 记'+title+'</button>':'<p class="notice">此分类已停用。</p><button class="secondary" data-go="settings">前往设置恢复分类</button>';
  return '<div class="app">'+head(title,'按月查看支出','home')+'<section class="card hero"><small>当月'+title+'</small><div class="money amount">'+fmt(spent(key))+'</div><div class="hero-foot">'+entries.length+' 笔记录</div></section>'+action+'<section class="section"><h2>支出明细</h2><div class="card list">'+(entries.map(row).join('')||'<p class="empty">这个月还没有记录</p>')+'</div></section>'+nav()+'</div>';
}
function homeWishes(){
  const active=S.goals.filter(g=>g.status==='active');
  return '<section class="section"><div class="section-head"><h2>心愿分配</h2><button data-go="goals">管理心愿</button></div>'+
    (active.length?'<div class="goals-grid">'+active.map(wishCard).join('')+'</div>':'<button class="secondary" data-open="goal">＋ 新建心愿</button>')+'</section>';
}
const moneyCents=n=>Math.round(Number(n)*100);
const reserveCents=cents=>Math.round(cents/5);
function savingsBreakdown(rows){
  let deposits=0,reserve=0,withdrawn=0,legacy=0,paid=0;
  for(const t of rows){
    if(t.type==='expense'&&t.category==='personalTax')paid+=Math.abs(moneyCents(t.amount));
    if(t.type!=='transfer')continue;
    const cents=moneyCents(t.savingImpact||0);
    if(cents>0&&t.reserveRate===20){deposits+=cents;reserve+=reserveCents(cents)}
    else if(cents>0)legacy+=cents;
    else withdrawn-=cents;
  }
  return {deposits,reserve,withdrawn,legacy,paid,net:deposits+legacy-reserve-withdrawn};
}
function savingSummary(){
  const {deposits,reserve,withdrawn,legacy,paid,net}=savingsBreakdown(monthly());
  const total=savingsBreakdown(S.transactions.filter(t=>t.confirmed!==false&&ym(t.date)<=M));
  return '<section class="card section saving-summary"><div class="section-head"><h2>个人储蓄 · '+e(M)+'</h2><button data-open="savingEntry">记存款</button></div><small>本月税后净存入</small><strong>'+fmt(net/100)+'</strong>'+
    '<dl><div><dt>截至本月累计税后净存入</dt><dd>'+fmt(total.net/100)+'</dd></div><div><dt>本月存入总额</dt><dd>'+fmt((deposits+legacy)/100)+'</dd></div><div><dt>个税预留（20%）</dt><dd>'+fmt(reserve/100)+'</dd></div>'+
    (legacy?'<div><dt>其中旧存款（保留原额）</dt><dd>'+fmt(legacy/100)+'</dd></div>':'')+
    (withdrawn?'<div><dt>本月取出</dt><dd>'+fmt(withdrawn/100)+'</dd></div>':'')+
    '<div><dt>本月实际缴税</dt><dd>'+fmt(paid/100)+'</dd></div></dl><button class="chip" data-open="taxPayment">登记已缴税款</button></section>';
}
function home(){let x=totals(),bs=S.budgets.map(binfo);return '<div class="app"><header class="topbar"><div class="brand"><span class="brand-icon">▣</span><div><h1>日常账本</h1><p>'+Number(M.slice(5))+'月 · 财务概览</p></div></div><div class="top-actions"><button class="icon-btn" aria-label="收支分析" data-go="analysis">▥</button><button class="icon-btn" aria-label="设置" data-go="settings">⚙</button></div></header><section class="card hero"><div class="balance-head"><small>当前余额</small><button class="balance-edit" data-open="balance">修改余额</button></div><div class="money amount">'+fmt(x.balance)+'</div><div class="hero-foot"><span>本月收入 '+fmt(x.income)+'</span><span>本月支出 '+fmt(x.expense)+'</span></div></section><div class="grid2 section">'+bs.map((b,i)=>'<button class="card metric" data-budget="'+b.id+'" style="text-align:left;color:inherit"><span class="eyebrow">'+(b.id==='living'?'♨':'⌁')+' '+b.name+'剩余</span><strong>'+fmt(b.left)+'</strong><div class="progress '+(i?'blue':'')+'"><i style="width:'+b.pct+'%"></i></div><small>已用 '+fmt(b.used)+' / 预算 '+fmt(b.available)+'</small></button>').join('')+'</div><div class="grid2 section"><button class="card metric" data-go="wages" style="text-align:left;color:inherit"><span class="eyebrow">▣ 工资记录</span><strong>'+fmt(monthly().filter(t=>t.category==='wage').reduce((a,t)=>a+Math.abs(t.amount),0))+'</strong><small>只统计实际到账工资 ›</small></button><button class="card metric" data-go="goals" style="text-align:left;color:inherit"><span class="eyebrow">◎ 心愿已分配</span><strong class="positive">'+fmt(S.goals.filter(g=>g.status==='active').reduce((a,g)=>a+g.saved,0))+'</strong><small>查看目标和分配记录 ›</small></button></div>'+savingSummary()+homeWishes()+expenseShortcuts()+'<section class="section"><div class="section-head"><h2>本月记录</h2><button data-go="ledger">查看全部</button></div><div class="card list">'+[['↓','收入（含工资）',x.income,'green'],['↑','支出',x.expense,'red'],['◎','本月实际净存入',x.saved,'']].map((r,i)=>'<div class="row"><span class="row-icon '+r[3]+'">'+r[0]+'</span><span class="row-main"><strong>'+r[1]+'</strong>'+(i===2?'<small>仅计算真实转入储蓄账户</small>':'')+'</span><span class="row-value '+(i===2?'positive':'')+'">'+fmt(r[2])+'</span></div>').join('')+'</div></section>'+nav()+'</div>'}
function ledger(){let list=monthly().sort((a,b)=>b.date.localeCompare(a.date));if(F!=='all')list=list.filter(t=>F==='income'?t.type==='income':F==='expense'?t.type==='expense':t.type==='transfer');let groups=list.reduce((a,t)=>((a[t.date]??=[]).push(t),a),{});return '<div class="app">'+head('流水','按日期查看和修改')+'<div class="filterbar">'+[['all','全部'],['income','收入'],['expense','支出'],['transfer','转账 / 存款']].map(x=>'<button class="chip '+(F===x[0]?'active':'')+'" data-filter="'+x[0]+'">'+x[1]+'</button>').join('')+'</div>'+Object.keys(groups).sort().reverse().map(d=>'<div class="date-group">'+d+' · '+new Intl.DateTimeFormat('zh-CN',{weekday:'short'}).format(new Date(d+'T12:00:00'))+'</div><div class="card list">'+groups[d].map(row).join('')+'</div>').join('')+(list.length?'':'<div class="card empty"><b>这个月份还没有记录</b>点中间的＋开始记账</div>')+nav()+'</div>'}
function wages(){let list=S.transactions.filter(t=>t.category==='wage').sort((a,b)=>b.date.localeCompare(a.date)),m=list.filter(t=>ym(t.date)===M),sum=m.reduce((a,t)=>a+Math.abs(t.amount),0),annual=list.filter(t=>t.date.slice(0,4)===M.slice(0,4)),year=annual.reduce((a,t)=>a+Math.abs(t.amount),0);return '<div class="app">'+head('工资记录','只记录已经收到的工资','home')+'<section class="card hero"><small>本月已收到工资</small><div class="money amount positive">'+fmt(sum)+'</div><div class="hero-foot"><span>'+m.length+' 笔到账</span><span>今年累计 '+fmt(year)+'</span></div></section><div class="grid3 section"><div class="card stat"><small>本月笔数</small><strong>'+m.length+'</strong></div><div class="card stat"><small>月均工资</small><strong>'+fmt(year/Math.max(1,new Set(annual.map(t=>ym(t.date))).size))+'</strong></div><div class="card stat"><small>累计工资</small><strong>'+fmt(year)+'</strong></div></div><button class="primary section" data-open="wage" style="width:100%">＋ 添加收到的工资</button><section class="section"><div class="card list">'+(m.map(row).join('')||'<p class="empty">本月暂无工资</p>')+'</div></section>'+nav()+'</div>'}
function budgetHistory(){
  const plans=S.plans.filter(p=>p.end>=M).sort((a,b)=>a.start.localeCompare(b.start));
  const changes=S.audit.filter(a=>a.action==='预算调整'&&a.month===M);
  if(!plans.length&&!changes.length)return '';
  return '<details class="card section"><summary>计划与调整记录</summary>'+plans.map(p=>'<p><b>'+e(p.name)+'</b> · '+e(p.start)+' 至 '+e(p.end)+'<br>每月调整：生活费 '+fmt(p.living)+'，工具费 '+fmt(p.tools)+'</p>').join('')+changes.map(a=>'<p>'+e(cat(a.budget).name)+'：'+fmt(a.before)+' → '+fmt(a.after)+'<br>'+e(a.reason)+'</p>').join('')+'</details>';
}
function budget(){let bs=S.budgets.map(binfo),total=bs.reduce((a,b)=>a+b.available,0),used=bs.reduce((a,b)=>a+b.used,0),pct=Math.round(used/Math.max(1,total)*100);return '<div class="app">'+head('预算','额度、结转和超支都能解释清楚')+'<section class="card budget-summary"><div class="budget-ring" style="--p:'+Math.min(100,pct)+'%"><b>'+pct+'%</b></div><div><p><span>本月总预算</span><b>'+fmt(total)+'</b></p><p><span>已经使用</span><b>'+fmt(used)+'</b></p><p><span>剩余额度</span><b class="positive">'+fmt(total-used)+'</b></p></div></section><section class="section stack">'+bs.map(b=>'<button class="card metric" data-budget="'+b.id+'" style="text-align:left;color:inherit"><span class="eyebrow">'+(b.id==='living'?'♨':'⌁')+' '+b.name+' <small style="margin-left:auto">'+(b.rule==='reset'?'重置型':'累积型')+'</small></span><strong>'+fmt(b.left)+'</strong><div class="progress"><i style="width:'+b.pct+'%"></i></div><small>已用 '+fmt(b.used)+' · 本月可用 '+fmt(b.available)+'</small></button>').join('')+'</section><section class="section"><div class="card list">'+[['budgetRules','▤','预算规则与结转','查看两类预算怎样计算'],['budgetEdit','✎','修改本月预算','查看与调整当月额度'],['plan','◷','临时消费计划','只改变未来月份新增预算']].map((x,i)=>'<button class="row" '+(i?'data-open="'+x[0]+'"':'data-go="'+x[0]+'"')+' style="width:100%;border-left:0;border-right:0;border-top:0;text-align:left;color:inherit;background:transparent"><span class="row-icon">'+x[1]+'</span><span class="row-main"><strong>'+x[2]+'</strong><small>'+x[3]+'</small></span><span class="chev">›</span></button>').join('')+'</div></section>'+budgetHistory()+nav()+'</div>'}
function budgetPage(id){let b=S.budgets.find(x=>x.id===id),i=binfo(b),rows=monthly().filter(t=>t.category===id&&t.type==='expense');return '<div class="app">'+head(b.name,'预算明细与结转说明','budget')+'<section class="card hero"><small>剩余额度</small><div class="money amount">'+fmt(i.left)+'</div><div class="progress"><i style="width:'+i.pct+'%"></i></div><div class="hero-foot"><span>已用 '+fmt(i.used)+'</span><span>可用 '+fmt(i.available)+'</span></div></section><section class="section card"><span class="card-label">本月额度如何得出</span>'+[['本月新预算',budgetForMonth(b,M)],['上月结转',i.carry],['本月已使用',-i.used],['最终剩余',i.left]].map((x,n)=>'<div class="row" style="padding-left:0;padding-right:0"><span class="row-main"><strong>'+x[0]+'</strong>'+(n===1?'<small>'+(b.rule==='reset'?'正余额不结转，超支继续扣减':'未用额度和超支都向后结转')+'</small>':'')+'</span><span class="row-value">'+fmt(x[1])+'</span></div>').join('')+'</section><section class="section"><div class="card list">'+(rows.length?rows.map(row).join(''):'<div class="empty">暂无支出</div>')+'</div></section>'+nav()+'</div>'}
function rules(){return '<div class="app">'+head('预算规则与结转','每个数字都能追溯','budget')+'<div class="stack"><section class="card"><span class="card-label">♨ 生活费 · 重置型</span><p class="help">月底剩余正额度清零；超支作为负额度从下个月继续扣减，直到补完。</p></section><section class="card"><span class="card-label">⌁ 工具费 · 累积型</span><p class="help">没用完的额度累积到下个月；超支同样向后结转，适合不定期采购工具。</p></section><section class="card"><span class="card-label">◷ 临时计划</span><p class="help">只调整指定未来月份的新预算，不会重复处理历史超支。</p></section><section class="notice">修改预算会记录调整前、调整后和原因。停用分类不会删除历史流水。</section></div>'+nav()+'</div>'}
function wishCard(g){let p=Math.min(100,g.saved/Math.max(1,g.target)*100);return '<button class="card goal-card" data-goal="'+g.id+'" style="text-align:left;color:inherit"><div class="goal-cover">'+(g.image?'<img src="'+g.image+'" alt="">':g.emoji)+'</div><div class="goal-title"><h3>'+e(g.name)+(g.status==='archived'?' · 已归档':g.status==='completed'?' · 已完成':'')+'</h3><strong>'+Math.round(p)+'%</strong></div><div class="progress"><i style="width:'+p+'%"></i></div><div class="goal-meta"><span>'+fmt(g.saved)+' / '+fmt(g.target)+'</span><span>还差 '+fmt(Math.max(0,g.target-g.saved))+'</span></div></button>'}
function goals(){let gs=S.goals;return '<div class="app">'+head('心愿储蓄','资金分配与真实存款分开计算')+'<section class="card hero"><small>所有目标已分配</small><div class="money amount">'+fmt(gs.reduce((a,g)=>a+g.saved,0))+'</div><div class="hero-foot"><span>'+gs.filter(g=>g.status==='active').length+' 个进行中</span><button class="text-link" data-open="goal" style="color:white">＋ 新目标</button></div></section><div class="goals-grid section">'+gs.map(wishCard).join('')+'</div>'+nav()+'</div>'}
function goalPage(idv){let g=S.goals.find(x=>x.id===idv),p=Math.min(100,g.saved/Math.max(1,g.target)*100);return '<div class="app">'+head(g.name,'心愿储蓄目标','goals')+'<section class="card"><div class="goal-cover">'+(g.image?'<img src="'+g.image+'" alt="">':g.emoji)+'</div><div class="goal-amounts"><span>已分配金额</span><strong>'+fmt(g.saved)+'</strong><div><span>目标金额</span><b>'+fmt(g.target)+'</b></div><div><span>还需存入</span><b>'+fmt(Math.max(0,g.target-g.saved))+'</b></div></div><div class="progress"><i style="width:'+p+'%"></i></div><div class="goal-meta"><span>完成 '+Math.round(p)+'%</span><span>'+(g.deadline||'没有截止日期')+'</span></div></section><div class="grid2 section"><button class="primary" data-goal-action="deposit">＋ 手动分配</button><button class="secondary" data-goal-action="withdraw">调回分配金额</button></div>'+(g.status==='active'&&g.saved<g.target?'<button class="secondary section fixed-link" data-open="allocationPlan">'+(g.allocationPlan?'每月分配 '+fmt(g.allocationPlan.amount)+' · 下次 '+e(g.allocationPlan.next):'设置每月自动分配')+'</button>':'')+'<section class="section"><div class="section-head"><h2>分配记录</h2><button data-goal-action="edit">管理目标</button></div><div class="card list">'+(g.history.slice().reverse().map(x=>'<div class="row"><span class="row-icon '+(x.amount>0?'green':'red')+'">'+(x.amount>0?'↓':'↑')+'</span><span class="row-main"><strong>'+(x.source==='transfer'?(x.amount<0?'从储蓄账户转出':'转入储蓄账户') :x.source==='purchase'?'目标完成购买':'目标资金分配')+'</strong><small>'+x.date+' · '+e(x.note||'无备注')+'</small></span><span class="row-value '+(x.amount>0?'positive':'negative')+'">'+(x.amount>0?'+':'')+fmt(x.amount)+'</span></div>').join('')||(g.saved>0?'<div class="empty">当前已存余额没有逐笔明细</div>':'<div class="empty">第一次存入后，可在这里查看明细</div>'))+'</div></section>'+(g.history.length?'<button class="secondary section" data-undo-goal="1">撤销最近一次目标操作</button>':'')+(g.status==='archived'?'<button class="secondary" data-reactivate="1">恢复目标</button>':'')+(g.status==='active'&&g.saved>=g.target?'<button class="primary section" data-goal-action="purchase" style="width:100%">目标已达成 · 记录购买</button>':'')+nav()+'</div>'}
function recentIncome(){
  return Array.from({length:6},(_,idx)=>{
    const d=new Date(M+'-15T12:00:00');d.setMonth(d.getMonth()+idx-5);
    const m=d.toLocaleDateString('sv-SE').slice(0,7);
    return [Number(m.slice(5))+'月',S.transactions.filter(t=>ym(t.date)===m&&t.type==='income'&&t.confirmed!==false).reduce((a,t)=>a+t.amount,0)];
  });
}
function analysis(){let x=totals(),cs=S.categories.filter(c=>c.group==='expense').map(c=>({name:c.name,value:spent(c.id)})).filter(c=>c.value);let colors=['#1687ff','#ffc334','#a970ff','#566b83'],acc=0,stops=cs.map((c,i)=>{let lo=acc;acc+=c.value/x.expense*100;return colors[i%4]+' '+lo+'% '+acc+'%'});return '<div class="app">'+head('分析','只分析实际发生的金额','home')+'<section class="grid3"><div class="card stat"><small>本月收入</small><strong>'+fmt(x.income)+'</strong></div><div class="card stat"><small>本月支出</small><strong>'+fmt(x.expense)+'</strong></div><div class="card stat"><small>净收支</small><strong class="positive">'+fmt(x.income-x.expense)+'</strong></div></section><section class="card section"><span class="card-label">支出分类</span><div class="donut-wrap"><div class="donut" style="background:'+(stops.length?'conic-gradient('+stops.join(',')+')':'#263548')+'"></div><div class="legend">'+cs.map((c,i)=>'<p><span><i style="background:'+['#1687ff','#ffc334','#a970ff','#566b83'][i%4]+'"></i>'+e(c.name)+'</span><b>'+fmt(c.value)+'</b></p>').join('')+'</div></div></section><section class="card section"><span class="card-label">近 6 个月收入趋势</span><div class="bar-chart">'+recentIncome().map(x=>'<div class="bar"><i style="height:'+x[1]/Math.max(1,...recentIncome().map(r=>r[1]))*120+'px"></i><span>'+x[0]+'</span></div>').join('')+'</div></section><div class="notice section">转账不计收入或支出；储蓄转入减去转出，即为本月净存入。</div>'+nav()+'</div>'}
function settings(){return '<div class="app">'+head('设置与数据','你的账本由你掌握','home')+'<div class="stack"><section class="card"><span class="card-label">数据安全</span><div class="stack"><button class="primary" data-export="json">导出完整 JSON 备份</button><button class="secondary" data-export="csv">导出流水 CSV</button><label class="secondary" style="display:grid;place-items:center;cursor:pointer"><input type="file" id="restore" accept="application/json" hidden>从备份恢复</label></div><p class="help" style="margin-top:12px">数据保存在这台设备的 IndexedDB。换手机或清理浏览器前必须先导出备份。</p></section><section class="card"><span class="card-label">分类管理</span>'+S.categories.map(c=>'<div class="row" style="padding-left:0;padding-right:0"><span class="row-icon">'+c.icon+'</span><span class="row-main"><strong>'+e(c.name)+'</strong><small>'+(c.active?'使用中':'已停用，历史仍保留')+'</small></span><button class="chip" data-cat="'+c.id+'">'+(c.active?'停用':'恢复')+'</button></div>').join('')+'</section><section class="card"><span class="card-label">统计口径</span><p class="help">工资只记录实际到账。账户转账不增加收入；给目标分配已有资金不增加“本月已存”。</p></section></div>'+nav()+'</div>'}
const shortcuts=[['加油','transport'],['超市','living'],['工具','tools'],['停车','transport'],['课程','study'],['书籍','study']];
function quickTitles(category){
  return '<div class="quick-titles" aria-label="快捷标题">'+shortcuts.filter(([,key])=>category?key===category:cat(key).active).map(([title,key])=>'<button type="button" data-quick="'+title+'" data-category="'+key+'">'+title+'</button>').join('')+'</div>';
}
function entryForm(kind='expense',t=null){let wage=kind==='wage',dedicated=!!expenseSections[kind]||kind==='personalTax',type=dedicated?'expense':wage?'income':t?.type||kind,cats=S.categories.filter(c=>(c.active||c.id===t?.category)&&c.group===(type==='income'?'income':'expense'));return '<div class="sheet-wrap" role="dialog" aria-modal="true" data-layer><form class="sheet" id="entry"><div class="sheet-head"><h2>'+(t?.id?'编辑记录':dedicated?(kind==='personalTax'?'登记已缴税款':'记'+expenseSections[kind]):wage?'添加收到的工资':'记一笔')+'</h2><button type="button" class="close" aria-label="关闭" data-close>×</button></div>'+(!dedicated&&!wage&&!t?.id?'<div class="type-grid">'+[['expense','↑','支出'],['income','↓','收入'],['transfer','⇄','转账'],['saving','◎','存款']].map(x=>'<button type="button" data-type="'+x[0]+'" class="'+(type===x[0]?'active':'')+'"><i>'+x[1]+'</i>'+x[2]+'</button>').join('')+'</div>':'')+'<input name="id" type="hidden" value="'+(t?.id||'')+'"><input name="type" type="hidden" value="'+type+'"><div class="form"><div class="field"><label>金额 *</label><div class="money-input"><span>$</span><input name="amount" required inputmode="decimal" value="'+(t?.amount?Math.abs(t.amount):'')+'" placeholder="0.00"></div></div><div class="form-grid"><div class="field"><label>日期</label><input name="date" type="date" value="'+(t?.date||(dedicated&&M!==ym(date())?M+'-01':date()))+'"></div><div class="field"><label>账户</label><select name="account">'+S.accounts.map(a=>'<option value="'+a[0]+'" '+((t?.account||(t?.savingImpact<0?t?.to:t?.from)||'checking')===a[0]?'selected':'')+'>'+a[1]+'</option>').join('')+'</select></div></div>'+(type==='transfer'||type==='saving'?'<div class="field"><label>资金操作</label><select name="transferKind"><option value="save" '+((t?.savingImpact??(type==='saving'?1:0))>0?'selected':'')+'>转入储蓄（增加本月已存）</option><option value="withdraw" '+(t?.savingImpact<0?'selected':'')+'>从储蓄取出（减少本月已存）</option><option value="neutral" '+(!(t?.savingImpact??(type==='saving'?1:0))?'selected':'')+'>自选转出和转入账户</option></select></div><div class="field" id="destination"><label>转入账户</label><select name="destination">'+S.accounts.map(a=>'<option value="'+a[0]+'" '+((t?.to||'cash')===a[0]?'selected':'')+'>'+a[1]+'</option>').join('')+'</select></div>':'<div class="field"><label>'+(wage?'工资来源':'分类')+'</label>'+(dedicated?'<input name="category" type="hidden" value="'+kind+'"><strong>'+(expenseSections[kind]||'个人所得税')+'</strong>':wage?'<input name="merchant" value="'+e(t?.merchant||'')+'" placeholder="例如：装修工作">':'<select name="category">'+cats.map(c=>'<option value="'+c.id+'" '+(t?.category===c.id?'selected':'')+'>'+c.name+'</option>').join('')+'</select>')+'</div><div class="field"><label>标题 / 商家</label><input name="title" value="'+e(t?.title||'')+'" placeholder="'+(kind==='study'?'例如：课程、书籍':kind==='transport'?'例如：加油、停车或公交':wage?'工资收入':'例如：Walmart')+'">'+(type==='expense'?quickTitles(dedicated?kind:null):'')+'</div>')+'<div class="field"><label>备注</label><textarea name="note">'+e(t?.note||'')+'</textarea></div><button class="primary">保存记录</button>'+(t?.id?'<button type="button" class="danger-btn" data-delete="'+t.id+'">删除这笔记录</button>':'')+'<p class="help">'+(type==='transfer'||type==='saving'?'转账不计收支，只有真实转入储蓄才改变“本月已存”。':'保存后可在流水中修改。')+'</p></div></form></div>'}
function validAmount(value){return /^\d+(?:\.\d{1,2})?$/.test(value)&&Number(value)>0&&Number.isSafeInteger(Math.round(Number(value)*100))}
function goalForm(g=null){return '<div class="sheet-wrap" data-layer><form class="sheet" id="goal"><div class="sheet-head"><h2>'+(g?'编辑目标':'新建心愿目标')+'</h2><button type="button" class="close" aria-label="关闭" data-close>×</button></div><input name="id" type="hidden" value="'+(g?.id||'')+'"><div class="form"><div class="field"><label>名称 *</label><input name="name" required value="'+e(g?.name||'')+'"></div><div class="form-grid"><div class="field"><label>目标金额 *</label><input name="target" required inputmode="decimal" value="'+(g?.target||'')+'"></div><div class="field"><label>目标日期</label><input name="deadline" type="date" value="'+(g?.deadline||'')+'"></div></div><div class="field"><label>图标</label><select name="emoji">'+['🛠️','🚙','✈️','💻','🏠','🎓','🎁'].map(x=>'<option '+(g?.emoji===x?'selected':'')+'>'+x+'</option>').join('')+'</select></div><div class="field"><label>目标照片（可选，最大 600KB）</label><input id="image" type="file" accept="image/*"></div><button class="primary">保存目标</button>'+(g?(g.status==='active'?'<button type="button" class="secondary" data-archive="'+g.id+'">归档目标</button>':'')+'<button type="button" class="danger-btn" data-remove-goal="'+g.id+'">删除心愿目标</button>':'')+'</div></form></div>'}
function goalMoney(kind,g){return '<div class="sheet-wrap" data-layer><form class="sheet" id="goalMoney"><div class="sheet-head"><h2>'+(kind==='deposit'?'手动分配':'调回分配金额')+'</h2><button type="button" class="close" aria-label="关闭" data-close>×</button></div><input name="goalId" type="hidden" value="'+g.id+'"><input name="kind" type="hidden" value="'+kind+'"><div class="form"><div class="field"><label>金额 *</label><div class="money-input"><span>$</span><input name="amount" required inputmode="decimal"></div></div><input type="hidden" name="source" value="allocation"><div class="field"><label>日期</label><input name="date" type="date" value="'+date()+'"></div><div class="field"><label>备注</label><input name="note"></div><button class="primary">确认</button><p class="help">这里只调整心愿已分配金额，个人储蓄单独记账。</p></div></form></div>'}
function budgetForm(){return '<div class="sheet-wrap" data-layer><form class="sheet" id="budgetForm"><div class="sheet-head"><h2>修改本月预算</h2><button type="button" class="close" aria-label="关闭" data-close>×</button></div><div class="form">'+S.budgets.map(b=>'<div class="field"><label>'+b.name+'</label><input name="'+b.id+'" value="'+(b.overrides?.[M]??b.limit)+'" inputmode="decimal"></div>').join('')+'<div class="field"><label>调整原因（选填）</label><textarea name="reason" placeholder="可留空"></textarea></div><button class="primary">保存调整</button></div></form></div>'}
function futureMonth(offset){const d=new Date(date().slice(0,7)+'-15T12:00:00');d.setMonth(d.getMonth()+offset);return ym(d.toLocaleDateString('sv-SE'))}
function planForm(){return '<div class="sheet-wrap" data-layer><form class="sheet" id="planForm"><div class="sheet-head"><h2>临时消费计划</h2><button type="button" class="close" aria-label="关闭" data-close>×</button></div><div class="form"><div class="field"><label>计划名称</label><input name="name" required></div><div class="form-grid"><div class="field"><label>开始</label><input name="start" type="month" value="'+futureMonth(1)+'"></div><div class="field"><label>结束</label><input name="end" type="month" value="'+futureMonth(3)+'"></div></div><div class="form-grid"><div class="field"><label>生活费每月调整</label><input name="living" value="-50"></div><div class="field"><label>工具费每月调整</label><input name="tools" value="0"></div></div><button class="primary">保存计划</button><p class="help">只改变未来月份新增预算，不会重复处理历史超支。</p></div></form></div>'}
function validBackup(s){
  const number=n=>Number.isFinite(n)&&Math.abs(n)<1e12;
  const key=v=>typeof v==='string'&&/^[\w-]{1,100}$/.test(v);
  const safe=v=>typeof v==='string'&&!/[<>"'&]/.test(v);
  const day=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v));
  const month=v=>typeof v==='string'&&/^(19|20|21)\d{2}-(0[1-9]|1[0-2])$/.test(v);
  const items=(arr,test)=>Array.isArray(arr)&&arr.every(test)&&new Set(arr.map(x=>x.id)).size===arr.length;
  return s?.version===3&&(s.fixedRules===undefined||items(s.fixedRules,r=>key(r.id)&&typeof r.title==='string'&&number(r.amount)&&r.amount>0&&key(r.account)&&key(r.category)&&typeof r.active==='boolean'&&day(r.next)&&month(ym(r.next))&&Number.isInteger(r.day)&&r.day>=1&&r.day<=31))&&number(s.opening)&&Array.isArray(s.audit)&&Array.isArray(s.accounts)&&s.accounts.every(a=>Array.isArray(a)&&key(a[0])&&safe(a[1]))&&
    items(s.categories,c=>key(c.id)&&safe(c.name)&&safe(c.icon)&&['income','expense'].includes(c.group))&&
    items(s.budgets,b=>key(b.id)&&safe(b.name)&&number(b.limit)&&(!b.start||month(b.start))&&(!b.carry||number(b.carry))&&Object.entries(b.overrides||{}).every(([m,n])=>month(m)&&number(n)))&&
    items(s.transactions,t=>key(t.id)&&day(t.date)&&number(t.amount)&&['income','expense','transfer'].includes(t.type)&&(!t.savingImpact||number(t.savingImpact)))&&
    items(s.goals,g=>(!g.allocationPlan||validPlan(g.allocationPlan))&&key(g.id)&&typeof g.name==='string'&&number(g.saved)&&number(g.target)&&safe(g.emoji)&&(!g.deadline||day(g.deadline))&&(!g.image||/^data:image\/(?:png|jpeg|gif|webp);base64,[\w+/=]+$/i.test(g.image))&&Array.isArray(g.history)&&g.history.every(h=>day(h.date)&&number(h.amount)))&&
    Array.isArray(s.plans)&&s.plans.every(p=>month(p.start)&&month(p.end)&&number(p.living)&&number(p.tools));
}
function purchaseForm(){
  const g=S.goals.find(item=>item.id===detailId);
  return '<div class="sheet-wrap" data-layer role="dialog" aria-modal="true"><form class="sheet" id="purchase"><div class="sheet-head"><h2>记录购买</h2><button type="button" class="close" aria-label="关闭" data-close>×</button></div><div class="form"><label class="field">实付金额<input name="amount" inputmode="decimal" required value="'+g.target+'"></label><label class="field">日期<input type="date" name="date" required value="'+date()+'"></label><label class="field">支出分类<select required name="category">'+S.categories.filter(c=>c.active&&c.group==='expense').map(c=>'<option value="'+c.id+'">'+e(c.name)+'</option>').join('')+'</select></label><label class="field">付款账户<select name="account">'+S.accounts.map(a=>'<option value="'+a[0]+'">'+e(a[1])+'</option>').join('')+'</select></label><button class="primary">保存购买并完成目标</button></div></form></div>';
}
function followingCharge(next,anchor){
  const [year,month]=next.split('-').map(Number);
  const last=new Date(year,month+1,0,12);
  last.setDate(Math.min(anchor,last.getDate()));
  return last.toLocaleDateString('sv-SE');
}
function applyDueCharges(today=date()){
  let changed=false;
  for(const g of S.goals){
    const plan=g.allocationPlan;
    if(g.status!=='active'||!plan||!validPlan(plan))continue;
    while(plan.next<=today){
      const due=plan.next,remaining=moneyCents(g.target)-moneyCents(g.saved);
      if(remaining<=0){delete g.allocationPlan;changed=true;break}
      const amount=Math.min(remaining,moneyCents(plan.amount))/100;
      g.saved=(moneyCents(g.saved)+moneyCents(amount))/100;
      g.history.push({id:id('h'),source:'autoAllocation',amount,date:due,note:'每月自动分配'});
      plan.next=followingCharge(due,plan.day);changed=true;
      if(moneyCents(g.saved)>=moneyCents(g.target)){delete g.allocationPlan;break}
    }
  }
  const rules=(S.fixedRules||[]).filter(rule=>rule.active&&rule.next<=today);
  if(!rules.length)return changed;
  const ids=new Set(S.transactions.map(t=>t.id));
  for(const rule of rules){
    while(rule.next<=today){
      const due=rule.next,txId='fixed-'+rule.id+'-'+ym(due);
      if(!ids.has(txId)){
        S.transactions.push({id:txId,type:'expense',category:rule.category,amount:-rule.amount,date:due,title:rule.title,account:rule.account,note:'每月固定支出',confirmed:true,ruleId:rule.id});
        ids.add(txId);
      }
      rule.next=followingCharge(due,rule.day);changed=true;
    }
  }
  return changed;
}
function fixedPage(){
  const rules=S.fixedRules||[],rows=monthly().filter(t=>t.ruleId&&t.type==='expense').sort((a,b)=>b.date.localeCompare(a.date));
  return '<div class="app">'+head('每月固定支出','按你设定的日期自动记账','home')+
    '<section class="card hero"><small>本月已记固定支出</small><div class="money amount">'+fmt(rows.reduce((sum,t)=>sum+Math.abs(t.amount),0))+'</div><div class="hero-foot">'+rows.length+' 笔记录</div></section>'+
    '<button class="primary section fixed-link" data-open="fixedRule">＋ 添加固定支出</button><section class="section"><h2>每月安排</h2>'+
    (rules.length?rules.map(r=>'<article class="card rule-card"><div class="section-head"><strong>'+e(r.title)+'</strong><b>'+fmt(r.amount)+'</b></div><p>'+e(cat(r.category).name)+' · 每月 '+r.day+' 日 · '+(r.active?'下次 '+e(r.next):'已停止')+'</p>'+(r.active?'<div><button class="chip" data-rule-edit="'+e(r.id)+'">修改</button> <button class="chip" data-stop-rule="'+e(r.id)+'">停止</button></div>':'')+'</article>').join(''):'<p class="card empty">还没有每月固定支出</p>')+'</section><section class="section"><h2>本月明细</h2><div class="card list">'+(rows.map(row).join('')||'<p class="empty">本月暂无记录</p>')+'</div></section>'+nav()+'</div>';
}
function fixedForm(rule){
  const option=(key,label,selected)=>'<option value="'+e(key)+'" '+(key===selected?'selected':'')+'>'+e(label)+'</option>';
  return '<div class="sheet-wrap" data-layer role="dialog" aria-modal="true"><form class="sheet" id="fixedForm"><div class="sheet-head"><h2>'+(rule?'修改固定支出':'添加固定支出')+'</h2><button type="button" class="close" aria-label="关闭" data-close>×</button></div><div class="form">'+
  '<label class="field">名称<input name="title" required maxlength="100" value="'+e(rule?.title||'')+'" placeholder="例如：ChatGPT 会员"></label>'+
  '<label class="field">每月金额（美元）<input name="amount" required inputmode="decimal" value="'+(rule?.amount||'')+'"></label>'+
  (rule?'<p>下次记账 '+e(rule.next)+'，修改从下一笔生效。</p>':'<label class="field">首次记账日<input name="first" required type="date" min="'+date()+'" max="2199-12-31" value="'+date()+'"></label>')+
  '<label class="field">支出分类<select required name="category">'+S.categories.filter(c=>c.group==='expense'&&(c.active||c.id===rule?.category)).map(c=>option(c.id,c.name,rule?.category||'other')).join('')+'</select></label>'+
  '<label class="field">付款账户<select name="account">'+S.accounts.map(a=>option(a[0],a[1],rule?.account||'checking')).join('')+'</select></label><p class="help">打开账本时补记已到期的月份。遇到短月，记在当月最后一天。此功能只记账。</p><button class="primary">保存每月安排</button></div></form></div>';
}
function validPlan(p){return !!p&&typeof p.amount==='number'&&Number.isFinite(p.amount)&&p.amount>0&&moneyCents(p.amount)>0&&Number.isInteger(p.day)&&p.day>=1&&p.day<=31&&/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(p.next)&&p.next>='2000-01-01'&&p.next<='2199-12-31'}
function allocationForm(){
  const g=S.goals.find(g=>g.id===detailId),p=g.allocationPlan;
  return '<div class="sheet-wrap" data-layer role="dialog" aria-modal="true"><form class="sheet" id="allocationForm"><div class="sheet-head"><h2>每月自动分配</h2><button type="button" class="close" data-close aria-label="关闭">×</button></div><div class="form"><b>'+e(g.name)+'</b><label class="field">每月分配金额（美元）<input required inputmode="decimal" name="amount" value="'+(p?.amount||'')+'"></label><label class="field">下次分配日<input type="date" required name="next" min="'+date()+'" max="2199-12-31" value="'+(p?.next||date())+'"></label><p class="help">到期打开账本时补记到心愿，达到目标后停止。心愿分配只记用途。</p><button class="primary">保存安排</button>'+(p?'<button type="button" class="secondary" data-stop-allocation="1">停止后续分配</button>':'')+'</div></form></div>';
}
function balanceForm(){
  const value=totals().balance.toFixed(2);
  return '<div class="sheet-wrap" role="dialog" aria-modal="true" data-layer><form class="sheet" id="balanceForm"><div class="sheet-head"><h2>修改当前余额</h2><button class="close" type="button" data-close aria-label="关闭">×</button></div><div class="form"><label class="field">实际余额（美元）<input name="balance" type="text" inputmode="decimal" value="'+value+'" required></label><p class="help">输入你现在实际拥有的余额。校准金额只调整余额基数，已有流水和本月收支保持原值。</p><button class="primary">保存余额</button></div></form></div>';
}
function layer(){if(modal==='allocationPlan')return allocationForm();if(modal==='savingEntry')return entryForm('saving');if(modal==='taxPayment')return entryForm('personalTax');if(modal==='fixedRule')return fixedForm(pick);if(modal==='studyEntry')return entryForm('study');if(modal==='transportEntry')return entryForm('transport');if(modal==='balance')return balanceForm();if(modal==='purchase')return purchaseForm();if(modal==='entry')return entryForm(pick?.type||'expense',pick);if(modal==='wage')return entryForm('wage',pick);if(modal==='goal')return goalForm(pick);if(modal==='goalMoney')return goalMoney(pick.kind,S.goals.find(g=>g.id===pick.goalId));if(modal==='budgetEdit')return budgetForm();if(modal==='plan')return planForm();return''}
function render(){let out=V==='home'?home():V==='ledger'?ledger():V==='fixed'?fixedPage():expenseSections[V]?expenseSectionPage(V):V==='wages'?wages():V==='budget'?budget():V==='budgetPage'?budgetPage(detailId):V==='budgetRules'?rules():V==='goals'?goals():V==='goalPage'?goalPage(detailId):V==='analysis'?analysis():settings();app.innerHTML=out+layer();bind();if(modal){const sheet=$('.sheet');const heading=sheet.querySelector('h2');heading.id='dialog-title';sheet.parentElement.setAttribute('aria-labelledby',heading.id);sheet.querySelector('[data-close]').focus({preventScroll:true})}}
function go(v,p=null){V=v;detailId=p;pick=null;modal='';scrollTo(0,0);render()}function close(){modal='';pick=null;render()}
function bind(){
  const allocation=$('#allocationForm');
  if(allocation)allocation.onsubmit=event=>{
    event.preventDefault();
    const d=Object.fromEntries(new FormData(allocation)),g=S.goals.find(g=>g.id===detailId);
    const p={amount:Number(d.amount),next:d.next,day:g.allocationPlan?.next===d.next?g.allocationPlan.day:Number(d.next.slice(-2))};
    if(!validAmount(d.amount)||!validPlan(p)||d.next<date())return toast('请检查金额和下次分配日');
    g.allocationPlan=p;applyDueCharges();modal='';done('设定心愿自动分配');toast('分配安排已保存');
  };

  const fixed=$('#fixedForm');
  if(fixed)fixed.onsubmit=event=>{
    event.preventDefault();
    const d=Object.fromEntries(new FormData(fixed)),title=d.title.trim(),old=pick;
    if(!title||!validAmount(d.amount)||!d.category)return toast('请检查名称、金额和分类');
    if(!old&&(!d.first||d.first<date()||d.first>'2199-12-31'))return toast('首次日期请选择今天或以后');
    const fields={title,amount:Number(d.amount),account:d.account,category:d.category};
    if(old)Object.assign(old,fields);
    else (S.fixedRules??=[]).push({...fields,id:id('r'),next:d.first,day:Number(d.first.slice(-2)),active:true});
    applyDueCharges();modal='';pick=null;done('保存每月固定支出');toast('每月安排已保存');
  };

  const balanceForm=$('#balanceForm');
  if(balanceForm)balanceForm.onsubmit=event=>{
    event.preventDefault();
    const value=balanceForm.elements.balance.value.trim();
    if(!/^-?\d+(?:\.\d{1,2})?$/.test(value)||Math.abs(Number(value))>=1e12)return toast('请输入有效余额，最多两位小数');
    const target=Math.round(Number(value)*100),previous=Math.round(totals().balance*100);
    const opening=(Math.round(S.opening*100)+target-previous)/100;
    if(Math.abs(opening)>=1e12)return toast('调整金额超出范围');
    S.opening=opening;modal='';done('校准余额');toast('当前余额已更新');
  };
  const purchase=$('#purchase');
  if(purchase)purchase.onsubmit=event=>{
    event.preventDefault();const d=Object.fromEntries(new FormData(purchase)),g=S.goals.find(item=>item.id===detailId);
    if(!validAmount(d.amount)||!d.date||!d.category)return toast('请检查金额、日期和分类');
    const n=Number(d.amount),allocation=g.saved,txId=id('t');
    S.transactions.push({id:txId,type:'expense',category:d.category,amount:-n,date:d.date,title:g.name,merchant:'目标购买',account:d.account,confirmed:true,goalId:g.id});
    g.history.push({id:id('h'),date:d.date,amount:-allocation,source:'purchase',txId,note:'实付 '+fmt(n)+'，结束目标分配'});
    g.saved=0;g.status='completed';modal='';done('目标完成购买');toast('购买已记入支出');
  };
let f=$('#entry');if(f?.elements.transferKind){let kind=f.elements.transferKind;const sync=()=>{$('#destination').hidden=kind.value!=='neutral'};const preview=document.createElement('div');preview.className='notice';preview.setAttribute('aria-live','polite');f.elements.amount.closest('.field').after(preview);
const update=()=>{sync();const isDeposit=kind.value==='save'||(kind.value==='neutral'&&f.elements.destination.value==='savings');preview.hidden=!isDeposit;
const cents=validAmount(f.elements.amount.value)?moneyCents(f.elements.amount.value):0;
const old=S.transactions.find(t=>t.id===f.elements.id.value);
if(old?.savingImpact>0&&old.reserveRate!==20){preview.textContent='历史存款保留原额';return}
const tax=reserveCents(cents);preview.textContent='个税预留 20%：'+fmt(tax/100)+'　税后储蓄：'+fmt((cents-tax)/100)};
f.addEventListener('input',update);f.addEventListener('change',update);update()}if(f)f.onsubmit=x=>{x.preventDefault();let d=Object.fromEntries(new FormData(f)),n=Math.abs(+d.amount||0);if(!validAmount(d.amount)||!d.date)return toast('请填写日期和有效金额');if(d.type==='income'&&modal!=='wage'&&!d.category)return toast('请先启用收入分类');if(d.type==='expense'&&!d.category)return toast('请先启用支出分类');let old=S.transactions.find(t=>t.id===d.id),type=d.type==='saving'?'transfer':d.type,o={id:d.id||id('t'),type,date:d.date,amount:type==='expense'?-n:n,title:d.title||(type==='income'?cat(modal==='wage'?'wage':d.category).name:type==='transfer'?'账户转账':cat(d.category).name),merchant:d.merchant??old?.merchant??'',category:type==='income'?(modal==='wage'?'wage':d.category):type==='expense'?d.category:'saving',account:d.account,note:d.note,confirmed:true};if(type==='transfer'){o.savingImpact=d.transferKind==='neutral'?0:d.transferKind==='withdraw'?-n:n;o.from=d.transferKind==='withdraw'?'savings':d.account;o.to=d.transferKind==='save'?'savings':d.transferKind==='withdraw'?d.account:d.destination;if(o.from===o.to)return toast('转出和转入账户必须不同');o.savingImpact=o.to==='savings'?n:o.from==='savings'?-n:0;o.reserveRate=o.savingImpact>0&&(!old||old.reserveRate===20||!(old.savingImpact>0))?20:0}old?Object.assign(old,o):S.transactions.push(o);modal='';done(old?'修改流水':'新增流水');toast('记录已保存')};let g=$('#goal');if(g)g.onsubmit=async x=>{x.preventDefault();let d=Object.fromEntries(new FormData(g)),target=Math.abs(+d.target||0),old=S.goals.find(z=>z.id===d.id),image=old?.image||'',file=$('#image').files[0];if(!validAmount(d.target)||!d.name.trim())return toast('请填写名称和有效目标金额');if(file){if(!['image/png','image/jpeg','image/webp','image/gif'].includes(file.type))return toast('请选择 JPG、PNG、WebP 或 GIF 照片');if(file.size>614400)return toast('照片超过 600KB');image=await new Promise(ok=>{let r=new FileReader;r.onload=()=>ok(r.result);r.readAsDataURL(file)})}let o={id:d.id||id('g'),name:d.name,target,deadline:d.deadline,emoji:d.emoji,image,status:old?.status||'active',saved:old?.saved||0,history:old?.history||[]};old?Object.assign(old,o):S.goals.push(o);modal='';done(old?'修改目标':'新建目标');toast('目标已保存')};let gm=$('#goalMoney');if(gm)gm.onsubmit=x=>{x.preventDefault();let d=Object.fromEntries(new FormData(gm)),g=S.goals.find(z=>z.id===d.goalId),n=Math.abs(+d.amount||0),amount=(d.kind==='deposit'?1:-1)*Math.min(n,d.kind==='withdraw'?g.saved:n);if(!validAmount(d.amount)||!d.date||d.kind==='withdraw'&&n>g.saved)return toast('请检查日期、金额和目标余额');let h={id:id('h'),date:d.date,amount,source:d.source,note:d.note};g.saved=Math.round((g.saved+amount)*100)/100;g.history.push(h);if(d.source==='transfer'){let t={id:id('t'),type:'transfer',category:'saving',amount:n,from:amount>0?'checking':'savings',to:amount>0?'savings':'checking',date:d.date,title:amount>0?'转入储蓄':'从储蓄取出',savingImpact:amount,note:d.note||g.name,goalId:g.id,confirmed:true};S.transactions.push(t);h.txId=t.id}modal='';done(amount>0?'目标存入':'目标提取');toast('目标金额已更新')};let bf=$('#budgetForm');if(bf)bf.onsubmit=x=>{x.preventDefault();let d=Object.fromEntries(new FormData(bf));if(S.budgets.some(b=>!/^\d+(?:\.\d{1,2})?$/.test(d[b.id])))return toast('请输入非负预算，最多两位小数');S.budgets.forEach(b=>{S.audit.unshift({id:id('a'),action:'预算调整',budget:b.id,month:M,before:b.overrides?.[M]??b.limit,after:+d[b.id],reason:d.reason});(b.overrides??={})[M]=+d[b.id]});modal='';save();render();toast('预算已调整')};let pf=$('#planForm');if(pf)pf.onsubmit=x=>{x.preventDefault();let d=Object.fromEntries(new FormData(pf));if(!d.start||!d.end||d.start<'1900-01'||d.end>'2199-12'||d.start<=ym(date())||d.end<d.start||![d.living,d.tools].every(v=>v.trim()&&Number.isFinite(+v)))return toast('请检查未来月份范围和调整金额');S.plans.push({...d,id:id('p'),living:+d.living||0,tools:+d.tools||0});modal='';done('新增临时计划');toast('计划已保存')};let r=$('#restore');if(r)r.onchange=async()=>{try{let d=JSON.parse(await r.files[0].text());if(d.format!=='daily-ledger-backup'||!validBackup(d.state))throw 0;if(confirm('恢复会覆盖当前账本，确定继续吗？')){S=prepare(d.state);applyDueCharges();save();go('home');toast('备份已恢复')}}catch{toast('备份文件无法识别')}}}
document.addEventListener('click',x=>{let b=x.target.closest('button,[data-open],label');if(!b)return;
if(b.dataset.stopAllocation){const g=S.goals.find(g=>g.id===detailId);delete g.allocationPlan;modal='';done('停止自动分配');return}
if(b.dataset.quick){const f=$('#entry');f.elements.title.value=b.dataset.quick;if(f.elements.category.type!=='hidden')f.elements.category.value=b.dataset.category;return}
if(b.dataset.ruleEdit){pick=(S.fixedRules||[]).find(r=>r.id===b.dataset.ruleEdit);if(pick){modal='fixedRule';render()}return}
if(b.dataset.stopRule){const rule=S.fixedRules.find(r=>r.id===b.dataset.stopRule);if(rule&&confirm('停止“'+rule.title+'”的后续记账？已记流水会保留。')){rule.active=false;done('停止固定支出')}return}
if(b.dataset.go)return go(b.dataset.go);if(b.dataset.filter){F=b.dataset.filter;return render()}if(b.dataset.open){modal=b.dataset.open;pick=null;return render()}if(b.dataset.tx){let t=S.transactions.find(z=>z.id===b.dataset.tx);if(t.goalId&&S.goals.some(g=>g.id===t.goalId)){go('goalPage',t.goalId);toast('关联记录请在目标明细中处理');return}pick=t;modal=t.category==='wage'?'wage':'entry';return render()}if(b.dataset.budget)return go('budgetPage',b.dataset.budget);if(b.dataset.goal)return go('goalPage',b.dataset.goal);if('close'in b.dataset)return close();if(b.dataset.type){let d=Object.fromEntries(new FormData($('#entry')));pick={...pick,...d,type:b.dataset.type};modal='entry';return render()}if(b.dataset.delete&&confirm('确定删除这笔记录吗？')){S.transactions=S.transactions.filter(t=>t.id!==b.dataset.delete);modal='';done('删除流水');toast('记录已删除')}if(b.dataset.undoGoal){let g=S.goals.find(v=>v.id===detailId),h=g.history.at(-1);if(!h||g.saved-h.amount<0||!confirm('撤销最近一次目标操作及对应的流水？'))return;g.history.pop();g.saved=Math.round((g.saved-h.amount)*100)/100;if(h.txId)S.transactions=S.transactions.filter(t=>t.id!==h.txId);if(h.source==='purchase')g.status='active';done('撤销目标操作');return}if(b.dataset.reactivate){S.goals.find(g=>g.id===detailId).status='active';done('恢复目标');return}if(b.dataset.goalAction){if(b.dataset.goalAction!=='edit'&&S.goals.find(g=>g.id===detailId).status!=='active')return toast('仅进行中的目标可操作');if(b.dataset.goalAction==='edit'){modal='goal';pick=S.goals.find(g=>g.id===detailId);return render()}if(b.dataset.goalAction==='purchase'){modal='purchase';return render()}modal='goalMoney';pick={goalId:detailId,kind:b.dataset.goalAction};render()}if(b.dataset.removeGoal){const goal=S.goals.find(g=>g.id===b.dataset.removeGoal);if(!goal||!confirm('删除“'+goal.name+'”及其目标记录？已有收支和转账流水会保留。'))return;S.goals=S.goals.filter(g=>g.id!==goal.id);for(const tx of S.transactions)if(tx.goalId===goal.id)delete tx.goalId;go('goals');done('删除心愿目标');toast('已删除心愿目标');return}if(b.dataset.archive&&confirm('归档后仍保留历史，确定吗？')){const archived=S.goals.find(g=>g.id===b.dataset.archive);delete archived.allocationPlan;archived.status='archived';modal='';done('归档目标');go('goals')}if(b.dataset.export)b.dataset.export==='json'?backup():csv();if(b.dataset.cat){let c=cat(b.dataset.cat);c.active=!c.active;done(c.active?'恢复分类':'停用分类')}});
document.addEventListener('click',x=>{if(x.target.matches('[data-layer]'))close()});document.addEventListener('change',x=>{if(x.target.id==='month'&&/^\d{4}-\d{2}$/.test(x.target.value)&&x.target.validity.valid){M=x.target.value;render()}});
document.addEventListener('keydown',event=>{
  if(!modal)return;
  if(event.key==='Escape'){close();return}
  if(event.key==='Tab'){
    const controls=[...document.querySelectorAll('.sheet button,.sheet input:not([type=hidden]),.sheet select,.sheet textarea')].filter(el=>!el.closest('[hidden]')&&!el.disabled);
    if(event.shiftKey&&document.activeElement===controls[0]){event.preventDefault();controls.at(-1)?.focus()}
    else if(!event.shiftKey&&document.activeElement===controls.at(-1)){event.preventDefault();controls[0]?.focus()}
  }
});
function dl(n,s,t){let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([s],{type:t}));a.download=n;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500)}function backup(){dl('日常账本备份-'+date()+'.json',JSON.stringify({format:'daily-ledger-backup',version:3,exportedAt:new Date().toISOString(),state:S},null,2),'application/json');toast('完整备份已导出')}function csv(){let q=v=>'"'+String(v??'').replaceAll('"','""')+'"',r=[['编号','日期','类型','标题','分类','金额','账户','备注'],...S.transactions.map(t=>[t.id,t.date,t.type,t.title,cat(t.category).name,t.amount,acct(t.account),t.note])];dl('日常账本流水-'+date()+'.csv',r.map(x=>x.map(q).join(',')).join('\n'),'text/csv;charset=utf-8');toast('CSV 已导出')}
function checkDueOnReturn(){if(S&&!saveConflict&&!modal&&applyDueCharges()){save();render()}}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)checkDueOnReturn()});
window.addEventListener('focus',checkDueOnReturn);
window.setInterval(()=>{if(!document.hidden)checkDueOnReturn()},60000);
if('serviceWorker'in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));boot();
})();
