// Test for removed-nurses.mjs, against a TEST copy of the Cradlewell database (never the live one): a nurse deleted in the
// Cradlewell dashboard loses all her nurse app data and files; another nurse keeps hers.
// Run: MYSQL_DATABASE=cradlewell_test npm run test:removed
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DB = process.env.MYSQL_DATABASE;
if (!DB || !/test/.test(DB)) { console.error('Set MYSQL_DATABASE to a test database (its name must contain "test").'); process.exit(1); }
const TMP = mkdtempSync(join(tmpdir(), 'nurse-removed-'));
process.env.NURSE_FILES_DIR = join(TMP, 'files');
process.env.NURSE_UPLOADS_DIR = join(TMP, 'changes');
const { db, setup } = await import('./lib.mjs');
const { signinSetup } = await import('./signin.mjs');
const { travelSetup } = await import('./travel.mjs');
const { removedNursesPass } = await import('./removed-nurses.mjs');
await setup(); await signinSetup(); await travelSetup();
const ok = (m) => console.log(`  ok  ${m}`);

const GONE = 'CW-N-T901', KEEP = 'CW-N-T902';
const NURSES = [[GONE, '9000000901'], [KEEP, '9000000902']];
const IDS = NURSES.map(([id]) => id), PHONES = NURSES.map(([, p]) => p);
// Tables keyed by nurse_id that must lose the removed nurse's rows.
const KEYED = ['nurse_accounts', 'nurse_profile_changes', 'nurse_edit_requests', 'nurse_leave_requests', 'nurse_travel_requests',
  'nurse_travel_bills', 'chat_messages', 'nurse_signin_users', 'nurse_app_links', 'nurse_inbox', 'nurse_alerts', 'nurse_attendance',
  'nurse_attendance_start', 'nurse_app_errors', 'nurse_locations'];

async function cleanUp() {
  const q = (sql, args) => db().query(sql, args);
  await q('DELETE c FROM nurse_leave_links c JOIN nurse_leave_requests r ON r.id = c.request_id WHERE r.nurse_id IN (?)', [IDS]);
  await q('DELETE c FROM nurse_travel_request_photos c JOIN nurse_travel_requests r ON r.id = c.request_id WHERE r.nurse_id IN (?)', [IDS]);
  await q('DELETE c FROM chat_files c JOIN chat_messages m ON m.id = c.message_id WHERE m.nurse_id IN (?)', [IDS]);
  await q('DELETE f FROM nurse_account_files f JOIN nurse_accounts a ON a.id = f.account_id WHERE a.phone IN (?)', [PHONES]);
  for (const t of KEYED) await q(`DELETE FROM ${t} WHERE nurse_id IN (?)`, [IDS]);
  for (const t of ['nurse_accounts', 'nurse_sessions', 'nurse_sms_codes']) await q(`DELETE FROM ${t} WHERE phone IN (?)`, [PHONES]);
  await q('DELETE FROM professionals WHERE id IN (?)', [IDS]);
}
await cleanUp();

// Two nurses copied from a test nurse, each with a row in every table and files on disk.
const c = await db().getConnection();
const [[model]] = await c.query("SELECT id FROM professionals WHERE kind = 'nurse' ORDER BY id LIMIT 1");
for (const [id, phone] of NURSES) {
  await c.query('DROP TEMPORARY TABLE IF EXISTS t_pro');
  await c.query('CREATE TEMPORARY TABLE t_pro AS SELECT * FROM professionals WHERE id = ?', [model.id]);
  await c.query('UPDATE t_pro SET id = ?, name = ?, phone = ?, email = ?, photo = NULL', [id, `Test ${id}`, phone, `${id.toLowerCase()}@example.test`]);
  await c.query('INSERT INTO professionals SELECT * FROM t_pro');
}
await c.query('DROP TEMPORARY TABLE IF EXISTS t_pro');
c.release();

