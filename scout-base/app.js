import { connect, request, signOut, invite, reviewRequests, decideRequest, listUsers, sendSetupEmail, removeScouter } from './firebase-client.js?v=20261207-remove';
const $ = selector => document.querySelector(selector);
const main = $('#main');
const dialog = $('#dialog');
const content = $('#dialog-content');
const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const links = { home: 'Overview', gear: 'Inventory', reservations: 'Reservations', loans: 'Loans', repairs: 'Repairs', reports: 'Reports', access: 'Access & requests' };
let model;
let filter = { query: '', status: '' };
let scanned = false;
let toastTimer;
const item = id => model.state.items.find(gear => gear.id === id);
const openLoans = () => model.state.loans.filter(loan => loan.quantity > loan.returned);
const openRepairs = () => model.state.repairs.filter(repair => !repair.closed);
const pending = () => model.state.reservations.filter(event => !event.cancelled && event.end >= model.day).sort((a,b) => a.start.localeCompare(b.start));
const stock = gear => ({
  out: openLoans().filter(loan => loan.itemId === gear.id).reduce((sum, loan) => sum + loan.quantity - loan.returned, 0),
  repair: openRepairs().filter(repair => repair.itemId === gear.id).reduce((sum, repair) => sum + repair.quantity, 0)
});
const ready = gear => gear.quantity - stock(gear).out - stock(gear).repair;
const date = value => value ? new Date(value.length === 10 ? value + 'T12:00:00-05:00' : value).toLocaleDateString('en-CA', { month:'short', day:'numeric', year:'numeric', timeZone:'America/Toronto' }) : '';
const money = value => new Intl.NumberFormat('en-CA',{ style:'currency', currency:'CAD' }).format(value || 0);
const title = (heading, sub, actions = '') => '<header class="page-head"><div><h1>' + safe(heading) + '</h1><p>' + safe(sub) + '</p></div><div class="actions">' + actions + '</div></header>';
const button = (label, action, id = '', style = '') => '<button type="button" class="' + style + '" data-action="' + action + '" data-id="' + safe(id) + '">' + safe(label) + '</button>';
const pill = (label, style = '') => '<span class="pill ' + style + '">' + safe(label) + '</span>';
const empty = (label, action = '') => '<div class="empty"><p>' + safe(label) + '</p>' + action + '</div>';
const row = (primary, secondary, trailing = '') => '<div class="row"><div><p><strong>' + safe(primary) + '</strong></p><p class="meta">' + safe(secondary) + '</p></div>' + trailing + '</div>';
const option = (value, label, selected) => '<option value="' + safe(value) + '"' + (String(value) === String(selected) ? ' selected' : '') + '>' + safe(label) + '</option>';
const sectionOptions = selected => model.sections.map(value => option(value, value, selected)).join('');
const input = (label, name, value = '', attrs = '') => '<label>' + label + '<input name="' + name + '" value="' + safe(value) + '" ' + attrs + '></label>';
const area = (label, name, value = '') => '<label>' + label + '<textarea name="' + name + '" maxlength="500">' + safe(value) + '</textarea></label>';
const select = (label, name, options) => '<label>' + label + '<select name="' + name + '">' + options + '</select></label>';
const actionRow = (primary, action, id) => '<div class="actions">' + button(primary, action, id, 'primary') + '</div>';
const asset = gear => gear.name + ' · ' + gear.code;
const gearOptions = () => option('', 'Choose equipment') + model.state.items.filter(gear => !gear.archived)
  .sort((a,b) => a.name.localeCompare(b.name)).map(gear => option(gear.id, asset(gear))).join('');
const checklist = gear => gear.checklist ? '<details open><summary>Equipment checklist</summary><pre>' + safe(gear.checklist) + '</pre></details><label class="check"><input type="checkbox" name="verified" required>Checklist reviewed</label>' : '';
const range = event => event.start === event.end ? date(event.start) : date(event.start) + ' – ' + date(event.end);

