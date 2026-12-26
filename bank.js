import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const el=id=>document.getElementById(id), legacyParentPage=!!document.body.dataset.parent;
const money=n=>Number(n).toLocaleString('en-US',{style:'currency',currency:'USD'});
const safe=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const msg=(s,error=false)=>{el('message').textContent=s;el('message').className=error?'error':'ok'};
let db,state,busy=false,sessionVersion=0,familyTab='pending';
// The updated RPC must expose approval as a text field. The boolean fallback
// supports reading the old API, but destructive legacy rejection is disabled.
const statuses=['pending','approved','rejected'];
const hasStatus=row=>statuses.includes(row.approval);
const statusOf=row=>hasStatus(row)?row.approval:row.approved===true?'approved':'pending';
const canReview=rows=>rows.length>0&&rows[0].batch!=null&&!rows.some(r=>r.monthly||!hasStatus(r))&&rows.every(r=>statusOf(r)===statusOf(rows[0]));
const reviewActions=status=>status==='approved'?[['undo','Return to pending'],['reject','Reject']]:status==='rejected'?[['approve','Approve'],['undo','Return to pending']]:[['approve','Approve'],['reject','Reject']];
async function run(fn){
 if(busy)return;
 busy=true;msg('');
 el('app').inert=true;
 try{await fn()}catch(e){msg(e.message,true);window.scrollTo(0,0)}
 finally{busy=false;el('app').inert=false}
}
async function call(args){
 const {data,error}=await db.rpc('fb_bank',args);
 if(error)throw error;
 return data;
}
// Load the available history for every family member through the existing authorized RPC.
async function familyQueue(current){
 const requests=new Map(), missing=[];
 await Promise.all(current.members.map(async person=>{
  try{
   const data=person.id===current.target?current:await call({member:person.id});
   if(!data.admin||data.me!==current.me||data.target!==person.id)throw Error();
   for(const row of data.entries||[]){
    const key=person.id+'/'+(row.batch??'row'+row.id);
    if(!requests.has(key))requests.set(key,{person,rows:[]});
    requests.get(key).rows.push(row);
   }
  }catch{missing.push(person.name)}
 }));
 const items=[...requests.values()].sort((a,b)=>Number(a.rows[0].id)-Number(b.rows[0].id));
 const tabName={pending:'Pending',approved:'Approved',rejected:'Rejected'};
 const warning=missing.length?`<p role="alert" class="negative">Incomplete list. Could not load ${missing.map(safe).join(', ')}. Refresh to retry.</p>`:'';
 const legacy=items.some(item=>item.rows.some(row=>!hasStatus(row)));
 const mixed=items.some(item=>item.rows.some(row=>statusOf(row)!==statusOf(item.rows[0])));
 function results(tab){
  const cards=items.map(({person,rows},i)=>{
   const first=rows[0], status=statusOf(first);
   // A partially inconsistent batch is visible but cannot be reviewed here.
   if(!rows.some(row=>statusOf(row)===tab))return '';
   const consistent=rows.every(row=>statusOf(row)===status);
   const total=money(rows.reduce((sum,r)=>sum+Number(r.amount),0));
   const controls=canReview(rows)?reviewActions(status).map(([action,label])=>
     `<button data-review="${i}" data-choice="${action}"${action==='reject'?' style="color:#963126;background:#fff1ec"':''}>${label}</button>`).join(' ')
     :consistent?'':'<span role="alert">Mixed approval states · Review in Supabase</span>';
   return `<article class="row" style="border-top:1px solid #dce5df;padding:16px 0">
   <div class="grow"><strong>${safe(person.name)}</strong> · <span class="muted small">${safe(first.date)}</span>
   <div style="margin:5px 0">${safe(first.memo)}</div>
   <div class="small">${rows.map(r=>safe(r.budget)+' '+money(r.amount)).join(' · ')}</div></div>
   <strong>${total}</strong><div>${controls}</div></article>`;
  }).join('');
  const count=items.filter(item=>item.rows.some(row=>statusOf(row)===tab)).length;
  return `<p class="muted small">${count} transactions · ${tab==='pending'?'Oldest submissions first':'All family accounts loaded'}</p>${cards||'<p>No transactions in this category.</p>'}`;
 }
 const html=`<section class="card"><div class="row"><h2 class="grow" style="margin:0">Family approvals</h2>
 <button id="refreshFamily" class="secondary">Refresh approvals</button></div>
 <p class="row">${statuses.map(s=>`<button class="secondary" data-tab="${s}" aria-pressed="${s===familyTab}"${s===familyTab?' disabled':''}>${tabName[s]} · ${items.filter(item=>item.rows.some(row=>statusOf(row)===s)).length}</button>`).join(' ')}</p>
 ${warning}${legacy?'<p role="alert">Update the Supabase API before reviewing transactions here. Legacy rejection would delete records, so review controls are disabled.</p>':''}
 ${mixed?'<p role="alert">Some batches have mixed approval statuses. Review them in Supabase before taking action.</p>':''}
 <div id="familyRequests">${results(familyTab)}</div></section>`;
 return {items,html,results,missing,legacy};
}
// Family-wide ledger: use the same authorized data as the approval dashboard.
// Export one line per database transaction, not one line per split payment.
const datePart=value=>String(value??'').slice(0,10);
const attr=value=>safe(value).replaceAll('"','&quot;').replaceAll("'",'&#39;');
function familyLines(queue){
 return queue.items.flatMap(({person,rows})=>rows.map(row=>({person,row})))
  .sort((a,b)=>String(b.row.date??'').localeCompare(String(a.row.date??''))||Number(b.row.id)-Number(a.row.id));
}
function filterFamily(lines,filters,approvedOnly=false){
 const {member,budget,status,from,through}=filters;
 const wantedStatus=approvedOnly?'approved':status;
 if(from&&through&&from>through)throw Error('Start date must be on or before end date.');
 return lines.filter(({person,row})=>{
  const day=datePart(row.date);
  return (!member||String(person.id)===member)&&(!budget||String(row.budget??'')===budget)&&
    (!wantedStatus||statusOf(row)===wantedStatus)&&
    (!from||(day&&day>=from))&&(!through||(day&&day<=through));
 });
}
// Numeric amounts stay numeric in Excel. Untrusted text is quoted and
// protected from formula interpretation, including strings with leading whitespace.
function csvCell(value){
 if(typeof value==='number')return Number.isFinite(value)?String(value):'';
 let str=String(value??'');
 if(/^[\s\uFEFF]*[=+@-]/u.test(str)||/^[\t\r\n]/u.test(str))str="'"+str;
 return '"'+str.replaceAll('"','""')+'"';
}
function familyCsv(lines){
 const header=['Date','Family member','Family member ID','Budget','Description','Amount','Approval','Group ID','Transaction ID','Monthly deposit'];
 const body=lines.map(({person,row})=>{
  if(!hasStatus(row))throw Error('Cannot export a transaction without a verified approval status.');
  if(row.amount==null||row.amount===''||!Number.isFinite(Number(row.amount)))throw Error('Invalid transaction amount. Review the ledger before exporting.');
  return [row.date,person.name,person.id,row.budget,row.memo,Number(row.amount),row.approval,row.batch,row.id,row.monthly?'Yes':'No'].map(csvCell).join(',');
 });
 return '\uFEFF'+[header.map(csvCell).join(','),...body].join('\r\n');
}
function downloadCsv(csv,name){
 const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}));
 const a=document.createElement('a');a.href=url;a.download=name;
 document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
