/* ============================================================
   CUSTOMER EMAILS — built here, sent by the Supabase
   "send-email" Edge Function (from the office Gmail)
   ============================================================ */
function escHtml(v){return String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
/* Fill {{placeholders}}. A line whose placeholders all come out empty is left out
   (e.g. "Technician: {{techName}}" when no worker is assigned). */
function applyTemplate(tpl,vars){
  const val=k=>vars[k]!==undefined&&vars[k]!==null?String(vars[k]):'';
  return tpl.split('\n').filter(line=>{
    const keys=[...line.matchAll(/\{\{(\w+)\}\}/g)].map(m=>m[1]);
    return !keys.length||keys.some(k=>val(k).trim());
  }).join('\n').replace(/\{\{(\w+)\}\}/g,(_,k)=>val(k));
}
/* "Wednesday, December 16, 2026" */
function emailDateLong(ds){if(!ds)return '';return parseKey(ds).toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric',year:'numeric'});}
/* arrival window from start time + job length: "2:00 – 4:00 PM" or "11:00 AM – 1:00 PM" */
function emailWindow(time,hours){
  if(!time)return '';
  const [h,m]=String(time).split(':').map(Number);const start=h*60+(m||0),end=start+(Number(hours)||2)*60;
  const part=mins=>{const hh=Math.floor(mins/60)%24,mm=mins%60;return{t:(hh%12===0?12:hh%12)+':'+String(mm).padStart(2,'0'),ap:hh<12?'AM':'PM'};};
  const a=part(start),b=part(end);
  return a.ap===b.ap?`${a.t} \u2013 ${b.t} ${b.ap}`:`${a.t} ${a.ap} \u2013 ${b.t} ${b.ap}`;
}
/* $165 stays $165; $175.93 keeps its cents */
function emailMoney(n){const v=round2(n);return '$'+(Number.isInteger(v)?v:v.toFixed(2));}
function tplToHtml(text){return escHtml(text).replace(/\n/g,'<br>');}
function jobEmailSummary(job,servicesText,productsText){
  const rows=[
    ['Date',job.date||''],
    ['Time',job.time||''],
    ['Services',servicesText||''],
    ['Products',productsText||''],
    ['Total',job.total?emailMoney(job.total):'']
  ].filter(r=>r[1]);
  return rows.map(([k,v])=>`<tr><td style="padding:6px 12px;color:#667085">${escHtml(k)}</td><td style="padding:6px 12px;font-weight:600">${escHtml(v)}</td></tr>`).join('');
}
function emailFirstName(job,cust){return (cust.firstName||'').trim()||(cust.contactName||'').trim()||emailCustomerName(job,cust);}
function emailCustomerName(job,cust){return [cust.firstName,cust.lastName].filter(Boolean).join(' ')||cust.contactName||job.customerName||'there';}
function invoiceNumber(job){return 'KV-'+(job.date||'').replace(/-/g,'')+'-'+String(job.id).padStart(3,'0');}

async function sendEmail({to,subject,html,text,attachments}){
  const {data,error}=await supabaseBrowser.functions.invoke('send-email',{body:{to:String(to||'').trim(),subject,html,text,attachments}});
  if(error){
    let msg=error.message;
    try{const b=await error.context.json();if(b&&b.error)msg=b.error;}catch(e){}
    throw new Error(msg||'Email send failed');
  }
  return data;
}

/* appointment confirmation — sent when a job is booked */
async function sendConfirmationEmail(job,cust){
  const servicesText=(job.services||[]).map(svcName).join(', ');
  const productsText=(job.products||[]).map(svcName).join(', ');
  const customerName=emailCustomerName(job,cust);
  const tplVars={customerName,firstName:emailFirstName(job,cust),businessName:SETTINGS.businessName,date:job.date||'',dateLong:emailDateLong(job.date),time:job.time||'',window:emailWindow(job.time,job.durationHours),services:servicesText,products:productsText,total:job.total?'$'+job.total:'',reviewLink:SETTINGS.googleReviewUrl||'',address:cust.address||'',techName:job.techName||'',phone:SETTINGS.phone||''};
  const tpl=SETTINGS.emailTplConfirm;
  // a custom message is the whole email (it carries its own date/time/address lines)
  const html=tpl
    ?`<div style="font-family:Arial,sans-serif;line-height:1.5;color:#101828"><p>${tplToHtml(applyTemplate(tpl,tplVars))}</p></div>`
    :`<div style="font-family:Arial,sans-serif;line-height:1.5;color:#101828"><h2 style="margin:0 0 12px">Appointment confirmed</h2><p>Hi ${escHtml(customerName)}, your ${escHtml(SETTINGS.businessName)} appointment is confirmed.</p><table style="border-collapse:collapse;margin:16px 0">${jobEmailSummary(job,servicesText,productsText)}</table><p>If you need to make a change, reply to this email or call us.</p></div>`;
  return sendEmail({
    to:cust.email,
    subject:`Appointment confirmed - ${job.date||SETTINGS.businessName}`,
    html,
    text:tpl?applyTemplate(tpl,tplVars):`Appointment confirmed for ${customerName} on ${job.date||''} at ${job.time||''}. Services: ${servicesText}`
  });
}

/* job completed — receipt (paid) or invoice (unpaid) email, PDF attached.
   Used when the matching template in Settings is left blank. */
const DEFAULT_TPL_RECEIPT="Hi {{firstName}},\n\nThank you for your business!\n\nYour receipt is attached.\n\nIf you have a moment, we'd greatly appreciate a Google review. It means a lot to a small business like ours.\n\n{{reviewButton}}";
const DEFAULT_TPL_INVOICE="Hi {{firstName}},\n\nThank you for your business!\n\nYour invoice is attached.\n\nPayment options:\nZelle: office@kleanventz.com\nChecks can be mailed to: PO Box 1062, Jackson, NJ 08527\n\nIf you have a moment, we'd greatly appreciate a Google review. It means a lot to a small business like ours.\n\n{{reviewButton}}";
function reviewButtonHtml(url){return `<a href="${escHtml(url)}" style="display:inline-block;background:#101828;color:#ffffff;padding:11px 18px;border-radius:6px;text-decoration:none;font-weight:600">Leave a review</a>`;}
function completedEmailParts(job,cust){
  const isInvoice=!isPaidJob(job);
  const reviewUrl=(SETTINGS.googleReviewUrl||'').trim();
  const tpl=((isInvoice?SETTINGS.emailTplInvoice:SETTINGS.emailTplReceipt)||'').trim()?(isInvoice?SETTINGS.emailTplInvoice:SETTINGS.emailTplReceipt):(isInvoice?DEFAULT_TPL_INVOICE:DEFAULT_TPL_RECEIPT);
  const vars={customerName:emailCustomerName(job,cust),firstName:emailFirstName(job,cust),businessName:SETTINGS.businessName,date:job.date||'',dateLong:emailDateLong(job.date),time:job.time||'',window:emailWindow(job.time,job.durationHours),services:'',total:job.total?emailMoney(job.total):'',reviewLink:reviewUrl,address:cust.address||'',techName:job.techName||'',phone:SETTINGS.phone||''};
  const MARK='\u0001REVIEW\u0001';
  const html=`<div style="font-family:Arial,sans-serif;line-height:1.5;color:#101828">${tplToHtml(applyTemplate(tpl,{...vars,reviewButton:reviewUrl?MARK:''})).replace(MARK,reviewButtonHtml(reviewUrl))}</div>`;
  const text=applyTemplate(tpl,{...vars,reviewButton:reviewUrl?'Leave a review: '+reviewUrl:''});
  return {isInvoice,subject:`${isInvoice?'Invoice':'Receipt'} - ${SETTINGS.businessName}`,html,text};
}
async function sendCompletedEmail(job,cust){
  const {subject,html,text}=completedEmailParts(job,cust);
  const pdfBase64=await buildReceiptPdfBase64(job,cust);
  const attachments=[{filename:`${invoiceNumber(job)}.pdf`,content:pdfBase64}];
  if(job.emailPhotos)attachments.push(...await jobPhotoAttachments(job));
  return sendEmail({to:cust.email,subject,html,text,attachments});
}
/* job photos (already resized when uploaded), only when the job's "include photos" switch is on.
   Up to 10 photos and about 15 MB in all, so the email stays deliverable. */
async function jobPhotoAttachments(job){
  const out=[];let bytes=0;
  for(const url of (job.photos||[]).slice(0,10)){
    try{
      const blob=await (await fetch(url)).blob();
      if(bytes+blob.size>15*1024*1024)break;
      const b64=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(String(r.result).split(',')[1]||'');r.onerror=rej;r.readAsDataURL(blob);});
      if(!b64)continue;bytes+=blob.size;
      const ext=(blob.type.split('/')[1]||'jpg').replace('jpeg','jpg');
      out.push({filename:`photo-${out.length+1}.${ext}`,content:b64});
    }catch(e){console.error('photo attach error',e);}
  }
  return out;
}

