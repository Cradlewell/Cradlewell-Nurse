// A nurse's visits, her month, check-in / check-out with the family's PIN, and phone notifications.
import { db, devicesOf, inboxAdd, addDays, absMin, pinOpensAbs, fromMin, fmtTime, fmtDateRuns, visitPin, PIN_OPENS_BEFORE_MIN, REMIND_BEFORE_MIN, OVERDUE_AFTER_MIN, fail, json } from './lib.mjs';


// A visit ended without both PINs blocks her next check-in. Visits older than this many days no longer count.
const PENDING_DAYS = 7;

// The first of her visits, starting before `s` (date, start), that is still missing a PIN; null when there is none.
// rows: her visits with date, start, checked_in_at, checked_out_at and family.
function unfinishedBefore(rows, s) {
  const r = rows.find((x) => !x.checked_out_at && absMin(x.date, x.start) < absMin(s.date, s.start));
  return r ? { family: r.family ?? 'Family', date: r.date, pin: r.checked_in_at ? 'check-out' : 'check-in' } : null;
}

// Her visits from the last PENDING_DAYS days still missing a PIN, yesterday's (a night shift may still be going), and
// the next 2 weeks. step: 'check-in' | 'check-out' | 'done'. open: the PIN can be entered now. pending: the shift has
// ended and this PIN was never entered. blockedBy: an earlier visit still missing a PIN, so check-in waits for it.
export async function nurseVisits(nurseId, now) {
  const [rows] = await db().query(`SELECT s.booking_id, s.date, s.start, s.end, s.shift_type, s.customer_id, s.original_nurse_id, op.name AS cover_name,
      c.checked_in_at, c.checked_out_at, ar.arrived_at, cu.name AS family, cu.mobile, b.option_label, b.data
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
    LEFT JOIN nurse_arrivals ar ON ar.booking_id = s.booking_id AND ar.date = s.date
    LEFT JOIN customers cu ON cu.id = s.customer_id LEFT JOIN bookings b ON b.id = s.booking_id
    LEFT JOIN professionals op ON op.id = s.original_nurse_id
    WHERE s.nurse_id = ? AND s.date BETWEEN ? AND ? AND (b.status IS NULL OR b.status <> 'cancelled' OR c.checked_in_at IS NOT NULL) ORDER BY s.date, s.start`, [nurseId, addDays(now.date, -PENDING_DAYS), addDays(now.date, 14)]);
  const nowAbs = absMin(now.date, now.time);
  return rows.map((r) => {
    const s = { date: r.date, start: r.start, end: r.end };
    const step = r.checked_out_at ? 'done' : r.checked_in_at ? 'check-out' : 'check-in';
    const opens = step === 'done' ? null : pinOpensAbs(s, step, PIN_OPENS_BEFORE_MIN);
    const a = json(r.data)?.address;
    const ended = pinOpensAbs(s, 'check-out', 0) <= nowAbs;
    return {
      bookingId: r.booking_id, customerId: r.customer_id, date: r.date, start: r.start, end: r.end, shiftType: r.shift_type,
      coverFor: r.original_nurse_id ?? null, coverForName: r.cover_name ?? null,
      family: r.family ?? 'Family', familyPhone: r.mobile ?? '', care: r.option_label ?? 'Newborn nursing',
      address: a ? [a.line1, a.line2, a.area, a.city, a.pincode].map((x) => String(x ?? '').trim()).filter(Boolean).join(', ') : '', ...spot(a),
      step, open: opens !== null && nowAbs >= opens, opensAt: opens === null ? null : fromMin(opens),
      checkedInAt: r.checked_in_at?.slice(11, 16) ?? null, checkedOutAt: r.checked_out_at?.slice(11, 16) ?? null,
      arrivedAt: r.arrived_at?.slice(11, 16) ?? null, // she reached the family's home (live tracking, within 100 m)
      pending: ended && step !== 'done' ? step : null,
      blockedBy: step === 'check-in' ? unfinishedBefore(rows, s) : null,
    };
  })
    // Earlier days only while a PIN is still missing (or a night shift from yesterday is still going).
    .filter((v) => v.date >= now.date || v.step !== 'done');
}

