// Test for the real sign-in checks (NURSE_LINK_TRUST_APP off, as on the live server), against a TEST copy of the
// Cradlewell database (never the live one). Run: MYSQL_DATABASE=cradlewell_test npm run test:link
// A fake sign-in server answers a different profile for each token; the nurse server must accept only an approved
// nurse whose mobile number and email both match.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DB = process.env.MYSQL_DATABASE;
if (!DB || !/test/.test(DB)) { console.error('Set MYSQL_DATABASE to a test database (its name must contain "test").'); process.exit(1); }
const { db, devicesOf } = await import('./lib.mjs');
import { connect } from 'node:net';

const [[p]] = await db().query("SELECT id, phone, email FROM professionals WHERE kind = 'nurse' AND active = 1 ORDER BY id LIMIT 1");
const [[oldLink]] = await db().query('SELECT * FROM nurse_app_links WHERE nurse_id = ?', [p.id]);
const MOBILE = '9000000077', EMAIL = 'link.test@example.test';
await db().query('UPDATE professionals SET phone = ?, email = ? WHERE id = ?', [MOBILE, EMAIL, p.id]);

const PROFILES = {
  approved: { phoneNumber: `+91 ${MOBILE}`, email: 'Link.Test@Example.test', isApproved: true },
  waiting: { phoneNumber: MOBILE, email: EMAIL, isApproved: false },
  'wrong-email': { phoneNumber: MOBILE, email: 'someone.else@example.test', isApproved: true },
  'no-email': { phoneNumber: MOBILE, isApproved: true },
  'no-mobile': { email: EMAIL, isApproved: true },
};
// Sign-in tokens like the real server's: only a userId inside, no mobile number in the profile either.
const jwt = (userId) => `x.${Buffer.from(JSON.stringify({ userId, tokenType: 'access' })).toString('base64url')}.y`;
const ACC1 = jwt('link-test-1'), ACC2 = jwt('link-test-2');
PROFILES[ACC1] = PROFILES[ACC2] = { email: EMAIL, isApproved: true };
// A brand-new nurse: approved or not yet on the sign-in server, in no Cradlewell record.
const NEW_MOBILE = '9000000055', NEW_EMAIL = 'new.nurse@example.test';
const NEW_WAIT = jwt('link-test-new-wait'), NEW_OK = jwt('link-test-new-ok');
PROFILES[NEW_WAIT] = { email: NEW_EMAIL, fullName: 'New Nurse Test', isApproved: false };
PROFILES[NEW_OK] = { email: NEW_EMAIL, fullName: 'New Nurse Test', qualification: 'GNM', experience: '3', isApproved: true, image: '/uploads/new-nurse.png' };
// Her photo on the sign-in server (a PNG), copied into a stand-in main app folder.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
const MAIN_DIR = mkdtempSync(join(tmpdir(), 'cradlewell-main-'));
const newNurses = async () => (await db().query('SELECT id, name, qualification, experience, photo, shift_types FROM professionals WHERE email = ?', [NEW_EMAIL]))[0];
const fake = createServer((req, res) => {
  if (req.url === '/uploads/new-nurse.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); return res.end(PNG); }
  const pr = PROFILES[/^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]];
  res.writeHead(pr ? 200 : 401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(pr ? { profile: pr } : { message: 'Invalid session token' }));
}).listen(5198);

const PORT = 5183;
const ADMIN_PW = 'link-test-admin-pw';
const env = { ...process.env, PORT: String(PORT), NURSE_BACKEND_URL: 'http://localhost:5198', NURSE_PUSH_TEST: '1', CRADLEWELL_DIR: MAIN_DIR,
  NURSE_ADMIN_PASSWORD: ADMIN_PW, NURSE_ADMIN_EMAIL: '' };
delete env.NURSE_LINK_TRUST_APP;
const server = spawn(process.execPath, ['server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'], env });
await new Promise((ok) => server.stdout.on('data', (x) => String(x).includes('Nurse server on') && ok()));
const link = async (token, phone) => {
  const r = await fetch(`http://localhost:${PORT}/api/app/nurse/link`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, phone }) });
  return { status: r.status, ...(await r.json()) };
};
const ADMIN = { Authorization: `Basic ${Buffer.from(`care@example.test:${ADMIN_PW}`).toString('base64')}`, 'X-Admin': '1', 'Content-Type': 'application/json' };
const signins = async () => (await (await fetch(`http://localhost:${PORT}/api/admin/signins`, { headers: ADMIN })).json()).signins;
const decide = async (decision, nurseId = p.id) => (await fetch(`http://localhost:${PORT}/api/admin/signins/decide`, { method: 'POST', headers: ADMIN,
  body: JSON.stringify({ nurseId, decision }) })).status;
