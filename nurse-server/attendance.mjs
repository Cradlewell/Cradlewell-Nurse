// Daily attendance and leave requests.
//   Attendance: the nurse marks it in the app between ATTENDANCE_OPENS and ATTENDANCE_CLOSES (India time). A working day
//   she did not mark is absent. Weekly off days (weekly_off in the Cradlewell dashboard) and approved leave need no mark.
//   Leave: she asks in the app (personal, sick or emergency, from - to, reason). The care team approves or rejects it on
//   this server's page /admin. Approved leave is also added to the Cradlewell leaves table, so the dashboard plans cover.
//   Approved leave can be cancelled there too: its days from today (before the attendance window closes) or tomorrow.
import { db, devicesOf, inboxAdd, addDays, dow, diffDays, fmtTime, fmtDateRuns, fromMin, absMin, now as nowIndia } from './lib.mjs';
import { push } from './visits.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const hhmm = (v, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(v ?? '') ? v : d);
export const OPENS = hhmm(process.env.ATTENDANCE_OPENS, '07:00');
export const CLOSES = hhmm(process.env.ATTENDANCE_CLOSES, '09:00');
// Nurses who have not marked attendance get one reminder this many minutes before the window closes.
const closeMin = Number(CLOSES.slice(0, 2)) * 60 + Number(CLOSES.slice(3));
export const REMIND_AT = fromMin(closeMin - Math.min(Number(process.env.ATTENDANCE_REMIND_BEFORE_MIN ?? 30), closeMin - (Number(OPENS.slice(0, 2)) * 60 + Number(OPENS.slice(3)))));
export const LEAVE_TYPES = { personal: 'Personal', sick: 'Sick', emergency: 'Emergency' };
const MAX_LEAVE_DAYS = 30;
const isDate = (d) => /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d ?? '') && addDays(d, 0) === d;
const inRange = (ranges, d) => ranges.some((r) => d >= r.from && d <= r.to);
// India time for the database ('YYYY-MM-DD HH:MM:00'), the same clock as everything else here (not MySQL's NOW()).
const stamp = (now) => `${now.date} ${now.time}:00`;

// Attendance counts from the first day she opens the app with attendance (that day if the window has not closed yet).
async function startDate(nurseId, now) {
  await db().query('INSERT IGNORE INTO nurse_attendance_start (nurse_id, from_date) VALUES (?,?)',
    [nurseId, now.time < CLOSES ? now.date : addDays(now.date, 1)]);
  const [[r]] = await db().query('SELECT from_date FROM nurse_attendance_start WHERE nurse_id = ?', [nurseId]);
  return r.from_date;
}
export const startAttendance = (nurseId, now) => startDate(nurseId, now);

