// Test for daily attendance and leave requests, against a TEST copy of the Cradlewell database (never the live one).
// Run: MYSQL_DATABASE=cradlewell_test npm run test:attendance
// Uses days in February 2030 with a fixed clock, and removes what it wrote at the end.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const UPLOADS = mkdtempSync(join(tmpdir(), 'nurse-uploads-'));

const DB = process.env.MYSQL_DATABASE;
if (!DB || !/test/.test(DB)) { console.error('Set MYSQL_DATABASE to a test database (its name must contain "test").'); process.exit(1); }
const { db, mobile10, addDays, dow } = await import('./lib.mjs');

const [[p]] = await db().query("SELECT id, phone, weekly_off FROM professionals WHERE kind = 'nurse' AND active = 1 ORDER BY id LIMIT 1");
assert.ok(p, 'The test database has no active nurse.');
const oldPhone = p.phone;
const phone = mobile10(p.phone).length === 10 ? p.phone : '9000000001';
await db().query('UPDATE professionals SET phone = ? WHERE id = ?', [phone, p.id]);
const off = new Set((typeof p.weekly_off === 'string' ? JSON.parse(p.weekly_off) : p.weekly_off) ?? [0]);
// Four working days in a row (no weekly off), from early February 2030.
let d1 = '2030-02-04';
const working = (d) => !off.has(dow(d));
while (![0, 1, 2, 3].every((i) => working(addDays(d1, i)))) d1 = addDays(d1, 1);
const [d2, d3, d4] = [1, 2, 3].map((i) => addDays(d1, i));
const offDay = [...Array(14).keys()].map((i) => addDays('2030-02-01', i)).find((d) => !working(d));

const [[oldStart]] = await db().query('SELECT from_date FROM nurse_attendance_start WHERE nurse_id = ?', [p.id]);
const cleanup = async () => {
  await db().query("DELETE FROM nurse_attendance WHERE nurse_id = ? AND date BETWEEN '2030-02-01' AND '2030-02-28'", [p.id]);
  const [reqs] = await db().query(`SELECT k.leave_id FROM nurse_leave_links k JOIN nurse_leave_requests r ON r.id = k.request_id
    WHERE r.nurse_id = ? AND r.from_date >= '2030-02-01' AND r.from_date <= '2030-02-28'`, [p.id]).catch(() => [[]]);
  for (const r of reqs) if (r.leave_id) await db().query('DELETE FROM leaves WHERE id = ?', [r.leave_id]);
  await db().query("DELETE FROM leaves WHERE pro_id = ? AND from_date BETWEEN '2030-02-01' AND '2030-02-28'", [p.id]);
  await db().query("DELETE k FROM nurse_leave_links k LEFT JOIN leaves l ON l.id = k.leave_id WHERE l.id IS NULL").catch(() => {});
  await db().query("DELETE FROM nurse_leave_requests WHERE nurse_id = ? AND from_date >= '2030-02-01' AND from_date <= '2030-02-28'", [p.id]);
  await db().query('DELETE FROM nurse_attendance_start WHERE nurse_id = ?', [p.id]);
  await db().query("DELETE FROM nurse_shifts WHERE booking_id = 'CLASH-TEST'");
  await db().query("DELETE FROM nurse_devices WHERE token = 'ExponentPushToken[attendance-test]'");
  await db().query("DELETE FROM nurse_alerts WHERE booking_id = 'attendance' AND nurse_id = ? AND date BETWEEN '2030-02-01' AND '2030-02-28'", [p.id]).catch(() => {});
  await db().query('DELETE FROM nurse_edit_requests WHERE nurse_id = ?', [p.id]).catch(() => {}); // the tables appear on the server's first start
  await db().query('DELETE FROM nurse_profile_changes WHERE nurse_id = ?', [p.id]).catch(() => {});
};
await cleanup();

const fake = createServer((req, res) => {
  res.writeHead(req.headers.authorization === 'Bearer good' ? 200 : 401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ profile: { phoneNumber: mobile10(phone), fullName: 'Test nurse' } }));
}).listen(5197);

const PORT = 5182;
const ADMIN = 'test-admin-password';
let server;
async function at(clock) {
  server?.kill();
  server = spawn(process.execPath, ['server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: String(PORT), NURSE_BACKEND_URL: 'http://localhost:5197', NURSE_LINK_TRUST_APP: '1', NURSE_PUSH_TEST: '1',
      NURSE_FIXED_CLOCK: clock, NURSE_ALERT_TICK_MS: '300', NURSE_ADMIN_PASSWORD: ADMIN, NURSE_ADMIN_EMAIL: 'care@example.test', NURSE_UPLOADS_DIR: UPLOADS } });
  await new Promise((ok) => server.stdout.on('data', (x) => String(x).includes('Nurse server on') && ok()));
}
const call = async (path, { method = 'GET', body, token, headers = {} } = {}) => {
  const r = await fetch(`http://localhost:${PORT}${path}`, { method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }), ...headers },
    ...(body && { body: JSON.stringify(body) }) });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: r.status, auth: r.headers.get('www-authenticate'), ...data };
};
const admin = { Authorization: `Basic ${Buffer.from(`Care@Example.test:${ADMIN}`).toString('base64')}` };
const wrongEmail = { Authorization: `Basic ${Buffer.from(`someone@example.test:${ADMIN}`).toString('base64')}` };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

