const sections = ['Beavers', 'Cubs', 'Scouts', 'Venturers', 'Rovers', 'Group'];
const blank = () => ({ items: [], reservations: [], loans: [], repairs: [], history: [] });
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const text = (value, max = 300) => String(value ?? '').trim().slice(0, max);
const number = (value, min = 0, max = 10000) => {
  const result = Number(value);
  requireThat(Number.isInteger(result) && result >= min && result <= max, 'Enter a valid quantity.');
  return result;
};
function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}
function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value ?? '')) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}
const nextDay = date => new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);
const range = (start, end) => validDate(start) && validDate(end) && start <= end && Date.parse(end) - Date.parse(start) <= 366 * 86400000;
const out = loan => loan.quantity - loan.returned;
const itemById = (state, id) => state.items.find(item => item.id === id);
const damaged = (state, id) => state.repairs.filter(repair => repair.itemId === id && !repair.closed).reduce((sum, repair) => sum + repair.quantity, 0);
const checkedOut = (state, id) => state.loans.filter(loan => loan.itemId === id).reduce((sum, loan) => sum + out(loan), 0);
const reserved = (state, id, date, skip) => state.reservations.filter(event => !event.cancelled && event.id !== skip && event.start <= date && date <= event.end)
  .reduce((sum, event) => sum + (event.lines.find(line => line.itemId === id)?.quantity || 0), 0);