const [[seqBefore]] = await db().query("SELECT v FROM meta WHERE k = 'pro-seq-CW-N-'");

let passed = 0;
const ok = (name) => { passed += 1; console.log(`ok  ${name}`); };
try {
  assert.equal((await link('expired')).status, 401); ok('a sign-in the sign-in server refuses is refused');
  assert.equal((await link('waiting')).status, 403); ok('not approved on the sign-in server: waiting for approval');
  assert.equal((await link('wrong-email')).status, 404); ok('right mobile, wrong email: no match');
  assert.equal((await link('no-email')).status, 404); ok('no email in her profile: no match');
  assert.equal((await link('no-mobile', MOBILE)).status, 404); ok('a mobile number sent by the phone is not trusted');
  assert.equal((await link(ACC1, '9000000066')).status, 404); ok('only a userId: the verified mobile must match too');
  assert.equal((await link(ACC2, MOBILE)).status, 403); ok('only a userId, mobile from the phone: waits for the care team');
  assert.deepEqual((await signins()).map((x) => x.nurseId), [p.id]); ok('... and is listed on /admin to confirm');
  assert.equal((await link(ACC1, MOBILE)).status, 404); ok('another sign-in account cannot take the same nurse meanwhile');
  assert.equal(await decide('reject'), 200); assert.equal((await signins()).length, 0); ok('admin rejects it: the nurse is free again');
  assert.equal((await link(ACC1, MOBILE)).status, 403); ok('her own account then waits');
  assert.equal(await decide('confirm'), 200); ok('admin confirms it');
  assert.equal(await decide('confirm'), 409); ok('... once');
  assert.equal((await link(ACC1, MOBILE)).nurse?.nurseId, p.id); ok('confirmed: signed in');
  assert.equal((await link(ACC2, MOBILE)).status, 404); ok('a second sign-in account still cannot take her');
  assert.equal((await link(ACC1, MOBILE)).nurse?.nurseId, p.id); ok('her own account still signs in');
  assert.equal((await link(NEW_WAIT, NEW_MOBILE)).status, 403); ok('new nurse, not approved yet: waits');
  assert.equal((await newNurses()).length, 0); ok('... and is not added to Cradlewell');
  const first = await link(NEW_OK, NEW_MOBILE);
  const [nn] = await newNurses();
  assert.equal(first.status, 403); assert.ok(nn && /^CW-N-\d{3}$/.test(nn.id)); ok('new nurse, approved: added to Cradlewell; her first sign-in waits for the care team');
  const [[seq]] = await db().query("SELECT v FROM meta WHERE k = 'pro-seq-CW-N-'");
  assert.equal(Number(seq.v), Number(nn.id.slice(5))); ok('... with the next id of the counter that only goes up (a removed id is never reused)');
  assert.equal(await decide('confirm', nn.id), 200);
  const added = await link(NEW_OK, NEW_MOBILE);
  assert.equal(added.nurse?.nurseId, nn.id); ok('care team confirms: signed in');
  assert.equal(nn.name, 'New Nurse Test'); assert.equal(nn.experience, 3); ok('... with her profile details');
  assert.deepEqual(nn.shift_types, ['day', 'night']); ok('... available for day and night shifts');
  let photo;
  for (let i = 0; i < 20 && !photo; i++) { await new Promise((r) => setTimeout(r, 200)); [{ photo }] = await newNurses(); }
  assert.match(photo ?? '', /^assets\/uploads\/pro-[a-f0-9]{12}\.png$/); assert.ok(existsSync(join(MAIN_DIR, photo))); ok('... and her photo copied into the main app');
  assert.equal((await link(NEW_OK, NEW_MOBILE)).nurse?.nurseId, nn.id); assert.equal((await newNurses()).length, 1); ok('signing in again adds no second record');
  await db().query('UPDATE professionals SET active = 0 WHERE id = ?', [nn.id]);
  assert.equal((await link(NEW_OK, NEW_MOBILE)).status, 403); assert.equal((await newNurses()).length, 1); ok('a nurse made inactive is refused and not added again');
  let good = await link('approved');
  assert.equal(good.nurse?.nurseId, p.id); ok('approved, mobile and email match (any format or case): signed in');
  const visits = await fetch(`http://localhost:${PORT}/api/app/nurse/visits`, { headers: { Authorization: `Bearer ${good.nurse.token}` } });
  assert.equal(visits.status, 200); ok('her sign-in works');
  const out = await fetch(`http://localhost:${PORT}/api/app/nurse/device/forget`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${good.nurse.token}` }, body: JSON.stringify({ pushToken: 'none' }) });
  assert.equal(out.status, 200);
  assert.equal((await fetch(`http://localhost:${PORT}/api/app/nurse/visits`, { headers: { Authorization: `Bearer ${good.nurse.token}` } })).status, 401); ok('signing out ends her token');
  good = await link('approved');
  assert.equal((await fetch(`http://localhost:${PORT}/api/app/nurse/visits`, { headers: { Authorization: `Bearer ${good.nurse.token}` } })).status, 200); ok('... and signing in again gives a new one');
  const bad = await new Promise((done) => { const c = connect(PORT, 'localhost', () => c.write('GET //a:x HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')); let t = ''; c.on('data', (d) => { t += d; }); c.on('close', () => done(t)); });
  assert.match(bad, /^HTTP\/1\.1 400/); ok('a malformed address is answered 400');
  assert.equal((await fetch(`http://localhost:${PORT}/api/app/nurse/visits`, { headers: { Authorization: `Bearer ${good.nurse.token}` } })).status, 200); ok('... and the server keeps running');
  const PUSH = 'ExponentPushToken[link-test]';
  await fetch(`http://localhost:${PORT}/api/app/nurse/device`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${good.nurse.token}` }, body: JSON.stringify({ pushToken: PUSH }) });
  assert.ok((await devicesOf([p.id])).some((d) => d.token === PUSH)); ok('her phone gets notifications');
  await db().query('UPDATE professionals SET email = ? WHERE id = ?', ['changed@example.test', p.id]);
  const after = await fetch(`http://localhost:${PORT}/api/app/nurse/visits`, { headers: { Authorization: `Bearer ${good.nurse.token}` } });
  assert.equal(after.status, 401); ok('changing her email in the dashboard ends the sign-in');
  assert.ok(!(await devicesOf([p.id])).some((d) => d.token === PUSH)); ok('... and that phone gets no more notifications');
  assert.equal((await db().query('SELECT COUNT(*) AS n FROM nurse_devices WHERE token = ?', [PUSH]))[0][0].n, 0); ok('... and is removed');
  console.log(`\n${passed} passed`);
} finally {
  server.kill(); fake.close(); rmSync(MAIN_DIR, { recursive: true, force: true });
  await db().query('UPDATE professionals SET phone = ?, email = ? WHERE id = ?', [p.phone, p.email, p.id]);
  await db().query('DELETE FROM nurse_app_links WHERE nurse_id = ?', [p.id]);
  await db().query("DELETE FROM nurse_signin_users WHERE signin_user_id LIKE 'link-test-%'");
  await db().query("DELETE FROM nurse_devices WHERE token = 'ExponentPushToken[link-test]'");
  for (const x of await newNurses()) for (const t of ['nurse_app_links', 'nurse_attendance_start', 'nurse_attendance']) await db().query(`DELETE FROM ${t} WHERE nurse_id = ?`, [x.id]);
  await db().query('DELETE FROM professionals WHERE email = ?', [NEW_EMAIL]);
  if (seqBefore) await db().query("UPDATE meta SET v = ? WHERE k = 'pro-seq-CW-N-'", [seqBefore.v]);
  else await db().query("DELETE FROM meta WHERE k = 'pro-seq-CW-N-'");
  if (oldLink) await db().query('INSERT INTO nurse_app_links (nurse_id, state, linked_at) VALUES (?,?,?)', [oldLink.nurse_id, oldLink.state, oldLink.linked_at]);
  await db().end();
}
