// Test for sign-in, profile and documents on this server (signin.mjs), against a TEST copy of the Cradlewell database
// (never the live one). Run: MYSQL_DATABASE=cradlewell_test npm run test:signin
// No SMS is sent (NURSE_SMS_TEST=1: the code is read from the server), and files go to a temporary folder.
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DB = process.env.MYSQL_DATABASE;
if (!DB || !/test/.test(DB)) { console.error('Set MYSQL_DATABASE to a test database (its name must contain "test").'); process.exit(1); }
const { db } = await import('./lib.mjs');
await (await import('./signin.mjs')).signinSetup(); // its tables, for the clean-up before the server starts

const [[p]] = await db().query("SELECT id, name, phone, email FROM professionals WHERE kind = 'nurse' AND active = 1 ORDER BY id LIMIT 1");
const KNOWN = '9000000088', NEW = '9000000099', NEW_EMAIL = 'signin.new@example.test', REVIEW = '9000000077', GONE = '9000000066';
const PHONES = [KNOWN, NEW, REVIEW, GONE];
const clean = async () => {
  const [acc] = await db().query('SELECT id FROM nurse_accounts WHERE phone IN (?)', [PHONES]);
  if (acc.length) await db().query('DELETE FROM nurse_account_files WHERE account_id IN (?)', [acc.map((a) => a.id)]);
  for (const t of ['nurse_accounts', 'nurse_sessions', 'nurse_sms_codes']) await db().query(`DELETE FROM ${t} WHERE phone IN (?)`, [PHONES]);
};
await clean();
await db().query('UPDATE professionals SET phone = ? WHERE id = ?', [KNOWN, p.id]);
const [[oldLink]] = await db().query('SELECT * FROM nurse_app_links WHERE nurse_id = ?', [p.id]);
const [[seqBefore]] = await db().query("SELECT v FROM meta WHERE k = 'pro-seq-CW-N-'");
const [[lastChange]] = await db().query('SELECT COALESCE(MAX(id), 0) AS id FROM nurse_profile_changes');

const TMP = mkdtempSync(join(tmpdir(), 'nurse-signin-'));
const MAIN_DIR = join(TMP, 'main'), FILES_DIR = join(TMP, 'files');
const PORT = 5184, ADMIN_PW = 'signin-test-admin-pw', BASE = `http://localhost:${PORT}`;
const env = { ...process.env, PORT: String(PORT), NURSE_SMS_TEST: '1', NURSE_PUSH_TEST: '1', NURSE_BACKEND_URL: 'http://localhost:5199',
  CRADLEWELL_DIR: MAIN_DIR, NURSE_FILES_DIR: FILES_DIR, NURSE_UPLOADS_DIR: join(TMP, 'changes'), NURSE_ADMIN_PASSWORD: ADMIN_PW,
  NURSE_ADMIN_EMAIL: '', NURSE_SUPPORT_PHONE: '9000000011', NURSE_SUPPORT_EMAIL: 'help@example.test',
  NURSE_REVIEW_PHONE: REVIEW, NURSE_REVIEW_CODE: '2468' };
delete env.NURSE_LINK_TRUST_APP;
const server = spawn(process.execPath, ['server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'], env });
await new Promise((ok) => server.stdout.on('data', (x) => String(x).includes('Nurse server on') && ok()));

