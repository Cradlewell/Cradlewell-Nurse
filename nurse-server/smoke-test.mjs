// Smoke test for the nurse server, against a TEST copy of the Cradlewell database (never the live one).
// Run: MYSQL_DATABASE=cradlewell_test npm test   (in the Cradlewell app, `MYSQL_DATABASE=cradlewell_test npm run db:reset` makes it)
// It starts a fake sign-in server and the nurse server, signs a nurse in, reads her visits and month, checks in and out
// with the family's PINs, and checks a notification.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';

const DB = process.env.MYSQL_DATABASE;
if (!DB || !/test/.test(DB)) { console.error('Set MYSQL_DATABASE to a test database (its name must contain "test").'); process.exit(1); }
const { db, visitPin, mobile10 } = await import('./lib.mjs');

// A test visit for an active nurse with a mobile number, on 2030-01-15 from 09:00 to 17:00 (deleted at the end).
// The demo nurses have no mobile number, so the first one gets a test number for the run (put back at the end).
const [[p]] = await db().query("SELECT id, phone FROM professionals WHERE kind = 'nurse' AND active = 1 ORDER BY id LIMIT 1");
assert.ok(p, 'The test database has no active nurse.');
const testPhone = mobile10(p.phone).length === 10 ? p.phone : '9000000001';
await db().query('UPDATE professionals SET phone = ? WHERE id = ?', [testPhone, p.id]);
const s = { nurse_id: p.id, phone: testPhone, booking_id: 'SMOKE-TEST', date: '2030-01-15', start: '09:00', end: '17:00' };
await db().query('DELETE FROM shift_checks WHERE booking_id = ?', [s.booking_id]);
await db().query('DELETE FROM nurse_pin_tries WHERE booking_id = ?', [s.booking_id]).catch(() => {}); // made on the server's first start
await db().query('DELETE FROM nurse_shifts WHERE nurse_id = ? AND date = ?', [s.nurse_id, s.date]);
await db().query("INSERT INTO nurse_shifts (nurse_id, date, start, end, shift_type, customer_id, booking_id) VALUES (?,?,?,?,'day','SMOKE-FAMILY',?)",
  [s.nurse_id, s.date, s.start, s.end, s.booking_id]);
const clock = `${s.date}T09:10`;
const endClock = `${s.date}T16:45`;

// Fake sign-in server: any token is a nurse with this mobile number.
const fake = createServer((req, res) => {
  res.writeHead(req.headers.authorization === 'Bearer good' ? 200 : 401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ profile: { phoneNumber: mobile10(s.phone), fullName: 'Test nurse' } }));
}).listen(5196);

const PORT = 5187;
const base = `http://localhost:${PORT}/api`;
async function start(fixed) {
  const p = spawn(process.execPath, ['server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: String(PORT), NURSE_BACKEND_URL: 'http://localhost:5196', NURSE_LINK_TRUST_APP: '1', NURSE_PUSH_TEST: '1', NURSE_FIXED_CLOCK: fixed,
      NURSE_ADMIN_PASSWORD: 'smoke-admin-password', NURSE_ADMIN_EMAIL: 'care@example.test' } });
  await new Promise((ok) => p.stdout.on('data', (d) => String(d).includes('Nurse server on') && ok()));
  return p;
}
const call = async (path, { method = 'GET', body, token } = {}) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    ...(body && { body: JSON.stringify(body) }) });
  return { status: r.status, ...(await r.json()) };
};