// Her weekly off days (0 = Sunday) from professionals.weekly_off; Sunday when none is set.
export function offDays(weeklyOff) {
  const off = json(weeklyOff);
  return new Set((Array.isArray(off) ? off : [0]).map(Number));
}
export async function weeklyOff(nurseId) {
  const [[p]] = await db().query('SELECT weekly_off FROM professionals WHERE id = ?', [nurseId]);
  return offDays(p?.weekly_off);
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// The days from..to that are not her weekly off: leave never covers a weekly off day.
const workDays = (from, to, off) => {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (!off.has(dow(d))) out.push(d);
  return out;
};

// Her leave and absence between two dates, from the Cradlewell leaves table only. Her approved requests are added there
// when approved, so deleting or shortening that leave in the Cradlewell dashboard changes her attendance at once
// (and syncLeaves updates the request she sees).
async function away(nurseId, from, to) {
  const [rows] = await db().query('SELECT from_date, to_date, kind FROM leaves WHERE pro_id = ? AND from_date <= ? AND to_date >= ?', [nurseId, to, from]);
  const r = (x) => ({ from: x.from_date, to: x.to_date });
  return {
    leave: rows.filter((x) => x.kind !== 'absence').map(r),
    absence: rows.filter((x) => x.kind === 'absence').map(r),
  };
}

// One day: present | absent | leave | off | pending (today, window not closed) | future | none (before attendance started).
// The one rule for the nurse app and the admin dashboard. leave, absence: [{ from, to }]; marks: Map date -> { status }.
export function dayStatus(d, { now, start, off, leave, absence, marks }) {
  const m = marks.get(d);
  if (m?.status === 'present') return 'present';
  if (inRange(leave, d)) return 'leave';
  if (off.has(dow(d))) return 'off';
  if (d > now.date) return 'future';
  if (m?.status === 'absent') return 'absent'; // marked absent, also by the care team before she started on the app
  if (d < start) return 'none';
  if (inRange(absence, d)) return 'absent';
  if (d === now.date && now.time < CLOSES) return 'pending';
  return 'absent';
}

// GET /api/app/nurse/attendance?month=YYYY-MM: { month, window, today, days, counts }.
// today.state: open (mark now) | before (opens later today) | marked | closed (absent) | off | leave.
export async function attendanceMonth(nurseId, month, now) {
  const from = `${month}-01`;
  const to = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  const lo = from < now.date ? from : now.date, hi = to > now.date ? to : now.date;
  const [start, off, { leave, absence }] = await Promise.all([startDate(nurseId, now), weeklyOff(nurseId), away(nurseId, lo, hi)]);
  const [rows] = await db().query('SELECT date, status, marked_at FROM nurse_attendance WHERE nurse_id = ? AND date BETWEEN ? AND ?', [nurseId, lo, hi]);
  const marks = new Map(rows.map((r) => [r.date, r]));
  const ctx = { now, start, off, leave, absence, marks };
  const mark = (d) => marks.get(d)?.marked_at?.slice(11, 16) ?? null;
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push({ date: d, status: dayStatus(d, ctx), markedAt: mark(d) });
  const upTo = days.filter((x) => x.date <= now.date);
  const count = (list, s) => list.filter((x) => x.status === s).length;
  const t = dayStatus(now.date, ctx);
  const state = t === 'present' ? 'marked' : t === 'leave' || t === 'off' ? t
    : t === 'absent' || t === 'none' ? 'closed' : now.time < OPENS ? 'before' : 'open';
  return {
    month, window: { opens: OPENS, closes: CLOSES },
    today: { date: now.date, state, markedAt: mark(now.date) },
    days,
    counts: { present: count(upTo, 'present'), absent: count(upTo, 'absent'), leave: count(days, 'leave'), off: count(upTo, 'off') },
  };
}

// POST /api/app/nurse/attendance: marks today present, only inside the window, on a working day without leave.
export async function markAttendance(nurseId, now) {
  const start = await startDate(nurseId, now);
  const [[m]] = await db().query('SELECT status, marked_at FROM nurse_attendance WHERE nurse_id = ? AND date = ?', [nurseId, now.date]);
  if (m?.status === 'present') return { ok: true, already: true, markedAt: m.marked_at.slice(11, 16) };
  const { leave } = await away(nurseId, now.date, now.date);
  if (inRange(leave, now.date)) throw fail(409, 'You are on approved leave today. No attendance is needed.');
  if ((await weeklyOff(nurseId)).has(dow(now.date))) throw fail(409, 'Today is your weekly off. No attendance is needed.');
  if (now.time < OPENS) throw fail(409, `Attendance opens at ${fmtTime(OPENS)}.`);
  if (now.date < start) throw fail(409, `Attendance closed at ${fmtTime(CLOSES)} today. You can mark it from tomorrow, ${fmtTime(OPENS)} – ${fmtTime(CLOSES)}.`);
  if (now.time >= CLOSES || m?.status === 'absent') {
    throw fail(409, `Attendance closed at ${fmtTime(CLOSES)}. Today is marked absent. Please contact Cradlewell admin.`);
  }
  await db().query('INSERT INTO nurse_attendance (nurse_id, date, status, marked_at) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE status = VALUES(status), marked_at = VALUES(marked_at)',
    [nurseId, now.date, 'present', `${now.date} ${now.time}:00`]);
  return { ok: true, already: false, markedAt: now.time };
}

// Once the window has closed: today is written as absent for every nurse using the app who did not mark it
// (not on her weekly off or leave). Runs with the minute tick; does the work once a day.
let absentDoneFor = null;
export async function absentPass(now) {
  if (now.time < CLOSES || absentDoneFor === now.date) return 0;
  const [nurses] = await db().query(`SELECT s.nurse_id, p.weekly_off FROM nurse_attendance_start s
    JOIN professionals p ON p.id = s.nurse_id AND p.kind = 'nurse' AND p.active = 1
    JOIN nurse_app_links l ON l.nurse_id = s.nurse_id AND l.state = 'approved'
    LEFT JOIN nurse_attendance a ON a.nurse_id = s.nurse_id AND a.date = ?
    WHERE s.from_date <= ? AND a.nurse_id IS NULL`, [now.date, now.date]);
  const missed = [];
  for (const x of nurses) {
    if (offDays(x.weekly_off).has(dow(now.date))) continue;
    const { leave } = await away(x.nurse_id, now.date, now.date);
    if (inRange(leave, now.date)) continue;
    const [r] = await db().query('INSERT IGNORE INTO nurse_attendance (nurse_id, date, status) VALUES (?,?,?)', [x.nurse_id, now.date, 'absent']);
    if (r.affectedRows === 1) missed.push(x.nurse_id);
  }
  absentDoneFor = now.date;
  // Each nurse just marked absent gets one notification (Home shows no card for it): in her Notifications list in the app,
  // and as a push on her phone; tapping it opens Attendance.
  if (missed.length) {
    const note = { title: 'Attendance missed today', body: `Not marked by ${fmtTime(CLOSES)}. Today is marked absent.` };
    await inboxAdd(missed, { kind: 'attendance-missed', ...note });
    const messages = (await devicesOf(missed)).map((d) => ({ to: d.token, sound: 'default', channelId: 'default', priority: 'high',
      ...note, data: { kind: 'attendance' } }));
    try { if (messages.length) await push(messages); } catch (e) { console.log('Missed-attendance notifications not sent:', e.message); }
  }
  return missed.length;
}

// POST /api/admin/attendance { nurseId, date, status: present | absent, time: 'HH:MM' (optional, present only) }: the care team adds a
// missed mark or marks a day absent, and can change it later. Only attendance changes: her visits and the schedule stay
// as they are (only approved leave changes those). Not for future days, her weekly off or days of approved leave.
export async function setAttendance(body, now) {
  const { nurseId, date, status } = body ?? {};
  if (typeof nurseId !== 'string' || !nurseId) throw fail(400, 'Choose a nurse.');
  if (!isDate(date)) throw fail(400, 'date must be YYYY-MM-DD.');
  if (status !== 'present' && status !== 'absent') throw fail(400, 'Choose present or absent.');
  const time = status === 'present' ? hhmm(body.time, null) : null;
  if (date > now.date || (date === now.date && time && time > now.time)) throw fail(409, 'You can only mark attendance up to now.');
  const [[p]] = await db().query("SELECT weekly_off FROM professionals WHERE id = ? AND kind = 'nurse'", [nurseId]);
  if (!p) throw fail(404, 'No such nurse.');
  if (offDays(p.weekly_off).has(dow(date))) throw fail(409, 'That day is her weekly off. No attendance is needed.');
  const { leave } = await away(nurseId, date, date);
  if (inRange(leave, date)) throw fail(409, 'She is on approved leave that day. Cancel the leave first to change attendance.');
  await db().query('INSERT INTO nurse_attendance (nurse_id, date, status, marked_at) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE status = VALUES(status), marked_at = VALUES(marked_at)',
    [nurseId, date, status, time && `${date} ${time}:00`]);
  return { ok: true };
}

// --- leave requests -----------------------------------------------------------------------------------------------------
const leaveOut = (r) => ({ id: r.id, from: r.from_date, to: r.to_date, type: r.type, reason: r.reason, status: r.status,
  note: r.note ?? null, createdAt: r.created_at, decidedAt: r.decided_at ?? null });

export async function myLeaves(nurseId, now) {
  await syncLeaves(now, nurseId);
  const [rows] = await db().query('SELECT * FROM nurse_leave_requests WHERE nurse_id = ? ORDER BY from_date DESC, id DESC LIMIT 100', [nurseId]);
  return rows.map(leaveOut);
}

// Days from today on that are already leave for her: her waiting or approved requests, and leave the care team set in the
// Cradlewell dashboard. [{ from, to }]; the app does not offer these days for a new request.
export async function takenLeave(nurseId, now) {
  const [reqs] = await db().query("SELECT from_date, to_date FROM nurse_leave_requests WHERE nurse_id = ? AND status IN ('pending','approving','approved') AND to_date >= ?", [nurseId, now.date]);
  const { leave } = await away(nurseId, now.date, addDays(now.date, 400));
  const today = (await checkedInToday(nurseId, now.date)) ? [{ from: now.date, to: now.date }] : []; // she is working today
  return [...reqs.map((x) => ({ from: x.from_date, to: x.to_date })), ...leave, ...today];
}

// She checked in today (marked attendance, or entered a visit's check-in PIN): her leave can start tomorrow at the earliest.
async function checkedInToday(nurseId, date) {
  const [[a]] = await db().query("SELECT 1 AS x FROM nurse_attendance WHERE nurse_id = ? AND date = ? AND status = 'present' LIMIT 1", [nurseId, date]);
  if (a) return true;
  const [[v]] = await db().query(`SELECT 1 AS x FROM nurse_shifts s JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
    WHERE s.nurse_id = ? AND s.date = ? AND c.checked_in_at IS NOT NULL LIMIT 1`, [nurseId, date]);
  return !!v;
}

// POST /api/app/nurse/leaves { from, to, type, reason }
export async function applyLeave(nurseId, body, now) {
  const from = String(body?.from ?? ''), to = String(body?.to ?? body?.from ?? '');
  const type = String(body?.type ?? '').toLowerCase();
  const reason = String(body?.reason ?? '').trim().replace(/\s+/g, ' ');
  if (!LEAVE_TYPES[type]) throw fail(400, 'Choose the type of leave: personal, sick or emergency.');
  if (!isDate(from) || !isDate(to)) throw fail(400, 'Choose the dates of your leave.');
  if (to < from) throw fail(400, 'The last day must be on or after the first day.');
  if (from < now.date) throw fail(400, 'Leave cannot start in the past. Choose today or a later date.');
  if (from === now.date && await checkedInToday(nurseId, now.date)) throw fail(409, 'You checked in today, so your leave can start from tomorrow.');
  if (diffDays(from, to) + 1 > MAX_LEAVE_DAYS) throw fail(400, `You can ask for up to ${MAX_LEAVE_DAYS} days at a time.`);
  const off = await weeklyOff(nurseId);
  if (off.has(dow(from)) || off.has(dow(to))) throw fail(400, `${DAY_NAMES[dow(off.has(dow(from)) ? from : to)]} is your weekly off. Leave must start and end on a working day.`);
  if (reason.length < 3) throw fail(400, 'Please write the reason for your leave.');
  if (reason.length > 300) throw fail(400, 'Please keep the reason under 300 characters.');
  // One request of hers at a time (a database lock), so two sent at once cannot both pass the overlap check.
  const c = await db().getConnection();
  const lock = `leave_${nurseId}`;
  try {
    const [[l]] = await c.query('SELECT GET_LOCK(?, 10) AS ok', [lock]);
    if (!l.ok) throw fail(503, 'Busy, please try again.');
    const [[same]] = await c.query(`SELECT from_date, to_date, status FROM nurse_leave_requests WHERE nurse_id = ? AND status IN ('pending','approving','approved')
      AND from_date <= ? AND to_date >= ? LIMIT 1`, [nurseId, to, from]);
    if (same) throw fail(409, `You already have ${same.status === 'pending' ? 'pending' : 'approved'} leave from ${same.from_date} to ${same.to_date} on these days.`);
    const [[{ open }]] = await c.query("SELECT COUNT(*) AS open FROM nurse_leave_requests WHERE nurse_id = ? AND status = 'pending'", [nurseId]);
    if (open >= 10) throw fail(429, 'You have 10 requests waiting for approval. Please wait for Cradlewell admin to answer them.');
    const [r] = await c.query('INSERT INTO nurse_leave_requests (nurse_id, from_date, to_date, type, reason, created_at) VALUES (?,?,?,?,?,?)',
      [nurseId, from, to, type, reason, stamp(now)]);
    const [[row]] = await c.query('SELECT * FROM nurse_leave_requests WHERE id = ?', [r.insertId]);
    return { ok: true, leave: leaveOut(row) };
  } finally {
    await c.query('SELECT RELEASE_LOCK(?)', [lock]).catch(() => {});
    c.release();
  }
}

// --- the care team's side (page /admin) ---------------------------------------------------------------------------------
// Approved leave can be cancelled from this day on: today while attendance can still be marked, else tomorrow.
const cancelFrom = (now) => (now.time < CLOSES ? now.date : addDays(now.date, 1));

export async function allLeaveRequests(now) {
  await syncLeaves(now);
  const [rows] = await db().query(`SELECT r.*, p.name, p.phone, p.weekly_off FROM nurse_leave_requests r LEFT JOIN professionals p ON p.id = r.nurse_id
    ORDER BY r.status = 'pending' DESC, r.created_at DESC LIMIT 300`);
  const cut = cancelFrom(now);
  const clash = await leaveConflicts(now);
  return rows.map((r) => ({ ...leaveOut(r), nurseId: r.nurse_id, nurseName: r.name ?? r.nurse_id, nursePhone: r.phone ?? '',
    days: workDays(r.from_date, r.to_date, offDays(r.weekly_off)).length, // weekly off days are not counted
    conflicts: clash[r.id] ?? [],
    cancelFrom: r.status === 'approved' && r.to_date >= cut ? (r.from_date >= cut ? r.from_date : cut) : null }));
}

async function bump(c = db()) {
  // The Cradlewell dashboard and app reload (cover is planned for her visits on leave days).
  await c.query("UPDATE meta SET v = v + 1 WHERE k = 'version'");
  await c.query("INSERT INTO meta (k, v) VALUES ('profiles', 1) ON DUPLICATE KEY UPDATE v = v + 1");
}

// Adds the request's days to the Cradlewell leaves table, skipping days already on leave there: one row for
// each run of days left (13-15 asked, 14 already there: rows for 13 and 15). Each row is linked to the request.
async function addToLeaves(r) {
  const [have] = await db().query("SELECT from_date, to_date FROM leaves WHERE pro_id = ? AND kind = 'leave' AND from_date <= ? AND to_date >= ?", [r.nurse_id, r.to_date, r.from_date]);
  const runs = [];
  for (const d of workDays(r.from_date, r.to_date, await weeklyOff(r.nurse_id))) { // weekly off days are never leave
    if (have.some((x) => d >= x.from_date && d <= x.to_date)) continue;
    const last = runs[runs.length - 1];
    if (last && addDays(last[1], 1) === d) last[1] = d; else runs.push([d, d]);
  }
  const reason = `${LEAVE_TYPES[r.type]} leave: ${r.reason}`.slice(0, 120);
  for (const [from, to] of runs) {
    const [ins] = await db().query("INSERT INTO leaves (pro_id, from_date, to_date, reason, kind) VALUES (?,?,?,?,'leave')", [r.nurse_id, from, to, reason]);
    await db().query('INSERT INTO nurse_leave_links (request_id, leave_id) VALUES (?,?)', [r.id, ins.insertId]);
  }
  if (runs.length) await bump();
}

// At start and every minute: approvals that stopped in the middle (status 'approving': a failed step, or the server
// stopped) get their days added and become approved. Only ones decided over a minute ago, so an approval still running
// is never done twice at once. (Today's check-in was checked when it was approved, in decideLeave.)
export async function finishApprovals(now = nowIndia()) {
  const m = absMin(now.date, now.time) - 1; // a minute ago, India time like decided_at
  const ago = `${addDays('2000-01-01', Math.floor(m / 1440))} ${fromMin(m)}:00`;
  const [rows] = await db().query("SELECT * FROM nurse_leave_requests WHERE status = 'approving' AND decided_at < ?", [ago]);
  for (const r of rows) {
    await addToLeaves(r); // adds only the days not on leave yet, so a half-done approval is safe to repeat
    await db().query("DELETE FROM nurse_attendance WHERE nurse_id = ? AND status = 'absent' AND date BETWEEN ? AND ?", [r.nurse_id, r.from_date, r.to_date]);
    await db().query("UPDATE nurse_leave_requests SET status = 'approved' WHERE id = ?", [r.id]);
  }
  return rows.length;
}

// A reason ends with a full stop before the next sentence.
const stop = (t) => (/[.!?]$/.test(t) ? t : `${t}.`);

// Kept in her Notifications list (opens the Leave tab) and sent to her phone.
async function tell(nurseId, title, body, id) {
  try { await inboxAdd([nurseId], { kind: 'leave', title, body }); } catch (e) { console.log('Leave notification not saved:', e.message); }
  try {
    const devices = await devicesOf([nurseId]);
    if (devices.length) await push(devices.map((d) => ({ to: d.token, sound: 'default', channelId: 'default', priority: 'high', title, body, data: { kind: 'leave', id } })));
  } catch (e) { console.log('Leave notification not sent:', e.message); }
}

// { id, decision: 'approve' | 'reject', note }. Approved: added to the Cradlewell leaves table (days not already on leave
// there) and any absent marks on those days are removed. The nurse gets a notification.
export async function decideLeave(body, now) {
  const id = Number(body?.id), decision = body?.decision, note = String(body?.note ?? '').trim().slice(0, 200) || null;
  if (!Number.isInteger(id) || !['approve', 'reject'].includes(decision)) throw fail(400, "id and decision ('approve' or 'reject') are required.");
  const status = decision === 'approve' ? 'approved' : 'rejected';
  // She checked in today (after asking): leave cannot start today, the same rule as when she asks.
  if (status === 'approved') {
    const [[p]] = await db().query("SELECT nurse_id, from_date FROM nurse_leave_requests WHERE id = ? AND status = 'pending'", [id]);
    if (p?.from_date === now.date && await checkedInToday(p.nurse_id, now.date)) {
      throw fail(409, 'She checked in today, so this leave can start from tomorrow. Ask her to apply again from tomorrow.');
    }
  }
  // Approving goes through 'approving' while its days are added, so syncLeaves never sees it approved without them.
  const [u] = await db().query("UPDATE nurse_leave_requests SET status = ?, note = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
    [status === 'approved' ? 'approving' : status, note, stamp(now), id]);
  if (u.affectedRows !== 1) throw fail(409, 'This request was already answered.');
  const [[r]] = await db().query('SELECT * FROM nurse_leave_requests WHERE id = ?', [id]);
  if (status === 'approved') {
    // Approved only once its days are in. If this fails it stays 'approving' and finishApprovals completes it.
    await addToLeaves(r);
    await db().query("DELETE FROM nurse_attendance WHERE nurse_id = ? AND status = 'absent' AND date BETWEEN ? AND ?", [r.nurse_id, r.from_date, r.to_date]);
    await db().query("UPDATE nurse_leave_requests SET status = 'approved' WHERE id = ?", [id]);
    r.status = 'approved';
  }
  const days = fmtDateRuns(Array.from({ length: diffDays(r.from_date, r.to_date) + 1 }, (_, i) => addDays(r.from_date, i)));
  await tell(r.nurse_id, status === 'approved' ? 'Leave approved' : 'Leave not approved',
    status === 'approved' ? `${days}. No attendance needed.` : `${days}.${note ? ` Reason: ${stop(note)}` : ''} Please mark attendance.`, id);
  return { ok: true, leave: leaveOut({ ...r }) };
}

// { id, from, to, note }: removes the days from - to (default: all it still can) from approved leave, with the admin's
// reason (note, required), which the nurse sees on her leave card. Days before cancelFrom(now) cannot be removed. All days
// removed: the request shows cancelled. Some: it keeps the days left; days removed from the middle split it in two
// requests (the days before and the days after), so each card shows its own dates and day count. The rows
// it added to the Cradlewell leaves table are removed, shortened or split the same way (rows the dashboard made itself are
// left alone). The nurse gets a notification naming the days and the reason.
export async function cancelLeave(body, now) {
  const id = Number(body?.id), reason = String(body?.note ?? '').trim().slice(0, 120);
  if (!Number.isInteger(id)) throw fail(400, 'id is required.');
  if (reason.length < 3) throw fail(400, 'Please write the reason for removing this leave.');
  const [[r]] = await db().query('SELECT * FROM nurse_leave_requests WHERE id = ?', [id]);
  if (!r) throw fail(404, 'No such leave request.');
  if (r.status !== 'approved') throw fail(409, 'Only approved leave can be cancelled.');
  const first = r.from_date >= cancelFrom(now) ? r.from_date : cancelFrom(now);
  if (r.to_date < first) throw fail(409, 'This leave is already over, so it cannot be cancelled.');
  const from = body?.from ?? first, to = body?.to ?? r.to_date;
  if (!isDate(from) || !isDate(to) || from > to) throw fail(400, 'Choose the dates to remove: from - to.');
  if (from < first || to > r.to_date) throw fail(400, `Choose dates from ${fmtDateRuns([first])} to ${fmtDateRuns([r.to_date])}.`);
  const off = await weeklyOff(r.nurse_id);
  const removed = workDays(from, to, off);
  if (!removed.length) throw fail(400, 'Those dates are all weekly off days. Choose days she is on leave.');
  const all = workDays(r.from_date, r.to_date, off);
  const before = all.filter((d) => d < from), after = all.filter((d) => d > to), kept = [...before, ...after];
  const [keep, rest] = before.length ? [before, after] : [after, []]; // this request keeps these; rest becomes a new one
  // All its writes in one transaction: a failure part way leaves the request and the dashboard rows as they were.
  const c = await db().getConnection();
  try {
    await c.beginTransaction();
    // Only if nobody changed it meanwhile (a second click, another admin).
    const [u] = kept.length
      ? await c.query("UPDATE nurse_leave_requests SET from_date = ?, to_date = ?, note = ? WHERE id = ? AND status = 'approved' AND from_date = ? AND to_date = ?",
        [keep[0], keep[keep.length - 1], reason, id, r.from_date, r.to_date])
      : await c.query("UPDATE nurse_leave_requests SET status = 'cancelled', note = ?, decided_at = ? WHERE id = ? AND status = 'approved' AND from_date = ? AND to_date = ?",
        [reason, stamp(now), id, r.from_date, r.to_date]);
    if (u.affectedRows !== 1) throw fail(409, 'This leave was just changed. Please reload and try again.');
    const [rows] = await c.query('SELECT l.id, l.from_date, l.to_date, l.reason FROM nurse_leave_links k JOIN leaves l ON l.id = k.leave_id WHERE k.request_id = ?', [id]);
    let changed = false;
    for (const x of rows.filter((x) => x.from_date <= to && x.to_date >= from)) {
      changed = true;
      if (x.from_date >= from && x.to_date <= to) {
        await c.query('DELETE FROM leaves WHERE id = ?', [x.id]);
        await c.query('DELETE FROM nurse_leave_links WHERE leave_id = ?', [x.id]);
      } else if (x.from_date >= from) await c.query('UPDATE leaves SET from_date = ? WHERE id = ?', [addDays(to, 1), x.id]);
      else {
        await c.query('UPDATE leaves SET to_date = ? WHERE id = ?', [addDays(from, -1), x.id]);
        if (x.to_date > to) { // the removed days were in the middle of this row: the days after them get a row of their own
          const [ins] = await c.query("INSERT INTO leaves (pro_id, from_date, to_date, reason, kind) VALUES (?,?,?,?,'leave')", [r.nurse_id, addDays(to, 1), x.to_date, x.reason]);
          await c.query('INSERT INTO nurse_leave_links (request_id, leave_id) VALUES (?,?)', [id, ins.insertId]);
        }
      }
    }
    if (rest.length) { // the days after the removed ones: a request of their own, with the dashboard rows that hold them
      const [ins] = await c.query(`INSERT INTO nurse_leave_requests (nurse_id, from_date, to_date, type, reason, status, note, created_at, decided_at)
        VALUES (?,?,?,?,?,'approved',?,?,?)`, [r.nurse_id, rest[0], rest[rest.length - 1], r.type, r.reason, reason, r.created_at, r.decided_at]);
      await c.query(`UPDATE nurse_leave_links k JOIN leaves l ON l.id = k.leave_id SET k.request_id = ?
        WHERE k.request_id = ? AND l.from_date > ?`, [ins.insertId, id, to]);
    }
    if (changed) await bump(c);
    await c.commit();
  } catch (e) {
    await c.rollback().catch(() => {});
    throw e;
  } finally {
    c.release();
  }
  const [[updated]] = await db().query('SELECT * FROM nurse_leave_requests WHERE id = ?', [id]);
  await tell(r.nurse_id, kept.length ? 'Leave changed' : 'Leave cancelled',
    `${kept.length ? `${fmtDateRuns(removed)} removed.` : `${fmtDateRuns(removed)}.`} Reason: ${stop(reason)} Please mark attendance.`, id);
  return { ok: true, leave: leaveOut(updated) };
}

// Keeps approved requests in step with the Cradlewell dashboard. Leave deleted there: the request shows cancelled. Leave
// shortened or split there: the request shows the days still on leave. The nurse is told once (the note is the marker).
// Runs every minute and before leave lists are shown. Requests ended more than 31 days ago are left as they are.
// Why the care team removed leave on these days in the Cradlewell dashboard (it asks for a reason), or null.
// An older Cradlewell server without the leave_removals table: null.
async function removalReason(nurseId, days, since) {
  const [rows] = await db().query('SELECT reason FROM leave_removals WHERE pro_id = ? AND from_date <= ? AND to_date >= ? AND created_at >= ? ORDER BY id DESC LIMIT 1',
    [nurseId, days[days.length - 1], days[0], since]).catch(() => [[]]);
  return rows[0]?.reason ?? null;
}

export async function syncLeaves(now, nurseId = null) {
  const [reqs] = await db().query(`SELECT * FROM nurse_leave_requests WHERE status = 'approved' AND to_date >= ?${nurseId ? ' AND nurse_id = ?' : ''}`,
    [addDays(now.date, -31), ...(nurseId ? [nurseId] : [])]);
  // Their nurses' leave rows and weekly off days, read once for all the requests (not once per request every minute).
  const ids = [...new Set(reqs.map((r) => r.nurse_id))];
  const [allRows] = ids.length ? await db().query("SELECT pro_id, from_date, to_date FROM leaves WHERE pro_id IN (?) AND kind = 'leave' AND to_date >= ?",
    [ids, reqs.reduce((a, r) => (r.from_date < a ? r.from_date : a), reqs[0].from_date)]) : [[]];
  const [pros] = ids.length ? await db().query('SELECT id, weekly_off FROM professionals WHERE id IN (?)', [ids]) : [[]];
  const offOf = new Map(pros.map((p) => [p.id, offDays(p.weekly_off)]));
  for (const r of reqs) {
    const rows = allRows.filter((x) => x.pro_id === r.nurse_id && x.from_date <= r.to_date && x.to_date >= r.from_date);
    const off = offOf.get(r.nurse_id) ?? offDays(null); // her weekly off days were never added, so they are not missing
    const all = workDays(r.from_date, r.to_date, off), kept = all.filter((d) => rows.some((x) => d >= x.from_date && d <= x.to_date));
    if (kept.length === all.length) continue;
    const gone = all.filter((d) => !kept.includes(d));
    const why = await removalReason(r.nurse_id, gone, r.decided_at ?? r.created_at);
    const said = why ? ` Reason: ${stop(why)}` : '';
    if (!kept.length) {
      const [u] = await db().query("UPDATE nurse_leave_requests SET status = 'cancelled', note = ?, decided_at = ? WHERE id = ? AND status = 'approved' AND from_date = ? AND to_date = ?",
        [why ?? 'Cancelled by Cradlewell admin.', stamp(now), r.id, r.from_date, r.to_date]);
      if (u.affectedRows === 1) await tell(r.nurse_id, 'Leave cancelled', `${fmtDateRuns(all)}.${said} Please mark attendance.`, r.id);
      continue;
    }
    const from = kept[0], to = kept[kept.length - 1];
    const gaps = kept.length !== workDays(from, to, off).length;
    const note = why ?? (gaps ? `Changed by Cradlewell admin: leave on ${fmtDateRuns(kept)} only.` : r.note);
    if (from === r.from_date && to === r.to_date && note === r.note) continue;
    const [u] = await db().query("UPDATE nurse_leave_requests SET from_date = ?, to_date = ?, note = ? WHERE id = ? AND status = 'approved' AND from_date = ? AND to_date = ?",
      [from, to, note, r.id, r.from_date, r.to_date]);
    if (u.affectedRows === 1) await tell(r.nurse_id, 'Leave changed', `Now ${fmtDateRuns(kept)}.${said} Mark attendance on other days.`, r.id);
  }
  await db().query('DELETE k FROM nurse_leave_links k LEFT JOIN leaves l ON l.id = k.leave_id WHERE l.id IS NULL');
}

// From REMIND_AT until the window closes: one reminder to each nurse using the app who has not marked today (not on her
// weekly off or leave). Recorded in nurse_alerts first, so it is sent once a day; runs with the minute tick.
export async function attendanceReminderPass(now) {
  if (now.time < REMIND_AT || now.time >= CLOSES) return [];
  const [nurses] = await db().query(`SELECT s.nurse_id, p.weekly_off FROM nurse_attendance_start s
    JOIN professionals p ON p.id = s.nurse_id AND p.kind = 'nurse' AND p.active = 1
    JOIN nurse_app_links l ON l.nurse_id = s.nurse_id AND l.state = 'approved'
    LEFT JOIN nurse_attendance a ON a.nurse_id = s.nurse_id AND a.date = ?
    LEFT JOIN nurse_alerts x ON x.booking_id = 'attendance' AND x.date = ? AND x.nurse_id = s.nurse_id AND x.kind = 'attend'
    WHERE s.from_date <= ? AND a.nurse_id IS NULL AND x.nurse_id IS NULL`, [now.date, now.date, now.date]);
  const due = [];
  for (const x of nurses) {
    if (offDays(x.weekly_off).has(dow(now.date))) continue;
    if (inRange((await away(x.nurse_id, now.date, now.date)).leave, now.date)) continue;
    const [r] = await db().query("INSERT IGNORE INTO nurse_alerts (booking_id, date, nurse_id, kind, sent_at) VALUES ('attendance', ?, ?, 'attend', NOW())", [now.date, x.nurse_id]);
    if (r.affectedRows === 1) due.push(x.nurse_id);
  }
  if (!due.length) return [];
  const note = { title: 'Mark your attendance', body: `Mark it before ${fmtTime(CLOSES)} to avoid absent.` };
  await inboxAdd(due, { kind: 'attendance', ...note }); // also in her Notifications list in the app
  const devices = await devicesOf(due);
  const messages = devices.map((d) => ({ to: d.token, sound: 'default', channelId: 'default', priority: 'high',
    ...note, data: { kind: 'attendance' } }));
  // A push that fails is logged by push() and not tried again (the nurse_alerts rows stay): her Notifications list has it.
  if (messages.length) await push(messages);
  return messages;
}

// Visits still assigned to a nurse on her leave days (today on): cover is needed. { requestId: [{ date, start, end, family }] }
export async function leaveConflicts(now, ids = null) {
  const [rows] = await db().query(`SELECT r.id, s.date, s.start, s.end, cu.name AS family FROM nurse_leave_requests r
    JOIN nurse_shifts s ON s.nurse_id = r.nurse_id AND s.date BETWEEN r.from_date AND r.to_date
    LEFT JOIN customers cu ON cu.id = s.customer_id
    WHERE r.status IN ('pending', 'approved') AND r.to_date >= ? AND s.date >= ?${ids ? ' AND r.id IN (?)' : ''}
    ORDER BY s.date, s.start`, [now.date, now.date, ...(ids ? [ids] : [])]);
  const out = {};
  for (const x of rows) (out[x.id] ??= []).push({ date: x.date, start: x.start, end: x.end, family: x.family ?? 'Family' });
  return out;
}
