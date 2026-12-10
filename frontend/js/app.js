// If the session ends (it expires after a few hours, or the account was turned off), go back to the login page.
const nativeFetch=window.fetch.bind(window);
window.fetch=async(...args)=>{
 const response=await nativeFetch(...args);
 if(response.status===401&&!String(args[0]).startsWith('/api/login'))location.replace('/login');
 return response;
};
const API = '/api/documents';
const $ = (s) => document.querySelector(s);
let currentForm = null, editingId = null;
const pageSizes = new Set(['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'Letter', 'Legal', 'Tabloid', 'Executive']);
const pageOrientations = new Set(['portrait', 'landscape']);
let printPageStyle;

const formDefinitions = [
  { type: 'purchase-order', label: 'Purchase Order', appendix: '61', description: 'Order approved goods and services from a supplier.' },
  { type: 'purchase-request', label: 'Purchase Request', appendix: '60', description: 'Request items, quantities, estimated costs, and approvals.' },
  { type: 'supplies-ledger-card', label: 'Supplies Ledger Card', appendix: '57', description: 'Track receipt, issue, and balance of supplies.' },
  { type: 'stock-card', label: 'Stock Card', appendix: '58', description: 'Record stock receipts, issues, and remaining quantities.' },
  { type: 'liquidation-report', label: 'Liquidation Report', appendix: '44', description: 'Report and certify the liquidation of a cash advance.' },
  { type: 'general-ledger', label: 'General Ledger', appendix: '5', description: 'Record debits, credits, and account balances.' },
  { type: 'journal-entry-voucher', label: 'Journal Entry Voucher', appendix: '36', description: 'Document accounting entries and certifications.' },
  { type: 'disbursement-voucher', label: 'Disbursement Voucher', appendix: '32', description: 'Prepare payment details, accounting entry, and certifications.' },
  { type: 'subsidiary-ledger', label: 'Subsidiary Ledger', appendix: '6', description: 'Record account transactions and running balances.' }
];
const labels = Object.fromEntries(formDefinitions.map(form => [form.type, form.label]));
const statusTransitions = {
  Draft: ['For Review', 'Archived'],
  'For Review': ['Draft', 'Approved', 'Archived'],
  Approved: ['Completed', 'Archived'],
  Completed: ['Archived'],
  Archived: ['Draft']
};
let reportData = [];

function toast(message) {
  const el = $('#toast'); el.textContent = message; el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), 2600);
}
function animateButtonClick(event) {
 const button=event.target instanceof Element?event.target.closest('button:not(:disabled)'):null;
 if(!button)return;
 const rect=button.getBoundingClientRect();
 const pulse=document.createElement('span');
 const size=Math.min(120,Math.max(40,Math.max(rect.width,rect.height)*0.8));
 pulse.className='button-click-pulse no-print';
 pulse.style.setProperty('--click-x',`${event.clientX||rect.left+rect.width/2}px`);
 pulse.style.setProperty('--click-y',`${event.clientY||rect.top+rect.height/2}px`);
 pulse.style.setProperty('--click-size',`${size}px`);
 document.body.appendChild(pulse);
 pulse.addEventListener('animationend',()=>pulse.remove(),{once:true});
 button.classList.remove('is-clicking');
 void button.offsetWidth;
 button.classList.add('is-clicking');
 button.addEventListener('animationend',animationEvent=>{
  if(animationEvent.animationName==='button-click-bounce')button.classList.remove('is-clicking');
 },{once:true});
}
function showView(name) {
  ['dashboard','documents','reports','editor'].forEach(v => $(`#${v}View`).classList.toggle('hidden', v !== name));
  $('#pageTitle').textContent = name === 'editor' ? (editingId ? 'Edit document' : 'New document')
    : name === 'documents' ? 'Saved Documents' : name === 'reports' ? 'Reports' : 'Dashboard';
  document.querySelectorAll('.sidebar nav a').forEach(a => {
    const active = name === 'editor' ? a.dataset.form === currentForm : a.dataset.view === name;
    a.classList.toggle('active', active);
  });
}
function routeFromHash() {
 const route=decodeURIComponent(location.hash.slice(1));
 const form=formDefinitions.find(item=>item.type===route);
 if(form){
  renderForm(form.type);showView('editor');bindRows();
  return;
 }
 const view=['dashboard','documents','reports'].includes(route)?route:'dashboard';
 showView(view);
 if(view==='documents')loadDocuments();
 if(view==='dashboard')loadDashboard();
 if(view==='reports')loadReport();
}
function field(label, key, value='', type='text') {
  return `<label>${label}<input data-key="${key}" type="${type}" value="${escapeHtml(value ?? '')}"></label>`;
}
function escapeHtml(v) { return String(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function formatDateTime(v) { if(!v)return ''; const d=new Date(v); return Number.isNaN(d.getTime())?String(v):d.toLocaleString(undefined,{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}); }

function renderForm(type, doc=null) {
  const definition = formDefinitions.find(form => form.type === type);
  if (!definition) {
    toast('This form template is unavailable.');
    return;
  }
  currentForm = type; editingId = doc?.id || null;
  const p = doc?.payload || {};
  const appendix = definition.appendix;
  const fields = p.fields || {};
  const entity = field('Entity Name:', 'entityName', doc?.entity_name || fields.entityName || '');
  const fund = field('Fund Cluster:', 'fundCluster', p.fundCluster || fields.fundCluster || '');
  let header = '';

  if (type === 'subsidiary-ledger') {
    header = `<div class="form-paper" id="printArea">
      <div class="paper-top">Appendix ${appendix}</div>
      <h2 class="paper-title">SUBSIDIARY LEDGER</h2>
      <div class="sl-identity">
        <div>${entity}</div><div>${fund}</div>
      </div>
      <div class="sl-details">
        <div class="sl-contact">
          ${field('Account of:', 'accountOf', p.accountOf || '')}
          ${field('Office/Address:', 'officeAddress', p.officeAddress || '')}
          ${field('Contact Person:', 'contactPerson', p.contactPerson || '')}
          ${field('Contact Number/Email Address:', 'contactDetails', p.contactDetails || '')}
        </div>
        <div class="sl-codes">
          <strong>Account Code</strong>
          ${field('GL:', 'glCode', p.glCode || '')}
          ${field('SL:', 'slCode', p.slCode || '')}
        </div>
      </div>
      ${subsidiaryBody(p)}
    </div>`;
  } else if (type === 'disbursement-voucher') {
    header = `<div class="form-paper" id="printArea">
      <div class="paper-top">Appendix ${appendix}</div>
      <div class="dv-entity">${entity}</div>
      <h2 class="paper-title">DISBURSEMENT VOUCHER</h2>
      <div class="dv-header-meta">
        <div>${fund}</div>
        <div>${field('Date:', 'documentDate', doc?.document_date || '', 'date')}</div>
        <div>${field('DV No.:', 'documentNo', doc?.document_no || '')}</div>
      </div>
      ${disbursementBody(p)}
    </div>`;
  } else {
    header = `<div class="form-paper" id="printArea">
      <div class="paper-top">Appendix ${appendix}</div>
      <h2 class="paper-title">${escapeHtml(definition.label.toUpperCase())}</h2>
      ${renderAdditionalForm(type, p, doc)}
    </div>`;
  }

  $('#formMount').innerHTML = `<div class="paper-actions no-print">
    <label>Paper size
      <select id="paperSize" aria-label="PDF paper size">
        ${['A0','A1','A2','A3','A4','A5','A6','Letter','Legal','Tabloid','Executive'].map(size=>`<option value="${size}">${size}</option>`).join('')}
      </select>
    </label>
    <label>Orientation
      <select id="paperOrientation" aria-label="PDF page orientation">
        <option value="portrait">Portrait</option>
        <option value="landscape">Landscape</option>
      </select>
    </label>
    <button class="secondary" id="paperPrint">Print</button>
    <button class="secondary" id="paperPdf">Save as PDF</button>
    <small>In the print dialog, turn off Headers and footers in More settings to match the form template. Choose “Save to PDF” to download a copy.</small>
  </div>${header}`;
  const savedSize=localStorage.getItem('financialForms.paperSize');
  const savedOrientation=localStorage.getItem('financialForms.paperOrientation');
  const paperSize=pageSizes.has(savedSize)?savedSize:'A4';
  const paperOrientation=pageOrientations.has(savedOrientation)?savedOrientation:'portrait';
  $('#paperSize').value=paperSize;
  $('#paperOrientation').value=paperOrientation;
  updatePrintPageStyle(paperSize,paperOrientation);
  $('#paperSize').onchange=event=>{
    localStorage.setItem('financialForms.paperSize',event.target.value);
    updatePrintPageStyle(event.target.value,$('#paperOrientation').value);
  };
  $('#paperOrientation').onchange=event=>{
    localStorage.setItem('financialForms.paperOrientation',event.target.value);
    updatePrintPageStyle($('#paperSize').value,event.target.value);
  };
  $('#paperPrint').onclick=()=>openPrintDialog(false);
  $('#paperPdf').onclick=()=>openPrintDialog(true);
  $('#saveBtn').textContent = editingId ? 'Update document' : 'Save document';
  $('#saveBtn').classList.remove('hidden');
  $('#printBtn').onclick=()=>openPrintDialog(false);
  $('#pdfBtn').onclick=()=>openPrintDialog(true);
  $('#backBtn').onclick = () => { showView('dashboard'); loadDashboard(); };
}
function updatePrintPageStyle(size,orientation) {
  if(!printPageStyle){
    printPageStyle=document.createElement('style');
    printPageStyle.id='printPageSettings';
    document.head.appendChild(printPageStyle);
  }
  const mm={A0:[841,1189],A1:[594,841],A2:[420,594],A3:[297,420],A4:[210,297],A5:[148,210],A6:[105,148],Letter:[215.9,279.4],Legal:[215.9,355.6],Tabloid:[279.4,431.8],Executive:[184.2,266.7]}[size]||[210,297];
  const [pw,ph]=orientation==='landscape'?[mm[1],mm[0]]:mm;
  const margin=12, usableW=pw-margin*2, usableH=ph-margin*2;
  let formW=Math.min(usableW,(usableH-2)/DV_RATIO);
  if(formW<150)formW=Math.min(usableW,(usableH-2)/(DV_RATIO+0.17)); // narrow pages need more height per width
  formW=Math.max(40,formW).toFixed(1);
  const fontPt=(formW/186*8.6).toFixed(2);
  const jevW=Math.max(40,Math.min(usableW,190)).toFixed(1);
  const jevPt=(jevW/186*10).toFixed(2);
  const slW=Math.max(40,Math.min(usableW,(usableH-2)/1.52,190)).toFixed(1);
  const slPt=(slW/186*10).toFixed(2);
  printPageStyle.textContent=`@page { size: ${size} ${orientation}; margin: ${margin}mm; } @media print { .dvx-sheet .dvx { width: ${formW}mm !important; font-size: ${fontPt}pt !important; } .dvx-sheet .jevx { width: ${jevW}mm !important; font-size: ${jevPt}pt !important; } .dvx-sheet .slx { width: ${slW}mm !important; font-size: ${slPt}pt !important; } }`;
}
function openPrintDialog(saveAsPdf) {
  const originalTitle=document.title;
  const definition=formDefinitions.find(form=>form.type===currentForm);
  const documentNumber=document.querySelector('#printArea [data-key="documentNo"]')?.value.trim();
  const dateInputs=[...document.querySelectorAll('#printArea input[type="date"]')];
  document.title=[definition?.label,documentNumber].filter(Boolean).join(' - ')||'Financial Form';
  dateInputs.forEach(input=>{input.type='text';});
  if(saveAsPdf)toast('Turn off Headers and footers in print settings, then choose Save to PDF.');
  let fallbackTimer;
  const restorePrintState=()=>{
    document.title=originalTitle;
    dateInputs.forEach(input=>{input.type='date';});
    window.removeEventListener('afterprint',restorePrintState);
    clearTimeout(fallbackTimer);
  };
  window.addEventListener('afterprint',restorePrintState);
  window.print();
  fallbackTimer=setTimeout(restorePrintState,60000);
}
function subsidiaryBody(p) {
  const rows = p.rows?.length ? p.rows : Array.from({length:28},()=>({date:'',particulars:'',ref:'',debit:'',credit:'',balance:''}));
  return `<table class="paper-table ledger-table" id="entriesTable" data-table-key="rows" data-calculate-balance="true">
    <thead><tr><th rowspan="2">Date</th><th rowspan="2">Particulars</th><th rowspan="2">Ref.</th><th colspan="3">Amount</th><th class="remove-col no-print" rowspan="2"></th></tr>
    <tr><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead>
    <tbody>${rows.map((r,i)=>ledgerRow(r,i)).join('')}</tbody>
    <tfoot><tr><th colspan="3">Totals</th><th id="debitTotal">0.00</th><th id="creditTotal">0.00</th><th id="endingBalance">0.00</th><th class="remove-col no-print"></th></tr></tfoot>
  </table><button class="add-row no-print" id="addRow" data-add-table="rows">+ Add transaction row</button>`;
}
function ledgerRow(r,i) {
 return `<tr><td><input type="date" data-row="${i}" data-col="date" value="${escapeHtml(r.date||'')}"></td>
 <td><input data-row="${i}" data-col="particulars" value="${escapeHtml(r.particulars||'')}"></td>
 <td><input data-row="${i}" data-col="ref" value="${escapeHtml(r.ref||'')}"></td>
 <td><input type="number" step="0.01" data-row="${i}" data-col="debit" value="${escapeHtml(r.debit||'')}" class="ledger-amount"></td>
 <td><input type="number" step="0.01" data-row="${i}" data-col="credit" value="${escapeHtml(r.credit||'')}" class="ledger-amount"></td>
 <td class="balance-cell">${fmtMoney(r.balance||0)}</td><td class="remove-col no-print"><button class="remove-row" data-remove data-table-key="rows" data-index="${i}">×</button></td></tr>`;
}
function disbursementBody(p) {
 const rows = p.items?.length ? p.items : Array.from({length:8},()=>({particulars:'',responsibilityCenter:'',mfoPap:'',amount:''}));
 const modes = ['MDS Check','Commercial Check','ADA','Others'];
 return `<div class="dv-payment"><strong>Mode of Payment</strong>
   <div class="payment-options">${modes.map(m=>`<label><input type="radio" name="paymentMode" value="${m}" ${p.paymentMode===m?'checked':''}> ${m}${m==='Others'?' (Please specify)':''}</label>`).join('')}</div>
 </div>
 <div class="dv-payee">
   <div>${field('Payee:', 'payee', p.payee||'')}</div>
   <div>${field('TIN/Employee No.:','tinEmployeeNo',p.tinEmployeeNo||'')}</div>
   <div>${field('ORS/BURS No.:','orsBursNo',p.orsBursNo||'')}</div>
   <div class="full">${field('Address:','address',p.address||'')}</div>
   <div>${formField(p,'Fund Source Code:','fundSourceCode')}</div>
   <div>${formField(p,'Organizational Code:','organizationalCode')}</div>
 </div>
 <table class="paper-table dv-table" id="entriesTable" data-table-key="items">
   <thead><tr><th>Particulars</th><th>Responsibility<br>Center</th><th>MFO/PAP</th><th>Amount</th><th class="remove-col no-print"></th></tr></thead>
   <tbody>${rows.map((r,i)=>`<tr>
    <td><input data-row="${i}" data-col="particulars" value="${escapeHtml(r.particulars||'')}"></td>
    <td><input data-row="${i}" data-col="responsibilityCenter" value="${escapeHtml(r.responsibilityCenter||'')}"></td>
    <td><input data-row="${i}" data-col="mfoPap" value="${escapeHtml(r.mfoPap||'')}"></td>
    <td><input type="number" step="0.01" data-row="${i}" data-col="amount" value="${escapeHtml(r.amount||'')}" class="dv-amount"></td>
    <td class="remove-col no-print"><button class="remove-row" data-remove data-table-key="items" data-index="${i}">×</button></td>
   </tr>`).join('')}</tbody>
   <tfoot><tr><th colspan="3">Amount Due</th><th id="amountDue">${fmtMoney(p.amountDue||0)}</th><th class="remove-col no-print"></th></tr></tfoot>
 </table>
 <button class="add-row no-print" id="addRow" data-add-table="items">+ Add particulars row</button>
 <p class="paper-note"><strong>A. Certified:</strong> Expenses/Cash Advance necessary, lawful and incurred under my direct supervision.</p>
 <div class="signature-block">
   <div class="signature-line">${formField(p,'Signature:','supervisorSignature')}${formField(p,'Printed Name and Designation:','supervisorName')}${formField(p,'Designation:','supervisorDesignation')}${formField(p,'Date:','supervisorDate','date')}</div>
 </div>
 <div class="paper-section">B. Accounting Entry</div>
 ${renderEditableTable('accountingEntries',p.tables?.accountingEntries?.length?p.tables.accountingEntries:Array.from({length:7},()=>({})),[
  {key:'accountTitle',label:'Account Title'},{key:'uacsCode',label:'UACS Code'},
  {key:'debit',label:'Debit',type:'number'},{key:'credit',label:'Credit',type:'number'}
 ],'<tr><th>Account Title</th><th>UACS Code</th><th>Debit</th><th>Credit</th><th class="remove-col no-print"></th></tr>',{
  className:'accounting-table',
  footer:'<tfoot><tr><th colspan="2">TOTAL</th><th data-total-cell="debit">0.00</th><th data-total-cell="credit">0.00</th><th class="remove-col no-print"></th></tr></tfoot>',
  addLabel:'Add accounting entry'
 })}
 <div class="dv-approval">
   <div><strong>C. Certified:</strong><p>${formCheckbox(p,'Cash available','cashAvailable')}${formCheckbox(p,'Subject to Authority to Debit Account (when applicable)','subjectToDebit')}${formCheckbox(p,'Supporting documents complete and amount claimed proper','supportingDocumentsComplete')}</p>
     <div class="signature-fields">${formField(p,'Signature:','accountingSignature')}${formField(p,'Printed Name:','accountingPrintedName')}${formField(p,'Position:','accountingPosition')}${formField(p,'Date:','accountingDate','date')}</div>
   </div>
   <div><strong>D. Approved for Payment</strong><div class="signature-fields">${formField(p,'Signature:','paymentSignature')}${formField(p,'Printed Name:','paymentPrintedName')}${formField(p,'Position:','paymentPosition')}${formField(p,'Date:','paymentDate','date')}${formField(p,'Amount in Words (auto if blank):','paymentAmountWords')}</div></div>
 </div>
 <div class="paper-section">E. Receipt of Payment</div>
 <div class="receipt-grid">
   ${field('Check/ADA No.:','checkAdaNo',p.checkAdaNo||'')}
   ${field('Date:','receiptDate',p.receiptDate||'','date')}
   ${field('Bank Name & Account Number:','bankAccount',p.bankAccount||'')}
   ${field('JEV No.:','jevNo',p.jevNo||'')}
   ${formField(p,'Signature:','receiptSignature')}
   ${formField(p,'Printed Name:','receiptPrintedName')}
   ${formField(p,'Official Receipt No. & Date:','officialReceipt')}
   ${formField(p,'Other Documents:','otherReceiptDocuments')}
   ${formField(p,'Signature Date:','receiptSignDate','date')}
   ${formField(p,'JEV Date:','jevDate','date')}
 </div>`;
}
const DV_RATIO = 1.45; // template height / width, used to keep the voucher on one page
const dvLogo = new Image(); dvLogo.src = '/images/adssu-logo.png'; // preload so the logo prints on the first try
const DV_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
function dvDateParts(v){ return /^(\d{4})-(\d{2})-(\d{2})$/.exec(v||''); }
function dvLongDate(v){ const m=dvDateParts(v); return m?`${DV_MONTHS[+m[2]-1]} ${m[3]} ${m[1]}`:(v||''); }
function dvShortDate(v){ const m=dvDateParts(v); return m?`${+m[2]}/${+m[3]}/${m[1]}`:(v||''); }
function fmtMoney(v){ const n=Number(v); return Number.isFinite(n)?n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'0.00'; }
function dvMoneyC(v){ const m=dvMoney(v); return m?fmtMoney(m):''; }
function dvMoney(v){ return v===''||v==null||!Number.isFinite(Number(v))?'':Number(v).toFixed(2); }
function pesosInWords(value) {
  const n=Number(value);
  if(!Number.isFinite(n)||n<=0)return '';
  const cents=Math.round(n*100), pesos=Math.floor(cents/100), c=cents%100;
  const ones=['','ONE','TWO','THREE','FOUR','FIVE','SIX','SEVEN','EIGHT','NINE','TEN','ELEVEN','TWELVE','THIRTEEN','FOURTEEN','FIFTEEN','SIXTEEN','SEVENTEEN','EIGHTEEN','NINETEEN'];
  const tens=['','','TWENTY','THIRTY','FORTY','FIFTY','SIXTY','SEVENTY','EIGHTY','NINETY'];
  const below1000=x=>{
    const out=[];
    if(x>=100){out.push(ones[Math.floor(x/100)]+' HUNDRED');x%=100;}
    if(x>=20)out.push(tens[Math.floor(x/10)]+(x%10?'-'+ones[x%10]:''));
    else if(x>0)out.push(ones[x]);
    return out.join(' ');
  };
  const scales=['','THOUSAND','MILLION','BILLION','TRILLION'];
  const words=[];let x=pesos,i=0;
  if(x===0)words.push('ZERO');
  while(x>0&&i<scales.length){
    const chunk=x%1000;
    if(chunk)words.unshift(below1000(chunk)+(scales[i]?' '+scales[i]:''));
    x=Math.floor(x/1000);i++;
  }
  return `${words.join(' ')} PESO${pesos===1?'':'S'} AND ${String(c).padStart(2,'0')}/100`;
}
// Printed / PDF version of the Disbursement Voucher (ADSSU Appendix 32). Built from the form's values at print time.
function dvPrintSheet(p) {
  const f=p.fields||{};
  const val=k=>escapeHtml(f[k]??p[k]??'');
  const box=on=>`<i class="dvx-cb">${on?'&#10003;':''}</i>`;
  const modes=['MDS Check','Commercial Check','ADA','Others'];
  const used=r=>r&&(r.particulars||r.mfoPap||r.amount);
  const items=(p.items||[]).filter(used);
  const entries=(p.tables?.accountingEntries||[]).filter(r=>r&&(r.accountTitle||r.uacsCode||r.debit||r.credit));
  while(entries.length<3)entries.push({});
  const words=f.paymentAmountWords||pesosInWords(p.amountDue);
  const sign=(prefix,rows)=>rows.map(([label,suffix,fmt])=>`<div class="dvx-sign-row"><span>${label}</span><span>:</span><span class="dvx-val">${fmt?escapeHtml(dvShortDate(f[prefix+suffix])):val(prefix+suffix)}</span></div>`).join('');
  return `<div class="dvx">
  <div class="dvx-banner">
    <img src="/images/adssu-logo.png" alt="">
    <div class="dvx-school"><span>AGUSAN DEL SUR STATE UNIVERSITY</span><i></i></div>
    <em class="dvx-appendix">Appendix 32</em>
  </div>
  <div class="dvx-titlebar">
    <h2>DISBURSEMENT VOUCHER</h2>
    <div class="dvx-meta">
      <div><b>Fund Cluster :</b><span class="dvx-val">${escapeHtml(p.fundCluster||f.fundCluster||'')}</span></div>
      <div><b>DV No.:</b><span class="dvx-val">${val('documentNo')}</span></div>
      <div><b>Date :</b><span class="dvx-val">${escapeHtml(dvLongDate(f.documentDate))}</span></div>
    </div>
  </div>
  <div class="dvx-mode"><b>Mode of Payment</b>
    <div class="dvx-modes">${modes.map(m=>`<span class="dvx-opt">${box(p.paymentMode===m)}${m}${m==='Others'?' (Please specify)':''}</span>`).join('')}</div>
  </div>
  <div class="dvx-payee">
    <div class="dvx-lbl g-pl">Payee:</div><div class="g-pv"><span class="dvx-val">${val('payee')}</span></div>
    <div class="g-tin"><span>TIN/Employee No.</span><span class="dvx-val">${val('tinEmployeeNo')}</span></div>
    <div class="g-ors"><span>ORS/BUR No.</span><span class="dvx-val">${val('orsBursNo')}</span></div>
    <div class="dvx-lbl g-al">Office Address:</div><div class="g-av"><span class="dvx-val">${val('address')}</span></div>
    <div class="g-rc"><b>Responsibility Center</b></div>
    <div class="g-fsc"><span>Fund Source Code</span><span class="dvx-val">${val('fundSourceCode')}</span></div>
    <div class="g-org"><span>Organizational Code</span><span class="dvx-val">${val('organizationalCode')}</span></div>
  </div>
  <table class="dvx-items">
    <colgroup><col class="c-part"><col class="c-mfo"><col class="c-amt"></colgroup>
    <thead><tr><th>PARTICULARS</th><th>MFO/PAP</th><th>AMOUNT</th></tr></thead>
    <tbody>
      ${(items.length?items:[{}]).map(r=>`<tr><td class="t-part">${escapeHtml(r.particulars||'')}</td><td class="t-mfo">${escapeHtml(r.mfoPap||'')}</td><td class="t-amt">${escapeHtml(dvMoneyC(r.amount))}</td></tr>`).join('')}
      <tr class="dvx-pad"><td></td><td></td><td></td></tr>
    </tbody>
    <tfoot><tr><td></td><td></td><td class="dvx-total"><span>${escapeHtml(dvMoneyC(p.amountDue)||'0.00')}</span></td></tr></tfoot>
  </table>
  <div class="dvx-sect"><span class="dvx-letter">A.</span><span>Certified: Expenses/Cash Advance necessary, lawful and incurred under my direct supervision.</span></div>
  <div class="dvx-certifier"><b>${val('supervisorName')}</b><span>${val('supervisorDesignation')}</span></div>
  <div class="dvx-sect"><span class="dvx-letter">B.</span><b>Accounting Entry:</b></div>
  <table class="dvx-acct">
    <thead><tr><th>Account Title</th><th>UACS Code</th><th>Debit</th><th>Credit</th></tr></thead>
    <tbody>${entries.map(r=>`<tr><td class="a-title">${escapeHtml(r.accountTitle||'')}</td><td>${escapeHtml(r.uacsCode||'')}</td><td class="a-num">${escapeHtml(dvMoneyC(r.debit))}</td><td class="a-num">${escapeHtml(dvMoneyC(r.credit))}</td></tr>`).join('')}</tbody>
    <tfoot><tr><th colspan="2">Total</th><th class="a-num">${escapeHtml(dvMoneyC(entries.reduce((s,r)=>s+Number(r.debit||0),0))||'0.00')}</th><th class="a-num">${escapeHtml(dvMoneyC(entries.reduce((s,r)=>s+Number(r.credit||0),0))||'0.00')}</th></tr></tfoot>
  </table>
  <div class="dvx-cd">
    <div class="dvx-cd-col">
      <div class="dvx-sect dvx-sect-in"><span class="dvx-letter">C.</span><b>Certified</b></div>
      <div class="dvx-checks">
        <span class="dvx-opt">${box(f.cashAvailable)}Cash Available</span>
        <span class="dvx-opt">${box(f.subjectToDebit)}Subject to Authority to Debit Account (when Applicable)</span>
        <span class="dvx-opt">${box(f.supportingDocumentsComplete)}Supporting documents complete and amount claimed proper</span>
      </div>
      <div class="dvx-signs">${sign('accounting',[['Signature','Signature'],['Printed Name','PrintedName'],['Position','Position'],['Date','Date',1]])}</div>
    </div>
    <div class="dvx-cd-col">
      <div class="dvx-sect dvx-sect-in"><span class="dvx-letter">D.</span><b>Approved for Payment</b></div>
      <div class="dvx-checks"><span class="dvx-val">${escapeHtml(words)}</span></div>
      <div class="dvx-signs">${sign('payment',[['Signature','Signature'],['Printed Name','PrintedName'],['Position','Position'],['Date','Date',1]])}</div>
    </div>
  </div>
  <div class="dvx-receipt">
    <div class="dvx-sect dvx-sect-in dvx-r-head"><span class="dvx-letter">E.</span><b>Receipt of Payment</b></div>
    <div class="dvx-r-grid">
      <div><span>Check/ADA No. :</span><span class="dvx-val">${val('checkAdaNo')}</span></div>
      <div><span>Date</span><span class="dvx-val">${escapeHtml(dvShortDate(f.receiptDate))}</span></div>
      <div><span>Bank Name/Acct No.</span><span class="dvx-val">${val('bankAccount')}</span></div>
      <div><span>JEV Number :</span><span class="dvx-val dvx-center">${val('jevNo')}</span></div>
      <div><span>Signature</span><span class="dvx-val">${val('receiptSignature')}</span></div>
      <div><span>Date</span><span class="dvx-val">${escapeHtml(dvShortDate(f.receiptSignDate))}</span></div>
      <div><span>Printed Name</span><span class="dvx-val">${val('receiptPrintedName')}</span></div>
      <div><span>Date :</span><span class="dvx-val">${escapeHtml(dvShortDate(f.jevDate))}</span></div>
      <div class="r-i"><span>Official Receipt No. Date/Other Documents :</span><span class="dvx-val">${[f.officialReceipt,f.otherReceiptDocuments].filter(Boolean).map(escapeHtml).join(' / ')}</span></div>
    </div>
  </div>
</div>`;
}
// Printed / PDF version of the Journal Entry Voucher (Appendix 36). Built from the form's values at print time.
function jevPrintSheet(p) {
  const f=p.fields||{};
  const val=k=>escapeHtml(f[k]??'');
  const used=r=>r&&(r.responsibilityCenter||r.accountExplanation||r.uacsObjectCode||r.debit||r.credit);
  const rows=(p.tables?.entries||[]).filter(used);
  while(rows.length<8)rows.push({});
  const money=v=>{const m=dvMoney(v);return m?Number(m).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'';};
  const sum=k=>rows.reduce((t,r)=>t+Number(r[k]||0),0);
  const body=rows.map(r=>`<tr><td class="j-c">${escapeHtml(r.responsibilityCenter||'')}</td><td class="j-l">${escapeHtml(r.accountExplanation||'')}</td><td class="j-c">${escapeHtml(r.uacsObjectCode||'')}</td><td class="j-g"></td><td class="j-n">${escapeHtml(money(r.debit))}</td><td class="j-n">${escapeHtml(money(r.credit))}</td></tr>`).join('');
  return `<div class="jevx">
  <em class="jevx-appendix">Appendix 36</em>
  <div class="jevx-top">
    <div class="jevx-title"><h2>JOURNAL ENTRY VOUCHER</h2>
      <div class="jevx-meta"><div><b>Entity</b><i>:</i><span class="jevx-val">${val('entityName')}</span></div>
      <div><b>Fund Cluster</b><i>:</i><span class="jevx-val">${escapeHtml(p.fundCluster||f.fundCluster||'')}</span></div></div></div>
    <div class="jevx-nums"><div class="jevx-no"><b>JEV No. :</b><span class="jevx-val">${val('documentNo')}</span></div>
      <div class="jevx-date"><b>Date :</b><span class="jevx-val">${escapeHtml(dvShortDate(f.documentDate))}</span></div></div>
  </div>
  <table class="jevx-table">
    <colgroup><col class="c1"><col class="c2"><col class="c3"><col class="c4"><col class="c5"><col class="c6"></colgroup>
    <thead>
      <tr><th rowspan="3" class="h-rc">Responsibility<br>Center</th><th colspan="5" class="h-ae">ACCOUNTING ENTRIES</th></tr>
      <tr><th rowspan="2">Accounts and Explanation</th><th rowspan="2">UACS Object<br>Code</th><th colspan="3">Amount</th></tr>
      <tr><th class="j-g"></th><th>Debit</th><th>Credit</th></tr>
    </thead>
    <tbody>${body}
      <tr class="jevx-expl"><td></td><td class="j-l j-note" colspan="2">${escapeHtml(f.explanation||'')}</td><td class="j-g"></td><td></td><td></td></tr>
    </tbody>
    <tfoot><tr><td></td><td></td><td class="j-total">Total</td><td class="j-g"></td><td class="j-n j-b">${escapeHtml(money(sum('debit'))||'0.00')}</td><td class="j-n j-b">${escapeHtml(money(sum('credit'))||'0.00')}</td></tr></tfoot>
  </table>
  <div class="jevx-sign">
    <div><b>Prepared by:</b><div class="jevx-person"><u>${val('preparedName')}</u><i>${val('preparedDesignation')}</i></div></div>
    <div><b>Certified Correct:</b><div class="jevx-person"><u>${val('certifiedName')}</u><i>${val('certifiedDesignation')}</i></div></div>
  </div>
</div>`;
}
// Printed / PDF version of the Subsidiary Ledger (Appendix 6). Built from the form's values at print time.
function slPrintSheet(p) {
  const f=p.fields||{};
  const val=k=>escapeHtml(p[k]??f[k]??'');
  const money=v=>{const m=dvMoney(v);return m?Number(m).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'';};
  const used=r=>r&&(r.date||r.particulars||r.ref||r.debit||r.credit);
  const src=p.rows||[];
  const rows=src.map(r=>used(r)?r:null);
  let last=rows.length;while(last>0&&!rows[last-1])last--;
  const shown=rows.slice(0,last);
  while(shown.length<28)shown.push(null);
  const body=shown.map(r=>r?`<tr><td class="s-c">${escapeHtml(dvShortDate(r.date))}</td><td class="s-l">${escapeHtml(r.particulars||'')}</td><td class="s-c">${escapeHtml(r.ref||'')}</td><td class="s-n">${escapeHtml(money(r.debit))}</td><td class="s-n">${escapeHtml(money(r.credit))}</td><td class="s-n">${escapeHtml(money(r.balance))}</td></tr>`:'<tr><td></td><td></td><td></td><td></td><td></td><td></td></tr>').join('');
  const hasRows=shown.some(Boolean);
  return `<div class="slx">
  <em class="slx-appendix">Appendix 6</em>
  <h2 class="slx-title">SUBSIDIARY LEDGER</h2>
  <div class="slx-rule"></div>
  <div class="slx-ident">
    <div><b>Entity Name :</b><span class="slx-val">${escapeHtml(f.entityName||'')}</span></div>
    <div><b>Fund Cluster :</b><span class="slx-val">${escapeHtml(p.fundCluster||f.fundCluster||'')}</span></div>
  </div>
  <div class="slx-box">
    <div class="slx-contact">
      <div><span>Account of:</span><span class="slx-val">${val('accountOf')}</span></div>
      <div><span>Office/Address:</span><span class="slx-val">${val('officeAddress')}</span></div>
      <div><span>Contact Person:</span><span class="slx-val">${val('contactPerson')}</span></div>
      <div><span>Contact Number/Email Address:</span><span class="slx-val">${val('contactDetails')}</span></div>
    </div>
    <div class="slx-code">
      <b>Account Code</b>
      <div class="slx-code-rows"><div><span>GL :</span><span class="slx-val">${val('glCode')}</span></div><div><span>SL :</span><span class="slx-val">${val('slCode')}</span></div></div>
    </div>
  </div>
  <table class="slx-table">
    <colgroup><col class="c1"><col class="c2"><col class="c3"><col class="c4"><col class="c5"><col class="c6"></colgroup>
    <thead>
      <tr><th rowspan="2">Date</th><th rowspan="2">Particulars</th><th rowspan="2">Ref.</th><th colspan="3" class="h-amt">Amount</th></tr>
      <tr><th>Debit</th><th>Credit</th><th>Balance</th></tr>
    </thead>
    <tbody>${body}</tbody>
    <tfoot><tr><td colspan="3" class="s-tot">Totals</td><td class="s-n">${hasRows?escapeHtml(money(p.totalDebit)||'0.00'):''}</td><td class="s-n">${hasRows?escapeHtml(money(p.totalCredit)||'0.00'):''}</td><td class="s-n">${hasRows?escapeHtml(money(p.endingBalance)||'0.00'):''}</td></tr></tfoot>
  </table>
</div>`;
}
let dvSheetEl = null;
function removeDvSheet() {
  dvSheetEl?.remove(); dvSheetEl = null;
  document.querySelectorAll('.dv-print-hidden').forEach(el=>el.classList.remove('dv-print-hidden'));
}
window.addEventListener('beforeprint', () => {
  removeDvSheet();
  const editor=document.querySelector('#editorView');
  const area=document.querySelector('#formMount > .form-paper');
  if(!area||!editor||editor.classList.contains('hidden'))return;
  if(!['disbursement-voucher','journal-entry-voucher','subsidiary-ledger'].includes(currentForm))return;
  dvSheetEl=document.createElement('div');
  dvSheetEl.className='dvx-sheet';
  dvSheetEl.innerHTML=currentForm==='journal-entry-voucher'?jevPrintSheet(collectPayload()):currentForm==='subsidiary-ledger'?slPrintSheet(collectPayload()):dvPrintSheet(collectPayload());
  area.classList.add('dv-print-hidden');
  area.after(dvSheetEl);
});
window.addEventListener('afterprint', removeDvSheet);
function formField(p,label,key,type='text',doc=null) {
 const fields=p.fields||{};
 const value=fields[key]??(key==='fundCluster'?p.fundCluster:undefined)??(key==='documentNo'?doc?.document_no:undefined)??(key==='documentDate'?doc?.document_date:undefined)??'';
 return field(label,key,value,type);
}
function formTextarea(p,label,key,doc=null) {
 const value=p.fields?.[key]??'';
 return `<label class="paper-textarea">${label}<textarea data-key="${key}">${escapeHtml(value)}</textarea></label>`;
}
function formCheckbox(p,label,key) {
 return `<label class="paper-checkbox"><input type="checkbox" data-key="${key}" ${p.fields?.[key]?'checked':''}> ${label}</label>`;
}
function templateRows(p,key,count,columns) {
 const saved=p.tables?.[key];
 if(Array.isArray(saved)&&saved.length)return saved;
 return Array.from({length:count},()=>Object.fromEntries(columns.map(column=>[column.key,''])));
}
function renderEditableTable(key,rows,columns,headers,options={}) {
 const body=rows.map((row,index)=>`<tr>${columns.map(column=>{
  const value=row[column.key]??'';
  const type=column.type||'text';
  const readOnly=column.computed?'readonly':'';
  const cellClass=column.computed?' class="balance-cell"':'';
  return `<td${cellClass}><input type="${type}" data-row="${index}" data-col="${column.key}" value="${escapeHtml(value)}" ${readOnly}></td>`;
 }).join('')}<td class="remove-col no-print"><button class="remove-row" data-remove data-table-key="${key}" data-index="${index}" aria-label="Remove row">×</button></td></tr>`).join('');
 const totalAttribute=options.totalColumn?` data-total-col="${options.totalColumn}"`:'';
 const balanceAttribute=options.calculateBalance?' data-calculate-balance="true"':'';
 const footer=options.footer||'';
 return `<table class="paper-table ${options.className||''}" data-table-key="${key}"${totalAttribute}${balanceAttribute}>
  <thead>${headers}</thead><tbody>${body}</tbody>${footer}
 </table><button class="add-row no-print" data-add-table="${key}">+ ${options.addLabel||'Add row'}</button>`;
}
function renderAdditionalForm(type,p,doc) {
 const f=(label,key,inputType='text')=>formField(p,label,key,inputType,doc);
 const entity=f('Entity Name:','entityName');
 const fund=f('Fund Cluster:','fundCluster');
 const documentNumber=f('No.:','documentNo');
 const documentDate=f('Date:','documentDate','date');
 const rowTable=(key,count,columns,headers,options={})=>renderEditableTable(
  key,templateRows(p,key,count,columns),columns,headers,options
 );
 switch(type) {
  case 'purchase-order': {
   const columns=[
    {key:'stockProperty',label:'Stock/Property'}, {key:'unit',label:'Unit'},
    {key:'description',label:'Description'}, {key:'quantity',label:'Quantity',type:'number'},
    {key:'unitCost',label:'Unit Cost',type:'number'}, {key:'amount',label:'Amount',type:'number'}
   ];
   return `<div class="po-entity">${entity}</div>
    <div class="po-parties"><div>
      ${f('Supplier:','supplier')}${f('Address:','supplierAddress')}${f('TIN:','supplierTin')}
     </div><div>
      ${f('P.O. No.:','documentNo')}${documentDate}${f('Mode of Procurement:','modeOfProcurement')}
     </div></div>
    <p class="paper-instruction"><strong>Gentlemen:</strong> Please furnish this Office the following articles subject to the terms and conditions contained herein:</p>
    <div class="po-parties"><div>${f('Place of Delivery:','placeOfDelivery')}${f('Date of Delivery:','deliveryDate','date')}</div>
      <div>${f('Delivery Term:','deliveryTerm')}${f('Payment Term:','paymentTerm')}</div></div>
    ${rowTable('items',16,columns,`<tr>${columns.map(column=>`<th>${column.label}</th>`).join('')}<th class="remove-col no-print"></th></tr>`,{
      className:'po-table',totalColumn:'amount',
      footer:'<tfoot><tr><th colspan="5">Total Amount</th><th data-total-cell>0.00</th><th class="remove-col no-print"></th></tr></tfoot>',
      addLabel:'Add item'
    })}
    <div class="paper-amount-words">${formTextarea(p,'Total Amount in Words:','amountInWords')}</div>
    <p class="paper-note">In case of failure to make the full delivery within the time specified above, a penalty of one-tenth (1/10) of one percent for every day of delay shall be imposed on the undelivered item/s.</p>
    <div class="po-signatures"><div><strong>Conforme:</strong><div class="signature-line">${f('Supplier Name:','supplierPrintedName')}${f('Date:','supplierSignatureDate','date')}</div></div>
     <div><strong>Very truly yours,</strong><div class="signature-line">${f('Authorized Official:','authorizedOfficial')}${f('Designation:','authorizedDesignation')}</div></div></div>
    <div class="po-funds"><div>${fund}${f('Funds Available:','fundsAvailable')}<div class="signature-line">${f('Chief Accountant / Head:','fundsApprover')}</div></div>
     <div>${f('ORS/BURS No.:','orsBursNo')}${f('Date of ORS/BURS:','orsBursDate','date')}${f('Amount:','orsBursAmount','number')}</div></div>`;
  }
  case 'purchase-request': {
   const columns=[
    {key:'stockPropertyNo',label:'Stock/Property No.'}, {key:'unit',label:'Unit'},
    {key:'itemDescription',label:'Item Description'}, {key:'quantity',label:'Quantity',type:'number'},
    {key:'unitCost',label:'Unit Cost',type:'number'}, {key:'totalCost',label:'Total Cost',type:'number'}
   ];
   return `<div class="pr-top">${entity}${fund}</div>
    <div class="pr-meta">${f('Office/Section:','officeSection')}${f('P.R. No.:','documentNo')}${f('Responsibility Center Code:','responsibilityCenterCode')}${documentDate}</div>
    ${rowTable('items',22,columns,`<tr>${columns.map(column=>`<th>${column.label}</th>`).join('')}<th class="remove-col no-print"></th></tr>`,{
      className:'pr-table',totalColumn:'totalCost',
      footer:'<tfoot><tr><th colspan="5">Total Cost</th><th data-total-cell>0.00</th><th class="remove-col no-print"></th></tr></tfoot>',
      addLabel:'Add item'
    })}
    ${formTextarea(p,'Purpose:','purpose')}
    <div class="pr-approval"><div><strong>Requested by:</strong>${f('Signature:','requestedSignature')}${f('Printed Name:','requestedName')}${f('Designation:','requestedDesignation')}</div>
     <div><strong>Approved by:</strong>${f('Signature:','approvedSignature')}${f('Printed Name:','approvedName')}${f('Designation:','approvedDesignation')}</div></div>`;
  }
  case 'supplies-ledger-card': {
   const columns=[
    {key:'date',label:'Date',type:'date'}, {key:'reference',label:'Reference'},
    {key:'receiptQty',label:'Qty',type:'number'}, {key:'receiptUnitCost',label:'Unit Cost',type:'number'}, {key:'receiptTotalCost',label:'Total Cost',type:'number'},
    {key:'issueQty',label:'Qty',type:'number'}, {key:'issueUnitCost',label:'Unit Cost',type:'number'}, {key:'issueTotalCost',label:'Total Cost',type:'number'},
    {key:'balanceQty',label:'Qty',type:'number'}, {key:'balanceUnitCost',label:'Unit Cost',type:'number'}, {key:'balanceTotalCost',label:'Total Cost',type:'number'},
    {key:'daysToConsume',label:'No. of Days to Consume',type:'number'}
   ];
   return `<div class="card-head-fields">${entity}${fund}</div>
    <div class="card-meta-fields">${f('Item:','item')}${f('Item Code:','itemCode')}${f('Description:','description')}${f('Re-order Point:','reorderPoint','number')}${f('Unit of Measurement:','unitOfMeasurement')}</div>
    ${rowTable('transactions',30,columns,`<tr><th rowspan="2">Date</th><th rowspan="2">Reference</th><th colspan="3">Receipt</th><th colspan="3">Issue</th><th colspan="3">Balance</th><th rowspan="2">No. of Days to Consume</th><th class="remove-col no-print" rowspan="2"></th></tr>
      <tr><th>Qty.</th><th>Unit Cost</th><th>Total Cost</th><th>Qty.</th><th>Unit Cost</th><th>Total Cost</th><th>Qty.</th><th>Unit Cost</th><th>Total Cost</th></tr>`,{className:'wide-paper-table',addLabel:'Add transaction'})}`;
  }
  case 'stock-card': {
   const columns=[
    {key:'date',label:'Date',type:'date'}, {key:'reference',label:'Reference'},
    {key:'receiptQty',label:'Qty.',type:'number'}, {key:'issueQty',label:'Qty.',type:'number'},
    {key:'issueOffice',label:'Office'}, {key:'balanceQty',label:'Qty.',type:'number',computed:true},
    {key:'daysToConsume',label:'No. of Days to Consume',type:'number'}
   ];
   return `<div class="card-head-fields">${entity}${fund}</div>
    <div class="card-meta-fields">${f('Item:','item')}${f('Stock No.:','stockNo')}${f('Description:','description')}${f('Re-order Point:','reorderPoint','number')}${f('Unit of Measurement:','unitOfMeasurement')}</div>
    ${rowTable('transactions',30,columns,`<tr><th rowspan="2">Date</th><th rowspan="2">Reference</th><th>Receipt</th><th colspan="2">Issue</th><th>Balance</th><th rowspan="2">No. of Days to Consume</th><th class="remove-col no-print" rowspan="2"></th></tr>
      <tr><th>Qty.</th><th>Qty.</th><th>Office</th><th>Qty.</th></tr>`,{className:'stock-table',calculateBalance:true,addLabel:'Add transaction'})}`;
  }
  case 'liquidation-report': {
   const columns=[{key:'particulars',label:'Particulars'},{key:'amount',label:'Amount',type:'number'}];
   return `<div class="lr-header">
    <div><h3>LIQUIDATION REPORT</h3>${f('Period Covered:','periodCovered')}</div>
    <div>${f('Serial No.:','documentNo')}${documentDate}</div>
   </div><div class="pr-top">${entity}${fund}</div>${f('Responsibility Center Code:','responsibilityCenterCode')}
    ${rowTable('particulars',22,columns,`<tr>${columns.map(column=>`<th>${column.label}</th>`).join('')}<th class="remove-col no-print"></th></tr>`,{
      className:'liquidation-table',totalColumn:'amount',
      footer:'<tfoot><tr><th>Total Amount Spent</th><th data-total-cell>0.00</th><th class="remove-col no-print"></th></tr></tfoot>',
      addLabel:'Add particular'
    })}
    <div class="liquidation-summary">${f('Amount of Cash Advance per DV No.:','cashAdvanceDvNo')}${f('Dtd.:','cashAdvanceDate','date')}
     ${f('Amount Refunded per OR No.:','refundOrNo')}${f('Dtd.:','refundDate','date')}
     ${f('Amount to be Reimbursed:','amountToReimburse','number')}</div>
    <div class="lr-certifications"><section><strong>A. Certified:</strong>${formTextarea(p,'Correctness of the above data:','certificationA')}${f('Claimant Signature:','claimantSignature')}${f('Printed Name:','claimantName')}${f('Date:','claimantDate','date')}</section>
     <section><strong>B. Certified:</strong>${formTextarea(p,'Purpose of travel / cash advance duly accomplished:','certificationB')}${f('Immediate Supervisor Signature:','supervisorSignature')}${f('Printed Name:','supervisorName')}${f('Date:','supervisorDate','date')}</section>
     <section><strong>C. Certified:</strong>${formTextarea(p,'Supporting documents complete and proper:','certificationC')}${f('Accounting Head Signature:','accountingSignature')}${f('Printed Name:','accountingName')}${f('Date:','accountingDate','date')}${f('JEV No.:','jevNo')}</section></div>`;
  }
  case 'general-ledger': {
   const columns=[
    {key:'date',label:'Date',type:'date'},{key:'particulars',label:'Particulars'},{key:'reference',label:'Ref.'},
    {key:'debit',label:'Debit',type:'number'},{key:'credit',label:'Credit',type:'number'},
    {key:'balance',label:'Balance',type:'number',computed:true}
   ];
   return `<div class="pr-top">${entity}${fund}</div><div class="card-meta-fields">${f('Account Title:','accountTitle')}${f('UACS Object Code:','uacsObjectCode')}</div>
    ${rowTable('transactions',40,columns,`<tr><th rowspan="2">Date</th><th rowspan="2">Particulars</th><th rowspan="2">Ref.</th><th colspan="3">Amount</th><th class="remove-col no-print" rowspan="2"></th></tr><tr><th>Debit</th><th>Credit</th><th>Balance</th></tr>`,{
      className:'ledger-table',calculateBalance:true,
      footer:'<tfoot><tr><th colspan="3">Totals</th><th data-total-cell="debit">0.00</th><th data-total-cell="credit">0.00</th><th data-total-cell="balance">0.00</th><th class="remove-col no-print"></th></tr></tfoot>',
      addLabel:'Add transaction'
    })}`;
  }
  case 'journal-entry-voucher': {
   const columns=[
    {key:'responsibilityCenter',label:'Responsibility Center'},{key:'accountExplanation',label:'Accounts and Explanation'},
    {key:'uacsObjectCode',label:'UACS Object Code'},{key:'debit',label:'Debit',type:'number'},
    {key:'credit',label:'Credit',type:'number'}
   ];
   return `<div class="jev-heading">${entity}${f('JEV No.:','documentNo')}${fund}${documentDate}</div>
    <div class="paper-section">ACCOUNTING ENTRIES</div>
    ${rowTable('entries',10,columns,`<tr>${columns.map(column=>`<th>${column.label}</th>`).join('')}<th class="remove-col no-print"></th></tr>`,{
      className:'jev-table',
      footer:'<tfoot><tr><th colspan="3">TOTAL</th><th data-total-cell="debit">0.00</th><th data-total-cell="credit">0.00</th><th class="remove-col no-print"></th></tr></tfoot>',
      addLabel:'Add accounting entry'
    })}
    ${formTextarea(p,'Explanation / Reference (e.g. To record liquidation of ... Reference: JEV#...):','explanation')}
    <div class="jev-approval"><section><strong>Prepared by:</strong>${f('Printed Name:','preparedName')}${f('Designation:','preparedDesignation')}</section>
     <section><strong>Certified Correct:</strong>${f('Printed Name:','certifiedName')}${f('Designation:','certifiedDesignation')}</section></div>`;
  }
  default:
   return '';
 }
}
function collectPayload() {
 const get = key => document.querySelector(`[data-key="${key}"]`)?.value || '';
 const payload = { fundCluster:get('fundCluster') };
 const fields={};
 document.querySelectorAll('#printArea [data-key]').forEach(input=>{
  fields[input.dataset.key]=input.type==='checkbox'?input.checked:input.value;
 });
 const readRows=table=>[...table.tBodies[0].rows].map(tr=>Object.fromEntries(
  [...tr.querySelectorAll('[data-col]')].map(input=>[input.dataset.col,input.value])
 ));
 if (currentForm === 'subsidiary-ledger') {
   Object.assign(payload,{accountOf:get('accountOf'),officeAddress:get('officeAddress'),contactPerson:get('contactPerson'),contactDetails:get('contactDetails'),glCode:get('glCode'),slCode:get('slCode')});
   const rows = readRows($('#entriesTable'));
   let balance=0, debit=0, credit=0;
   payload.rows=rows.map(r=>{debit+=Number(r.debit||0);credit+=Number(r.credit||0);balance+=Number(r.debit||0)-Number(r.credit||0);return {...r,balance:balance.toFixed(2)}});
   payload.totalDebit=debit.toFixed(2);payload.totalCredit=credit.toFixed(2);payload.endingBalance=balance.toFixed(2);
   payload.fields=fields;
 } else if (currentForm === 'disbursement-voucher') {
   Object.assign(payload,{payee:get('payee'),tinEmployeeNo:get('tinEmployeeNo'),orsBursNo:get('orsBursNo'),address:get('address'),paymentMode:document.querySelector('input[name="paymentMode"]:checked')?.value || '',supervisorName:fields.supervisorName||'',checkAdaNo:get('checkAdaNo'),receiptDate:get('receiptDate'),bankAccount:get('bankAccount'),jevNo:get('jevNo'),fields});
   payload.items=readRows($('#entriesTable'));
   payload.tables={accountingEntries:readRows(document.querySelector('[data-table-key="accountingEntries"]'))};
   payload.amountDue=payload.items.reduce((s,r)=>s+Number(r.amount||0),0).toFixed(2);
 } else {
   payload.fields=fields;
   payload.tables={};
   document.querySelectorAll('#printArea table[data-table-key]').forEach(table=>{
    payload.tables[table.dataset.tableKey]=readRows(table);
   });
 }
 return payload;
}
function updateTableTotals(table) {
 const totals={};
 const rows=[...table.tBodies[0].rows];
 rows.forEach(tr=>{
  tr.querySelectorAll('[data-col]').forEach(input=>{
   const key=input.dataset.col;
   totals[key]=(totals[key]||0)+Number(input.value||0);
  });
 });
 if(table.dataset.calculateBalance==='true'){
  let balance=0;
  rows.forEach(tr=>{
   const debit=Number(tr.querySelector('[data-col="debit"]')?.value||tr.querySelector('[data-col="receiptQty"]')?.value||0);
   const credit=Number(tr.querySelector('[data-col="credit"]')?.value||tr.querySelector('[data-col="issueQty"]')?.value||0);
   balance+=debit-credit;
   const input=tr.querySelector('.balance-cell input');
   const cell=tr.querySelector('.balance-cell');
   if(input)input.value=balance.toFixed(2);
   else if(cell)cell.textContent=fmtMoney(balance);
  });
  totals.balance=balance;
 }
 table.querySelectorAll('[data-total-cell]').forEach(cell=>{
  const key=cell.dataset.totalCell||table.dataset.totalCol;
  cell.textContent=fmtMoney(totals[key]||0);
 });
}
function updateTotals() {
 const p=collectPayload();
 if(currentForm==='subsidiary-ledger') {
   document.querySelectorAll('#entriesTable tbody tr').forEach((tr,i)=>tr.querySelector('.balance-cell').textContent=fmtMoney(p.rows[i].balance));
   $('#debitTotal').textContent=fmtMoney(p.totalDebit);$('#creditTotal').textContent=fmtMoney(p.totalCredit);$('#endingBalance').textContent=fmtMoney(p.endingBalance);
 } else if(currentForm==='disbursement-voucher') {
  $('#amountDue').textContent=fmtMoney(p.amountDue);
  updateTableTotals(document.querySelector('[data-table-key="accountingEntries"]'));
 } else {
  document.querySelectorAll('#printArea table[data-table-key]').forEach(updateTableTotals);
 }
}
function bindRows() {
 const rerender=payload=>{
  const currentDoc={
   id:editingId,payload,
   entity_name:document.querySelector('[data-key="entityName"]')?.value||'',
   document_no:document.querySelector('[data-key="documentNo"]')?.value||'',
   document_date:document.querySelector('[data-key="documentDate"]')?.value||''
  };
  renderForm(currentForm,currentDoc);bindRows();
 };
 document.querySelectorAll('[data-add-table]').forEach(button=>button.onclick=()=>{
  const p=collectPayload(),key=button.dataset.addTable;
  if(currentForm==='subsidiary-ledger')p.rows.push({});
  else if(currentForm==='disbursement-voucher'&&key==='items')p.items.push({});
  else (p.tables[key]||(p.tables[key]=[])).push({});
  rerender(p);
 });
 document.querySelectorAll('[data-remove]').forEach(button=>button.onclick=()=>{
  const p=collectPayload(),key=button.dataset.tableKey,index=Number(button.dataset.index);
  let rows;
  if(currentForm==='subsidiary-ledger')rows=p.rows;
  else if(currentForm==='disbursement-voucher'&&key==='items')rows=p.items;
  else rows=p.tables[key];
  rows.splice(index,1);
  if(!rows.length)rows.push({});
  rerender(p);
 });
 document.querySelectorAll('#printArea table[data-table-key]').forEach(table=>table.addEventListener('input',updateTotals));
 updateTotals();
}
async function saveDocument() {
 const entityName=document.querySelector('[data-key="entityName"]')?.value.trim();
 if(!entityName){toast('Please enter the Entity Name.');return;}
 const payload=collectPayload();
 const docNo=document.querySelector('[data-key="documentNo"]')?.value || '';
 const date=document.querySelector('[data-key="documentDate"]')?.value || '';
 const body={formType:currentForm,entityName,documentNo:docNo,documentDate:date||null,payload,status:'Draft'};
 try{
   const response=await fetch(editingId?`${API}/${editingId}`:API,{method:editingId?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   const result=await response.json();if(!response.ok)throw new Error(result.message||'Unable to save document.');
   toast(result.message);showView('documents');loadDocuments();
 }catch(e){toast(e.message);}
}
async function loadDocuments() {
 const q=$('#searchDocs')?.value||'', formType=$('#filterType')?.value||'', status=$('#statusFilter')?.value||'';
 try{
  const response=await fetch(`${API}?q=${encodeURIComponent(q)}&formType=${encodeURIComponent(formType)}&status=${encodeURIComponent(status)}`);
  const rows=await response.json();
  if(!response.ok)throw new Error(rows.message||'Unable to load documents.');
  const html=rows.length?rows.map(d=>{
   const next=[d.status,...(statusTransitions[d.status]||[])];
   const statusOptions=next.map(value=>`<option value="${escapeHtml(value)}" ${value===d.status?'selected':''}>${escapeHtml(value)}</option>`).join('');
   const editButton=d.status==='Draft'?`<button class="secondary" data-edit="${d.id}">Edit</button>`:'';
   return `<div class="doc-row"><div class="doc-details"><strong>${escapeHtml(d.entity_name||'Untitled')}</strong><small>${escapeHtml(labels[d.form_type]||d.form_type)} · ${escapeHtml(d.document_no||'No document number')} · ${escapeHtml(d.document_date||'No date')}</small><span class="document-status" data-status="${escapeHtml(d.status)}">${escapeHtml(d.status)}</span></div><div class="doc-actions">${editButton}<button class="secondary" data-print="${d.id}">Print</button><button class="secondary" data-history="${d.id}" data-entity="${escapeHtml(d.entity_name||'Untitled')}">History</button><select data-status-select="${d.id}" data-current-status="${escapeHtml(d.status)}" aria-label="Change status for ${escapeHtml(d.entity_name||'document')}">${statusOptions}</select></div></div>`;
  }).join(''):'<div class="empty">No matching documents found.</div>';
  $('#allDocuments').innerHTML=html;
  document.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>editDocument(b.dataset.edit));
  document.querySelectorAll('[data-print]').forEach(b=>b.onclick=()=>editDocument(b.dataset.print,true));
  document.querySelectorAll('[data-history]').forEach(b=>b.onclick=()=>showHistory(b.dataset.history,b.dataset.entity));
  document.querySelectorAll('[data-status-select]').forEach(select=>{
   select.onchange=()=>updateDocumentStatus(select.dataset.statusSelect,select.value,select);
  });
 }catch(e){$('#allDocuments').innerHTML=`<div class="empty">${escapeHtml(e.message||'Could not load documents. Check the server and database.')}</div>`;}
}
async function editDocument(id,printOnly=false) {
 try{
  const response=await fetch(`${API}/${id}`);
  const d=await response.json();
  if(!response.ok)throw new Error(d.message||'Unable to open document.');
  renderForm(d.form_type,d);showView('editor');bindRows();
  if(printOnly){$('#saveBtn').classList.add('hidden');setTimeout(()=>window.print(),250);}
  else $('#saveBtn').classList.remove('hidden');
 }
 catch(e){toast(e.message||'Unable to open document.');}
}
async function updateDocumentStatus(id,status,control) {
 if(status==='Archived'&&!confirm('Archive this document? It will be retained and can be restored later.')){
  control.value=control.dataset.currentStatus;
  return;
 }
 control.disabled=true;
 try{
  const response=await fetch(`${API}/${id}/status`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({status})});
  const result=await response.json();
  if(!response.ok)throw new Error(result.message||'Unable to update document status.');
  toast(result.message);
  await Promise.all([loadDocuments(),loadDashboard()]);
 }catch(error){toast(error.message);loadDocuments();}
 finally{control.disabled=false;}
}
async function showHistory(id,entityName) {
 const dialog=$('#historyDialog');
 $('#historyDocumentLabel').textContent=entityName;
 $('#historyEntries').innerHTML='<p>Loading history…</p>';
 dialog.showModal();
 try{
  const response=await fetch(`${API}/${id}/activity`);
  const rows=await response.json();
  if(!response.ok)throw new Error(rows.message||'Unable to load document history.');
  $('#historyEntries').innerHTML=rows.length?rows.map(entry=>`<article class="history-entry"><strong>${escapeHtml(entry.action)}</strong><time>${escapeHtml(formatDateTime(entry.created_at))}</time><p>${escapeHtml(entry.details||'')}</p><small>${escapeHtml(entry.actor||'Local workspace')}</small></article>`).join(''):'<p>No history recorded.</p>';
 }catch(error){$('#historyEntries').innerHTML=`<p class="report-error">${escapeHtml(error.message)}</p>`;}
}
function csvCell(value) {
 const text=String(value??'');
 const safeText=/^[\t\r ]*[=+\-@]/.test(text)?`'${text}`:text;
 return `"${safeText.replace(/"/g,'""')}"`;
}
function exportReportCsv() {
 if(!reportData.length){toast('Generate a report with matching documents before exporting.');return;}
 const columns=['report_date','form_type','document_no','entity_name','status','amount_due','ledger_debit'];
 const header=['Date','Form','Document Number','Entity','Status','Disbursement Amount','Ledger Debit'];
 const csv=[header,...reportData.map(row=>columns.map(key=>row[key]))]
  .map(row=>row.map(csvCell).join(',')).join('\r\n');
 const blob=new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'});
 const url=URL.createObjectURL(blob);
 const link=document.createElement('a');
 link.href=url;
 link.download=`financial-forms-report-${$('#reportFrom').value||'all'}-to-${$('#reportTo').value||'all'}.csv`;
 document.body.appendChild(link);
 link.click();
 link.remove();
 URL.revokeObjectURL(url);
}
async function loadReport() {
 const params=new URLSearchParams({
  from:$('#reportFrom').value,
  to:$('#reportTo').value,
  formType:$('#reportType').value,
  status:$('#reportStatus').value
 });
 $('#reportMessage').textContent='Loading report…';
 $('#reportMessage').classList.remove('report-error');
 $('#exportReport').disabled=true;
 try{
  const response=await fetch(`${API}/reports?${params}`);
  const result=await response.json();
  if(!response.ok)throw new Error(result.message||'Unable to generate report.');
  reportData=result.rows;
  $('#reportCount').textContent=String(result.summary.document_count);
  $('#reportDisbursementTotal').textContent=formatPeso(result.summary.disbursement_total);
  $('#reportLedgerTotal').textContent=formatPeso(result.summary.ledger_debit_total);
  $('#reportRows').innerHTML=reportData.length?reportData.map(row=>`<tr>
   <td>${escapeHtml(row.report_date||'')}</td><td>${escapeHtml(labels[row.form_type]||row.form_type)}</td>
   <td>${escapeHtml(row.document_no||'—')}</td><td>${escapeHtml(row.entity_name||'Untitled')}</td>
   <td><span class="document-status" data-status="${escapeHtml(row.status)}">${escapeHtml(row.status)}</span></td>
   <td>${Number(row.amount_due)?formatPeso(row.amount_due):'—'}</td>
   <td>${Number(row.ledger_debit)?formatPeso(row.ledger_debit):'—'}</td>
  </tr>`).join(''):'<tr><td colspan="7">No documents match these filters.</td></tr>';
  $('#reportMessage').textContent=`${reportData.length} document${reportData.length===1?'':'s'} found.`;
  $('#exportReport').disabled=!reportData.length;
 }catch(error){
  reportData=[];
  $('#reportCount').textContent='0';
  $('#reportDisbursementTotal').textContent=formatPeso(0);
  $('#reportLedgerTotal').textContent=formatPeso(0);
  $('#reportRows').innerHTML='<tr><td colspan="7">Report could not be loaded.</td></tr>';
  $('#reportMessage').textContent=error.message;
  $('#reportMessage').classList.add('report-error');
 }
}
function formatPeso(value) {
 return new Intl.NumberFormat('en-PH',{style:'currency',currency:'PHP'}).format(Number(value||0));
}
function renderStatTrends(monthly) {
 const year=new Date().getFullYear();
 const monthCount=new Date().getMonth()+1;
 const monthMap=new Map(monthly.map(row=>[String(row.month).slice(0,7),row]));
 const monthRows=Array.from({length:monthCount},(_,index)=>{
  const key=`${year}-${String(index+1).padStart(2,'0')}`;
  return monthMap.get(key)||{};
 });
 const trends=[
  {name:'documents',field:'document_count',label:'Saved documents'},
  {name:'ledgers',field:'ledger_count',label:'Subsidiary ledgers'},
  {name:'vouchers',field:'voucher_count',label:'Disbursement vouchers'},
  {name:'disbursement',field:'voucher_amount_due',label:'Disbursement total',currency:true},
  {name:'ledger-debit',field:'ledger_debit_total',label:'Ledger debit total',currency:true}
 ];
 trends.forEach(trend=>{
  const values=monthRows.map(row=>{
   const value=Number(row[trend.field]||0);
   return Number.isFinite(value)?value:0;
  });
  const series=values.length===1?[values[0],values[0]]:values;
  const minimum=Math.min(...series);
  const maximum=Math.max(...series);
  const range=maximum-minimum;
  const left=8,right=272,top=9,bottom=62;
  const points=series.map((value,index)=>({
   x:left+index/(series.length-1)*(right-left),
   y:range?bottom-(value-minimum)/range*(bottom-top):maximum?((top+bottom)/2):bottom
  }));
  let linePath=`M ${points[0].x} ${points[0].y}`;
  for(let index=0;index<points.length-1;index++){
   const current=points[index],next=points[index+1],control=(next.x-current.x)/3;
   linePath+=` C ${current.x+control} ${current.y}, ${next.x-control} ${next.y}, ${next.x} ${next.y}`;
  }
  const areaPath=`${linePath} L ${points[points.length-1].x} ${bottom+4} L ${points[0].x} ${bottom+4} Z`;
  const svg=document.querySelector(`[data-trend="${trend.name}"] .stat-sparkline`);
  svg.querySelector('.stat-sparkline-area').setAttribute('d',areaPath);
  svg.querySelector('.stat-sparkline-line').setAttribute('d',linePath);
  const accessibleValues=values.map(value=>trend.currency?formatPeso(value):String(value)).join(', ');
  svg.setAttribute('aria-label',`${trend.label}, monthly values for ${year}: ${accessibleValues}`);
 });
}
function renderMonthlyChart(monthly,totalDocuments) {
 const chart=$('#monthlyChart');
 const year=new Date().getFullYear();
 $('#monthlyPeriod').textContent=String(year);
 if(!totalDocuments){
  chart.innerHTML='<div class="chart-empty">No saved documents yet. Save a form to start the trend.</div>';
  return;
 }
 const monthMap=new Map(monthly.map(row=>[String(row.month).slice(0,7),row]));
 const months=[];
 for(let month=0;month<12;month++){
  const date=new Date(year,month,1);
  const key=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}`;
  const row=monthMap.get(key)||{};
  months.push({
   label:date.toLocaleDateString('en',{month:'short'}),
   amount:Number(row.voucher_amount_due||0)
  });
 }
 const maxAmount=Math.max(0,...months.map(row=>row.amount));
 const maxValue=maxAmount?Math.ceil(maxAmount*1.15/1000)*1000:1000;
 const width=840, height=480, left=20, right=20, top=22, base=430;
 const plotWidth=width-left-right, plotHeight=base-top;
 const step=plotWidth/(months.length-1);
 const grid=Array.from({length:5},(_,i)=>{
  const y=top+i*(plotHeight/4);
  return `<line class="chart-gridline" x1="${left}" y1="${y}" x2="${width-right}" y2="${y}"></line>`;
 }).join('');
 const points=months.map((row,index)=>({
  x:left+index*step,
  y:base-row.amount/maxValue*plotHeight,
  amount:row.amount,
  row
 }));
 const monthLabels=points.map(point=>`<text class="chart-month-label" x="${point.x}" y="${height-10}" text-anchor="middle">${point.row.label}</text>`).join('');
 let linePath=`M ${points[0].x} ${points[0].y}`;
 for(let i=0;i<points.length-1;i++){
  const current=points[i], next=points[i+1], control=(next.x-current.x)/3;
  linePath+=` C ${current.x+control} ${current.y}, ${next.x-control} ${next.y}, ${next.x} ${next.y}`;
 }
 const areaPath=`${linePath} L ${points[points.length-1].x} ${base} L ${points[0].x} ${base} Z`;
 const markers=points.map((point,index)=>`<circle class="chart-point" cx="${point.x}" cy="${point.y}" r="3.5"></circle>
  <circle class="chart-hit-target" cx="${point.x}" cy="${point.y}" r="14" tabindex="0" data-index="${index}" aria-label="${point.row.label}: voucher amount due ${formatPeso(point.amount)}"></circle>`).join('');
 chart.innerHTML=`<svg viewBox="0 0 ${width} ${height}" role="group" aria-label="Monthly disbursement voucher amount due for ${year}">
  <defs>
   <linearGradient id="monthlyAreaGradient" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#168fff" stop-opacity="0.2"></stop>
    <stop offset="100%" stop-color="#168fff" stop-opacity="0.015"></stop>
   </linearGradient>
   <filter id="chartTooltipShadow" x="-25%" y="-25%" width="150%" height="160%">
    <feDropShadow dx="0" dy="7" stdDeviation="8" flood-color="#27364b" flood-opacity="0.18"></feDropShadow>
   </filter>
  </defs>
  ${grid}${monthLabels}
  <path class="chart-area-fill" d="${areaPath}"></path>
  <path class="chart-trend-line" d="${linePath}"></path>
  ${markers}
  <g class="chart-active-indicator" aria-hidden="true">
   <line class="chart-hover-guide" x1="0" y1="${top}" x2="0" y2="${base}"></line>
   <circle class="chart-hover-point" cx="0" cy="0" r="7"></circle>
   <g class="chart-tooltip">
    <rect class="chart-tooltip-card" width="320" height="104" rx="16" filter="url(#chartTooltipShadow)"></rect>
    <text class="chart-tooltip-month" x="20" y="34"></text>
    <circle cx="22" cy="73" r="8" fill="#168fff"></circle>
    <text class="chart-tooltip-label" x="46" y="80">Amount due</text>
    <text class="chart-tooltip-value" x="300" y="80"></text>
   </g>
  </g>
 </svg>`;
 const activeIndicator=chart.querySelector('.chart-active-indicator');
 const guide=chart.querySelector('.chart-hover-guide');
 const activePoint=chart.querySelector('.chart-hover-point');
 const tooltip=chart.querySelector('.chart-tooltip');
 const tooltipMonth=chart.querySelector('.chart-tooltip-month');
 const tooltipValue=chart.querySelector('.chart-tooltip-value');
 const hitTargets=chart.querySelectorAll('.chart-hit-target');
 const showTooltip=index=>{
  const point=points[index];
  const tooltipWidth=320, tooltipHeight=104;
  const tooltipX=Math.max(8,Math.min(width-tooltipWidth-8,point.x+(point.x>width-tooltipWidth-24?-tooltipWidth-16:16)));
  const tooltipY=Math.max(top+8,Math.min(base-tooltipHeight-8,point.y-tooltipHeight/2));
  guide.setAttribute('x1',String(point.x));
  guide.setAttribute('x2',String(point.x));
  activePoint.setAttribute('cx',String(point.x));
  activePoint.setAttribute('cy',String(point.y));
  tooltip.setAttribute('transform',`translate(${tooltipX} ${tooltipY})`);
  tooltipMonth.textContent=point.row.label;
  tooltipValue.textContent=formatPeso(point.amount);
  activeIndicator.classList.add('is-visible');
 };
 const hideTooltip=()=>activeIndicator.classList.remove('is-visible');
 hitTargets.forEach(target=>{
  const index=Number(target.dataset.index);
  target.addEventListener('pointerenter',()=>showTooltip(index));
  target.addEventListener('pointerleave',hideTooltip);
  target.addEventListener('focus',()=>showTooltip(index));
  target.addEventListener('blur',hideTooltip);
 });
}
function renderAnalytics(data) {
 const summary=data.summary||{};
 const total=Number(summary.total_documents||0);
 const ledger=Number(summary.ledger_count||0);
 const voucher=Number(summary.voucher_count||0);
 const other=Number(summary.other_form_count||0);
 const ledgerShare=total?Math.round(ledger/total*100):0;
 const voucherShare=total?Math.round(voucher/total*100):0;
 const otherShare=total?Math.round(other/total*100):0;
 $('#totalDocs').textContent=String(total);
 $('#ledgerCount').textContent=String(ledger);
 $('#voucherCount').textContent=String(voucher);
 $('#ledgerShare').textContent=`${ledgerShare}%`;
 $('#voucherShare').textContent=`${voucherShare}%`;
 $('#disbursementTotal').textContent=formatPeso(summary.disbursement_total);
 $('#ledgerDebitTotal').textContent=formatPeso(summary.ledger_debit_total);
 $('#averageVoucher').textContent=formatPeso(voucher?Number(summary.disbursement_total||0)/voucher:0);
 $('#averageLedgerDebit').textContent=formatPeso(ledger?Number(summary.ledger_debit_total||0)/ledger:0);
 $('#mixTotal').textContent=String(total);
 $('#mixLedger').textContent=String(ledger);
 $('#mixVoucher').textContent=String(voucher);
 $('#mixLedgerShare').textContent=`${ledgerShare}%`;
 $('#mixVoucherShare').textContent=`${voucherShare}%`;
 $('#mixOther').textContent=String(other);
 $('#mixOtherShare').textContent=`${otherShare}%`;
 $('#draftCount').textContent=String(Number(summary.draft_count||0));
 $('#forReviewCount').textContent=String(Number(summary.for_review_count||0));
 $('#approvedCount').textContent=String(Number(summary.approved_count||0));
 $('#completedCount').textContent=String(Number(summary.completed_count||0));
 $('#archivedCount').textContent=String(Number(summary.archived_count||0));
 const mix=$('#documentMixChart');
 const ledgerEnd=total?ledger/total*360:0;
 const voucherEnd=total?(ledger+voucher)/total*360:0;
 mix.style.background=total
  ? `conic-gradient(#2879ed 0deg ${ledgerEnd}deg, #45c6a1 ${ledgerEnd}deg ${voucherEnd}deg, #e4a34c ${voucherEnd}deg 360deg)`
  : 'var(--line)';
 mix.setAttribute('aria-label',`Document mix: ${ledger} subsidiary ledgers, ${voucher} disbursement vouchers, and ${other} other forms`);
 renderStatTrends(data.monthly||[]);
 renderMonthlyChart(data.monthly||[],total);
}
async function loadDashboard() {
 try{
  const rowsResponse=await fetch(API);
  if(!rowsResponse.ok)throw new Error('Unable to load saved documents.');
  const rows=await rowsResponse.json();
  $('#recentList').innerHTML=rows.slice(0,4).map(d=>`<div class="doc-row"><div><strong>${escapeHtml(d.entity_name||'Untitled')}</strong><small>${escapeHtml(labels[d.form_type]||d.form_type)} · ${escapeHtml(d.document_no||'No number')}</small><span class="document-status" data-status="${escapeHtml(d.status)}">${escapeHtml(d.status)}</span></div><small>${escapeHtml(formatDateTime(d.updated_at))}</small></div>`).join('')||'<div class="empty">No documents saved yet.</div>';
 }catch(e){$('#recentList').innerHTML='<div class="empty">Unable to connect to the database.</div>';}
 try{
  const response=await fetch(`${API}/analytics`);
  if(!response.ok)throw new Error('Unable to load analytics.');
  renderAnalytics(await response.json());
 }catch(e){
  $('#monthlyChart').innerHTML='<div class="chart-empty">Analytics are unavailable. Check the server and database.</div>';
 }
 try{
  const h=await (await fetch('/api/health')).json();
  const connected=Boolean(h.ok);
  $('#dbStatus').textContent=connected?'Connected':'Offline';
  document.querySelector('[data-trend="database"]').dataset.connection=connected?'connected':'offline';
 }catch(e){
  $('#dbStatus').textContent='Offline';
  document.querySelector('[data-trend="database"]').dataset.connection='offline';
 }
}
document.addEventListener('click',animateButtonClick,true);
document.addEventListener('click',e=>{
 const form=e.target.closest('[data-form]')?.dataset.form;
 const view=e.target.closest('[data-view]')?.dataset.view;
 const route=form||view;
 if(!route)return;
 if(e.target.closest('a[href]'))e.preventDefault();
 if(location.hash===`#${route}`)routeFromHash();
 else location.hash=route;
});
window.addEventListener('hashchange',routeFromHash);
// Sign out: ends the session on the server (the cookie is removed), then returns to the login page.
async function logout() {
 if(!$('#editorView').classList.contains('hidden')&&!confirm('Sign out? Any unsaved changes in this form will be lost.'))return;
 const button=$('#logoutBtn');
 button.disabled=true;
 try{
  await fetch('/api/logout',{method:'POST',cache:'no-store'});
 }catch(e){
  toast('Could not sign out. Check your connection and try again.');
  button.disabled=false;
  return;
 }
 document.body.innerHTML='<div style="font:16px system-ui,sans-serif;padding:48px;text-align:center;color:#5b6475">Signing out…</div>'; // nothing stays on screen
 location.replace('/login');
}
$('#logoutBtn').onclick=logout;
// Show who is signed in.
fetch('/api/me',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(me=>{
 if(me)$('#userTag').textContent=me.fullName||me.username;
}).catch(()=>{});
$('#saveBtn').onclick=saveDocument;
$('#searchDocs').addEventListener('input',loadDocuments);
$('#filterType').addEventListener('change',loadDocuments);
$('#statusFilter').addEventListener('change',loadDocuments);
$('#runReport').onclick=loadReport;
$('#exportReport').onclick=exportReportCsv;
$('#closeHistory').onclick=()=>$('#historyDialog').close();
routeFromHash();
