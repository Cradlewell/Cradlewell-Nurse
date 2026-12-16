// The care team's dashboard on /admin: one day's attendance and visits, and the nurse list with a month's counts.
// Read-only: approvals stay in attendance.mjs (leave) and profile-edit.mjs (profile edits).
import { db, addDays, absMin, pinOpensAbs, OVERDUE_AFTER_MIN } from './lib.mjs';
import { CLOSES, OPENS, leaveConflicts, dayStatus, offDays } from './attendance.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const isDate = (d) => /^20\d\d-\d\d-\d\d$/.test(d ?? '') && addDays(d, 0) === d;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

async function activeNurses() {
  const [rows] = await db().query(`SELECT p.id, p.name, p.phone, p.email, p.weekly_off, p.staff_id, l.state AS app, l.linked_at, s.from_date AS since
    FROM professionals p LEFT JOIN nurse_app_links l ON l.nurse_id = p.id LEFT JOIN nurse_attendance_start s ON s.nurse_id = p.id
    WHERE p.kind = 'nurse' AND p.active = 1 ORDER BY p.sort_order, p.name`);
  return rows.map((r) => ({ ...r, off: offDays(r.weekly_off) }));
}

// Every nurse's status on each day from..to, by the same rule as her own Attendance screen (dayStatus).
async function statuses(nurses, from, to, now) {
  const ids = nurses.map((n) => n.id);
  const out = new Map(nurses.map((n) => [n.id, new Map()]));
  if (!ids.length) return out;
  const [[marks], [leaves]] = await Promise.all([
    db().query('SELECT nurse_id, date, status, marked_at FROM nurse_attendance WHERE nurse_id IN (?) AND date BETWEEN ? AND ?', [ids, from, to]),
    db().query('SELECT pro_id AS nurse_id, from_date, to_date, kind FROM leaves WHERE pro_id IN (?) AND from_date <= ? AND to_date >= ?', [ids, to, from]),
  ]);
  const range = (x) => ({ from: x.from_date, to: x.to_date });
  for (const n of nurses) {
    const mine = leaves.filter((x) => x.nurse_id === n.id);
    const ctx = { now, start: n.since ?? '9999-12-31', off: n.off, // not using the app yet: every day is 'none'
      leave: mine.filter((x) => x.kind !== 'absence').map(range), absence: mine.filter((x) => x.kind === 'absence').map(range),
      marks: new Map(marks.filter((m) => m.nurse_id === n.id).map((m) => [m.date, m])) };
    for (let d = from; d <= to; d = addDays(d, 1)) {
      out.get(n.id).set(d, { status: dayStatus(d, ctx), markedAt: ctx.marks.get(d)?.marked_at?.slice(11, 16) ?? null });
    }
  }
  return out;
}

// completed | in-service | overdue (ended over OVERDUE_AFTER_MIN ago, not checked out) | late (started, not checked in)
// | missed (ended, never checked in) | scheduled
function visitState(v, now) {
  const at = absMin(now.date, now.time);
  if (v.checkedOutAt) return 'completed';
  if (v.checkedInAt) return at >= pinOpensAbs(v, 'check-out', 0) + OVERDUE_AFTER_MIN ? 'overdue' : 'in-service';
  if (at >= pinOpensAbs(v, 'check-out', 0)) return 'missed';
  if (at >= absMin(v.date, v.start)) return 'late';
  return 'scheduled';
}

// Visits with their family, nurse, cover and check-in/out.
const VISITS = `SELECT s.booking_id, s.date, s.start, s.end, s.shift_type, s.nurse_id, s.original_nurse_id,
    p.name AS nurse, op.name AS cover_name, cu.name AS family, cu.area, b.option_label, c.checked_in_at, c.checked_out_at
  FROM nurse_shifts s LEFT JOIN professionals p ON p.id = s.nurse_id LEFT JOIN professionals op ON op.id = s.original_nurse_id
  LEFT JOIN customers cu ON cu.id = s.customer_id LEFT JOIN bookings b ON b.id = s.booking_id
  LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date`;
function toVisit(r, now) {
  const v = { bookingId: r.booking_id, date: r.date, start: r.start, end: r.end, shiftType: r.shift_type,
    nurseId: r.nurse_id, nurse: r.nurse ?? r.nurse_id, coverFor: r.cover_name ?? null,
    family: r.family ?? 'Family', area: r.area ?? '', care: r.option_label ?? 'Newborn nursing',
    checkedInAt: r.checked_in_at?.slice(11, 16) ?? null, checkedOutAt: r.checked_out_at?.slice(11, 16) ?? null };
  return { ...v, state: visitState(v, now) };
}