// The app sends forms (FormData), with its sign-in as a Bearer token.
const call = async (path, { method = 'GET', token, fields, files } = {}) => {
  let body;
  if (fields || files) {
    body = new FormData();
    for (const [k, v] of Object.entries(fields ?? {})) body.append(k, v);
    for (const [k, list] of Object.entries(files ?? {})) for (const f of list) body.append(k, new Blob([f.data], { type: f.type }), f.name);
  }
  const r = await fetch(BASE + path, { method, body, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const json = async (path, body, headers = {}) => {
  const r = await fetch(BASE + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const code = async (phone) => (await (await fetch(`${BASE}/api/test/nurse-sms?phone=${phone}`)).json()).code;
const signIn = async (phone) => {
  const { token } = await call('/nurse/login', { method: 'POST', fields: { phoneNumber: phone } });
  assert.equal((await call('/nurse/verify-otp', { method: 'POST', token, fields: { otp: await code(phone) } })).status, 200);
  return token;
};
const link = (token) => json('/api/app/nurse/link', { token });
const ADMIN = { Authorization: `Basic ${Buffer.from(`care@example.test:${ADMIN_PW}`).toString('base64')}`, 'X-Admin': '1' };
const admin = async (path) => (await fetch(BASE + path, { headers: ADMIN })).json();

const PNG = { name: 'me.png', type: 'image/png', data: Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex') };
const PDF = (name) => ({ name, type: 'application/pdf', data: Buffer.from(`%PDF-1.4\n% ${name}\n`) });
const PROFILE = { fullName: 'Signin Test Nurse', email: NEW_EMAIL, aadhaarNumber: '123412341234', gender: 'Female', dob: '1995-04-12',
  qualification: 'GNM', specialization: 'Newborn care', experience: '3', preferredWorkingHours: '8 hours', time: 'Day', address: '12 Test Road, Bengaluru' };

let passed = 0, newId = null;
const ok = (name) => { passed += 1; console.log(`ok  ${name}`); };
try {
  assert.equal((await call('/nurse/login', { method: 'POST', fields: { phoneNumber: '12345' } })).status, 400); ok('a wrong mobile number is refused');
  const login = await call('/nurse/login', { method: 'POST', fields: { phoneNumber: `+91 ${NEW}`, fcmToken: 'x', fcmTokenType: 'android' } });
  assert.equal(login.status, 200); assert.match(login.token, /^nsi_/); ok('login sends a code and answers a sign-in token');
  const t = login.token;
  const before = await call('/nurse/get-nurse', { token: t });
  assert.equal(before.status, 403); assert.equal(before.message, 'Invalid session token'); ok('before the code, the token is not signed in');
  const wrong = String((Number(await code(NEW)) + 1) % 10000).padStart(4, '0');
  const bad = await call('/nurse/verify-otp', { method: 'POST', token: t, fields: { otp: wrong } });
  assert.equal(bad.status, 400); assert.match(bad.message, /not right/); ok('a wrong code is refused (400, she is not signed out)');
  assert.equal((await call('/nurse/resend-otp', { method: 'POST', token: t })).status, 429); ok('a new code only after 30 seconds');
  assert.equal((await call('/nurse/verify-otp', { method: 'POST', token: t, fields: { otp: await code(NEW) } })).status, 200); ok('the right code signs her in');
  assert.equal((await call('/nurse/verify-otp', { method: 'POST', token: t, fields: { otp: await code(NEW) } })).status, 200); ok('... and checking again changes nothing');
  const t2 = (await call('/nurse/login', { method: 'POST', fields: { phoneNumber: NEW } })).token;
  assert.equal(t2, undefined); ok('a second login within 30 seconds sends no second SMS');

  const empty = await call('/nurse/get-nurse', { token: t });
  assert.equal(empty.status, 200); assert.equal(empty.profile.fullName, ''); assert.equal(empty.profile.isApproved, false); ok('a new number has an empty profile (the app opens Create profile)');
  assert.equal((await link(t)).status, 403); ok('the nurse app link waits for her profile');
  assert.equal((await call('/nurse/create-nurse-profile', { method: 'POST', token: t, fields: PROFILE, files: { document: [PDF('cert.pdf')] } })).status, 400); ok('a profile without a photo is refused');
  assert.equal((await call('/nurse/create-nurse-profile', { method: 'POST', token: t, fields: { ...PROFILE, aadhaarNumber: '1234' }, files: { image: [PNG], document: [PDF('cert.pdf')] } })).status, 400); ok('a wrong Aadhaar number is refused');
  assert.equal((await call('/nurse/create-nurse-profile', { method: 'POST', token: t, fields: PROFILE, files: { image: [{ ...PNG, data: Buffer.from('not a png') }], document: [PDF('cert.pdf')] } })).status, 400); ok('a photo that is not an image is refused');
  const made = await call('/nurse/create-nurse-profile', { method: 'POST', token: t, fields: PROFILE, files: { image: [PNG], document: [PDF('cert.pdf'), PDF('id card.pdf')] } });
  assert.equal(made.status, 200, made.message); ok('her profile with photo and documents is saved');
  const waiting = await link(t);
  assert.equal(waiting.status, 403); assert.match(waiting.error, /sent to Cradlewell admin/); ok('... and waits for the care team');
  const [[acc]] = await db().query('SELECT * FROM nurse_accounts WHERE phone = ?', [NEW]);
  assert.ok(acc.aadhaar && !acc.aadhaar.includes('1234')); ok('the Aadhaar number is stored encrypted');

  const mine = (await call('/nurse/get-nurse', { token: t })).profile;
  assert.equal(mine.aadhaarNumber, PROFILE.aadhaarNumber); assert.equal(mine.address, PROFILE.address); assert.equal(mine.document.length, 2); ok('her app reads her profile back');
  assert.match(mine.document[1], /^\/nurse-files\/[0-9a-f]{32}\/id_card\.pdf$/); ok('... with document addresses the app can open');
  const photo = await fetch(BASE + mine.image);
  assert.equal(photo.status, 200); assert.equal(photo.headers.get('content-type'), 'image/png'); ok('her photo opens at its address (no sign-in, as on the old server)');
  assert.equal((await fetch(`${BASE}/nurse-files/${'0'.repeat(32)}/me.png`)).status, 404); ok('a made-up file address is not found');

  const { nurses } = await admin('/api/admin/new-nurses');
  const row = nurses.find((x) => x.phone === NEW);
  assert.ok(row); assert.equal(row.aadhaar, '•••• •••• 1234'); assert.equal(row.documents.length, 2); ok('the care team sees her on /admin with the Aadhaar number masked');
  const approved = await json('/api/admin/new-nurses/decide', { id: row.id, decision: 'approve' }, ADMIN);
  assert.equal(approved.status, 200); assert.match(approved.nurseId, /^CW-N-\d{3}$/); newId = approved.nurseId; ok('the care team approves her: she is a Cradlewell nurse');
  assert.equal((await json('/api/admin/new-nurses/decide', { id: row.id, decision: 'approve' }, ADMIN)).status, 409); ok('... once');
  const [[pro]] = await db().query('SELECT name, email, phone, qualification, experience, photo FROM professionals WHERE id = ?', [newId]);
  assert.equal(pro.name, PROFILE.fullName); assert.equal(pro.phone, NEW); assert.equal(pro.experience, 3); ok('... with her details');
  assert.ok(pro.photo && existsSync(join(MAIN_DIR, pro.photo))); ok('... and her photo copied into the main app');
  const linked = await link(t);
  assert.equal(linked.nurse?.nurseId, newId); ok('the nurse app link now signs her in');
  const cw = linked.nurse.token;
  assert.equal((await fetch(`${BASE}/api/app/nurse/visits`, { headers: { Authorization: `Bearer ${cw}` } })).status, 200); ok('... and her visits load');
  assert.equal((await call('/nurse/get-nurse', { token: t })).profile.isApproved, true); ok('her profile says approved');

  // A profile change: sent from the app, approved on /admin, saved by edit-nurse-profile from what was approved.
  const cur = (await call('/nurse/get-nurse', { token: t })).profile;
  const fields = Object.fromEntries(['fullName', 'email', 'gender', 'dob', 'qualification', 'specialization', 'experience', 'address'].map((k) => [k, cur[k]]));
  const sent = await json('/api/app/nurse/profile-change', { before: { fields, photo: cur.image, documents: cur.document },
    after: { fields: { ...fields, specialization: 'NICU' }, keep: [cur.document[0]] }, documents: [{ name: 'new.pdf', type: 'application/pdf', data: PDF('new.pdf').data.toString('base64') }] },
  { Authorization: `Bearer ${cw}` });
  assert.equal(sent.status, 200, sent.error); assert.equal(sent.state, 'pending'); ok('she sends a profile change');
  assert.equal((await call('/nurse/edit-nurse-profile', { method: 'PUT', token: t, fields: { fullName: 'Not Approved' } })).status, 409); ok('nothing is saved before the care team approves it');
  assert.equal((await json('/api/admin/profile-changes/decide', { id: sent.change.id, decision: 'approve' }, ADMIN)).status, 200);
  const saved = await call('/nurse/edit-nurse-profile', { method: 'PUT', token: t, fields: { fullName: 'Not What Was Approved' } });
  assert.equal(saved.status, 200); ok('approved: her app saves it');
  const after = (await call('/nurse/get-nurse', { token: t })).profile;
  assert.equal(after.specialization, 'NICU'); assert.equal(after.fullName, PROFILE.fullName); ok('... what the care team approved, not what the form said');
  assert.deepEqual(after.document.map((x) => x.split('/').pop()), ['cert.pdf', 'new.pdf']); ok('... the kept document and the new one');
  assert.equal((await fetch(BASE + cur.document[1])).status, 404); ok('... and the deleted document is gone');
  assert.equal((await call('/nurse/edit-nurse-profile', { method: 'PUT', token: t })).status, 200);
  assert.equal((await call('/nurse/get-nurse-docs', { token: t })).document.length, 2); ok('saving the same change twice adds nothing');
  assert.equal((await json('/api/app/nurse/profile-change/applied', { id: sent.change.id }, { Authorization: `Bearer ${cw}` })).status, 200); ok('... and it is reported applied');

  // A nurse already in the Cradlewell dashboard: her number is enough.
  const tk = await signIn(KNOWN);
  const known = (await call('/nurse/get-nurse', { token: tk })).profile;
  assert.equal(known.fullName, p.name); assert.equal(known.isApproved, true); ok('a nurse in the Cradlewell dashboard signs in with her number, approved');
  assert.equal((await link(tk)).nurse?.nurseId, p.id); ok('... and the nurse app link signs her in');

  const settings = await call('/nurse/get-settings', { token: t });
  assert.equal(settings.contactSupport, '9000000011'); assert.equal(settings.emailSupport, 'help@example.test'); ok('help contacts come from the settings');
  const notes = await call('/nurse/nurse-notifications', { token: t });
  assert.deepEqual(notes.notifications, []); assert.equal(notes.unreadCount, 0); ok('no notifications here (they come from the inbox)');
  assert.equal((await call('/nurse/notifications/abc', { method: 'PUT', token: t })).status, 200); ok('marking one read is accepted');
  assert.equal((await link('x.eyJ1c2VySWQiOiJ4In0.y')).status, 503); ok('a sign-in from the old server still goes to the old server');

  await db().query('UPDATE nurse_sms_codes SET sent_at = sent_at - 60000 WHERE phone = ?', [KNOWN]);
  const t3 = (await call('/nurse/login', { method: 'POST', fields: { phoneNumber: KNOWN } })).token;
  const right = await code(KNOWN), other = String((Number(right) + 1) % 10000).padStart(4, '0');
  for (let i = 0; i < 5; i++) await call('/nurse/verify-otp', { method: 'POST', token: t3, fields: { otp: other } });
  assert.equal((await call('/nurse/verify-otp', { method: 'POST', token: t3, fields: { otp: right } })).status, 429); ok('after 5 wrong codes even the right one is refused');

  // Google Play's reviewers: a fixed number signs in with a fixed code, and no SMS is sent.
  const tr = (await call('/nurse/login', { method: 'POST', fields: { phoneNumber: REVIEW } })).token;
  assert.equal(await code(REVIEW), null); ok('review number: no SMS is sent');
  assert.equal((await call('/nurse/verify-otp', { method: 'POST', token: tr, fields: { otp: '1357' } })).status, 400); ok('review number: a wrong code is refused');
  assert.equal((await call('/nurse/verify-otp', { method: 'POST', token: tr, fields: { otp: '2468' } })).status, 200); ok('review number: signs in with the fixed code');

  // Delete my account: a nurse the care team has not added goes at once, with her sign-ins.
  const tg = await signIn(GONE);
  const dg = await call('/nurse/delete-account', { method: 'POST', token: tg });
  assert.equal(dg.status, 200); assert.equal(dg.done, true); ok('delete account: a new nurse is deleted at once');
  assert.equal((await db().query('SELECT id FROM nurse_accounts WHERE phone = ?', [GONE]))[0].length, 0); ok('... her account is gone');
  assert.equal((await call('/nurse/get-nurse', { token: tg })).status, 403); ok('... and she is signed out');
  // An approved nurse: her request goes to the care team; she is signed out on every phone.
  await db().query('DELETE FROM nurse_sms_codes WHERE phone = ?', [KNOWN]);
  const tdel = await signIn(KNOWN);
  const dk = await call('/nurse/delete-account', { method: 'POST', token: tdel });
  assert.equal(dk.done, false); assert.match(dk.message, /care team/); ok('delete account: an approved nurse asks the care team');
  assert.equal((await db().query('SELECT 1 FROM nurse_sessions WHERE phone = ?', [KNOWN]))[0].length, 0); ok('... she is signed out on every phone');
  assert.deepEqual((await admin('/api/admin/delete-requests')).requests.map((x) => x.nurseId), [p.id]); ok('... the care team sees the request');
  assert.equal((await json('/api/admin/delete-requests/dismiss', { nurseId: p.id }, ADMIN)).ok, true);
  assert.equal((await admin('/api/admin/delete-requests')).requests.length, 0); ok('... and can dismiss it');
  assert.equal((await fetch(`${BASE}/delete-account`)).status, 200); ok('the page /delete-account opens');
  console.log(`\n${passed} passed`);
} finally {
  server.kill();
  rmSync(TMP, { recursive: true, force: true });
  await clean();
  await db().query('DELETE FROM nurse_delete_requests WHERE nurse_id = ?', [p.id]);
  await db().query('DELETE FROM nurse_profile_changes WHERE id > ? AND nurse_id IN (?)', [lastChange.id, [p.id, newId ?? '']]);
  await db().query('DELETE FROM nurse_inbox WHERE nurse_id = ?', [newId ?? '']);
  await db().query('UPDATE professionals SET phone = ?, email = ? WHERE id = ?', [p.phone, p.email, p.id]);
  await db().query('DELETE FROM nurse_app_links WHERE nurse_id = ?', [p.id]);
  if (oldLink) await db().query('INSERT INTO nurse_app_links (nurse_id, state, linked_at, token_epoch) VALUES (?,?,?,?)', [oldLink.nurse_id, oldLink.state, oldLink.linked_at, oldLink.token_epoch]);
  if (newId) {
    for (const tb of ['nurse_app_links', 'nurse_attendance_start', 'nurse_attendance']) await db().query(`DELETE FROM ${tb} WHERE nurse_id = ?`, [newId]);
    await db().query('DELETE FROM professionals WHERE id = ?', [newId]);
  }
  if (seqBefore) await db().query("UPDATE meta SET v = ? WHERE k = 'pro-seq-CW-N-'", [seqBefore.v]);
  else await db().query("DELETE FROM meta WHERE k = 'pro-seq-CW-N-'");
  await db().end();
}