async function getState() {
  const response = await request('/api/state');
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  model = result;
}
function toast(message) {
  $('#toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').textContent = ''; }, 3000);
}
function uploadButton() {
  return model.user.admin ? button('Upload spreadsheet','import','','upload') : '';
}
function overview() {
  const active = model.state.items.filter(gear => !gear.archived);
  const upcoming = pending();
  const loans = openLoans().slice().sort((a,b) => a.due.localeCompare(b.due));
  const stats = [['gear',active.length,'Equipment records'],['reservations',upcoming.length,'Active reservations'],['loans',loans.length,'Open loans'],['repairs',openRepairs().length,'Open repairs']];
  return '<section class="hero group-hero"><div class="container hero-inner"><div class="hero-copy"><p class="kicker">1st Sault Ste. Marie</p><h1>Scout Base</h1><p>Find equipment, book it for camp, and track what comes back.</p><div class="hero-actions">' +
    button('Find equipment', 'find', '', 'primary') + button('Reserve gear', 'reserve') + uploadButton() + '</div></div></div></section><section class="container group-content group-overview"><div class="stats">' +
    stats.map(([page,count,label]) => '<a href="#' + page + '" class="stat"><strong>' + count + '</strong>' + label + '</a>').join('') +
    '</div><div class="grid-two"><section class="panel"><h2>Upcoming reservations</h2>' +
    (upcoming.slice(0, 5).map(event => row(event.name, event.section + ' · ' + range(event), button('View', 'event', event.id))).join('') || empty('No upcoming reservations.')) +
    '</section><section class="panel"><h2>Due back</h2>' +
    (loans.slice(0, 5).map(loan => row(item(loan.itemId).name, loan.borrower + ' · ' + date(loan.due), loan.due < model.day ? pill('Overdue','bad') : button('Return', 'return', loan.id))).join('') || empty('No equipment is checked out.')) +
    '</section></div></section>';
}
function inventoryCards() {
  const query = filter.query.toLowerCase().trim();
  const records = model.state.items.filter(gear => {
    if (filter.status === 'archived') { if (!gear.archived) return false; }
    else if (gear.archived) return false;
    if (filter.status === 'out' && !stock(gear).out) return false;
    if (filter.status === 'repair' && !stock(gear).repair) return false;
    if (filter.status === 'ready' && !ready(gear)) return false;
    return [gear.name, gear.code, gear.category, gear.location].some(value => value.toLowerCase().includes(query));
  }).sort((a,b) => a.name.localeCompare(b.name));
  return records.map(gear => {
    const counts = stock(gear);
    return '<article class="card"><div class="heading-line"><h2>' + safe(gear.name) + '</h2>' +
      (gear.archived ? pill('Archived') : pill(ready(gear) + ' ready', ready(gear) ? 'ok' : 'warn')) +
      '</div><p class="meta">' + safe([gear.code, gear.category, gear.location].filter(Boolean).join(' · ')) +
      '</p><p class="meta">' + gear.quantity + ' total · ' + counts.out + ' out · ' + counts.repair + ' in repair</p><div class="actions">' +
      button('Details', 'item', gear.id) + (!gear.archived && ready(gear) ? button('Check out', 'checkout', gear.id) : '') + '</div></article>';
  }).join('') || empty('No equipment matches this view.');
}
function inventory() {
  return title('Inventory', 'Find equipment by name, asset code, category, or storage location.',
    uploadButton() + button('Find by code', 'find') + (model.user.admin ? button('Add equipment', 'edit', '', 'primary') : '')) +
    '<div class="filters"><input id="search" aria-label="Search equipment" placeholder="Search equipment" value="' + safe(filter.query) + '"><select id="status" aria-label="Equipment status">' +
    [['','All active equipment'],['ready','Ready now'],['out','Checked out'],['repair','In repair'],['archived','Archived']].map(([value,label]) => option(value,label,filter.status)).join('') +
    '</select></div><div class="cards" id="inventory-cards">' + inventoryCards() + '</div>';
}
function reservationList() {
  const current = pending();
  const historical = model.state.reservations.filter(event => !current.includes(event)).slice().reverse();
  const eventRow = event => row(event.name, event.section + ' · ' + range(event) + (event.cancelled ? ' · Cancelled' : ''), button('View', 'event', event.id));
  return title('Reservations','Book shared equipment for upcoming outings.',button('New reservation','reserve','','primary')) +
    '<section class="panel"><h2>Active and upcoming</h2>' + (current.map(eventRow).join('') || empty('No upcoming reservations.')) +
    '</section><section class="panel"><h2>Past and cancelled</h2>' + (historical.map(eventRow).join('') || empty('No past reservations.')) + '</section>';
}
function loanList() {
  const loans = openLoans().slice().sort((a,b) => a.due.localeCompare(b.due));
  const done = model.state.loans.filter(loan => loan.quantity === loan.returned).slice().reverse();
  const loanRow = loan => row(item(loan.itemId).name, loan.borrower + ' · ' + loan.section + ' · ' + date(loan.due) + ' · ' +
    (loan.quantity - loan.returned || loan.quantity) + ' units', loan.quantity === loan.returned ? pill('Returned','ok') :
    '<div class="actions">' + (loan.due < model.day ? pill('Overdue','bad') : '') + button('Return', 'return', loan.id) + '</div>');
  return title('Loans','See who has equipment and record returns.',button('Check out gear','find','','primary')) +
    '<section class="panel"><h2>Checked out</h2>' + (loans.map(loanRow).join('') || empty('No open loans.')) +
    '</section><section class="panel"><h2>Completed loans</h2>' + (done.map(loanRow).join('') || empty('No completed loans.')) + '</section>';
}
function repairList() {
  const repairRow = repair => row(item(repair.itemId).name + ' ×' + repair.quantity, repair.issue + (repair.closed ? ' · ' + repair.resolution + ' · ' + money(repair.cost) : ' · ' + date(repair.opened)),
    repair.closed ? pill('Closed','ok') : button('Resolve', 'resolve', repair.id));
  return title('Repairs','Hold damaged equipment out of circulation and log repairs.',button('Report a repair','repair','','primary')) +
    '<section class="panel"><h2>Open repairs</h2>' + (openRepairs().map(repairRow).join('') || empty('No open repairs.')) +
    '</section><section class="panel"><h2>Repair history</h2>' + (model.state.repairs.filter(repair => repair.closed).slice().reverse().map(repairRow).join('') || empty('No completed repairs.')) + '</section>';
}
function reports() {
  return title('Reports','Export the equipment register and review recent activity.',button('Inventory CSV','export') + (model.user.admin ? uploadButton() + button('Download records','backup') : '')) +
    '<div class="grid-two"><section class="panel"><h2>Inventory costs</h2>' +
    row('Active equipment value', money(model.state.items.filter(gear => !gear.archived).reduce((sum, gear) => sum + gear.quantity * gear.cost, 0))) +
    row('Recorded repair costs', money(model.state.repairs.reduce((sum, repair) => sum + (repair.cost || 0), 0))) +
    '</section><section class="panel"><h2>Recent activity</h2>' + (model.state.history.slice(0,25).map(log => row(log.action + ' · ' + log.subject, log.actor + ' · ' + date(log.at))).join('') || empty('No activity yet.')) + '</section></div>';
}
function usersPage() {
  return title('Users', 'Manage access to Scout Base.', button('Add user','add-user','','primary') + button('Invite with Google','invite')) +
    '<section class="panel"><h2>Allowed accounts</h2><div id="allowed-users" role="status">Loading accounts…</div></section>';
}
async function loadUsers() {
  const target = $('#allowed-users');
  if (!target) return;
  try {
    const users = await listUsers();
    target.innerHTML = users.map(user => row(user.email, user.role === 'admin' ? 'Administrator' : 'Scouter',
      user.role === 'scouter' ? button('Remove access', 'remove-scouter', user.email, 'danger') : '')).join('') ||
      empty('No accounts on the access list.');
  } catch {
    target.textContent = 'The access list could not be loaded. Try reloading.';
  }
}
function accessPage() {
  return title('Access & requests', model.user.admin ? 'Invite Scouters and review equipment requests.' : 'Equipment changes are applied after an administrator reviews them.',
    model.user.admin ? button('Invite a Scouter','invite','','primary') : '') +
    '<section class="panel"><h2>Pending requests</h2><div id="pending-requests" role="status">Loading requests…</div></section>';
}
const requestLabels={reserve:'Reserve equipment',cancel:'Cancel reservation',checkout:'Check out equipment',return:'Return equipment',repair:'Report repair',resolve:'Resolve repair'};
async function loadRequests() {
  const target=$('#pending-requests');
  try {
    const requests=await reviewRequests();
    target.innerHTML=requests.map(entry=>row(requestLabels[entry.kind] || entry.kind,entry.name,model.user.admin ?
      button('Review','approve',entry.id)+button('Decline','decline',entry.id) : '')).join('') || empty('No pending requests.');
  } catch { target.textContent='Requests could not be loaded. Try reloading.'; }
}
async function reviewDialog(id,approve) {
  try {
    const entry=(await reviewRequests()).find(request=>request.id===id);
    if (!entry) { toast('This request has already been reviewed.'); return; }
    const details=JSON.parse(entry.payload);
    const lines=Object.entries(details).filter(([key,value])=>!key.endsWith('Id') && value!=='' && !Array.isArray(value))
      .map(([key,value])=>'<li>'+safe(key.replace(/([A-Z])/g,' $1')+' · '+value)+'</li>').join('');
    const gear=(details.lines || []).map(line=>'<li>'+safe((item(line.itemId)?.name || 'Equipment')+' × '+line.quantity)+'</li>').join('');
    const equipment=details.itemId ? '<p>'+safe(item(details.itemId)?.name || '')+'</p>' : '';
    form(approve ? 'Review equipment request' : 'Decline equipment request',
      '<p>'+safe(entry.name+' · '+requestLabels[entry.kind])+'</p>'+equipment+'<ul>'+lines+gear+'</ul>',approve?'Approve request':'Decline request',async(data,element)=>{
        const submit=element.querySelector('[type=submit]');
        submit.disabled=true;
        try { await decideRequest(id,approve); await getState(); dialog.close(); render(); toast(approve?'Request approved.':'Request declined.'); }
        finally { submit.disabled=false; }
      });
  } catch (error) { toast(error.message); }
}
function render() {
  const key = location.hash.slice(1);
  const navigation = model.user.admin ? { ...links, users:'Users' } : links;
  const page = Object.hasOwn(navigation, key) ? key : 'home';
  $('#account').innerHTML = '<span>' + safe(model.user.name) + '</span><button type="button" data-action="sign-out">Sign out</button>';
  $('#navigation').innerHTML = Object.entries(navigation).map(([value,label]) => '<a href="#' + value + '"' + (value === page ? ' aria-current="page"' : '') + '>' + label + '</a>').join('');
  const markup = { home:overview, gear:inventory, reservations:reservationList, loans:loanList, repairs:repairList, reports, access:accessPage, users:usersPage }[page]();
  main.innerHTML = page === 'home' ? markup : '<div class="container group-content">' + markup + '</div>';
  if (page === 'access') loadRequests();
  if (page === 'users') loadUsers();
  const code = new URLSearchParams(location.search).get('gear');
  if (code && !scanned) {
    scanned = true;
    const gear = model.state.items.find(record => record.code === code.toUpperCase());
    if (gear) showItem(gear);
    else toast('This equipment code wasn’t found.');
  }
}
async function save(kind, data, form) {
  const submit = form.querySelector('button[type=submit]');
  const error = form.querySelector('.error');
  submit.disabled = true;
  error.textContent = '';
  try {
    const response = await request('/api/action', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({ revision:model.revision, kind, data }) });
    const result = await response.json();
    if (response.status === 409) {
      await getState();
      render();
      dialog.close();
      toast(result.error);
      return;
    }
    if (!response.ok) throw new Error(result.error);
    if (result.queued) { dialog.close(); toast('Request sent for review.'); return; }
    model = result;
    dialog.close();
    render();
    toast('Saved.');
  } catch (failure) {
    error.textContent = failure.message || 'Could not save this change.';
  } finally { submit.disabled = false; }
}
function show(heading, markup) {
  content.innerHTML = '<header class="dialog-head"><h2 id="dialog-title">' + safe(heading) + '</h2>' + button('Close','close') + '</header>' + markup;
  if (!dialog.open) dialog.showModal();
}
function form(heading, fields, label, callback) {
  show(heading, '<form>' + fields + '<p class="error" role="alert"></p><div class="actions"><button class="primary" type="submit">' + safe(label) + '</button>' + button('Cancel','close') + '</div></form>');
  const element = content.querySelector('form');
  element.addEventListener('submit', async event => {
    event.preventDefault();
    const values = new FormData(element);
    try { await callback(Object.fromEntries(values), element, values); }
    catch (error) { element.querySelector('.error').textContent = error.message; }
  });
}
function showItem(gear) {
  const count = stock(gear);
  const loans = openLoans().filter(loan => loan.itemId === gear.id);
  const repairs = model.state.repairs.filter(repair => repair.itemId === gear.id);
  show(gear.name, '<div class="stack"><p class="meta">' + safe([gear.code, gear.category, gear.location].filter(Boolean).join(' · ')) + '</p>' +
    '<p>' + gear.quantity + ' total · ' + ready(gear) + ' ready · ' + count.out + ' out · ' + count.repair + ' in repair</p>' +
    (gear.notes ? '<p>' + safe(gear.notes) + '</p>' : '') +
    '<div class="actions">' + (!gear.archived && ready(gear) ? button('Check out', 'checkout', gear.id, 'primary') + button('Report repair', 'repair', gear.id) : '') +
    button('QR label', 'label', gear.id) + (model.user.admin ? button('Edit', 'edit', gear.id) + button(gear.archived ? 'Restore' : 'Archive','archive',gear.id) : '') + '</div>' +
    (loans.length ? '<section><h3>Open loans</h3>' + loans.map(loan => row(loan.borrower, date(loan.due) + ' · ' + (loan.quantity - loan.returned) + ' out', button('Return','return',loan.id))).join('') + '</section>' : '') +
    (repairs.length ? '<section><h3>Repair history</h3>' + repairs.slice().reverse().map(repair => row(repair.issue, repair.closed ? repair.resolution : 'Open · ' + date(repair.opened))).join('') + '</section>' : '') + '</div>');
}
function showEditor(gear) {
  form(gear ? 'Edit equipment' : 'Add equipment',
    input('Equipment name','name',gear?.name,'required maxlength="100"') +
    '<div class="fields">' + input('Category','category',gear?.category,'maxlength="50"') + input('Storage location','location',gear?.location,'maxlength="80"') +
    input('Quantity','quantity',gear?.quantity ?? 1,'type="number" min="1" max="10000" required') + input('Unit cost (CAD)','cost',gear?.cost,'type="number" min="0" step=".01"') + '</div>' +
    (gear ? '' : input('Asset code (optional)','code','','maxlength="32" placeholder="Generated if left blank"')) +
    area('Pickup and return checklist','checklist',gear?.checklist) + area('Notes','notes',gear?.notes), 'Save equipment',
    (data, element) => save('item', { ...data, id:gear?.id, code:gear?.code || data.code }, element));
}
function checkout(gear, event) {
  form('Check out ' + gear.name, input('Scouter taking the gear','borrower',model.user.name,'required maxlength="100"') +
    '<div class="fields">' + select('Section','section',sectionOptions(event?.section)) + input('Due back','due',event?.end || model.day,'type="date" min="' + model.day + '" required') + '</div>' +
    input('Quantity','quantity',1,'type="number" min="1" max="' + ready(gear) + '" required') + checklist(gear) + area('Notes','notes'), 'Record pickup',
    (data, element) => save('checkout',{ ...data, verified:data.verified === 'on', reservationId:event?.id, itemId:gear.id }, element));
}
function checkin(loan) {
  const gear = item(loan.itemId);
  const remaining = loan.quantity - loan.returned;
  form('Return ' + gear.name, '<p class="meta">Checked out to ' + safe(loan.borrower) + ' · ' + remaining + ' still out</p>' +
    '<div class="fields">' + input('Quantity returned','quantity',remaining,'type="number" min="1" max="' + remaining + '" required') +
    input('Quantity needing repair','repairQuantity',0,'type="number" min="0" max="' + remaining + '" required') + '</div>' +
    area('Damage or missing parts','issue') + checklist(gear) + area('Return notes','notes'), 'Record return',
    (data, element) => save('return',{ ...data, verified:data.verified === 'on', id:loan.id },element));
}
function reservation() {
  if (!model.state.items.some(gear => !gear.archived)) {
    show('Reserve gear','<p>Add equipment to the inventory before making a reservation.</p>' + (model.user.admin ? actionRow('Add equipment','edit') : ''));
    return;
  }
  form('New reservation', input('Event name','name','','required maxlength="100"') + select('Section','section',sectionOptions('Group')) +
    '<div class="fields">' + input('First day','start',model.day,'required type="date" min="' + model.day + '"') +
    input('Last day','end',model.day,'required type="date" min="' + model.day + '"') + '</div>' +
    '<div id="lines"></div>' + button('Add another item','line') + area('Notes','notes'), 'Save reservation',
    (data, element, values) => save('reserve',{ ...data, lines:values.getAll('item').map((itemId,index) => ({ itemId, quantity:values.getAll('count')[index] })) },element));
  addLine();
}
function addLine() {
  const container = $('#lines');
  const row = document.createElement('div');
  row.className = 'line-pick';
  row.innerHTML = '<label>Equipment<select name="item" required>' + gearOptions() + '</select></label>' +
    input('Qty','count',1,'required type="number" min="1"') + '<button type="button" data-action="remove-line" aria-label="Remove equipment row">×</button>';
  container.append(row);
}
function eventDetail(event) {
  const active = !event.cancelled && event.start <= model.day && event.end >= model.day;
  const lines = event.lines.map(line => {
    const issued = openLoans().filter(loan => loan.reservationId === event.id && loan.itemId === line.itemId)
      .reduce((sum, loan) => sum + loan.quantity - loan.returned, 0);
    return row(item(line.itemId).name, line.quantity + ' reserved · ' + issued + ' picked up',
      active && issued < line.quantity && ready(item(line.itemId)) > 0 ? button('Pick up','pickup',event.id + ':' + line.itemId) : '');
  }).join('');
  show(event.name,'<div class="stack"><p class="meta">' + safe(event.section + ' · ' + range(event) + ' · Booked by ' + event.by) +
    '</p>' + (event.notes ? '<p>' + safe(event.notes) + '</p>' : '') + '<div>' + lines + '</div><div class="actions">' +
    button('Print packing list','pack',event.id) + (!event.cancelled && event.end >= model.day ? button('Cancel reservation','cancel',event.id,'danger') : '') +
    '</div></div>');
}
function repairForm(gear) {
  form('Report a repair', (gear ? '<p>' + safe(asset(gear)) + '</p>' : '<label>Equipment<select name="itemId" required>' + gearOptions() + '</select></label>') +
    input('Quantity to hold','quantity',1,'type="number" min="1" required') + area('What needs fixing?','issue'),'Open repair',
    (data, element) => save('repair',{ ...data, itemId:gear?.id || data.itemId },element));
}
async function print(markup) {
  $('#print-area').innerHTML = markup;
  document.body.classList.add('printing');
  try {
    await Promise.all([...$('#print-area').querySelectorAll('img')].map(image => image.decode()));
    window.print();
  } catch { toast('The label could not load. Try printing again.'); }
  finally { document.body.classList.remove('printing'); }
}
function download(name, data, type) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([data], {type}));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 3000);
}
function csvCell(value) {
  let cell = String(value ?? '');
  if (/^[\t\r\n ]*[=+@-]/.test(cell) && typeof value !== 'number') cell = "'" + cell;
  return '"' + cell.replaceAll('"','""') + '"';
}
function exportCsv() {
  const columns = ['name','code','category','location','quantity','cost','checklist','notes','ready','out','under_repair','archived'];
  const lines = model.state.items.map(gear => [...columns.slice(0,8).map(key => gear[key]),ready(gear),stock(gear).out,stock(gear).repair,gear.archived]);
  download('scout-base-inventory.csv',[columns,...lines].map(line => line.map(csvCell).join(',')).join('\r\n'),'text/csv;charset=utf-8');
}
function parseCsv(text) {
  const rows = [];
  let cells = [], cell = '', quoted = false, afterQuote = false;
  text = text.replace(/^\uFEFF/,'').replaceAll('\r\n','\n');
  for (let i=0;i<text.length;i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i+1] === '"') { cell += '"'; i++; }
      else if (char === '"') { quoted = false; afterQuote = true; }
      else cell += char;
    } else if (char === ',' || char === '\n' || char === '\r') {
      cells.push(cell);
      cell = '';
      afterQuote = false;
      if (char !== ',') { rows.push(cells); cells = []; }
    } else if (char === '"' && !cell && !afterQuote) quoted = true;
    else if (char === '"' || afterQuote) throw new Error('A CSV field contains invalid quotes.');
    else cell += char;
  }
  if (quoted) throw new Error('The CSV contains an unclosed quoted field.');
  if (cell || cells.length) rows.push([...cells,cell]);
  return rows;
}
const headerNames = {
  name: ['name','item','item name','equipment','equipment name','gear','gear name'],
  quantity: ['quantity','qty','count','total quantity'],
  code: ['code','asset code','asset id'],
  location: ['location','storage location'],
  category: ['category','type'],
  cost: ['cost','unit cost','unit cost cad','unit price'],
  checklist: ['checklist'],
  notes: ['notes','description']
};
const cleanHeader = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
function inventoryRows(matrix) {
  const headerRow = matrix.findIndex(line => line?.some(cell => String(cell ?? '').trim()));
  const headings = (matrix[headerRow] || []).map(cleanHeader);
  const columns = {};
  for (const [key, aliases] of Object.entries(headerNames)) {
    const matches = headings.map((heading,index) => aliases.includes(heading) ? index : -1).filter(index => index >= 0);
    if (matches.length > 1) throw new Error('More than one column matches ' + key + '. Give it a single column and upload again.');
    if (matches.length) columns[key] = matches[0];
  }
  if (columns.name === undefined || columns.quantity === undefined) throw new Error('Choose a sheet with Equipment name and Quantity headings, or add those headings to your file.');
  const rows = [];
  for (let i = headerRow + 1; i < matrix.length; i++) {
    const cells = matrix[i] || [];
    if (!cells.some(cell => String(cell ?? '').trim())) continue;
    const record = Object.fromEntries(Object.entries(columns).map(([key,index]) => [key,String(cells[index] ?? '').trim()]));
    if (!record.name || !Number.isInteger(Number(record.quantity)) || Number(record.quantity) < 1 || Number(record.quantity) > 10000) {
      throw new Error('Row ' + (i + 1) + ' needs an equipment name and a whole quantity from 1 to 10,000.');
    }
    rows.push(record);
  }
  if (!rows.length || rows.length > 500) throw new Error('Choose a worksheet with 1–500 equipment rows.');
  return rows;
}
function showUpload() {
  let sheets = [];
  let rows = [];
  let selection = 0;
  form('Upload spreadsheet',
    '<label>Equipment spreadsheet<input name="file" type="file" accept=".xlsx,.csv" required></label>' +
    '<p class="meta">Choose an Excel (.xlsx) or CSV file. Include equipment name and quantity. You can also include asset code, category, location, unit cost, checklist, and notes.</p>' +
    '<label id="sheet-picker" hidden>Worksheet<select name="sheet"></select></label><div class="import-preview" aria-live="polite">Choose a file to preview the equipment.</div>',
    'Import equipment', async (data,element) => {
      if (!rows.length) throw new Error('Choose a valid spreadsheet first.');
      await save('import',{rows},element);
    });
  const element = content.querySelector('form');
  const fileInput = element.elements.file;
  const sheetInput = element.elements.sheet;
  const preview = element.querySelector('.import-preview');
  const error = element.querySelector('.error');
  const submit = element.querySelector('[type=submit]');
  submit.disabled = true;
  function review() {
    rows = [];
    error.textContent = '';
    submit.disabled = true;
    try {
      rows = inventoryRows(sheets[Number(sheetInput.value) || 0].data);
      preview.textContent = rows.length + ' equipment ' + (rows.length === 1 ? 'record' : 'records') + ' ready to import. ' +
        rows.slice(0,3).map(record => record.name + ' × ' + record.quantity).join(' · ');
      submit.disabled = false;
    } catch (problem) {
      preview.textContent = 'No equipment ready to import.';
      error.textContent = problem.message;
    }
  }
  sheetInput.addEventListener('change',review);
  fileInput.addEventListener('change',async () => {
    const thisSelection = ++selection;
    rows = [];
    sheets = [];
    error.textContent = '';
    submit.disabled = true;
    sheetInput.replaceChildren();
    element.querySelector('#sheet-picker').hidden = true;
    const file = fileInput.files[0];
    preview.textContent = file ? 'Reading spreadsheet…' : 'Choose a file to preview the equipment.';
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Choose a file smaller than 5 MB.');
      let parsed;
      if (/\.xlsx$/i.test(file.name)) parsed = await readXlsxFile(await file.arrayBuffer(),{worker:false});
      else if (/\.csv$/i.test(file.name)) parsed = [{sheet:'Inventory',data:parseCsv(await file.text())}];
      else throw new Error('Save your spreadsheet as .xlsx or .csv and try again.');
      if (thisSelection !== selection) return;
      if (!parsed.length) throw new Error('The workbook has no worksheets.');
      sheets = parsed;
      parsed.forEach((sheet,index) => sheetInput.add(new Option(sheet.sheet,String(index))));
      element.querySelector('#sheet-picker').hidden = parsed.length < 2;
      review();
    } catch (problem) {
      if (thisSelection !== selection) return;
      error.textContent = problem.message || 'Could not read this spreadsheet.';
      preview.textContent = 'Choose another file to try again.';
    }
  });
}

