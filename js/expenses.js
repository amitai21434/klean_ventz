/* ============================================================
   EXPENSES
   Date, category, item, cost; optionally linked to a job and with a
   receipt photo. The database only lets owners and users with the
   'expenses' section read or change these (and the receipt photos).
   ============================================================ */
let EXPENSES=[];
let EXPENSES_LOADED=false;
let EXPENSE_CATS=[];
let EXP_MONTH=String(new Date().getMonth()+1).padStart(2,'0'); // '' = all months
let EXP_YEAR=String(new Date().getFullYear());                  // '' = all years
const EXP_MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
/* categorical slots, fixed order; a category keeps its colour (by when it was created), never by rank */
const EXP_COLORS=['#257de0','#f47230','#00b894','#f2a600','#ee7fac','#008a17','#6a4ce2','#ec4647'];
const EXP_COLOR_EXTRA='#9A958C';

async function loadExpenses(){
  if(typeof hasPerm!=='function'||!hasPerm('expenses')){EXPENSES=[];EXPENSE_CATS=[];EXPENSES_LOADED=false;return;}
  const [rows,cats]=await Promise.all([dbList('expenses'),dbList('expense_categories','id')]);
  EXPENSES=rows;EXPENSE_CATS=cats;EXPENSES_LOADED=true;
}
function expCatNames(){return EXPENSE_CATS.map(c=>c.name);}
function expCatColor(name){
  const i=EXPENSE_CATS.findIndex(c=>c.name===name);
  return i>=0&&i<EXP_COLORS.length?EXP_COLORS[i]:EXP_COLOR_EXTRA;
}
function allJobsAnyLoc(){
  const seen=new Map();
  Object.values(typeof STORE==='object'?STORE:{}).forEach(s=>(s.jobs||[]).forEach(j=>seen.set(j.id,j)));
  (jobs||[]).forEach(j=>seen.set(j.id,j));
  return [...seen.values()];
}
/* "KV-20261210-012", "#12" or "12" all mean job 12 */
function looksLikeJobNumber(v){return /^\s*(#|kv[\s-]*)?[\d\s-]+$/i.test(String(v||''));}
function parseJobNumber(v){
  const s=String(v||'').trim();if(!s)return null;
  if(!looksLikeJobNumber(s))return NaN;
  const m=s.match(/(\d+)\s*$/);if(!m)return NaN;
  return parseInt(m[1],10);
}
function allCustomersAnyLoc(){
  const seen=new Map();
  Object.values(typeof STORE==='object'?STORE:{}).forEach(s=>(s.customers||[]).forEach(c=>seen.set(c.id,c)));
  (customers||[]).forEach(c=>seen.set(c.id,c));
  return seen;
}
/* jobs whose customer name, company contact or address contains every typed word */
function searchJobsByName(q){
  const words=String(q||'').toLowerCase().split(/\s+/).filter(Boolean);
  if(!words.length)return [];
  const custs=allCustomersAnyLoc();
  return allJobsAnyLoc().map(j=>{
    const c=custs.get(j.customerId)||{};
    const name=c.id?nameOf(c):(j.customerName||'');
    const hay=[name,j.customerName,c.contactName,c.company,c.address].filter(Boolean).join(' ').toLowerCase();
    return {j,c,name,hit:words.every(w=>hay.includes(w))};
  }).filter(x=>x.hit).sort((a,b)=>a.j.date>b.j.date?-1:a.j.date<b.j.date?1:b.j.id-a.j.id).slice(0,8);
}
function expJobLabel(id){
  if(id==null)return '';
  const j=allJobsAnyLoc().find(x=>x.id===id);
  if(!j)return 'Job #'+id;
  const c=(Object.values(STORE||{}).flatMap(s=>s.customers||[])).find(x=>x.id===j.customerId);
  return invoiceNumber(j)+' \u00b7 '+(c?nameOf(c):(j.customerName||''));
}
function expInPeriod(e){
  const d=e.date||'';
  return (!EXP_YEAR||d.slice(0,4)===EXP_YEAR)&&(!EXP_MONTH||d.slice(5,7)===EXP_MONTH);
}
function expPeriodLabel(){
  if(!EXP_YEAR&&!EXP_MONTH)return 'All time';
  if(!EXP_MONTH)return EXP_YEAR;
  return EXP_MONTHS[parseInt(EXP_MONTH,10)-1]+(EXP_YEAR?' '+EXP_YEAR:' (every year)');
}
function setExpFilter(kind,v){if(kind==='m')EXP_MONTH=v;else EXP_YEAR=v;showView('expenses');}

/* ---------- pie chart ---------- */
function expPieSvg(parts,total){
  const R=90,C=100;
  if(parts.length===1){
    const p=parts[0];
    return `<svg viewBox="0 0 200 200" class="exp-pie" role="img" aria-label="${esc(p.name)} 100%"><circle cx="${C}" cy="${C}" r="${R}" fill="${p.color}" data-cat="${esc(p.name)}"><title>${esc(p.name)}: ${money2(p.amount)} (100%)</title></circle></svg>`;
  }
  let a=-Math.PI/2;
  const slices=parts.map(p=>{
    const sweep=p.amount/total*Math.PI*2;
    const a2=a+sweep;
    const x1=C+R*Math.cos(a),y1=C+R*Math.sin(a),x2=C+R*Math.cos(a2),y2=C+R*Math.sin(a2);
    const large=sweep>Math.PI?1:0;
    const d=`M${C},${C} L${x1.toFixed(2)},${y1.toFixed(2)} A${R},${R} 0 ${large} 1 ${x2.toFixed(2)},${y2.toFixed(2)} Z`;
    a=a2;
    const pct=Math.round(p.amount/total*1000)/10;
    return `<path d="${d}" fill="${p.color}" data-cat="${esc(p.name)}" onmouseenter="expHi(this.dataset.cat)" onmouseleave="expHi(null)"><title>${esc(p.name)}: ${money2(p.amount)} (${pct}%)</title></path>`;
  }).join('');
  return `<svg viewBox="0 0 200 200" class="exp-pie" role="img" aria-label="Spending by category">${slices}</svg>`;
}
function expHi(cat){
  document.querySelectorAll('.exp-pie [data-cat]').forEach(el=>el.style.opacity=!cat||el.dataset.cat===cat?'1':'.35');
  document.querySelectorAll('.exp-legend [data-cat]').forEach(el=>el.classList.toggle('on',!!cat&&el.dataset.cat===cat));
}

function renderExpenses(){
  const locRows=rowsForLoc(EXPENSES,activeLoc);
  const rows=locRows.filter(expInPeriod).sort((a,b)=>a.date>b.date?-1:a.date<b.date?1:b.id-a.id);
  const total=rows.reduce((s,e)=>s+Number(e.cost||0),0);
  const byCat={};rows.forEach(e=>{byCat[e.category]=(byCat[e.category]||0)+Number(e.cost||0);});
  const parts=Object.keys(byCat).filter(k=>byCat[k]>0).map(name=>({name,amount:byCat[name],color:expCatColor(name)})).sort((a,b)=>b.amount-a.amount);
  const years=[...new Set([String(new Date().getFullYear()),...locRows.map(e=>(e.date||'').slice(0,4)).filter(Boolean)])].sort().reverse();
  if(EXP_YEAR&&!years.includes(EXP_YEAR))years.unshift(EXP_YEAR);
  const filters=`<div class="card exp-filters">
      <div class="exp-filter-row">
        <select aria-label="Month" onchange="setExpFilter('m',this.value)"><option value="">All months</option>${EXP_MONTHS.map((m,i)=>{const v=String(i+1).padStart(2,'0');return `<option value="${v}" ${EXP_MONTH===v?'selected':''}>${m}</option>`;}).join('')}</select>
        <select aria-label="Year" onchange="setExpFilter('y',this.value)"><option value="">All years</option>${years.map(y=>`<option value="${y}" ${EXP_YEAR===y?'selected':''}>${y}</option>`).join('')}</select>
      </div>
      <div class="exp-total"><span class="stat-label">Spent \u00b7 ${esc(expPeriodLabel())}</span><span class="stat-val sm">${money2(total)}</span><span class="cell-sub">${rows.length} expense${rows.length!==1?'s':''}</span></div>
    </div>`;
  const chart=parts.length?`<div class="card exp-chart">
      <div class="eyebrow" style="margin-bottom:12px"><i class="ti ti-chart-pie"></i> Spending by category</div>
      <div class="exp-chart-body">
        ${expPieSvg(parts,total)}
        <div class="exp-legend">${parts.map(p=>`<div class="exp-leg-row" data-cat="${esc(p.name)}" onmouseenter="expHi(this.dataset.cat)" onmouseleave="expHi(null)"><span class="exp-swatch" style="background:${p.color}"></span><span class="exp-leg-name">${esc(p.name)}</span><span class="cell-mono">${money2(p.amount)}</span><span class="cell-sub exp-leg-pct">${Math.round(p.amount/total*100)}%</span></div>`).join('')}</div>
      </div>
    </div>`:'';
  const list=rows.length?`<div class="card flush"><div class="table-wrap"><table class="data"><thead><tr><th>Date</th><th>Category</th><th>Item</th><th>Job</th><th>Cost</th><th>Receipt</th></tr></thead><tbody>${rows.map(e=>`<tr class="row-link" onclick="openExpense(${e.id})">
      <td class="cell-mono" data-label="Date">${fmtDate(e.date)}</td>
      <td data-label="Category"><span class="exp-cat"><span class="exp-swatch" style="background:${expCatColor(e.category)}"></span>${esc(e.category)}</span></td>
      <td class="td-primary" data-label="Item"><div class="cell-strong">${esc(e.item)}</div></td>
      <td data-label="Job"><span class="cell-sub">${e.jobId!=null?esc(expJobLabel(e.jobId)):'\u2014'}</span></td>
      <td class="cell-mono" data-label="Cost">${money2(e.cost)}</td>
      <td data-label="Receipt">${e.receiptPath?`<button class="btn btn-sm" onclick="event.stopPropagation();viewReceipt(${e.id})"><i class="ti ti-photo"></i> View</button>`:'<span class="cell-sub">\u2014</span>'}</td>
    </tr>`).join('')}</tbody></table></div></div>`
    :`<div class="card" style="text-align:center;padding:32px"><div class="cell-sub">${locRows.length?'No expenses in '+esc(expPeriodLabel())+'.':'No expenses yet. Tap \u201cAdd expense\u201d to record your first one.'}</div></div>`;
  return filters+chart+list;
}

/* ---------- add / edit ---------- */
function expCatOptions(sel){
  const names=expCatNames();
  if(sel&&!names.includes(sel))names.push(sel);
  return names.map(n=>`<option ${n===sel?'selected':''}>${esc(n)}</option>`).join('')+'<option value="__new">+ Add new category\u2026</option>';
}
function openExpense(id){
  const e=id?EXPENSES.find(x=>x.id===id):null;
  if(id&&!e)return;
  const jobNo=e&&e.jobId!=null?(()=>{const j=allJobsAnyLoc().find(x=>x.id===e.jobId);return j?invoiceNumber(j):String(e.jobId);})():'';
  showModal(`${headX(e?'Edit expense':'Add expense')}
  <div class="sheet-body">
    <div class="field-row">
      <div class="field"><label>Date</label><input type="date" id="ex-date" value="${esc(e?e.date:dOff(0))}"></div>
      <div class="field"><label>Cost</label><input type="number" id="ex-cost" inputmode="decimal" step="0.01" min="0" placeholder="0.00" value="${e?esc(e.cost):''}"></div>
    </div>
    <div class="field"><label>Category</label>
      <select id="ex-cat" onchange="expCatChanged(this)">${expCatOptions(e?e.category:(expCatNames()[0]||''))}</select>
      <div id="ex-newcat" style="display:none;margin-top:8px;gap:8px">
        <input type="text" id="ex-newcat-name" placeholder="New category name" onkeydown="if(event.key==='Enter'){event.preventDefault();addExpenseCategory(this.nextElementSibling)}">
        <button class="btn" type="button" onclick="addExpenseCategory(this)">Add</button>
      </div>
    </div>
    <div class="field"><label>Item</label><input type="text" id="ex-item" placeholder="What was bought" value="${e?esc(e.item):''}"></div>
    <div class="field"><label>Job <span class="optional-tag">optional</span></label>
      <input type="text" id="ex-job" autocomplete="off" placeholder="Customer name, address or job number" value="${esc(jobNo)}" oninput="expJobHint(this.value)" onkeydown="expJobKey(event)">
      <div class="addr-suggestions exp-job-sug" id="ex-job-sug" style="display:none"></div>
      <div class="hint" id="ex-job-hint" style="margin-top:6px">${e&&e.jobId!=null?esc(expJobLabel(e.jobId)):EXP_JOB_HINT}</div>
    </div>
    <div class="field"><label>Receipt photo <span class="optional-tag">optional</span></label>
      ${e&&e.receiptPath?`<div style="display:flex;gap:8px;margin-bottom:8px;flex-wrap:wrap"><button class="btn btn-sm" type="button" onclick="viewReceipt(${e.id})"><i class="ti ti-photo"></i> View current receipt</button><label class="btn btn-sm" style="color:var(--red)"><input type="checkbox" id="ex-receipt-remove" style="width:auto;margin-right:6px">Remove it</label></div>`:''}
      <input type="file" id="ex-receipt" accept="image/*,application/pdf">
    </div>
  </div>
  <div class="sheet-foot">
    ${e?`<button class="btn" style="color:var(--red);margin-right:auto" onclick="confirmAction('Delete this expense${e.receiptPath?' and its receipt photo':''}?',()=>deleteExpense(${e.id}))"><i class="ti ti-trash"></i> Delete</button>`:''}
    <button class="btn" onclick="closeModal()">Cancel</button>
    <button class="btn btn-primary" onclick="saveExpense(${e?e.id:'null'},this)"><i class="ti ti-check"></i> Save</button>
  </div>`);
}
function expCatChanged(sel){
  const box=document.getElementById('ex-newcat');
  if(sel.value==='__new'){box.style.display='flex';document.getElementById('ex-newcat-name').focus();}
  else box.style.display='none';
}
async function addExpenseCategory(btn){
  const inp=document.getElementById('ex-newcat-name');
  const name=(inp.value||'').trim().replace(/\s+/g,' ');
  if(!name)return toast('Type a category name');
  const existing=EXPENSE_CATS.find(c=>c.name.toLowerCase()===name.toLowerCase());
  let chosen=existing?existing.name:name;
  if(!existing){
    setBtnLoading(btn,true,'Adding\u2026');
    try{
      const created=await dbInsert('expense_categories',{name});
      EXPENSE_CATS.push(created);chosen=created.name;
      toast('Category added');
    }catch(err){console.error('addExpenseCategory error',err);toast('Error adding category');return;}
    finally{setBtnLoading(btn,false);}
  }
  const sel=document.getElementById('ex-cat');
  sel.innerHTML=expCatOptions(chosen);sel.value=chosen;
  inp.value='';document.getElementById('ex-newcat').style.display='none';
}
const EXP_JOB_HINT='Type a customer name or address and pick the job, or enter the job number from the invoice.';
function expJobHint(v){
  const hint=document.getElementById('ex-job-hint');if(!hint)return;
  const sug=document.getElementById('ex-job-sug');
  if(sug){sug.style.display='none';sug.innerHTML='';}
  if(String(v||'').trim()&&!looksLikeJobNumber(v)){
    const hits=searchJobsByName(v);
    hint.style.color='';
    if(!hits.length){hint.textContent='No jobs found for that name.';hint.style.color='var(--red)';return;}
    hint.textContent='Tap the job to link it.';
    if(sug){
      sug.innerHTML=hits.map(({j,c,name})=>`<div class="addr-suggestion" onmousedown="event.preventDefault()" onclick="pickExpenseJob(${j.id})"><div class="main-text">${esc(name)} \u00b7 ${fmtDate(j.date)}</div><div class="sub-text">${esc(invoiceNumber(j))}${c.address?' \u00b7 '+esc(c.address):''}${j.status&&j.status!=='completed'?' \u00b7 '+esc(j.status):''}</div></div>`).join('');
      sug.style.display='';
    }
    return;
  }
  const id=parseJobNumber(v);
  if(id===null){hint.textContent=EXP_JOB_HINT;hint.style.color='';return;}
  const j=Number.isNaN(id)?null:allJobsAnyLoc().find(x=>x.id===id);
  hint.textContent=j?expJobLabel(id):'No job with that number.';
  hint.style.color=j?'':'var(--red)';
}
function pickExpenseJob(id){
  const j=allJobsAnyLoc().find(x=>x.id===id);if(!j)return;
  const inp=document.getElementById('ex-job');inp.value=invoiceNumber(j);
  expJobHint(inp.value);
}
function expJobKey(ev){
  if(ev.key==='Enter'){
    const first=document.querySelector('#ex-job-sug .addr-suggestion');
    if(first&&document.getElementById('ex-job-sug').style.display!=='none'){ev.preventDefault();first.click();}
  }else if(ev.key==='Escape'){const s=document.getElementById('ex-job-sug');if(s&&s.style.display!=='none'){ev.stopPropagation();s.style.display='none';}}
}
async function uploadReceipt(file){
  const f=file.type&&file.type.startsWith('image/')?await resizeImage(file):file;
  const ext=(f.name.match(/\.(\w+)$/)||[,'jpg'])[1].toLowerCase();
  const path=`${activeLoc}/${Date.now()}-${Math.random().toString(36).slice(2,8)}.${ext}`;
  const {error}=await supabaseBrowser.storage.from('expense-receipts').upload(path,f,{contentType:f.type||undefined});
  if(error)throw error;
  return path;
}
async function removeReceipt(path){
  if(!path)return;
  try{await supabaseBrowser.storage.from('expense-receipts').remove([path]);}catch(err){console.error('removeReceipt error',err);}
}
async function saveExpense(id,btn){
  const date=document.getElementById('ex-date').value;
  const cost=parseFloat(document.getElementById('ex-cost').value);
  const category=document.getElementById('ex-cat').value;
  const item=document.getElementById('ex-item').value.trim();
  const jobRaw=document.getElementById('ex-job').value;
  if(!date)return toast('Pick a date');
  if(!category||category==='__new')return toast('Pick a category');
  if(!item)return toast('Enter the item');
  if(!(cost>=0))return toast('Enter the cost');
  let jobId=parseJobNumber(jobRaw);
  if(Number.isNaN(jobId)&&!looksLikeJobNumber(jobRaw))return toast('Pick the job from the list under the job box');
  if(Number.isNaN(jobId)||(jobId!==null&&!allJobsAnyLoc().some(x=>x.id===jobId)))return toast('No job with that number');
  const old=id?EXPENSES.find(x=>x.id===id):null;
  const fileInp=document.getElementById('ex-receipt');
  const file=fileInp&&fileInp.files&&fileInp.files[0];
  const removeOld=!!(document.getElementById('ex-receipt-remove')||{}).checked;
  setBtnLoading(btn,true,'Saving\u2026');
  let newPath=null;
  try{
    if(file)newPath=await uploadReceipt(file);
    const fields={date,category,item,cost:Math.round(cost*100)/100,jobId};
    if(newPath)fields.receiptPath=newPath;
    else if(removeOld)fields.receiptPath=null;
    let saved;
    if(old)saved=await dbUpdate('expenses',id,fields);
    else saved=await dbInsert('expenses',{...fields,location:activeLoc});
    if(old&&old.receiptPath&&(newPath||removeOld))removeReceipt(old.receiptPath);
    const i=EXPENSES.findIndex(x=>x.id===saved.id);
    if(i>=0)EXPENSES[i]=saved;else EXPENSES.push(saved);
    // show the period the expense lands in, so it doesn't seem to vanish
    if(!expInPeriod(saved)){if(EXP_YEAR)EXP_YEAR=saved.date.slice(0,4);if(EXP_MONTH)EXP_MONTH=saved.date.slice(5,7);}
    closeModal();toast(old?'Expense updated':'Expense added');
    if(currentView==='expenses')showView('expenses');
  }catch(err){
    console.error('saveExpense error',err);
    if(newPath)removeReceipt(newPath);
    toast('Error saving expense');
  }finally{setBtnLoading(btn,false);}
}
async function deleteExpense(id){
  const e=EXPENSES.find(x=>x.id===id);if(!e)return;
  try{
    await dbDelete('expenses',id);
    if(e.receiptPath)removeReceipt(e.receiptPath);
    EXPENSES=EXPENSES.filter(x=>x.id!==id);
    toast('Expense deleted');
    if(currentView==='expenses')showView('expenses');
  }catch(err){console.error('deleteExpense error',err);toast('Error deleting expense');}
}
async function viewReceipt(id){
  const e=EXPENSES.find(x=>x.id===id);if(!e||!e.receiptPath)return;
  try{
    const {data,error}=await supabaseBrowser.storage.from('expense-receipts').createSignedUrl(e.receiptPath,600);
    if(error||!data||!data.signedUrl)throw error||new Error('No link');
    const url=data.signedUrl;
    const isPdf=/\.pdf$/i.test(e.receiptPath);
    showModal(`${headX('Receipt',esc(e.item)+' \u00b7 '+money2(e.cost))}
    <div class="sheet-body" style="text-align:center">${isPdf?`<p><a class="btn" href="${esc(url)}" target="_blank" rel="noopener"><i class="ti ti-file-type-pdf"></i> Open PDF</a></p>`:`<img src="${esc(url)}" alt="Receipt" style="max-width:100%;max-height:70vh;border-radius:10px;border:1px solid var(--line)">`}</div>
    <div class="sheet-foot"><a class="btn" href="${esc(url)}" target="_blank" rel="noopener"><i class="ti ti-external-link"></i> Open full size</a><button class="btn btn-primary" onclick="closeModal()">Done</button></div>`);
  }catch(err){console.error('viewReceipt error',err);toast('Could not open the receipt');}
}