let passed = 0;
const ok = (name) => { passed += 1; console.log(`ok  ${name}`); };
try {
  // Day 1, 7:30 AM: not open yet.
  await at(`${d1}T06:30`);
  const { nurse } = await call('/api/app/nurse/link', { method: 'POST', body: { token: 'good' } });
  const token = nurse.token;
  const month = d1.slice(0, 7);
  let a = await call(`/api/app/nurse/attendance?month=${month}`, { token });
  assert.equal(a.today.state, 'before'); ok('before 7 AM: the card shows, not open yet');
  assert.equal((await call('/api/app/nurse/attendance', { method: 'POST', token })).status, 409); ok('marking before 7 AM is refused');
  const before = a.days.find((x) => x.date < d1 && working(x.date));
  if (before) { assert.equal(before.status, 'none'); ok('days before she started are not absent'); }
  if (offDay) { assert.equal(a.days.find((x) => x.date === offDay).status, 'off'); ok('weekly off day shows as off'); }
  // Leave for today asked before she checks in (approved below, after she has checked in).
  const today0 = await call('/api/app/nurse/leaves', { method: 'POST', token, body: { from: d1, to: d1, type: 'personal', reason: 'Asked early' } });
  assert.equal(today0.leave?.status, 'pending'); ok('leave for today can be asked before checking in');

  // Day 1, 8:30 AM: open; marks; then the card is gone (state marked).
  await at(`${d1}T07:30`);
  a = await call(`/api/app/nurse/attendance?month=${month}`, { token });
  assert.equal(a.today.state, 'open'); ok('7:30 AM: open');
  const m = await call('/api/app/nurse/attendance', { method: 'POST', token });
  assert.equal(m.ok, true); assert.equal(m.markedAt, '07:30'); ok('marked present at 7:30');
  a = await call(`/api/app/nurse/attendance?month=${month}`, { token });
  assert.equal(a.today.state, 'marked'); assert.equal(a.counts.present, 1); ok('after marking: state marked, 1 present');
  assert.equal((await call('/api/app/nurse/attendance', { method: 'POST', token })).already, true); ok('marking twice is harmless');
  // She checked in today, so leave starting today cannot be approved now; it can still be rejected.
  const decide0 = (decision) => call('/api/admin/leave-requests/decide', { method: 'POST', headers: { ...admin, 'X-Admin': '1' }, body: { id: today0.leave.id, decision } });
  const late0 = await decide0('approve');
  assert.equal(late0.status, 409); assert.match(late0.error, /checked in today/); ok('approving leave from today after she checked in is refused');
  assert.equal((await decide0('reject')).ok, true); ok('that request can still be rejected');

  // Day 2, 8:40 AM: not marked yet, so one reminder (also not repeated after a restart).
  const phoneTok = 'ExponentPushToken[attendance-test]';
  assert.equal((await call('/api/app/nurse/device', { method: 'POST', token, body: { pushToken: phoneTok } })).ok, true);
  const reminders = async () => (await call(`/api/test/nurse-alerts?to=${encodeURIComponent(phoneTok)}`, { method: 'POST' })).sent.filter((x) => x.data.kind === 'attendance');
  await at(`${d2}T08:20`);
  await wait(800);
  assert.equal((await reminders()).length, 0); ok('reminder: not before 8:30');
  await at(`${d2}T08:40`);
  await wait(800);
  const rem = await reminders();
  assert.equal(rem.length, 1); assert.match(rem[0].body, /9:00 AM/); ok('reminder: sent at 8:40 to a nurse who has not marked');
  await at(`${d2}T08:50`);
  await wait(800);
  assert.equal((await reminders()).length, 0); ok('reminder: sent once a day');

  // Day 2, 10:30 AM: not marked, so absent (written by the minute tick).
  await at(`${d2}T09:30`);
  await wait(1200);
  const [[row]] = await db().query('SELECT status FROM nurse_attendance WHERE nurse_id = ? AND date = ?', [p.id, d2]);
  assert.equal(row?.status, 'absent'); ok('after 9 AM: an unmarked day is written as absent');
  a = await call(`/api/app/nurse/attendance?month=${month}`, { token });
  assert.equal(a.today.state, 'closed'); assert.equal(a.counts.absent, 1); ok('state closed, 1 absent');
  assert.equal((await call('/api/app/nurse/attendance', { method: 'POST', token })).status, 409); ok('marking after 9 AM is refused');

  // Leave requests.
  const bad = (body) => call('/api/app/nurse/leaves', { method: 'POST', token, body });
  assert.equal((await bad({ from: d3, to: d4, type: 'holiday', reason: 'x y z' })).status, 400); ok('an unknown leave type is refused');
  assert.equal((await bad({ from: d1, to: d1, type: 'sick', reason: 'Unwell' })).status, 400); ok('leave in the past is refused');
  assert.equal((await bad({ from: d4, to: d3, type: 'sick', reason: 'Unwell' })).status, 400); ok('to before from is refused');
  assert.equal((await bad({ from: d3, to: d4, type: 'sick', reason: '' })).status, 400); ok('a missing reason is refused');
  const req1 = await bad({ from: d3, to: d4, type: 'sick', reason: 'Fever' });
  assert.equal(req1.leave.status, 'pending'); ok('sick leave asked, pending');
  assert.equal((await bad({ from: d4, to: d4, type: 'personal', reason: 'Family' })).status, 409); ok('overlapping leave is refused');
  const req2 = await bad({ from: d2, to: d2, type: 'emergency', reason: 'Hospital visit' });
  assert.equal(req2.leave.type, 'emergency'); ok('emergency leave for today is allowed');

  // The care team's page.
  const raw = (path, init = {}) => fetch(`http://localhost:${PORT}${path}`, { redirect: 'manual', ...init });
  const page = await raw('/admin');
  assert.equal(page.status, 302); assert.equal(page.headers.get('location'), '/admin/login'); ok('admin page sends you to sign in');
  assert.match(await (await raw('/admin/login')).text(), /Admin sign in/); ok('the sign-in page opens');
  const login = (email, password, extra = { 'X-Admin': '1' }) => raw('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify({ email, password }) });
  assert.equal((await login('care@example.test', 'wrong-password')).status, 401); ok('sign in: wrong password refused');
  assert.equal((await login('other@example.test', ADMIN)).status, 401); ok('sign in: wrong email refused');
  assert.equal((await login('care@example.test', 'é'.repeat(ADMIN.length))).status, 401);
  assert.equal((await raw('/api/admin/nurses', { headers: { Authorization: `Basic ${Buffer.from(`care@example.test:${'é'.repeat(ADMIN.length)}`).toString('base64')}` } })).status, 401);
  ok('sign in: a guess with accented letters is a plain wrong password (its length tells nothing)');
  assert.equal((await login('care@example.test', ADMIN, {})).status, 403); ok('sign in: needs X-Admin');
  const good = await login(' Care@Example.test ', ADMIN);
  const cookie = (good.headers.get('set-cookie') ?? '').split(';')[0];
  assert.equal(good.status, 200); assert.match(good.headers.get('set-cookie') ?? '', /HttpOnly; SameSite=Strict/); ok('sign in: right email and password');
  assert.match(await (await raw('/admin', { headers: { Cookie: cookie } })).text(), /Nurse admin portal/); ok('signed in: the page opens');
  assert.equal((await raw('/admin/login', { headers: { Cookie: cookie } })).status, 302); ok('signed in: the sign-in page moves on');
  assert.equal((await raw('/api/admin/leave-requests', { headers: { Cookie: cookie } })).status, 200); ok('signed in: the list loads');
  assert.equal((await raw('/admin', { headers: { Cookie: `${cookie.split('.')[0]}.forged` } })).status, 302); ok('a forged session is refused');
  const out = await raw('/api/admin/logout', { method: 'POST', headers: { Cookie: cookie, 'X-Admin': '1' } });
  assert.match(out.headers.get('set-cookie') ?? '', /Max-Age=0/); ok('sign out clears the session');
  assert.match((await call('/admin', { headers: admin })).text, /Nurse admin portal/); ok('admin page opens with the password');
  assert.equal((await call('/api/admin/leave-requests', { headers: wrongEmail })).status, 401); ok('admin list refuses the right password with a wrong email');
  const list = await call('/api/admin/leave-requests', { headers: admin });
  assert.ok(list.leaves.some((l) => l.id === req1.leave.id)); ok('admin sees the request');
  assert.equal((await call('/api/admin/leave-requests/decide', { method: 'POST', headers: admin, body: { id: req1.leave.id, decision: 'approve' } })).status, 403);
  ok('a decision without X-Admin is refused');
  const dec = (id, decision, note) => call('/api/admin/leave-requests/decide', { method: 'POST', headers: { ...admin, 'X-Admin': '1' }, body: { id, decision, note } });
  const version = async () => (await db().query("SELECT v FROM meta WHERE k = 'version'"))[0][0]?.v ?? 0;
  const v0 = await version();
  assert.equal((await dec(req1.leave.id, 'approve')).ok, true); ok('approved');
  assert.ok((await version()) > v0); ok('approving tells the Cradlewell app to reload');
  assert.equal((await dec(req1.leave.id, 'reject')).status, 409); ok('a request is answered once');
  const [[lv]] = await db().query('SELECT l.kind FROM nurse_leave_links k JOIN leaves l ON l.id = k.leave_id WHERE k.request_id = ?', [req1.leave.id]);
  assert.equal(lv?.kind, 'leave'); ok('approved leave is in the Cradlewell leaves table');
  // Emergency leave for day 2 approved after day 2 was written absent: the absent mark goes.
  assert.equal((await dec(req2.leave.id, 'approve')).ok, true);
  a = await call(`/api/app/nurse/attendance?month=${month}`, { token });
  assert.equal(a.days.find((x) => x.date === d2).status, 'leave'); assert.equal(a.today.state, 'leave'); ok('leave approved later replaces absent');
  const mine = await call('/api/app/nurse/leaves', { token });
  assert.equal(mine.leaves.find((l) => l.id === req1.leave.id).status, 'approved'); ok('the nurse sees approved');

  // The dashboard: today's board and the nurse list.
  assert.equal((await call('/api/admin/day')).status, 401); ok('dashboard: needs sign-in');
  const board = await call('/api/admin/day', { headers: admin });
  assert.equal(board.date, d2); assert.equal(board.nurses.find((x) => x.id === p.id)?.status, 'leave'); ok('dashboard: today shows her on leave');
  assert.ok(Array.isArray(board.visits) && typeof board.pending.leave === 'number' && typeof board.pending.edit === 'number'); ok('dashboard: visits and waiting counts');
  assert.equal((await call(`/api/admin/day?date=${d1}`, { headers: admin })).nurses.find((x) => x.id === p.id)?.status, 'present'); ok('dashboard: an earlier day shows present');
  assert.equal((await call('/api/admin/day?date=2030-02-31', { headers: admin })).status, 400); ok('dashboard: a wrong date is refused');
  const team = await call(`/api/admin/nurses?month=${month}`, { headers: admin });
  const me = team.nurses.find((x) => x.id === p.id);
  assert.equal(me.today, 'leave'); assert.ok(me.counts.present >= 1 && me.counts.leave >= 1); ok('dashboard: nurse list with month counts');
  assert.equal((await call('/api/admin/nurses?month=2030-13', { headers: admin })).status, 400); ok('dashboard: a wrong month is refused');

  // Day 3, 8:30 AM: on approved leave, so no card and no marking.
  await at(`${d3}T07:30`);
  a = await call(`/api/app/nurse/attendance?month=${month}`, { token });
  assert.equal(a.today.state, 'leave'); ok('on approved leave: no attendance card');
  assert.equal((await call('/api/app/nurse/attendance', { method: 'POST', token })).status, 409); ok('marking on leave is refused');
  await wait(1000);
  const [[none]] = await db().query('SELECT status FROM nurse_attendance WHERE nurse_id = ? AND date = ?', [p.id, d3]);
  assert.equal(none, undefined); ok('leave days are not written absent');

  // Rejected: still needs attendance.
  const d5 = addDays(d4, 7);
  const req3 = await call('/api/app/nurse/leaves', { method: 'POST', token, body: { from: d5, to: d5, type: 'personal', reason: 'Family commitment' } });
  assert.equal((await dec(req3.leave.id, 'reject', 'Short staffed that day')).ok, true);
  const after = await call('/api/app/nurse/leaves', { token });
  const r3 = after.leaves.find((l) => l.id === req3.leave.id);
  assert.equal(r3.status, 'rejected'); assert.equal(r3.note, 'Short staffed that day'); ok('rejected with a note');

  // Overlap: days already on leave in the Cradlewell dashboard are skipped; the rest get their own rows.
  const [d6, d7, d8] = [11, 12, 13].map((i) => addDays(d4, i)); // Monday to Wednesday (no weekly off)
  await db().query("INSERT INTO leaves (pro_id, from_date, to_date, reason, kind) VALUES (?,?,?,'Set in the dashboard','leave')", [p.id, d7, d7]);
  const req4 = await call('/api/app/nurse/leaves', { method: 'POST', token, body: { from: d6, to: d8, type: 'personal', reason: 'Wedding' } });
  assert.equal((await dec(req4.leave.id, 'approve')).ok, true);
  const rowsFor = async () => (await db().query('SELECT from_date AS f, to_date AS t, reason FROM leaves WHERE pro_id = ? AND from_date BETWEEN ? AND ? ORDER BY from_date', [p.id, d6, d8]))[0];
  let lrows = await rowsFor();
  assert.deepEqual(lrows.map((x) => `${x.f}:${x.t}`), [`${d6}:${d6}`, `${d7}:${d7}`, `${d8}:${d8}`]); ok('overlap: only the days not already on leave are added');
  const [links] = await db().query('SELECT leave_id FROM nurse_leave_links WHERE request_id = ?', [req4.leave.id]);
  assert.equal(links.length, 2); ok('overlap: both added rows are linked to the request');
  const { taken } = await call('/api/app/nurse/leaves', { token });
  assert.ok(taken.some((x) => x.from === d6 && x.to === d8) && taken.some((x) => x.from <= d7 && x.to >= d7)); ok('taken: days already on leave are sent to the app');

  // Weekly off: leave cannot start or end on it, and a leave over it leaves that day out.
  let w = addDays(d4, 21);
  while (!working(w) || working(addDays(w, 1))) w = addDays(w, 1); // a working day with her weekly off after it
  const [wOff, wAfter] = [addDays(w, 1), addDays(w, 2)];
  const onOff = await call('/api/app/nurse/leaves', { method: 'POST', token, body: { from: wOff, to: wOff, type: 'personal', reason: 'Rest day' } });
  assert.equal(onOff.status, 400); assert.match(onOff.error ?? onOff.message ?? '', /weekly off/); ok('weekly off: leave cannot start or end on it');
  const over = await call('/api/app/nurse/leaves', { method: 'POST', token, body: { from: w, to: wAfter, type: 'personal', reason: 'Trip home' } });
  assert.equal((await dec(over.leave.id, 'approve')).ok, true);
  const offRows = (await db().query('SELECT from_date AS f, to_date AS t FROM leaves WHERE pro_id = ? AND from_date BETWEEN ? AND ? ORDER BY from_date', [p.id, w, wAfter]))[0];
  assert.deepEqual(offRows.map((x) => `${x.f}:${x.t}`), [`${w}:${w}`, `${wAfter}:${wAfter}`]); ok('weekly off: approved leave leaves that day out');
  const still = (await call('/api/app/nurse/leaves', { token })).leaves.find((l) => l.id === over.leave.id);
  assert.equal(still.status, 'approved'); assert.equal(still.from, w); assert.equal(still.to, wAfter); assert.equal(still.note, null); ok('weekly off: the request is not shown as changed');
  assert.equal((await call('/api/admin/leave-requests/cancel', { method: 'POST', headers: { ...admin, 'X-Admin': '1' }, body: { id: over.leave.id, note: 'Test done' } })).ok, true);

  // Cancel: leave not started yet is cancelled whole; only its own rows leave the dashboard.
  const cancel = (id, note, headers = { ...admin, 'X-Admin': '1' }) => call('/api/admin/leave-requests/cancel', { method: 'POST', headers, body: { id, note } });
  assert.equal((await cancel(req4.leave.id, 'Plans changed', admin)).status, 403); ok('cancel: needs X-Admin');
  assert.equal((await cancel(req3.leave.id, 'Plans changed')).status, 409); ok('cancel: only approved leave');
  const listed = (await call('/api/admin/leave-requests', { headers: admin })).leaves;
  assert.equal(listed.find((l) => l.id === req4.leave.id).cancelFrom, d6); assert.equal(listed.find((l) => l.id === req3.leave.id).cancelFrom, null); ok('cancel: the list says what can be cancelled');
  const v1 = await version();
  const c4 = await cancel(req4.leave.id, 'Plans changed');
  assert.equal(c4.leave.status, 'cancelled'); assert.equal(c4.leave.note, 'Plans changed'); ok('cancel: future leave is cancelled whole');
  lrows = await rowsFor();
  assert.deepEqual(lrows.map((x) => x.reason), ['Set in the dashboard']); ok('cancel: its rows leave the dashboard, the dashboard\'s own row stays');
  assert.ok((await version()) > v1); ok('cancel: the Cradlewell app is told to reload');
  assert.notEqual((await call(`/api/admin/day?date=${d6}`, { headers: admin })).nurses.find((x) => x.id === p.id).status, 'leave'); ok('cancel: the day is no longer leave');
  assert.equal((await call('/api/app/nurse/leaves', { token })).leaves.find((l) => l.id === req4.leave.id).status, 'cancelled'); ok('cancel: the nurse sees cancelled');
  assert.equal((await cancel(req4.leave.id, 'Plans changed')).status, 409); ok('cancel: once');

  // Leave under way (day 3 of 3-4, after 9 AM): the rest is cancelled; it now ends today.
  await at(`${d3}T09:30`);
  const c1 = await cancel(req1.leave.id, 'Cover needed');
  assert.equal(c1.leave.status, 'approved'); assert.equal(c1.leave.to, d3); assert.equal(c1.leave.note, 'Cover needed'); ok('cancel: leave under way ends today');
  const [[short]] = await db().query('SELECT l.to_date FROM nurse_leave_links k JOIN leaves l ON l.id = k.leave_id WHERE k.request_id = ?', [req1.leave.id]);
  assert.equal(short.to_date, d3); ok('cancel: its dashboard row is shortened too');
  assert.equal((await cancel(req1.leave.id, 'Too late')).status, 409); ok('cancel: leave already over cannot be cancelled');

  // Cancel chosen days: a reason is needed, the dates must be in the leave, and days from the middle split it in two.
  let m1 = addDays(d4, 1);
  while (![0, 1, 2].every((i) => working(addDays(m1, i)))) m1 = addDays(m1, 1);
  const [m2, m3] = [addDays(m1, 1), addDays(m1, 2)];
  const req7 = await call('/api/app/nurse/leaves', { method: 'POST', token, body: { from: m1, to: m3, type: 'personal', reason: 'Travel' } });
  assert.equal((await dec(req7.leave.id, 'approve')).ok, true);
  const cancelDays = (body) => call('/api/admin/leave-requests/cancel', { method: 'POST', headers: { ...admin, 'X-Admin': '1' }, body: { id: req7.leave.id, ...body } });
  assert.equal((await cancelDays({ from: m2, to: m2, note: '' })).status, 400); ok('cancel days: a reason is needed');
  assert.equal((await cancelDays({ from: addDays(m1, -1), to: m2, note: 'Cover needed' })).status, 400); ok('cancel days: dates outside the leave are refused');
  const mid = await cancelDays({ from: m2, to: m2, note: 'Cover needed' });
  assert.equal(mid.leave.from, m1); assert.equal(mid.leave.to, m1); assert.equal(mid.leave.note, 'Cover needed'); ok('cancel days: the days before stay on this request, with the reason');
  const split = (await call('/api/app/nurse/leaves', { token })).leaves;
  const tail = split.find((l) => l.from === m3 && l.status === 'approved');
  assert.equal(tail?.to, m3); assert.equal(tail?.note, 'Cover needed'); ok('cancel days: the days after become their own approved leave');
  const mRows = (await db().query('SELECT from_date AS f, to_date AS t FROM leaves WHERE pro_id = ? AND from_date BETWEEN ? AND ? ORDER BY from_date', [p.id, m1, m3]))[0];
  assert.deepEqual(mRows.map((x) => `${x.f}:${x.t}`), [`${m1}:${m1}`, `${m3}:${m3}`]); ok('cancel days: the removed day leaves the dashboard');
  assert.equal((await cancel(tail.id, 'Not needed')).leave.status, 'cancelled'); ok('cancel days: the new part can be cancelled on its own');

  // An approval cut off by a server stop ('approving') is finished at the next start.
  const d12 = addDays(d4, 18);
  const req6 = await call('/api/app/nurse/leaves', { method: 'POST', token, body: { from: d12, to: d12, type: 'personal', reason: 'Exam' } });
  await db().query("UPDATE nurse_leave_requests SET status = 'approving', decided_at = NOW() - INTERVAL 2 MINUTE WHERE id = ?", [req6.leave.id]);
  await at(`${d3}T09:30`);
  const [[fin]] = await db().query('SELECT r.status, l.from_date FROM nurse_leave_requests r JOIN nurse_leave_links k ON k.request_id = r.id JOIN leaves l ON l.id = k.leave_id WHERE r.id = ?', [req6.leave.id]);
  assert.equal(fin?.status, 'approved'); assert.equal(fin?.from_date, d12); ok('an approval cut off by a stop is finished at start');

  // Leave changed in the Cradlewell dashboard itself: the nurse app follows it.
  const [d9, d10, d11] = [14, 15, 16].map((i) => addDays(d4, i));
  const req5 = await call('/api/app/nurse/leaves', { method: 'POST', token, body: { from: d9, to: d11, type: 'sick', reason: 'Surgery' } });
  // A visit assigned to her during that leave: the care team is warned, before and after approving.
  await db().query("INSERT INTO nurse_shifts (nurse_id, date, start, end, shift_type, customer_id, booking_id) VALUES (?,?,'10:00','14:00','day','CLASH-FAMILY','CLASH-TEST')", [p.id, d10]);
  const clashOf = async () => (await call('/api/admin/leave-requests', { headers: admin })).leaves.find((l) => l.id === req5.leave.id).conflicts;
  assert.deepEqual((await clashOf()).map((v) => v.date), [d10]); ok('clash: a waiting request lists the visits on those days');
  const brd = await call('/api/admin/day', { headers: admin });
  assert.equal(brd.leaveConflicts.find((c) => c.id === req5.leave.id)?.status, 'pending'); ok('clash: shown under needs attention');
  await dec(req5.leave.id, 'approve');
  assert.equal((await clashOf()).length, 1); ok('clash: after approving, cover is still needed');
  await db().query("DELETE FROM nurse_shifts WHERE booking_id = 'CLASH-TEST'");
  assert.equal((await clashOf()).length, 0); ok('clash: gone once the visit is moved to another nurse');
  const mineNow = async () => (await call('/api/app/nurse/leaves', { token })).leaves.find((l) => l.id === req5.leave.id);
  const dayOf = async (d) => (await call(`/api/admin/day?date=${d}`, { headers: admin })).nurses.find((x) => x.id === p.id).status;
  assert.equal((await mineNow()).status, 'approved'); assert.equal(await dayOf(d11), 'leave'); ok('dashboard sync: approved leave is leave');
  const [[row5]] = await db().query('SELECT leave_id FROM nurse_leave_links WHERE request_id = ?', [req5.leave.id]);
  await db().query('UPDATE leaves SET to_date = ? WHERE id = ?', [d10, row5.leave_id]);
  assert.notEqual(await dayOf(d11), 'leave'); ok('dashboard sync: a day taken off in the dashboard is no longer leave');
  let m5 = await mineNow();
  assert.equal(m5.status, 'approved'); assert.equal(m5.from, d9); assert.equal(m5.to, d10); ok('dashboard sync: shortened there, her request shows the new dates');
  await db().query('UPDATE leaves SET to_date = ? WHERE id = ?', [d9, row5.leave_id]);
  await db().query("INSERT INTO leaves (pro_id, from_date, to_date, reason, kind) VALUES (?,?,?,'Split','leave')", [p.id, d11, d11]);
  await db().query('UPDATE nurse_leave_requests SET to_date = ? WHERE id = ?', [d11, req5.leave.id]);
  m5 = await mineNow();
  assert.equal(m5.from, d9); assert.equal(m5.to, d11); assert.match(m5.note ?? '', /only/); ok('dashboard sync: a gap is explained in the note');
  await db().query('DELETE FROM leaves WHERE pro_id = ? AND from_date BETWEEN ? AND ?', [p.id, d9, d11]);
  m5 = await mineNow();
  assert.equal(m5.status, 'cancelled'); assert.match(m5.note, /Cradlewell admin/); ok('dashboard sync: deleted there, her request shows cancelled');
  assert.notEqual(await dayOf(d9), 'leave'); ok('dashboard sync: the days need attendance again');
  const [[orphan]] = await db().query('SELECT COUNT(*) AS n FROM nurse_leave_links WHERE request_id = ?', [req5.leave.id]);
  assert.equal(orphan.n, 0); ok('dashboard sync: links to deleted rows are cleared');

  // Profile changes: sent for approval, her profile untouched until the care team approves; then her app saves it.
  await db().query('DELETE FROM nurse_profile_changes WHERE nurse_id = ?', [p.id]);
  const pc = (path = '', body) => call(`/api/app/nurse/profile-change${path}`, { method: body ? 'POST' : 'GET', token, body });
  const decP = (id, decision, note) => call('/api/admin/profile-changes/decide', { method: 'POST', headers: { ...admin, 'X-Admin': '1' }, body: { id, decision, note } });
  // Her details as her Cradlewell record has them (the server takes Previous name, email, qualification, experience from it).
  await db().query("UPDATE professionals SET qualification = 'GNM', experience = 5 WHERE id = ?", [p.id]);
  const [[rec]] = await db().query('SELECT name, email FROM professionals WHERE id = ?', [p.id]);
  const F = { fullName: rec.name, email: rec.email ?? '', gender: 'Female', dob: '1990-01-01', qualification: 'GNM', specialization: 'Newborn care', experience: '5', address: 'Old street' };
  const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex');
  assert.equal((await pc()).state, 'none'); ok('profile change: none yet');
  assert.equal((await pc('', { before: { fields: F }, after: { fields: F } })).status, 400); ok('profile change: nothing changed is refused');
  const hidden = await pc('', { before: { fields: { ...F, qualification: 'MSc' } }, after: { fields: { ...F, qualification: 'MSc' } } });
  assert.deepEqual(hidden.change.changed, ['qualification']); assert.equal(hidden.change.before.fields.qualification, 'GNM');
  ok('profile change: Previous comes from her record, so a change cannot be hidden');
  assert.equal((await pc('', { before: { fields: F }, after: { fields: F }, photo: { name: 'x.png', data: Buffer.from('hello').toString('base64') } })).status, 400); ok('profile change: photo content is checked');
  // Documents only (My Documents: new files, nothing else changed): up to 10.
  const docs = (n) => Array.from({ length: n }, (_, i) => ({ name: `doc${i}.png`, data: PNG.toString('base64') }));
  assert.equal((await pc('', { before: { fields: F }, after: { fields: F }, documents: docs(11) })).status, 400); ok('profile change: more than 10 documents are refused');
  const pc_keepall = await pc('', { before: { fields: F, documents: ['/uploads/d.pdf'] }, after: { fields: F }, documents: docs(1) });
  assert.deepEqual(pc_keepall.change.after.documents.map((d) => d.name), ['d.pdf', 'doc0.png']); ok('profile change: new documents are added, hers are never dropped');
  assert.equal((await pc('', { before: { fields: F, documents: ['/uploads/d.pdf'] }, after: { fields: F }, documents: docs(10) })).status, 400); ok('profile change: hers and new together at most 10');
  const pc_docs = await pc('', { before: { fields: F }, after: { fields: F }, documents: docs(10) });
  assert.equal(pc_docs.state, 'pending'); assert.deepEqual(pc_docs.change.changed, ['documents']); assert.equal(pc_docs.change.after.documents.length, 10); ok('profile change: 10 documents, nothing else changed, go for approval');
  // My Documents: keep hers and add new ones (only the new ones are sent), or delete one (keep the rest, send none).
  const HAS = ['/uploads/a.pdf', '/uploads/b.pdf'];
  const pc_add = await pc('', { before: { fields: F, documents: HAS }, after: { fields: F, keep: HAS }, documents: docs(1) });
  assert.deepEqual(pc_add.change.after.documents.map((d) => [d.name, !!d.kept]), [['a.pdf', true], ['b.pdf', true], ['doc0.png', false]]); ok('profile change: kept documents and a new one');
  assert.equal((await pc('', { before: { fields: F, documents: HAS }, after: { fields: F, keep: HAS }, documents: docs(9) })).status, 400); ok('profile change: kept and new together at most 10');
  const pc_del = await pc('', { before: { fields: F, documents: HAS }, after: { fields: F, keep: ['/uploads/b.pdf'] } });
  assert.deepEqual(pc_del.change.changed, ['documents']); assert.deepEqual(pc_del.change.after.documents.map((d) => d.path), ['/uploads/b.pdf']); ok('profile change: deleting a document goes for approval');
  assert.equal((await pc('', { before: { fields: F, documents: ['/uploads/a.pdf'] }, after: { fields: F, keep: [] } })).status, 400); ok('profile change: the last document cannot be deleted');
  assert.equal((await pc('', { before: { fields: F, documents: HAS }, after: { fields: F, keep: HAS } })).status, 400); ok('profile change: keeping all and adding none is no change');
  // My Documents action: new files start a change, more join the waiting one, single items can be taken back.
  const pd = (body) => call('/api/app/nurse/profile-change/documents', { method: 'POST', token, body });
  await db().query("UPDATE nurse_profile_changes SET status = 'replaced' WHERE nurse_id = ? AND status = 'pending'", [p.id]);
  const md1 = await pd({ before: { fields: F, documents: HAS }, add: docs(1) });
  assert.equal(md1.state, 'pending'); assert.deepEqual(md1.change.after.documents.map((d) => d.name), ['a.pdf', 'b.pdf', 'doc0.png']); ok('my documents: new files go for approval, hers stay');
  const md2 = await pd({ add: docs(2) });
  assert.equal(md2.change.id, md1.change.id); assert.equal(md2.change.after.documents.length, 5); ok('my documents: more files join the waiting change');
  const md3 = await pd({ remove: ['/uploads/a.pdf'] });
  assert.deepEqual(md3.change.after.documents.filter((d) => d.kept).map((d) => d.path), ['/uploads/b.pdf']); ok('my documents: a delete joins the waiting change too');
  const firstNew = md3.change.after.documents.find((d) => !d.kept).file;
  const md4 = await pd({ cancel: [firstNew], restore: ['/uploads/a.pdf'] });
  assert.equal(md4.change.after.documents.length, 4); assert.ok(md4.change.after.documents.some((d) => d.path === '/uploads/a.pdf')); ok('my documents: a waiting file or delete can be taken back');
  assert.equal((await pd({ add: docs(7) })).status, 400); ok('my documents: at most 10 in all');
  const rest = md4.change.after.documents.filter((d) => !d.kept).map((d) => d.file);
  const md5 = await pd({ cancel: rest });
  assert.equal(md5.state === 'pending', false); ok('my documents: taking back everything withdraws the change');
  assert.equal((await pd({ before: { fields: F, documents: ['/uploads/a.pdf'] }, remove: ['/uploads/a.pdf'] })).status, 400); ok('my documents: the last document stays');
  const pc_c1 = await pc('', { before: { fields: F, photo: '/uploads/me.png', documents: ['/uploads/d.pdf'] }, after: { fields: { ...F, address: 'New street' } },
    photo: { name: 'me.png', data: PNG.toString('base64') } });
  assert.equal(pc_c1.state, 'pending'); assert.deepEqual(pc_c1.change.changed, ['address', 'photo']);
  assert.equal(pc_c1.change.before.fields.address, 'Old street'); assert.equal(pc_c1.change.after.fields.address, 'New street'); ok('profile change: sent, previous and new kept');
  const fileUrl = pc_c1.change.after.photo.url;
  const pc_own = await fetch(`http://localhost:${PORT}${fileUrl}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(pc_own.status, 200); assert.deepEqual(Buffer.from(await pc_own.arrayBuffer()), PNG); ok('profile change: she can get her pc_own photo back');
  assert.equal((await fetch(`http://localhost:${PORT}${fileUrl}`)).status, 401); ok('profile change: files need her sign-in');
  assert.equal((await call(fileUrl.replace('/app/nurse/profile-change', '/admin/profile-changes'))).status, 401); ok('profile change: admin files need the password');
  const adminPhoto = await fetch(`http://localhost:${PORT}${fileUrl.replace('/app/nurse/profile-change', '/admin/profile-changes')}`, { headers: admin });
  assert.equal(adminPhoto.status, 200); assert.equal(adminPhoto.headers.get('content-type'), 'image/png'); ok('profile change: care team sees the new photo');
  const pc_c2 = await pc('', { before: { fields: F }, after: { fields: { ...F, address: 'Newer street' } } });
  assert.equal(pc_c2.state, 'pending');
  const pc_list = await call('/api/admin/profile-changes', { headers: admin });
  assert.ok(pc_list.changes.some((x) => x.id === pc_c2.change.id) && !pc_list.changes.some((x) => x.id === pc_c1.change.id)); ok('profile change: newer changes replace the waiting ones');
  assert.equal((await call(fileUrl, { token })).status, 404); ok('profile change: replaced files are gone');
  assert.equal((await call('/api/admin/profile-changes')).status, 401); ok('profile change: admin pc_list needs the password');
  assert.equal((await call('/api/admin/profile-changes/decide', { method: 'POST', headers: admin, body: { id: pc_c2.change.id, decision: 'approve' } })).status, 403); ok('profile change: decide needs X-Admin');
  assert.equal((await pc('/applied', { id: pc_c2.change.id })).status, 409); ok('profile change: cannot be saved before approval');
  assert.equal((await decP(pc_c1.change.id, 'approve')).status, 409); ok('profile change: a replaced change cannot be approved');
  assert.equal((await decP(pc_c2.change.id, 'approve')).ok, true);
  assert.equal((await decP(pc_c2.change.id, 'reject')).status, 409); ok('profile change: answered once');
  assert.equal((await pc()).state, 'approved'); ok('profile change: approved, waiting for her app to save it');
  assert.equal((await pc('', { before: { fields: F }, after: { fields: { ...F, address: 'Third street' } } })).status, 409); ok('profile change: no new change until the approved one is saved');
  assert.equal((await pc('/applied', { id: pc_c2.change.id })).state, 'applied'); ok('profile change: her app saved it');
  assert.equal((await pc('/applied', { id: pc_c2.change.id })).status, 409); ok('profile change: saved once');
  // Saved: the Cradlewell record gets only what she changed (name, qualification, experience here), never before.
  const [[pro0]] = await db().query('SELECT name, email, qualification, experience FROM professionals WHERE id = ?', [p.id]);
  const pc_s = await pc('', { before: { fields: F }, after: { fields: { ...F, fullName: 'Renamed Nurse', qualification: 'B.Sc Nursing', experience: '9' } } });
  await decP(pc_s.change.id, 'approve');
  const [[pro1]] = await db().query('SELECT name FROM professionals WHERE id = ?', [p.id]);
  assert.equal(pro1.name, pro0.name); ok('profile change: Cradlewell record waits until her app saved it');
  await pc('/applied', { id: pc_s.change.id });
  const [[pro2]] = await db().query('SELECT name, email, qualification, experience FROM professionals WHERE id = ?', [p.id]);
  assert.deepEqual(pro2, { ...pro0, name: 'Renamed Nurse', qualification: 'B.Sc Nursing', experience: 9 }); ok('profile change: name, qualification, experience reach Cradlewell; email untouched');
  await db().query('UPDATE professionals SET name = ?, qualification = ?, experience = ? WHERE id = ?', [pro0.name, pro0.qualification, pro0.experience, p.id]);
  const [[other]] = await db().query("SELECT email FROM professionals WHERE kind = 'nurse' AND active = 1 AND id <> ? AND email LIKE '%@%' LIMIT 1", [p.id]);
  if (other) { assert.equal((await pc('', { before: { fields: F }, after: { fields: { ...F, email: other.email } } })).status, 409); ok("profile change: another nurse's email is refused"); }
  const pc_c3 = await pc('', { before: { fields: F }, after: { fields: { ...F, email: 'other@example.test' } } });
  await decP(pc_c3.change.id, 'reject', 'Please call the office');
  const pc_rej = await pc();
  assert.equal(pc_rej.state, 'rejected'); assert.equal(pc_rej.change.note, 'Please call the office'); ok('profile change: rejected with a note');
  assert.equal((await pc('/applied', { id: pc_c3.change.id })).status, 409); ok('profile change: a rejected change is never saved');
  assert.equal((await pc('', { before: { fields: F }, after: { fields: { ...F, email: 'bad' } } })).status, 400); ok('profile change: details are checked');
  await db().query('DELETE FROM nurse_profile_changes WHERE nurse_id = ?', [p.id]);
  console.log(`\n${passed} passed`);
} finally {
  server?.kill();
  rmSync(UPLOADS, { recursive: true, force: true });
  fake.close();
  await cleanup();
  if (oldStart) await db().query('INSERT INTO nurse_attendance_start (nurse_id, from_date) VALUES (?,?)', [p.id, oldStart.from_date]);
  await db().query('UPDATE professionals SET phone = ? WHERE id = ?', [oldPhone, p.id]);
  await db().end();
}