const files = {};
for (const [id, phone] of NURSES) {
  const q = async (sql, args) => (await db().query(sql, args))[0];
  const acc = await q("INSERT INTO nurse_accounts (phone, nurse_id, status, profile_json, aadhaar, created_at) VALUES (?,?,'approved','{}','x',NOW())", [phone, id]);
  const disk = `t-${id}.jpg`;
  mkdirSync(process.env.NURSE_FILES_DIR, { recursive: true });
  writeFileSync(join(process.env.NURSE_FILES_DIR, disk), 'photo');
  await q("INSERT INTO nurse_account_files (path, account_id, kind, disk, name, type, size, created_at) VALUES (?,?,'photo',?,'p.jpg','image/jpeg',5,NOW())", [`/t/${id}.jpg`, acc.insertId, disk]);
  await q("INSERT INTO nurse_sessions (token_hash, phone, verified, created_at, expires_at) VALUES (?,?,1,NOW(),NOW() + INTERVAL 1 DAY)", [`t${phone}`.padEnd(43, 'x'), phone]);
  await q('INSERT INTO nurse_sms_codes (phone, code_hash, sent_at, expires_at) VALUES (?,?,0,0)', [phone, 'x'.repeat(43)]);
  const folder = id === GONE ? 'a00000000901' : 'a00000000902';
  mkdirSync(join(process.env.NURSE_UPLOADS_DIR, folder), { recursive: true });
  writeFileSync(join(process.env.NURSE_UPLOADS_DIR, folder, 'doc-1.pdf'), '%PDF-');
  await q("INSERT INTO nurse_profile_changes (nurse_id, before_json, after_json, documents, created_at) VALUES (?,'{}','{}',?,NOW())",
    [id, JSON.stringify([{ file: `${folder}/doc-1.pdf`, name: 'd.pdf', type: 'application/pdf' }])]);
  await q('INSERT INTO nurse_edit_requests (nurse_id, created_at) VALUES (?,NOW())', [id]);
  const leave = await q("INSERT INTO nurse_leave_requests (nurse_id, from_date, to_date, type, reason, created_at) VALUES (?,'2030-05-01','2030-05-02','personal','t',NOW())", [id]);
  await q('INSERT INTO nurse_leave_links (request_id, leave_id) VALUES (?,?)', [leave.insertId, 990000 + leave.insertId]);
  const req = await q("INSERT INTO nurse_travel_requests (nurse_id, date, type, details, created_at) VALUES (?,'2030-05-01','auto','t',NOW())", [id]);
  await q("INSERT INTO nurse_travel_request_photos (request_id, photo) VALUES (?,'x')", [req.insertId]);
  await q("INSERT INTO nurse_travel_bills (nurse_id, date, uploaded_at) VALUES (?,'2030-05-01',NOW())", [id]);
  const msg = await q("INSERT INTO chat_messages (customer_id, nurse_id, sender, body, at_ms) VALUES ('CW-C-T900',?,'nurse','t',?)", [id, Date.now()]);
  await q("INSERT INTO chat_files (message_id, name, type, size, data) VALUES (?,'f','text/plain',1,'x')", [msg.insertId]);
  await q("INSERT INTO nurse_signin_users (signin_user_id, nurse_id, linked_at) VALUES (?,?,NOW())", [`t-${id}`, id]);
  await q("INSERT INTO nurse_app_links (nurse_id, state, linked_at) VALUES (?,'linked',NOW())", [id]);
  await q("INSERT INTO nurse_inbox (nurse_id, kind, title, body, created_at) VALUES (?,'t','t','t',NOW())", [id]);
  await q("INSERT INTO nurse_alerts (booking_id, date, nurse_id, kind, sent_at) VALUES ('T-B','2030-05-01',?,'new',NOW())", [id]);
  await q("INSERT INTO nurse_attendance (nurse_id, date, status) VALUES (?,'2030-05-01','present')", [id]);
  await q("INSERT INTO nurse_attendance_start (nurse_id, from_date) VALUES (?,'2030-05-01')", [id]);
  await q("INSERT INTO nurse_app_errors (nurse_id, kind, message) VALUES (?,'js','t')", [id]);
  await q('INSERT INTO nurse_locations (nurse_id, lat, lng) VALUES (?,12.9,77.6)', [id]);
  files[id] = [join(process.env.NURSE_FILES_DIR, disk), join(process.env.NURSE_UPLOADS_DIR, folder)];
}
const left = async (id) => {
  const out = {};
  for (const t of KEYED) out[t] = (await db().query(`SELECT COUNT(*) AS n FROM ${t} WHERE nurse_id = ?`, [id]))[0][0].n;
  const [[a]] = await db().query('SELECT (SELECT COUNT(*) FROM nurse_sessions WHERE phone = ?) + (SELECT COUNT(*) FROM nurse_sms_codes WHERE phone = ?) AS n',
    [NURSES.find((x) => x[0] === id)[1], NURSES.find((x) => x[0] === id)[1]]);
  out.signins = a.n;
  return out;
};
const [[orphans]] = await db().query(`SELECT
  (SELECT COUNT(*) FROM nurse_leave_links l LEFT JOIN nurse_leave_requests r ON r.id = l.request_id WHERE r.id IS NULL AND l.leave_id > 990000) +
  (SELECT COUNT(*) FROM nurse_travel_request_photos p LEFT JOIN nurse_travel_requests r ON r.id = p.request_id WHERE r.id IS NULL) +
  (SELECT COUNT(*) FROM chat_files f LEFT JOIN chat_messages m ON m.id = f.message_id WHERE m.id IS NULL) AS n`);