// The exact spot of the family's home for Client location on Home, when the family saved it with "Use my current
// location" in the Cradlewell app; null otherwise (the map then searches the address).
function spot(a) {
  const lat = Number(a?.lat), lng = Number(a?.lng);
  const ok = a?.lat != null && a?.lng != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  return { lat: ok ? lat : null, lng: ok ? lng : null };
}

// One month (YYYY-MM) of her visits with check-in / check-out times, and her leaves.
export async function nurseMonth(nurseId, month) {
  const from = `${month}-01`;
  const to = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  const [rows] = await db().query(`SELECT s.booking_id, s.date, s.start, s.end, s.original_nurse_id, op.name AS cover_name,
      c.checked_in_at, c.checked_out_at, cu.name AS family, b.option_label, b.data
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
    LEFT JOIN customers cu ON cu.id = s.customer_id LEFT JOIN bookings b ON b.id = s.booking_id
    LEFT JOIN professionals op ON op.id = s.original_nurse_id
    WHERE s.nurse_id = ? AND s.date BETWEEN ? AND ? AND (b.status IS NULL OR b.status <> 'cancelled' OR c.checked_in_at IS NOT NULL) ORDER BY s.date, s.start`, [nurseId, from, to]);
  const [leaves] = await db().query('SELECT from_date, to_date, kind, reason FROM leaves WHERE pro_id = ? AND from_date <= ? AND to_date >= ? ORDER BY from_date',
    [nurseId, to, from]);
  return {
    month,
    visits: rows.map((r) => ({
      bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, coverFor: r.original_nurse_id ?? null, coverForName: r.cover_name ?? null,
      family: r.family ?? 'Family', care: r.option_label ?? 'Newborn nursing', area: json(r.data)?.address?.area ?? '',
      checkedInAt: r.checked_in_at?.slice(11, 16) ?? null, checkedOutAt: r.checked_out_at?.slice(11, 16) ?? null,
      checkedOutOn: r.checked_out_at?.slice(0, 10) ?? null,
    })),
    leaves: leaves.map((l) => ({ from: l.from_date, to: l.to_date, kind: l.kind, reason: l.reason })),
  };
}

// Wrong PINs (table nurse_pin_tries): 5 tries per visit and step, then 10 minutes' wait; after 10 wrong in all, only
// Cradlewell admin can unlock it (4 digits must not be guessable).
const TRIES = 5, WAIT_MS = 10 * 60e3, MAX_TRIES = 10;
const TRY_KEY = 'booking_id = ? AND date = ? AND step = ?';
const capped = () => fail(423, 'Too many wrong PINs. Ask Cradlewell admin to unlock this visit.');
const waitMsg = () => fail(429, 'Too many wrong PINs. Please wait 10 minutes and try again.');
async function triesRefused(bookingId, date, step) {
  const [[t]] = await db().query(`SELECT total, locked_until FROM nurse_pin_tries WHERE ${TRY_KEY}`, [bookingId, date, step]);
  return !t ? null : t.total >= MAX_TRIES ? capped() : Number(t.locked_until) > Date.now() ? waitMsg() : null;
}

