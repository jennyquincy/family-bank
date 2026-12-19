import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
const el=id=>document.getElementById(id), parentPage=!!document.body.dataset.parent;
const money=n=>Number(n).toLocaleString('en-US',{style:'currency',currency:'USD'});
const safe=s=>String(s??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const msg=(s,error=false)=>{el('message').textContent=s;el('message').className=error?'error':'ok'};
let db,state,busy=false;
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
async function load(member=null){
 el('app').innerHTML='';
 state=await call({member});
 const {admin,me,target,members}=state;
 if(parentPage&&!admin){el('app').innerHTML='<a href="index.html">Open my account</a>';return}
 const budgets=state.budgets||[], chores=state.chores||[], groups=new Map();
 for(const row of state.entries||[]){
  const key=row.batch??'row'+row.id;
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push(row);
 }
 const btn=(action,id,title)=>'<button data-action="'+action+'" data-id="'+Number(id)+'">'+title+'</button>';
 function history(approved){
  let rows='';
  for(const list of groups.values()){
   const r=list[0];if(!!r.approved!==approved)continue;
   const controls=parentPage&&!r.monthly&&r.batch!=null?
    approved?btn('undo',r.batch,'Return to pending'):btn('approve',r.batch,'Approve')+btn('reject',r.batch,'Reject'):'';
   rows+='<tr><td>'+safe(r.date)+'<br>'+safe(r.memo)+'</td><td>'+list.map(x=>safe(x.budget)+' '+money(x.amount)).join('<br>')+'</td><td>'+money(list.reduce((a,x)=>a+Number(x.amount),0))+'<br>'+controls+'</td></tr>';
  }
  return rows?'<div class="scroll"><table><thead><tr><th>Date & description</th><th>Budget</th><th>Total</th></tr></thead><tbody>'+rows+'</tbody></table></div>':'<p class="muted">No transactions here yet.</p>';
 }
 const options=(items,selected)=>items.map(x=>'<option value="'+Number(x.id)+'" '+(x.id===selected?'selected':'')+'>'+safe(x.name)+'</option>').join('');
 const fields='<label>Description<input name="memo" required maxlength="200"></label><label>Amount ($)<input type="number" name="dollars" step=".01" min=".01" required></label>';
 el('app').innerHTML=`
 <section class="card">
 ${admin?(parentPage?'<a href="index.html">My account</a><label>Manage account<select id="person">'+options(members,target)+'</select></label>':'<a href="parent.html">Parent controls</a>'):''}
 <h2>${safe(members.find(x=>x.id===target).name)} · Approved balances</h2>
 <div id="balances">${budgets.map(b=>'<div>'+safe(b.name)+'<br><strong>'+money(b.balance)+'</strong></div>').join('')||'No budgets assigned.'}</div>
 <p><button id="refresh" class="secondary">Refresh</button></p></section>
 <section class="card"><h2>Pending approval</h2>${history(false)}</section>
 <section class="card"><h2>New transaction</h2>
 <form id="entry"><label>Type<select id="kind"><option value="purchase">Purchase or payment</option><option value="deposit">Deposit to one budget</option><option value="income">Split earnings or allowance</option></select></label>
 <label id="choose">Budget<select id="budget">${options(budgets)}</select></label>${fields}
 <p><button ${budgets.length?'':'disabled'}>${admin?'Post transaction':'Send for approval'}</button></p></form></section>
 <details class="card"><summary>Chores · ${chores.length}</summary>
 ${chores.map(c=>'<p>'+safe(c.name)+' · '+money(c.value)+' '+btn('chore',c.id,'Record')+(parentPage?btn('removeChore',c.id,'Remove'):'')+'</p>').join('')}
 ${parentPage?'<form id="newChore"><h2>Add recurring chore</h2>'+fields+'<p><button>Add chore</button></p></form>':''}</details>
 <section class="card"><h2>Approved history</h2>${history(true)}<button class="secondary" id="csv">Export all CSV</button></section>`;
 const change=(action,params)=>run(async()=>{
  await call({action,member:target,...params});
  await load(target);msg('Saved.');window.scrollTo(0,0);
 });
 if(parentPage)el('person').onchange=e=>run(()=>load(Number(e.target.value)));
 el('refresh').onclick=()=>run(()=>load(target));
 el('kind').onchange=()=>el('choose').style.display=el('kind').value==='income'?'none':'block';
 for(const form of el('app').querySelectorAll('form'))form.onsubmit=e=>{
  e.preventDefault();const data=Object.fromEntries(new FormData(form));
  data.dollars=Number(data.dollars);
  if(form.id==='entry')change(el('kind').value,{...data,budget:Number(el('budget').value)});
  else change('addChore',data);
 };
 for(const b of el('app').querySelectorAll('[data-action]'))b.onclick=()=>{
  const {action,id}=b.dataset;
  if(!confirm(b.textContent+' for '+members.find(x=>x.id===target).name+'?'+(['removeChore','reject'].includes(action)?' This permanently removes the selected item.':'')))return;
  change(action,{[action==='chore'||action==='removeChore'?'chore':'batch']:Number(id)});
 };
 el('csv').onclick=()=>{
  const keys=['date','batch','memo','budget','amount','approved'];
  const quote=v=>'"'+(typeof v==='string'?v.replace(/^[\s]*[=+@-]/,"'$&"):String(v??'')).replaceAll('"','""')+'"';
  const csv=[keys.join(','),...(state.entries||[]).map(r=>keys.map(k=>quote(r[k])).join(','))].join('\r\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='account-'+target+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
 };
}
async function show(session){
 el('loginPanel').classList.toggle('hidden',!!session);
 el('logout').classList.toggle('hidden',!session);
 el('app').innerHTML='';state=null;
 if(session)await load();
}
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