function showInvitation(email) {
  const link = new URL('./', location.href);
  const subject = 'Your Scout Base invitation';
  const body = 'You are invited to Scout Base for 1st Sault Ste. Marie. Open ' + link.href +
    ' and choose Continue with Google using ' + email + '.';
  const gmail = new URL('https://mail.google.com/mail/');
  gmail.search = new URLSearchParams({ view:'cm', fs:'1', to:email, su:subject, body });
  show('Send the invitation',
    '<p>Access added for <strong>' + safe(email) + '</strong>. Send the draft in Gmail or copy the message into your email app.</p>' +
    '<div class="stack"><label>Invitation text<textarea id="invitation-text" rows="7" readonly>' +
    safe('To: ' + email + '\nSubject: ' + subject + '\n\n' + body) + '</textarea></label>' +
    '<div class="actions"><a class="button primary" href="' + safe(gmail.href) +
    '" target="_blank" rel="noopener noreferrer">Open Gmail draft</a>' +
    button('Copy invitation','copy-invitation') + '</div><p id="invitation-status" role="status"></p></div>');
}

async function copyInvitation() {
  const field = $('#invitation-text');
  const status = $('#invitation-status');
  try {
    await navigator.clipboard.writeText(field.value);
    status.textContent = 'Invitation copied.';
  } catch {
    field.focus();
    field.select();
    status.textContent = 'Invitation selected. Use your device’s Copy command.';
  }
}