// POST /api/admin/visit-pin/unlock { bookingId, date, step }: clears the wrong PINs of that visit (both steps when no step).
export async function unlockPin(body) {
  const { bookingId, date, step } = body ?? {};
  if (!bookingId || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw fail(400, 'bookingId and date are required.');
  if (step != null && step !== 'check-in' && step !== 'check-out') throw fail(400, "step must be 'check-in' or 'check-out'.");
  const [r] = await db().query(`DELETE FROM nurse_pin_tries WHERE booking_id = ? AND date = ?${step ? ' AND step = ?' : ''}`, [String(bookingId), date, ...(step ? [step] : [])]);
  return { ok: true, unlocked: r.affectedRows > 0 };
}

// Checks the PIN the family gave her and records the check-in or check-out. Only the nurse assigned to the visit now
// (usual or backup) is accepted. Answers { ok: true, ... } or { ok: false, error } for a wrong PIN.
export async function verifyPin({ bookingId, date, nurseId, pin, step = 'check-in' }, now) {
  if (!bookingId || !/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) throw fail(400, 'bookingId and date are required.');
  if (step !== 'check-in' && step !== 'check-out') throw fail(400, "step must be 'check-in' or 'check-out'.");
  const [[s]] = await db().query('SELECT * FROM nurse_shifts WHERE booking_id = ? AND date = ?', [String(bookingId), date]);
  if (!s) throw fail(404, 'No visit found for this booking and date.');
  if (s.nurse_id !== nurseId) throw fail(403, 'This visit is assigned to another nurse.');
  // The booking id as stored, not as typed: the database may match "ab-1 " or "ab-1" to "AB-1", and neither the PIN lock
  // nor the PIN itself may change with the spelling.
  bookingId = s.booking_id;
  const key = [bookingId, date, step];
  const refused = await triesRefused(...key);
  if (refused) throw refused;
  const [[c]] = await db().query('SELECT * FROM shift_checks WHERE booking_id = ? AND date = ?', [bookingId, date]);
  if (step === 'check-out' && !c?.checked_in_at) throw fail(409, 'Check in first: this visit has not started yet.');
  if (step === 'check-in' && c?.checked_out_at) throw fail(409, 'This visit is already finished.');
  if (step === 'check-in' && !c?.checked_in_at) {
    const [mine] = await db().query(`SELECT s.date, s.start, c.checked_in_at, c.checked_out_at, cu.name AS family
      FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date LEFT JOIN customers cu ON cu.id = s.customer_id
      LEFT JOIN bookings b ON b.id = s.booking_id WHERE s.nurse_id = ? AND s.date BETWEEN ? AND ? AND (b.status IS NULL OR b.status <> 'cancelled' OR c.checked_in_at IS NOT NULL) ORDER BY s.date, s.start`, [nurseId, addDays(date, -PENDING_DAYS), date]);
    const b = unfinishedBefore(mine, s);
    if (b) throw fail(409, `Finish your visit with ${b.family} on ${fmtDateRuns([b.date])} first: its ${b.pin} PIN is still pending.`);
  }
  const opens = pinOpensAbs(s, step, PIN_OPENS_BEFORE_MIN);
  if (absMin(now.date, now.time) < opens) {
    throw fail(409, `${step === 'check-in' ? 'Check-in' : 'Check-out'} opens at ${fmtTime(fromMin(opens))}, ${PIN_OPENS_BEFORE_MIN} minutes before the shift ${step === 'check-in' ? 'starts' : 'ends'}.`);
  }
  // Each try takes a place first (one UPDATE, so PINs sent at the same moment cannot all get past the limit), then is compared.
  await db().query('INSERT IGNORE INTO nurse_pin_tries (booking_id, date, step) VALUES (?,?,?)', key);
  const [took] = await db().query(`UPDATE nurse_pin_tries SET n = n + 1, total = total + 1 WHERE ${TRY_KEY}
    AND n < ? AND total < ? AND (locked_until IS NULL OR locked_until <= ?)`, [...key, TRIES, MAX_TRIES, Date.now()]);
  if (took.affectedRows !== 1) throw (await triesRefused(...key)) ?? waitMsg();
  if (String(pin ?? '').trim() !== visitPin(bookingId, date, step)) {
    // The 5th wrong one starts the wait (and n counts again from 0 after it).
    await db().query(`UPDATE nurse_pin_tries SET n = 0, locked_until = ? WHERE ${TRY_KEY} AND n >= ?`, [Date.now() + WAIT_MS, ...key, TRIES]);
    return { ok: false, error: `That PIN is not right. Ask the family for the ${step} PIN shown in their Cradlewell app.` };
  }
  await db().query(`DELETE FROM nurse_pin_tries WHERE ${TRY_KEY}`, key);
  const at = `${now.date} ${now.time}:00`;
  const already = step === 'check-in' ? !!c?.checked_in_at : !!c?.checked_out_at;
  if (!already) {
    if (step === 'check-in') {
      await db().query('INSERT IGNORE INTO shift_checks (booking_id, date, checked_in_at, checked_in_by) VALUES (?,?,?,?)', [bookingId, date, at, nurseId]);
    } else {
      await db().query('UPDATE shift_checks SET checked_out_at = ?, checked_out_by = ? WHERE booking_id = ? AND date = ? AND checked_out_at IS NULL', [at, nurseId, bookingId, date]);
    }
    // The family's app reloads (it shows the next PIN), and so does the Cradlewell dashboard.
    await db().query('UPDATE customers SET version = version + 1 WHERE id = ?', [s.customer_id]);
    await db().query("INSERT INTO meta (k, v) VALUES ('profiles', 1) ON DUPLICATE KEY UPDATE v = v + 1");
  }
  const [[done]] = await db().query('SELECT * FROM shift_checks WHERE booking_id = ? AND date = ?', [bookingId, date]);
  return { ok: true, step, already, checkedInAt: done.checked_in_at, checkedOutAt: done.checked_out_at,
    visit: { bookingId, date, start: s.start, end: s.end, shiftType: s.shift_type, coverFor: s.original_nurse_id ?? null } };
}

// --- phone notifications through Expo's push service --------------------------------------------------------------------
//   'new'       a visit assigned to her that has not ended (new booking, backup or replacement)
//   'check-in'  from REMIND_BEFORE_MIN before the start until the end, while she has not checked in
//   'check-out' from REMIND_BEFORE_MIN before the end until the end, once she has checked in and not yet out
//   'late'      OVERDUE_AFTER_MIN after the start, while the shift is on and she has still not checked in
//   'overdue'   OVERDUE_AFTER_MIN after the end, when she checked in and has still not checked out
//   'missed'    OVERDUE_AFTER_MIN after the end, when she never checked in (both PINs pending; her next check-in waits)
// A missed one is sent only within 12 hours of the end, so a restart does not send old ones.
export function dueAlerts(visits, now) {
  const at = absMin(now.date, now.time);
  const due = [];
  for (const v of visits) {
    const end = pinOpensAbs(v, 'check-out', 0);
    if (v.checkedOut) continue;
    if (!v.checkedIn && at >= absMin(v.date, v.start) + OVERDUE_AFTER_MIN && at < end) due.push({ ...v, kind: 'late' });
    if (end <= at) {
      if (v.checkedIn && at >= end + OVERDUE_AFTER_MIN) due.push({ ...v, kind: 'overdue' });
      if (!v.checkedIn && at >= end + OVERDUE_AFTER_MIN && at < end + 12 * 60) due.push({ ...v, kind: 'missed' });
      continue;
    }
    if (!v.checkedIn) due.push({ ...v, kind: 'new' });
    if (!v.checkedIn && at >= pinOpensAbs(v, 'check-in', REMIND_BEFORE_MIN)) due.push({ ...v, kind: 'check-in' });
    if (v.checkedIn && at >= end - REMIND_BEFORE_MIN) due.push({ ...v, kind: 'check-out' });
  }
  return due;
}

export const validPushToken = (t) => /^Expo(nent)?PushToken\[[\w-]{1,200}\]$/.test(String(t ?? ''));
export const testPushes = []; // NURSE_PUSH_TEST=1: kept here instead of sent

function message(kind, visits) {
  const v = visits[0];
  if (kind === 'new') {
    return { title: visits.length > 1 ? `${visits.length} new visits assigned` : 'New visit assigned',
      body: `${v.family}, ${fmtDateRuns(visits.map((x) => x.date))}, ${fmtTime(v.start)} – ${fmtTime(v.end)}.` };
  }
  if (kind === 'late') return { title: 'Check-in pending', body: `Your visit with ${v.family} started at ${fmtTime(v.start)} and you have not checked in. Ask them for the check-in PIN and enter it now.` };
  if (kind === 'missed') return { title: 'Check-in and check-out pending', body: `Your visit with ${v.family} ended at ${fmtTime(v.end)} without a check-in. Enter both PINs: your next check-in is locked until you do.` };
  if (kind === 'overdue') return { title: 'Visit still open', body: `Your visit with ${v.family} ended at ${fmtTime(v.end)}. Ask them for the check-out PIN and check out now.` };
  if (kind === 'check-in') return { title: `Visit at ${fmtTime(v.start)}`, body: `Ask ${v.family} for the check-in PIN and enter it in the app to start the shift.` };
  return { title: `Visit ends at ${fmtTime(v.end)}`, body: `Ask ${v.family} for the check-out PIN and enter it in the app to end the shift.` };
}

// One notification to one nurse: in her Notifications list in the app (inbox: false leaves it out) and on her phones.
// A failure is logged, never thrown: what the care team did stays done.
export async function tellNurse(nurseId, { kind, title, body, id }, { inbox = true } = {}) {
  if (inbox) try { await inboxAdd([nurseId], { kind, title, body }); } catch (e) { console.log(`Notification (${kind}) not saved:`, e.message); }
  try {
    const devices = await devicesOf([nurseId]);
    const data = id == null ? { kind } : { kind, id };
    if (devices.length) await push(devices.map((d) => ({ to: d.token, sound: 'default', channelId: 'default', priority: 'high', title, body, data })));
  } catch (e) { console.log(`Notification (${kind}) not sent:`, e.message); }
}

// Expo takes up to 100 messages per request. A phone that no longer takes notifications is forgotten.
// A batch that fails is logged and the rest are still sent (never thrown: callers have already recorded them as sent).
export async function push(messages) {
  if (process.env.NURSE_PUSH_TEST === '1') { testPushes.push(...messages); return; }
  for (let i = 0; i < messages.length; i += 100) {
    const batch = messages.slice(i, i + 100);
    try {
      const r = await fetch('https://exp.host/--/api/v2/push/send', {
        method: 'POST', body: JSON.stringify(batch), signal: AbortSignal.timeout(15000),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      });
      if (!r.ok) throw new Error(`Expo push answered ${r.status}`);
      const { data = [] } = await r.json();
      const gone = batch.filter((_, k) => data[k]?.details?.error === 'DeviceNotRegistered').map((m) => m.to);
      if (gone.length) await db().query('DELETE FROM nurse_devices WHERE token IN (?)', [gone]);
    } catch (e) { console.log(`Push: ${batch.length} notification(s) not sent:`, e.message); }
  }
}

// Sends what is due now; each alert is recorded in nurse_alerts first (unique key), so it is sent once.
export async function alertPass(now) {
  const from = addDays(now.date, -1);
  const [rows] = await db().query(`SELECT s.booking_id, s.date, s.start, s.end, s.nurse_id, cu.name AS family, c.checked_in_at, c.checked_out_at
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date LEFT JOIN customers cu ON cu.id = s.customer_id
    LEFT JOIN bookings b ON b.id = s.booking_id WHERE s.date >= ? AND (b.status IS NULL OR b.status <> 'cancelled' OR c.checked_in_at IS NOT NULL)
    ORDER BY s.date, s.start`, [from]);
  const due = dueAlerts(rows.map((r) => ({ bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, nurseId: r.nurse_id,
    family: r.family ?? 'the family', checkedIn: !!r.checked_in_at, checkedOut: !!r.checked_out_at })), now);
  if (!due.length) return [];
  const key = (a) => `${a.bookingId}|${a.date}|${a.nurseId}|${a.kind}`;
  const [done] = await db().query('SELECT booking_id, date, nurse_id, kind FROM nurse_alerts WHERE date >= ?', [from]);
  const sent = new Set(done.map((d) => key({ bookingId: d.booking_id, date: d.date, nurseId: d.nurse_id, kind: d.kind })));
  const mine = [];
  for (const a of due.filter((x) => !sent.has(key(x)))) {
    const [r] = await db().query('INSERT IGNORE INTO nurse_alerts (booking_id, date, nurse_id, kind, sent_at) VALUES (?,?,?,?,NOW())', [a.bookingId, a.date, a.nurseId, a.kind]);
    if (r.affectedRows === 1) mine.push(a);
  }
  if (!mine.length) return [];
  const devices = await devicesOf([...new Set(mine.map((a) => a.nurseId))]);
  // New visits of one booking go in one message; reminders are one per visit.
  const groups = new Map();
  for (const a of mine) {
    const g = `${a.nurseId}|${a.kind}|${a.bookingId}|${a.kind === 'new' ? '' : a.date}`;
    groups.set(g, [...(groups.get(g) ?? []), a]);
  }
  const messages = [...groups.values()].flatMap((vs) => devices.filter((d) => d.nurse_id === vs[0].nurseId).map((d) => ({
    to: d.token, ...message(vs[0].kind, vs), sound: 'default', channelId: 'default', priority: 'high',
    data: { kind: vs[0].kind, bookingId: vs[0].bookingId, date: vs[0].date },
  })));
  // A push that fails is logged by push() and not sent again (its nurse_alerts rows stay), so no reminder goes twice.
  if (messages.length) await push(messages);
  await db().query('DELETE FROM nurse_alerts WHERE date < ?', [addDays(now.date, -30)]);
  return messages;
}