let server = await start(clock);
let passed = 0;
const ok = (name) => { passed += 1; console.log(`ok  ${name}`); };
let earlier = [];
try {
  // Her earlier visits, set aside for the run: one still missing a PIN would lock the check-in here (no cut-off).
  [earlier] = await db().query('SELECT * FROM nurse_shifts WHERE nurse_id = ? AND date < ?', [s.nurse_id, s.date]);
  if (earlier.length) await db().query('DELETE FROM nurse_shifts WHERE id IN (?)', [earlier.map((x) => x.id)]);
  assert.equal((await call('/app/nurse/visits')).status, 401); ok('visits need a sign-in');
  assert.equal((await call('/app/nurse/link', { method: 'POST', body: { token: 'bad' } })).status, 401); ok('a bad sign-in is refused');
  const { nurse } = await call('/app/nurse/link', { method: 'POST', body: { token: 'good' } });
  assert.equal(nurse.nurseId, s.nurse_id); ok(`signed in as ${nurse.nurseId}`);
  const token = nurse.token;

  const v = await call('/app/nurse/visits', { token });
  const visit = v.visits.find((x) => x.bookingId === s.booking_id && x.date === s.date);
  assert.ok(visit && visit.step === 'check-in' && visit.open); ok('today\'s visit is listed and check-in is open');

  const month = await call(`/app/nurse/month?month=${s.date.slice(0, 7)}`, { token });
  assert.ok(month.visits.some((x) => x.bookingId === s.booking_id)); ok('month lists the visit');
  assert.equal((await call('/app/nurse/month?month=bad', { token })).status, 400); ok('a bad month is refused');

  const body = { bookingId: s.booking_id, date: s.date, step: 'check-in' };
  const wrong = String((Number(visitPin(s.booking_id, s.date, 'check-in')) + 1) % 10000).padStart(4, '0');
  assert.equal((await call('/app/nurse/check', { method: 'POST', token, body: { ...body, pin: wrong } })).ok, false); ok('a wrong PIN is refused');
  // Wrong PINs are kept in the database: the 5th starts a 10-minute wait, the 10th locks the visit until admin unlocks it.
  const right = visitPin(s.booking_id, s.date, 'check-in');
  const tries = (set) => db().query(`UPDATE nurse_pin_tries SET ${set} WHERE booking_id = ? AND date = ? AND step = 'check-in'`, [s.booking_id, s.date]);
  await tries('n = 4');
  assert.equal((await call('/app/nurse/check', { method: 'POST', token, body: { ...body, pin: wrong } })).ok, false);
  assert.equal((await call('/app/nurse/check', { method: 'POST', token, body: { ...body, pin: right } })).status, 429); ok('5 wrong PINs: wait 10 minutes');
  await tries('locked_until = 0, total = 9');
  assert.equal((await call('/app/nurse/check', { method: 'POST', token, body: { ...body, pin: wrong } })).ok, false);
  const capped = await call('/app/nurse/check', { method: 'POST', token, body: { ...body, pin: right } });
  assert.equal(capped.status, 423); assert.match(capped.error, /admin to unlock/); ok('10 wrong PINs: locked until admin unlocks');
  const unlock = (headers) => fetch(`${base}/admin/visit-pin/unlock`, { method: 'POST', body: JSON.stringify({ bookingId: s.booking_id, date: s.date, step: 'check-in' }),
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from('care@example.test:smoke-admin-password').toString('base64')}`, ...headers } });
  assert.equal((await unlock({})).status, 403); ok('unlock needs X-Admin');
  assert.equal((await (await unlock({ 'X-Admin': '1' })).json()).unlocked, true); ok('admin unlocks the visit');
  const inn = await call('/app/nurse/check', { method: 'POST', token, body: { ...body, pin: visitPin(s.booking_id, s.date, 'check-in') } });
  assert.equal(inn.ok, true); ok('the family\'s check-in PIN checks her in');

  assert.equal((await call('/app/nurse/device', { method: 'POST', token, body: { pushToken: 'nope' } })).status, 400); ok('a bad push token is refused');
  const phone = 'ExponentPushToken[smoke-test]';
  assert.equal((await call('/app/nurse/device', { method: 'POST', token, body: { pushToken: phone } })).ok, true); ok('her phone is saved');

  // 15 minutes before the shift ends: the check-out reminder, then check-out with the family's PIN.
  server.kill(); server = await start(endClock);
  const { sent } = await call(`/test/nurse-alerts?to=${encodeURIComponent(phone)}`, { method: 'POST' });
  assert.ok(sent.some((x) => x.data.kind === 'check-out' && x.data.bookingId === s.booking_id)); ok('the check-out reminder is sent');
  // 40 minutes after the end and still not checked out: the nurse is alerted and the admin dashboard shows it.
  server.kill(); server = await start(`${s.date}T17:40`);
  const late = await call(`/test/nurse-alerts?to=${encodeURIComponent(phone)}`, { method: 'POST' });
  assert.ok(late.sent.some((x) => x.data.kind === 'overdue' && x.data.bookingId === s.booking_id)); ok('a visit still open after its end alerts the nurse');
  const adminAuth = `Basic ${Buffer.from('care@example.test:smoke-admin-password').toString('base64')}`;
  const day = await (await fetch(`${base}/admin/day`, { headers: { Authorization: adminAuth } })).json();
  assert.equal(day.overdue.find((x) => x.bookingId === s.booking_id)?.state, 'overdue'); ok('the admin dashboard lists it as not checked out');
  assert.equal(day.visits.find((x) => x.bookingId === s.booking_id)?.state, 'overdue'); ok('the day\'s schedule shows it as not checked out');
  const out = await call('/app/nurse/check', { method: 'POST', token, body: { ...body, step: 'check-out', pin: visitPin(s.booking_id, s.date, 'check-out') } });
  assert.equal(out.ok, true); ok('the family\'s check-out PIN checks her out');
  // Errors from the live app: sent with or without a sign-in, listed for the admin with the nurse when signed in.
  const appError = (message, t) => call('/app/nurse/error', { method: 'POST', token: t,
    body: { errors: [{ kind: 'crash', message, stack: 'at Home', screen: '/home', at: '2030-01-15T17:41:00Z', version: '1.0.0', device: 'android 34' }] } });
  assert.equal((await appError('SMOKE-TEST error signed in', token)).ok, true);
  assert.equal((await appError('SMOKE-TEST error signed out')).ok, true); ok('the app sends its errors, signed in or not');
  assert.equal((await call('/app/nurse/error', { method: 'POST', body: {} })).status, 400); ok('an empty error report is refused');
  assert.equal((await fetch(`${base}/admin/app-errors`)).status, 401); ok('app errors are for the admin only');
  const listed = (await (await fetch(`${base}/admin/app-errors`, { headers: { Authorization: adminAuth } })).json()).errors;
  const mine = listed.find((x) => x.message === 'SMOKE-TEST error signed in'), anon = listed.find((x) => x.message === 'SMOKE-TEST error signed out');
  assert.ok(mine && mine.nurseId === s.nurse_id && mine.kind === 'crash' && mine.screen === '/home' && mine.version === '1.0.0');
  assert.ok(anon && anon.nurseId === null); ok('the admin sees each error, with the nurse when she was signed in');
  assert.equal((await call('/app/nurse/device/forget', { method: 'POST', token, body: { pushToken: phone } })).ok, true);
  const [[left]] = await db().query('SELECT COUNT(*) AS n FROM nurse_devices WHERE token = ?', [phone]);
  assert.equal(left.n, 0); ok('signing out removes her phone from notifications');
  console.log(`\n${passed} passed`);
} finally {
  // Leave the test database as it was.
  await db().query('DELETE FROM shift_checks WHERE booking_id = ?', [s.booking_id]);
  await db().query('DELETE FROM nurse_shifts WHERE booking_id = ?', [s.booking_id]);
  for (const row of earlier) await db().query('INSERT INTO nurse_shifts SET ?', [row]);
  await db().query('DELETE FROM nurse_alerts WHERE booking_id = ?', [s.booking_id]);
  await db().query('DELETE FROM nurse_pin_tries WHERE booking_id = ?', [s.booking_id]).catch(() => {});
  await db().query('UPDATE professionals SET phone = ? WHERE id = ?', [p.phone, p.id]);
  await db().query('DELETE FROM nurse_devices WHERE token = ?', ['ExponentPushToken[smoke-test]']);
  await db().query("DELETE FROM nurse_app_errors WHERE message LIKE 'SMOKE-TEST%'").catch(() => {});
  server.kill(); fake.close(); await db().end();
}