function setupFamilyHistory(queue,account,generation){
 const lines=familyLines(queue), members=account.members||[];
 const categories=[...new Set(lines.map(({row})=>String(row.budget??'')).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
 const blocked=!!(queue.missing.length||queue.legacy);
 let page=0;
 const pageSize=50;
 el('familyHistory').innerHTML=`<summary>Family transaction history &amp; export</summary>
 <p class="muted small">One row per budget entry. Split payments share a group ID. Positive amounts add to a budget; negative amounts subtract. Only approved entries affect balances.</p>
 ${blocked?'<p role="alert" class="negative">Some accounts or approval statuses could not be verified. Export is disabled until all accounts load correctly.</p>':''}
 <div class="row" style="flex-wrap:wrap;gap:12px">
  <label class="grow">Family member<select id="familyMemberFilter"><option value="">All family members</option>${members.map(m=>'<option value="'+attr(m.id)+'">'+safe(m.name)+'</option>').join('')}</select></label>
  <label class="grow">Budget<select id="familyBudgetFilter"><option value="">All budgets</option>${categories.map(cat=>'<option value="'+attr(cat)+'">'+safe(cat)+'</option>').join('')}</select></label>
  <label class="grow">Status<select id="familyStatusFilter"><option value="">All statuses</option><option value="approved">Approved</option><option value="pending">Pending</option><option value="rejected">Rejected</option></select></label>
 </div>
 <div class="row" style="flex-wrap:wrap;gap:12px">
  <label class="grow">From<input id="familyFromFilter" type="date"></label>
  <label class="grow">Through<input id="familyThroughFilter" type="date"></label>
  <button class="secondary" id="familyClearFilters" type="button">Clear filters</button>
 </div>
 <div id="familyHistorySummary" class="muted small" aria-live="polite"></div>
 <div id="familyHistoryTable" class="scroll" style="overflow-x:auto"></div>
 <div class="row" style="flex-wrap:wrap">
  <button id="familyPrev" class="secondary" type="button">Previous</button>
  <span id="familyPage" class="muted small"></span>
  <button id="familyNext" class="secondary" type="button">Next</button>
 </div>
 <div class="row" style="flex-wrap:wrap">
  <button id="exportFamily" class="secondary" type="button">Export matching CSV (Excel)</button>
  <button id="exportFamilyApproved" type="button">Export approved CSV (Excel)</button>
 </div>
 <p class="muted small">Exports fetch fresh data for every family member. Matching export uses all active filters and includes every matching row, not just the current page. Approved export uses the same date, member and budget filters but always excludes pending and rejected entries. Clear filters for the complete family ledger.</p>
 <p id="familyExportStatus" class="muted small" role="status" aria-live="polite"></p>`;
 const filters=()=>({member:el('familyMemberFilter').value,budget:el('familyBudgetFilter').value,
  status:el('familyStatusFilter').value,from:el('familyFromFilter').value,through:el('familyThroughFilter').value});
 function renderHistory(){
  const criteria=filters();
  let matching;
  try{matching=filterFamily(lines,criteria)}catch(error){
   el('familyHistorySummary').textContent=error.message;
   el('familyHistoryTable').innerHTML='';
   el('familyPage').textContent='';
   for(const id of ['familyPrev','familyNext','exportFamily','exportFamilyApproved'])el(id).disabled=true;
   return;
  }
  const pages=Math.max(1,Math.ceil(matching.length/pageSize));page=Math.min(page,pages-1);
  const shown=matching.slice(page*pageSize,(page+1)*pageSize);
  const amount=matching.filter(({row})=>statusOf(row)==='approved').reduce((sum,{row})=>sum+Number(row.amount),0);
  el('familyHistorySummary').textContent=matching.length+' matching budget entries · Approved net change '+money(amount);
  el('familyHistoryTable').innerHTML=shown.length?'<table><thead><tr><th>Date</th><th>Family member</th><th>Budget</th><th>Description</th><th>Amount</th><th>Status</th><th>Group ID</th></tr></thead><tbody>'+
    shown.map(({person,row})=>'<tr><td>'+safe(row.date)+'</td><td>'+safe(person.name)+'</td><td>'+safe(row.budget)+'</td><td>'+safe(row.memo)+'</td><td>'+money(row.amount)+'</td><td>'+safe(statusOf(row))+'</td><td>'+safe(row.batch)+'</td></tr>').join('')+'</tbody></table>':'<p class="muted">No transactions match these filters.</p>';
  el('familyPage').textContent=matching.length?'Page '+(page+1)+' of '+pages:'';
  el('familyPrev').disabled=page===0;
  el('familyNext').disabled=page+1>=pages;
  el('exportFamily').disabled=blocked;
  el('exportFamilyApproved').disabled=blocked;
 }
 for(const id of ['familyMemberFilter','familyBudgetFilter','familyStatusFilter','familyFromFilter','familyThroughFilter']){
  el(id).onchange=()=>{page=0;renderHistory()};
 }
 el('familyClearFilters').onclick=()=>{
  for(const id of ['familyMemberFilter','familyBudgetFilter','familyStatusFilter','familyFromFilter','familyThroughFilter'])el(id).value='';
  page=0;renderHistory();
 };
 el('familyPrev').onclick=()=>{if(page>0)page--;renderHistory()};
 el('familyNext').onclick=()=>{page++;renderHistory()};
 const exportFamily=approvedOnly=>{
  const criteria=filters();
  return run(async()=>{
   el('familyExportStatus').textContent='Loading current transactions…';
   const fresh=await call({member:account.target});
   if(generation!==sessionVersion)return;
   if(!fresh.admin||fresh.me!==account.me||fresh.target!==account.target)throw Error('Parent authorization is required.');
   const freshQueue=await familyQueue(fresh);
   if(generation!==sessionVersion)return;
   if(freshQueue.missing.length||freshQueue.legacy){
    el('familyExportStatus').textContent='Export stopped: not all accounts or statuses could be verified.';
    throw Error('Refresh the family dashboard and try exporting again. No partial data was downloaded.');
   }
   const matching=filterFamily(familyLines(freshQueue),criteria,approvedOnly);
   const stamp=new Date().toISOString().slice(0,10);
   downloadCsv(familyCsv(matching),'family-bank-'+(approvedOnly?'approved':'matching')+'-'+stamp+'.csv');
   el('familyExportStatus').textContent='CSV download started · '+matching.length+' budget entries.';
  });
 };
 el('exportFamily').onclick=()=>exportFamily(false);
 el('exportFamilyApproved').onclick=()=>exportFamily(true);
 renderHistory();
}
function reviewRequest(item,action,change){
 const {person,rows}=item;
 if(!canReview(rows))return;
 const total=money(rows.reduce((sum,r)=>sum+Number(r.amount),0));
 const label=reviewActions(statusOf(rows[0])).find(([a])=>a===action)?.[1];
 if(!label)return;
 const prompt=label+' — '+person.name+' — '+rows[0].memo+' ('+total+')?'+
  (action==='reject'?' The record will be kept and excluded from balances. You can approve it later.':'');
 if(confirm(prompt))return change(action,{member:person.id,batch:rows[0].batch});
}
async function load(member=null){
 const generation=sessionVersion;
 el('app').innerHTML='';
 const account=await call({member});
 if(generation!==sessionVersion)return;
 state=account;
 const {admin,me,target,members}=state;
 // The server's authenticated role determines which interface is displayed.
 const parentPage=admin===true;
 const queue=parentPage?await familyQueue(account):null;
 if(generation!==sessionVersion)return;
 const budgets=state.budgets||[], chores=state.chores||[], groups=new Map();
 for(const row of state.entries||[]){
  const key=row.batch??'row'+row.id;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(row);
 }
 const btn=(action,id,title)=>'<button data-action="'+action+'" data-id="'+Number(id)+'">'+title+'</button>';
 function history(status){
  let rows='';
  for(const list of groups.values()){
   const r=list[0];if(!list.some(x=>statusOf(x)===status))continue;
   const controls=parentPage&&canReview(list)?reviewActions(status).map(([a,label])=>btn(a,r.batch,label)).join(' '):'';
   rows+='<tr><td>'+safe(r.date)+'<br>'+safe(r.memo)+'</td><td>'+list.map(x=>safe(x.budget)+' '+money(x.amount)).join('<br>')+'</td><td>'+money(list.reduce((a,x)=>a+Number(x.amount),0))+'<br>'+controls+'</td></tr>';
  }
  return rows?'<div class="scroll"><table><thead><tr><th>Date & description</th><th>Budget</th><th>Total</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="muted">No transactions here yet.</p>';
 }
 const options=(items,selected)=>items.map(x=>'<option value="'+Number(x.id)+'" '+(x.id===selected?'selected':'')+'>'+safe(x.name)+'</option>').join('');
 const fields='<label>Description<input name="memo" required maxlength="200"></label><label>Amount ($)<input type="number" name="dollars" step=".01" min=".01" required></label>';
 el('app').innerHTML=`
 ${queue?.html||''}
 ${parentPage?'<details class="card" id="familyHistory"></details>':''}
 <section class="card">
 ${parentPage?'<label>Manage account<select id="person">'+options(members,target)+'</select></label>':''}
 <h2>${safe(members.find(x=>x.id===target).name)} · Approved balances</h2>
 <div id="balances">${budgets.map(b=>'<div>'+safe(b.name)+'<br><strong>'+money(b.balance)+'</strong></div>').join('')||'No budgets assigned.'}</div>
 <p><button id="refresh" class="secondary">Refresh</button></p></section>
 ${parentPage?'':'<section class="card"><h2>Pending approval</h2>'+history('pending')+'</section>'}
 <section class="card"><h2>New transaction</h2>
 <form id="entry"><label>Type<select id="kind"><option value="purchase">Purchase or payment</option><option value="deposit">Deposit to one budget</option><option value="income">Split allowance</option><option value="choreIncome">Chore earnings (90% spending / 10% tithing)</option></select></label>
 <label id="choose">Budget<select id="budget">${options(budgets)}</select></label>${fields}
 <p><button ${budgets.length?'':'disabled'}>${admin?'Post transaction':'Send for approval'}</button></p></form></section>
 <details class="card"><summary>Chores · ${chores.length}</summary>
 <p class="muted small">Recorded chores use 90% spending and 10% tithing.</p>
 ${chores.map(c=>'<p>'+safe(c.name)+' · '+money(c.value)+' '+btn('chore',c.id,'Record')+(parentPage?btn('removeChore',c.id,'Remove'):'')+'</p>').join('')}
 ${parentPage?'<form id="newChore"><h2>Add recurring chore</h2>'+fields+'<p><button>Add chore</button></p></form>':''}</details>
 <section class="card"><h2>Approved history</h2>${history('approved')}<button class="secondary" id="csv">Export this account CSV</button></section>
 <section class="card"><h2>Rejected history</h2>${history('rejected')}</section>`;
 const change=(action,params)=>run(async()=>{
  await call({action,member:target,...params});
  if(generation!==sessionVersion)return;
  await load(target);msg('Saved.');window.scrollTo(0,0);
 });
 if(parentPage){
  setupFamilyHistory(queue,account,generation);
  el('refreshFamily').onclick=()=>run(()=>load(target));
  const bindReview=()=>{
   for(const button of el('familyRequests').querySelectorAll('[data-review]')){
    button.onclick=()=>reviewRequest(queue.items[Number(button.dataset.review)],button.dataset.choice,change);
   }
  };
  bindReview();
  for(const button of el('app').querySelectorAll('[data-tab]')){
   button.onclick=()=>{
    familyTab=button.dataset.tab;
    for(const tab of el('app').querySelectorAll('[data-tab]')){
     tab.disabled=tab.dataset.tab===familyTab;
     tab.setAttribute('aria-pressed',String(tab.disabled));
    }
    el('familyRequests').innerHTML=queue.results(familyTab);bindReview();
   };
  }
 }
 if(parentPage)el('person').onchange=e=>run(()=>load(Number(e.target.value)));
 el('refresh').onclick=()=>run(()=>load(target));
 el('kind').onchange=()=>el('choose').style.display=['income','choreIncome'].includes(el('kind').value)?'none':'block';
 for(const form of el('app').querySelectorAll('form'))form.onsubmit=e=>{
  e.preventDefault();const data=Object.fromEntries(new FormData(form));
  data.dollars=Number(data.dollars);
  if(form.id==='entry')change(el('kind').value,{...data,budget:Number(el('budget').value)});
  else change('addChore',data);
 };
 for(const b of el('app').querySelectorAll('[data-action]'))b.onclick=()=>{
  const {action,id}=b.dataset;
  if(['approve','reject','undo'].includes(action)){
   const rows=groups.get(Number(id))||groups.get(id)||[];
   return reviewRequest({person:members.find(x=>x.id===target),rows},action,change);
  }
  if(!confirm(b.textContent+' for '+members.find(x=>x.id===target).name+'?'+(action==='removeChore'?' This removes the chore from the recurring list.':'')))return;
  change(action,{chore:Number(id)});
 };
 el('csv').onclick=()=>{
  const keys=['date','batch','memo','budget','amount','approval'];
  const quote=v=>'"'+(typeof v==='string'?v.replace(/^[\s]*[=+@-]/,"'$&"):String(v??'')).replaceAll('"','""')+'"';
  const csv=[keys.join(','),...(state.entries||[]).map(r=>keys.map(k=>quote(k==='approval'?statusOf(r):r[k])).join(','))].join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='account-'+target+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 };
}
async function show(session){
 sessionVersion++;familyTab='pending';
 el('loginPanel').classList.toggle('hidden',!!session);
 el('logout').classList.toggle('hidden',!session);
 el('app').innerHTML='';state=null;
 if(session)await load();
}
if(legacyParentPage){
 window.location.replace('index.html');
}else{
el('loginForm').onsubmit=e=>{
 e.preventDefault();run(async()=>{
 const {data,error}=await db.auth.signInWithPassword({email:el('email').value.trim(),password:el('password').value});
 if(error)throw error;el('password').value='';await show(data.session);
 });
};
el('logout').onclick=()=>run(async()=>{await show(null);const {error}=await db.auth.signOut();if(error)throw error});
if(window.bankURL?.startsWith('https://')&&window.bankKey?.startsWith('sb_publishable_')){
 db=createClient(window.bankURL,window.bankKey);
 db.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT')show(null)});
 run(async()=>show((await db.auth.getSession()).data.session));
}else{el('loginButton').disabled=true;msg('Set the new project URL and publishable key in config.js first.',true)}
}