const actions = {
  'sign-out': signOut,
  'remove-scouter': email => form('Remove Scouter access',
    '<p>Remove <strong>' + safe(email) + '</strong> from Scout Base? You can invite them again later.</p>', 'Remove access',
    async (_data, element) => {
      const submit = element.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        await removeScouter(email);
        dialog.close();
        toast('Scouter access removed.');
        await loadUsers();
      } finally { submit.disabled = false; }
    }),
  'copy-invitation': copyInvitation,
  'add-user': () => form('Add user',
    '<p>The Scouter will get a setup link by email and choose their own password.</p>' +
    input('Email address','email','','required type="email" autocomplete="email"'), 'Send password setup email',
    async (data, element) => {
      const submit = element.querySelector('[type=submit]');
      submit.disabled = true;
      try {
        const email = await sendSetupEmail(data.email);
        show('Setup email sent','<p>Firebase sent a setup link to <strong>' + safe(email) + '</strong>.</p>');
        loadUsers();
      } finally { submit.disabled = false; }
    }),
  invite: () => form('Invite a Scouter', input('Google email address','email','','required type="email"'), 'Prepare invitation',
    async (data,element) => {
      element.querySelector('[type=submit]').disabled=true;
      try {
        const email=await invite(data.email);
        showInvitation(email);
        loadUsers();
      } finally { if (element.isConnected) element.querySelector('[type=submit]').disabled=false; }
    }),
  approve: id => reviewDialog(id,true),
  decline: id => reviewDialog(id,false),
  close: () => dialog.close(),
  item: id => showItem(item(id)),
  edit: id => showEditor(item(id)),
  checkout: id => checkout(item(id)),
  return: id => checkin(model.state.loans.find(loan => loan.id === id)),
  reserve: reservation,
  line: addLine,
  'remove-line': (id, target) => { if ($('#lines').children.length > 1) target.closest('.line-pick').remove(); },
  event: id => eventDetail(model.state.reservations.find(event => event.id === id)),
  pickup: key => {
    const [eventId,itemId] = key.split(':');
    checkout(item(itemId),model.state.reservations.find(event => event.id === eventId));
  },
  repair: id => repairForm(item(id)),
  resolve: id => form('Resolve repair', area('Work completed','resolution') + input('Repair cost (CAD)','cost',0,'type="number" min="0" step=".01"'), 'Close repair',
    (data, element) => save('resolve',{ ...data,id },element)),
  archive: id => {
    const gear = item(id);
    form(gear.archived ? 'Restore equipment' : 'Archive equipment','<p>' + safe(asset(gear)) + '</p>',gear.archived ? 'Restore' : 'Archive',
      (data, element) => save('archive',{itemId:id},element));
  },
  cancel: id => form('Cancel reservation','<p>This releases the equipment back to other sections.</p>','Cancel reservation',
    (data, element) => save('cancel',{id},element)),
  label: async id => {
    const image = await labelImage(id);
    if (!image) return;
    const gear = item(id);
    show('QR label','<div class="stack"><img class="qr" src="' + image + '" alt="QR code for ' + safe(gear.code) +
      '"><p>' + safe(asset(gear)) + '</p><p class="meta">Scan with your phone camera. Sign in with your invited account to open the equipment record.</p>' +
      actionRow('Print label','print-label',id) + '</div>');
  },
  'print-label': async id => {
    const image = await labelImage(id);
    if (image) await print('<div class="print-label"><strong>1st Sault Scouts</strong><img src="' + image + '" alt=""><strong>' +
    safe(item(id).code) + '</strong><p>' + safe(item(id).name) + '</p></div>');
  },
  pack: id => {
    const event = model.state.reservations.find(record => record.id === id);
    const lines = event.lines.slice().sort((a,b) => item(a.itemId).location.localeCompare(item(b.itemId).location));
    print('<h1>' + safe(event.name) + '</h1><p>' + safe(event.section + ' · ' + range(event)) + '</p><p>' + safe(event.notes) +
      '</p><h2>Packing list</h2><ul class="print-lines">' + lines.map(line => '<li>□ ' + safe(line.quantity + ' × ' + asset(item(line.itemId)) +
      ' · ' + (item(line.itemId).location || 'No location set')) + '</li>').join('') + '</ul>');
  },
  find: () => form('Find equipment','<p class="meta">Scan the label with your phone camera, or enter its printed asset code below.</p>' +
    input('Asset code','code','','required autocapitalize="characters"'), 'Find equipment', data => {
      const gear = model.state.items.find(record => record.code === data.code.trim().toUpperCase());
      if (!gear) throw new Error('No equipment matches that code.');
      showItem(gear);
    }),
  export: exportCsv,
  backup: () => download('scout-base-records.json',JSON.stringify(model.state,null,2),'application/json'),
  import: showUpload
};
document.addEventListener('click', event => {
  const target = event.target.closest('button[data-action]');
  if (target) actions[target.dataset.action]?.(target.dataset.id,target);
});
document.addEventListener('input', event => {
  if (event.target.id === 'search') filter.query = event.target.value;
  else if (event.target.id === 'status') filter.status = event.target.value;
  else if (event.target.name === 'start') {
    const end = content.querySelector('[name=end]');
    if (end) {
      end.min = event.target.value;
      if (end.value < end.min) end.value = end.min;
    }
    return;
  } else return;
  $('#inventory-cards').innerHTML = inventoryCards();
});
window.addEventListener('hashchange', () => { if (model) render(); });
async function labelImage(id) {
  try {
    const response = await request('/api/label?id=' + encodeURIComponent(id));
    if (!response.ok) throw new Error('Label unavailable.');
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(await response.text());
  } catch {
    toast('Could not load the label. Try again.');
  }
}
const menu = $('#scout-menu');
const nav = $('#navigation');
function closeMenu() {
  nav.classList.remove('is-open');
  menu.setAttribute('aria-expanded','false');
}
menu.addEventListener('click', () => menu.setAttribute('aria-expanded', String(nav.classList.toggle('is-open'))));
nav.addEventListener('click', closeMenu);
window.addEventListener('resize', () => { if (window.innerWidth > 860) closeMenu(); });
connect(async () => { await getState(); render(); });