/* kind: 'confirmation' | 'completed'. Returns true if the email went out; on failure remembers why in LAST_EMAIL_ERROR. */
let LAST_EMAIL_ERROR='';
async function sendJobEmail(kind,job,cust){
  LAST_EMAIL_ERROR='';
  if(!cust||!cust.email){LAST_EMAIL_ERROR='customer has no email on file';return false;}
  try{
    if(kind==='confirmation')await sendConfirmationEmail(job,cust);
    else await sendCompletedEmail(job,cust);
    return true;
  }catch(err){console.error('sendJobEmail error',err);LAST_EMAIL_ERROR=(err&&err.message)||'unknown error';return false;}
}
function emailFailNote(){return LAST_EMAIL_ERROR?' \u2014 email NOT sent: '+esc(LAST_EMAIL_ERROR):'';}

/* ---------- PDF receipt / invoice (mirrors the in-app invoice layout) ---------- */
let _logoDataUrl=null;
async function loadLogoDataUrl(){
  if(_logoDataUrl!==null)return _logoDataUrl;
  try{
    const blob=await (await fetch(LOGO_SRC)).blob();
    _logoDataUrl=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(blob);});
  }catch(e){console.error('logo load error',e);_logoDataUrl='';}
  return _logoDataUrl;
}
async function buildReceiptPdfBase64(job,cust){
  const C={ink900:'#1A1815',ink700:'#46433D',ink500:'#76726A',line:'#E7E3DB',green:'#2E7250',greenBg:'#E8F0E7',amber:'#946312',amberBg:'#F6ECD6',red:'#A6382F'};
  const doc=new window.jspdf.jsPDF({unit:'pt',format:'letter'});
  const LX=50,FULLW=512,RX=LX+FULLW;
  const paid=job.payment&&!job.payment.includes('Invoice');
  const docType=paid?'RECEIPT':'INVOICE';
  const billName=[cust.firstName,cust.lastName].filter(Boolean).join(' ')||cust.contactName||job.customerName||'';
  const font=(face,style,size,color)=>{doc.setFont(face,style);doc.setFontSize(size);doc.setTextColor(color);};
  const hline=(x1,x2,y,color,w)=>{doc.setDrawColor(color);doc.setLineWidth(w||1);doc.line(x1,y,x2,y);};

  // header: logo + business, document type on the right
  const logo=await loadLogoDataUrl();
  let textX=LX;
  if(logo){try{doc.addImage(logo,'JPEG',LX,50,46,46);textX=LX+58;}catch(e){}}
  font('helvetica','bold',16,C.ink900);doc.text(SETTINGS.businessName||'',textX,64);
  font('helvetica','normal',9,C.ink500);doc.text(SETTINGS.businessSub||'',textX,78);
  font('courier','normal',9,C.ink500);doc.text([SETTINGS.phone,SETTINGS.website,SETTINGS.email].filter(Boolean).join(' · '),textX,90);
  font('helvetica','bold',22,C.ink900);doc.text(docType,RX,70,{align:'right'});
  font('courier','normal',9,C.ink500);doc.text(`No. ${invoiceNumber(job)}`,RX,86,{align:'right'});doc.text(job.date||'',RX,98,{align:'right'});
  hline(LX,RX,112,C.ink900,1.5);

  // bill to / service date
  let y=134;
  font('helvetica','bold',8,C.ink500);doc.text('BILL TO',LX,y);doc.text('SERVICE DATE',RX,y,{align:'right'});
  y+=16;
  font('helvetica','bold',12,C.ink900);doc.text(billName,LX,y);
  font('courier','normal',9,C.ink700);doc.text(`${job.date||''} ${job.time||''}`,RX,y,{align:'right'});
  const partyLines=[];
  if(cust.isCompany&&cust.contactName)partyLines.push(['helvetica',cust.contactName]);
  if(cust.address)partyLines.push(['helvetica',cust.address]);
  if(cust.phone)partyLines.push(['courier',cust.phone]);
  if(cust.email)partyLines.push(['helvetica',cust.email]);
  partyLines.forEach(([face,t])=>{y+=12;font(face,'normal',9,C.ink500);doc.text(t,LX,y);});
  y+=26;

  // line items
  font('helvetica','bold',8,C.ink700);doc.text('DESCRIPTION',LX,y);doc.text('AMOUNT',RX,y,{align:'right'});
  y+=6;hline(LX,RX,y,C.ink900,1.5);y+=16;
  let subtotal=0;const items=[];
  (job.services||[]).forEach(id=>{
    const s=SERVICES.find(x=>String(x.id)===String(id));if(!s)return;
    const qty=(job.serviceQtys&&job.serviceQtys[id]!=null)?Number(job.serviceQtys[id]):1;
    const price=(job.servicePrices&&job.servicePrices[id]!=null)?Number(job.servicePrices[id]):(s.price||0);
    subtotal+=price*qty;items.push([qty>1?`${qty}× ${s.name}`:s.name,price*qty,s.description||'']);
  });
  (job.products||[]).forEach(id=>{const p=PRODUCTS.find(x=>String(x.id)===String(id));if(p){const pr=prdPriceOf(job,p.id);subtotal+=pr;items.push([p.name,pr]);}});
  if(job.surchargeAmt){subtotal+=job.surchargeAmt;items.push(['Above 2nd floor surcharge',job.surchargeAmt]);}
  if(!items.length){font('helvetica','normal',10,C.ink500);doc.text('No items recorded',LX,y);y+=16;}
  items.forEach(([name,price,desc])=>{
    const lines=doc.splitTextToSize(String(name),340);
    font('helvetica','normal',10,C.ink900);doc.text(lines,LX,y);
    font('courier','normal',10,C.ink900);doc.text(`$${Number(price).toFixed(2)}`,RX,y,{align:'right'});
    y+=lines.length*12;
    if(desc){const dl=doc.splitTextToSize(String(desc),380);font('helvetica','normal',8.5,C.ink500);doc.text(dl,LX,y);y+=dl.length*10.5+2;}
    hline(LX,RX,y-4,C.line);y+=10;
  });

  // totals
  y+=6;
  const discount=job.discount||0;
  const total=(typeof job.total==='number'&&job.total)?job.total:round2(Math.max(0,subtotal-discount)+jobTax(job));
  const totalsX=RX-220;
  const totalRow=(label,value,opts={})=>{
    font('helvetica',opts.bold?'bold':'normal',opts.size||10,opts.color||C.ink900);doc.text(label,totalsX,y);
    font('courier',opts.bold?'bold':'normal',opts.size||10,opts.color||C.ink900);doc.text(value,RX,y,{align:'right'});
    y+=(opts.size||10)+6;
  };
  totalRow('Subtotal',`$${subtotal.toFixed(2)}`);
  if(discount)totalRow(`Discount${job.discountReason?' ('+job.discountReason+')':''}`,`-$${Number(discount).toFixed(2)}`,{color:C.red});
  if(jobTax(job))totalRow(`Sales tax (${fmtRate(job.taxRate)})`,`$${jobTax(job).toFixed(2)}`);
  hline(totalsX,RX,y-6,C.ink900,1.5);y+=10;
  totalRow('Total',`$${Number(total).toFixed(2)}`,{bold:true,size:14});
  y+=10;

  // paid / balance due callout
  const calloutH=paid?26:40;
  doc.setFillColor(paid?C.greenBg:C.amberBg);doc.roundedRect(LX,y,FULLW,calloutH,6,6,'F');
  font('helvetica','bold',10,paid?C.green:C.amber);doc.text(paid?`PAID · ${paidLine(job)}`:`BALANCE DUE: $${Number(total).toFixed(2)}`,LX+12,y+17);
  if(!paid){font('helvetica','normal',8,C.amber);doc.text('Payment options: Cash, Check, Venmo, Zelle, CashApp, Wire',LX+12,y+30);}
  y+=calloutH+20;

  // notes
  const note=(label,text)=>{
    font('helvetica','bold',9,C.ink900);doc.text(label,LX,y);
    const lw=doc.getTextWidth(label+' ');
    font('helvetica','normal',9,C.ink500);
    const lines=doc.splitTextToSize(String(text),FULLW-lw);
    doc.text(lines,LX+lw,y);y+=lines.length*11+8;
  };

  return doc.output('datauristring').split(',')[1];
}