function otherLoans(state, id, date, currentDay, skippedReservation) {
  return state.loans.filter(loan => loan.itemId === id && out(loan) > 0 && loan.start <= date)
    .reduce((sum, loan) => {
      const reservation = state.reservations.find(event => event.id === loan.reservationId && !event.cancelled);
      if (reservation && reservation.id !== skippedReservation && reservation.start <= date && date <= reservation.end) return sum;
      return loan.due >= date || loan.due < currentDay ? sum + out(loan) : sum;
    }, 0);
}
function checkRoom(state, item, quantity, start, end, currentDay, skip) {
  requireThat(item && !item.archived, 'Select an active equipment item.');
  const capacity = item.quantity - damaged(state, item.id);
  for (let day = start; day <= end; day = nextDay(day)) {
    requireThat(reserved(state, item.id, day, skip) + otherLoans(state, item.id, day, currentDay, skip) + quantity <= capacity,
      item.name + ' has insufficient available stock on ' + day + '.');
  }
}
function makeItem(state, data) {
  const name = text(data.name, 100);
  requireThat(name, 'Enter an equipment name.');
  const id = crypto.randomUUID();
  const code = text(data.code, 32).toUpperCase() || 'SB-' + id.slice(0, 8).toUpperCase();
  requireThat(/^[A-Z0-9_-]+$/.test(code), 'Use letters, numbers, hyphens or underscores in the asset code.');
  requireThat(!state.items.some(item => item.code === code && item.id !== data.id), 'This asset code is already in use.');
  const cost = Number(data.cost || 0);
  requireThat(Number.isFinite(cost) && cost >= 0 && cost <= 1000000, 'Enter a valid unit cost.');
  return { id, code, name, category: text(data.category, 50), location: text(data.location, 80), quantity: number(data.quantity, 1),
    cost: Math.round(cost * 100) / 100, checklist: text(data.checklist, 500), notes: text(data.notes, 500), archived: false };
}
function apply(state, kind, data, user, day = today()) {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const gear = itemById(state, data.itemId);
  const note = (action, subject) => state.history.unshift({ id, action, subject, actor: user.name, at: now });
  const admin = () => requireThat(user.admin, 'Only a gear administrator can make this change.');
  if (kind === 'item') {
    admin();
    const old = itemById(state, data.id);
    requireThat(!data.id || old, 'Equipment item was not found.');
    const item = makeItem(state, data);
    if (old) {
      requireThat(checkedOut(state, old.id) + damaged(state, old.id) <= item.quantity, 'The new quantity is below the stock currently in use or under repair.');
      const checkpoints = new Set([day, ...state.reservations.filter(event => !event.cancelled && event.end >= day).map(event => event.start > day ? event.start : day)]);
      for (const checkpoint of checkpoints) {
        requireThat(reserved(state, old.id, checkpoint) + otherLoans(state, old.id, checkpoint, day) + damaged(state, old.id) <= item.quantity,
          'The new quantity conflicts with existing bookings or loans.');
      }
      Object.assign(old, { ...item, id: old.id, code: old.code, archived: old.archived });
    } else state.items.push(item);
    note(old ? 'Updated equipment' : 'Added equipment', item.name);
  } else if (kind === 'import') {
    admin();
    requireThat(Array.isArray(data.rows) && data.rows.length > 0 && data.rows.length <= 500, 'Import 1–500 rows at a time.');
    for (const row of data.rows) state.items.push(makeItem(state, { ...row, id: undefined }));
    note('Imported equipment', data.rows.length + ' inventory records');
  } else if (kind === 'archive') {
    admin();
    requireThat(gear, 'Equipment item was not found.');
    if (!gear.archived) {
      requireThat(!checkedOut(state, gear.id) && !damaged(state, gear.id) && !state.reservations.some(event => !event.cancelled && event.end >= day && event.lines.some(line => line.itemId === gear.id)),
        'Close loans, repairs, and active reservations before archiving.');
    }
    gear.archived = !gear.archived;
    note(gear.archived ? 'Archived equipment' : 'Restored equipment', gear.name);
  } else if (kind === 'reserve') {
    const name = text(data.name, 100);
    requireThat(name && sections.includes(data.section) && range(data.start, data.end) && data.start >= day, 'Enter an event name, section, and valid upcoming dates.');
    requireThat(Array.isArray(data.lines) && data.lines.length > 0 && data.lines.length <= 100, 'Select equipment to reserve.');
    const lines = data.lines.map(line => ({ itemId: line.itemId, quantity: number(line.quantity, 1) }));
    requireThat(new Set(lines.map(line => line.itemId)).size === lines.length, 'List each item once and enter the total quantity.');
    for (const line of lines) checkRoom(state, itemById(state, line.itemId), line.quantity, data.start, data.end, day);
    state.reservations.push({ id, name, section: data.section, start: data.start, end: data.end, notes: text(data.notes, 500), lines, by: user.name, cancelled: false });
    note('Reserved equipment', name);
  } else if (kind === 'cancel') {
    const event = state.reservations.find(record => record.id === data.id && !record.cancelled);
    requireThat(event, 'Reservation was not found.');
    requireThat(!state.loans.some(loan => loan.reservationId === event.id && out(loan)), 'Return the checked-out equipment before cancelling.');
    event.cancelled = true;
    note('Cancelled reservation', event.name);
  } else if (kind === 'checkout') {
    const borrower = text(data.borrower, 100);
    const quantity = number(data.quantity, 1);
    requireThat(gear && !gear.archived && borrower && sections.includes(data.section) && range(day, data.due), 'Enter a borrower, section, and valid return date.');
    requireThat(gear.quantity - checkedOut(state, gear.id) - damaged(state, gear.id) >= quantity, 'That quantity is unavailable for pickup.');
    if (gear.checklist) requireThat(data.verified === true, 'Confirm the pickup checklist.');
    let reservationId = null;
    if (data.reservationId) {
      const event = state.reservations.find(record => record.id === data.reservationId && !record.cancelled);
      const line = event?.lines.find(record => record.itemId === gear.id);
      requireThat(line && event.start <= day && day <= event.end && data.due <= event.end && data.section === event.section, 'Pickup must match the active reservation, its section, and dates.');
      const issued = state.loans.filter(loan => loan.reservationId === event.id && loan.itemId === gear.id).reduce((sum, loan) => sum + out(loan), 0);
      requireThat(issued + quantity <= line.quantity, 'This exceeds the remaining reservation quantity.');
      reservationId = event.id;
    } else checkRoom(state, gear, quantity, day, data.due, day);
    state.loans.push({ id, itemId: gear.id, borrower, section: data.section, start: day, due: data.due, reservationId, quantity, returned: 0, notes: text(data.notes, 500), by: user.name });
    note('Checked out ×' + quantity, gear.name + ' · ' + borrower);
  } else if (kind === 'return') {
    const loan = state.loans.find(record => record.id === data.id);
    requireThat(loan && out(loan) > 0, 'Open loan was not found.');
    const item = itemById(state, loan.itemId);
    const quantity = number(data.quantity, 1, out(loan));
    const repairQuantity = number(data.repairQuantity || 0, 0, quantity);
    const issue = text(data.issue, 500);
    requireThat(!repairQuantity || issue, 'Describe the damage or missing parts.');
    requireThat(!item.checklist || data.verified === true, 'Confirm the return checklist.');
    loan.returned += quantity;
    if (repairQuantity) state.repairs.push({ id, itemId: item.id, quantity: repairQuantity, issue, opened: now, by: user.name, closed: null });
    const observations = text(data.notes, 500);
    note('Returned ×' + quantity, item.name + (repairQuantity ? ' · Repair hold ×' + repairQuantity : '') + (observations ? ' · ' + observations : ''));
  } else if (kind === 'repair') {
    const quantity = number(data.quantity, 1);
    const issue = text(data.issue, 500);
    requireThat(gear && !gear.archived && issue && gear.quantity - checkedOut(state, gear.id) - damaged(state, gear.id) >= quantity, 'Select available stock and describe the issue.');
    state.repairs.push({ id, itemId: gear.id, quantity, issue, opened: now, by: user.name, closed: null });
    note('Opened repair ×' + quantity, gear.name);
  } else if (kind === 'resolve') {
    const repair = state.repairs.find(record => record.id === data.id && !record.closed);
    const resolution = text(data.resolution, 500);
    requireThat(repair && resolution, 'Enter how the repair was resolved.');
    const cost = Number(data.cost || 0);
    requireThat(Number.isFinite(cost) && cost >= 0 && cost <= 1000000, 'Enter a valid repair cost.');
    Object.assign(repair, { closed: now, resolution, cost: Math.round(cost * 100) / 100, closedBy: user.name });
    note('Closed repair', itemById(state, repair.itemId).name);
  } else throw new Error('Unknown operation.');
  return state;
}


export { apply, blank, sections, today };