const orphansBefore = orphans.n;

try {
  const pass = await removedNursesPass();
  assert.ok(!pass.includes(GONE) && !pass.includes(KEEP)); ok('both nurses still in Cradlewell: nothing of theirs removed');

  await db().query('DELETE FROM professionals WHERE id = ?', [GONE]); // what Delete in the Cradlewell admin does
  assert.deepEqual(await removedNursesPass(), [GONE]); ok('deleted nurse found');
  const gone = await left(GONE);
  for (const [t, n] of Object.entries(gone)) assert.equal(n, 0, `${t} still has her rows`);
  ok('her account, profile changes, leave and travel requests, bills, chats, attendance, notifications, location and sign-ins are gone');
  const [[o]] = await db().query(`SELECT
    (SELECT COUNT(*) FROM nurse_leave_links l LEFT JOIN nurse_leave_requests r ON r.id = l.request_id WHERE r.id IS NULL AND l.leave_id > 990000) +
    (SELECT COUNT(*) FROM nurse_travel_request_photos p LEFT JOIN nurse_travel_requests r ON r.id = p.request_id WHERE r.id IS NULL) +
    (SELECT COUNT(*) FROM chat_files f LEFT JOIN chat_messages m ON m.id = f.message_id WHERE m.id IS NULL) AS n`);
  assert.equal(o.n, orphansBefore); ok('her leave links, travel request photos and chat files went with them');
  for (const f of files[GONE]) assert.equal(existsSync(f), false, `${f} still on disk`);
  ok('her photo and documents are deleted from disk');

  const kept = await left(KEEP);
  for (const [t, n] of Object.entries(kept)) assert.ok(n >= 1, `${t} lost the other nurse's rows`);
  for (const f of files[KEEP]) assert.equal(existsSync(f), true, `${f} was deleted`);
  ok('the other nurse keeps all her data and files');

  assert.deepEqual(await removedNursesPass(), []); ok('the next pass has nothing left to do');
  console.log('\nRemoved-nurses test passed.');
} finally {
  await cleanUp();
  rmSync(TMP, { recursive: true, force: true });
  await db().end();
}