// GET /api/admin/day?date=YYYY-MM-DD (default today): attendance of every nurse, the day's visits, and what waits.
export async function adminDay(date, now) {
  const d = date || now.date;
  if (!isDate(d)) throw fail(400, 'date must be YYYY-MM-DD.');
  const nurses = await activeNurses();
  const st = await statuses(nurses, d, d, now);
  const [rows] = await db().query(`${VISITS} WHERE s.date = ? ORDER BY s.start, p.name`, [d]);
  // Visits still open (checked in, not out) from the last two days, wherever the day shown is.
  const [openRows] = await db().query(`${VISITS} WHERE s.date BETWEEN ? AND ? AND c.checked_in_at IS NOT NULL AND c.checked_out_at IS NULL ORDER BY s.date, s.start`,
    [addDays(now.date, -2), now.date]);
  const visits = rows.map((r) => toVisit(r, now));
  const overdue = openRows.map((r) => toVisit(r, now)).filter((v) => v.state === 'overdue');
  // Leave (waiting or approved) with visits still assigned to her on those days.
  const clash = await leaveConflicts(now);
  const [reqs] = Object.keys(clash).length ? await db().query(`SELECT r.id, r.status, r.from_date, r.to_date, p.name FROM nurse_leave_requests r
    LEFT JOIN professionals p ON p.id = r.nurse_id WHERE r.id IN (?)`, [Object.keys(clash).map(Number)]) : [[]];
  const [[[{ leave }]], [[{ edit }]]] = await Promise.all([
    db().query("SELECT COUNT(*) AS `leave` FROM nurse_leave_requests WHERE status = 'pending'"),
    db().query("SELECT COUNT(*) AS edit FROM nurse_profile_changes WHERE status = 'pending'"),
  ]);
  return {
    now, date: d, window: { opens: OPENS, closes: CLOSES },
    nurses: nurses.map((n) => ({ id: n.id, name: n.name, phone: n.phone ?? '', app: n.app ?? null, since: n.since ?? null, ...st.get(n.id).get(d) })),
    visits, overdue, overdueAfter: OVERDUE_AFTER_MIN, pending: { leave, edit },
    leaveConflicts: reqs.map((r) => ({ id: r.id, status: r.status, from: r.from_date, to: r.to_date, nurse: r.name ?? '', visits: clash[r.id] })),
  };
}

// GET /api/admin/nurses?month=YYYY-MM (default this month): every active nurse with her month's attendance (counts and
// each day's status) and visits.
export async function adminNurses(month, now) {
  const m = month || now.date.slice(0, 7);
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(m)) throw fail(400, 'month must be YYYY-MM.');
  const from = `${m}-01`, to = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  const nurses = await activeNurses();
  const st = await statuses(nurses, from, to, now);
  const [visits] = await db().query(`SELECT nurse_id, COUNT(*) AS n, SUM(c.checked_out_at IS NOT NULL) AS done FROM nurse_shifts s
    LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date WHERE s.date BETWEEN ? AND ? GROUP BY nurse_id`, [from, to]);
  const vis = new Map(visits.map((v) => [v.nurse_id, v]));
  return {
    now, month: m,
    nurses: nurses.map((n) => {
      const days = [...st.get(n.id).values()];
      const c = (s) => days.filter((x) => x.status === s).length;
      return { id: n.id, name: n.name, phone: n.phone ?? '', email: n.email ?? '', staffId: n.staff_id ?? '', // the Nurse ID typed in the Cradlewell dashboard
        app: n.app ?? null, linkedAt: n.linked_at ?? null, since: n.since ?? null,
        weeklyOff: [...n.off].sort().map((x) => DAYS[x]),
        today: st.get(n.id).get(now.date)?.status ?? null,
        counts: { present: c('present'), absent: c('absent'), leave: c('leave') },
        days: days.map((x) => x.status), // day 1..last of the month, for the month grid on Attendance
        times: days.map((x) => x.markedAt), // the time she was marked present, 'HH:MM' (null: none)
        visits: Number(vis.get(n.id)?.n ?? 0), visitsDone: Number(vis.get(n.id)?.done ?? 0) };
    }),
  };
}

// GET /api/admin/visits?month=YYYY-MM (default this month): every visit of the month, for the Schedules month list.
export async function adminVisits(month, now) {
  const m = month || now.date.slice(0, 7);
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(m)) throw fail(400, 'month must be YYYY-MM.');
  const from = `${m}-01`, to = addDays(`${addDays(from, 31).slice(0, 7)}-01`, -1);
  const [rows] = await db().query(`${VISITS} WHERE s.date BETWEEN ? AND ? ORDER BY s.date, s.start, p.name`, [from, to]);
  return { now, month: m, visits: rows.map((r) => toVisit(r, now)) };
}
