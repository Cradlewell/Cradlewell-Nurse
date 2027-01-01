// Nurse sign-in, profile and documents, kept by this server in MySQL. They move here from the old sign-in server
// (prod.cradlewell.com, MongoDB). The nurse app calls the same paths and gets the same answers it got there, so the app
// only needs this server's address as its EXPO_PUBLIC_URL:
//   POST /nurse/login         form { phoneNumber }  -> { token }: a sign-in waiting for the SMS code (fcmToken is ignored:
//                             notifications come from this server through Expo, /api/app/nurse/device)
//   POST /nurse/verify-otp    form { otp }, with that token   -> the same token is now signed in
//   POST /nurse/resend-otp    with that token                 -> a new code
//   GET  /nurse/get-nurse     -> { profile: { fullName, email, aadhaarNumber, gender, dob, qualification, specialization,
//                                experience, preferredWorkingHours, time, address, image, document: [paths], phoneNumber, isApproved } }
//   POST /nurse/create-nurse-profile  form: those fields, image (photo) and document (files): a new nurse's profile, for
//                             the care team to approve on /admin (Nurses)
//   PUT  /nurse/edit-nurse-profile    saves her latest approved profile change (profile-edit.mjs) to her profile. What
//                             the form carries is not used: the change the care team approved is what is saved.
//   GET  /nurse/get-nurse-docs        -> { document: [paths] }
//   GET  /nurse/get-settings          -> { contactSupport, emailSupport } (NURSE_SUPPORT_PHONE, NURSE_SUPPORT_EMAIL)
//   GET  /nurse/nurse-notifications   -> none here: this server's notifications are in /api/app/nurse/inbox
//   PUT  /nurse/notifications/:id     -> ok
//   GET  /nurse-files/<key>/<name>    her photo or a document. The app opens these without its sign-in (in the phone's
//                             browser), as it did on the old server, so the address is the secret: 128 random bits, never listed.
// Errors answer { message } (what the app reads), and 403 "Invalid session token" signs her out in the app.
//
// Who she is: the mobile number the SMS code went to. A number that is a nurse's in the Cradlewell dashboard is that nurse
// (approved, as the care team added her). Any other number is a new nurse: she fills in her profile and waits until the
// care team approves it on /admin; she is then added to the Cradlewell nurses. POST /api/app/nurse/link takes these
// sign-ins as well as the old server's (server.mjs), so both apps work while nurses move to the new one.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cradlewellDir, db, fail, mobile10, clientIp } from './lib.mjs';
import { decode, approvedChange } from './profile-edit.mjs';

const FILES = process.env.NURSE_FILES_DIR || fileURLToPath(new URL('./uploads/nurse-files', import.meta.url));

// Aadhaar numbers are kept encrypted with this key (made once and kept in .env.local). Keep a copy of it with the database
// backups: without it the saved Aadhaar numbers cannot be read.
if (!process.env.NURSE_DATA_KEY) {
  process.env.NURSE_DATA_KEY = randomBytes(32).toString('base64url');
  appendFileSync(new URL('./.env.local', import.meta.url), `\n# Key for the Aadhaar numbers this server keeps (local only, not committed). Back it up: without it they cannot be read.\nNURSE_DATA_KEY=${process.env.NURSE_DATA_KEY}\n`);
}
const KEY = Buffer.from(process.env.NURSE_DATA_KEY, 'base64url');
if (KEY.length !== 32) throw new Error('NURSE_DATA_KEY must be 32 bytes in base64url.');
const seal = (text) => {
  if (!text) return null;
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return ['v1', iv, data, c.getAuthTag()].map((x) => (typeof x === 'string' ? x : x.toString('base64url'))).join('.');
};
const unseal = (s) => {
  if (!s) return '';
  try {
    const [, iv, data, tag] = s.split('.').map((x) => Buffer.from(x, 'base64url'));
    const d = createDecipheriv('aes-256-gcm', KEY, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch { return ''; }
};
const hash = (s) => createHash('sha256').update(s).digest('base64url');
const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

// --- tables -------------------------------------------------------------------------------------------------------------
const SCHEMA = [
  // One per mobile number that signed in. nurse_id: her Cradlewell nurse, once known. status: new (no profile yet) |
  // pending (profile sent, waiting for the care team) | approved | rejected (note says why). profile_json: her details
  // (fields below); aadhaar: encrypted.
  // applied_change: the last approved profile change saved to her profile (so saving it twice does nothing).
  `CREATE TABLE IF NOT EXISTS nurse_accounts (
    id INT AUTO_INCREMENT PRIMARY KEY, phone CHAR(10) NOT NULL UNIQUE, nurse_id VARCHAR(20) NULL UNIQUE,
    status VARCHAR(10) NOT NULL DEFAULT 'new', profile_json TEXT NULL, aadhaar VARCHAR(200) NULL, note VARCHAR(200) NULL,
    applied_change INT NULL, created_at DATETIME NOT NULL, submitted_at DATETIME NULL,
    decided_at DATETIME NULL)`,
  // Her photo (kind photo) and documents (kind document), as files in FILES (disk), served at path.
  `CREATE TABLE IF NOT EXISTS nurse_account_files (
    id INT AUTO_INCREMENT PRIMARY KEY, path VARCHAR(220) NOT NULL UNIQUE, account_id INT NOT NULL, kind VARCHAR(10) NOT NULL,
    disk VARCHAR(80) NOT NULL, name VARCHAR(160) NOT NULL, type VARCHAR(120) NOT NULL, size INT NOT NULL,
    created_at DATETIME NOT NULL, INDEX (account_id))`,
  // Sign-ins: only a hash of the token is kept. verified 0: waiting for the SMS code (30 minutes); 1: signed in (180 days).
  `CREATE TABLE IF NOT EXISTS nurse_sessions (
    token_hash CHAR(43) PRIMARY KEY, phone CHAR(10) NOT NULL, verified TINYINT NOT NULL DEFAULT 0, created_at DATETIME NOT NULL,
    expires_at DATETIME NOT NULL, INDEX (phone))`,
  // The SMS code last sent to each number: only an HMAC of it. Times in ms.
  `CREATE TABLE IF NOT EXISTS nurse_sms_codes (
    phone CHAR(10) PRIMARY KEY, code_hash CHAR(43) NOT NULL, tries INT NOT NULL DEFAULT 0, sent_count INT NOT NULL DEFAULT 1,
    sent_at BIGINT NOT NULL, expires_at BIGINT NOT NULL)`,
  // Approved nurses who asked to delete their account (deleteAccount), until the care team removes them in the Cradlewell
  // dashboard; the row then goes with the rest of her data (removed-nurses.mjs), or when the care team dismisses it.
  `CREATE TABLE IF NOT EXISTS nurse_delete_requests (
    nurse_id VARCHAR(20) PRIMARY KEY, name VARCHAR(80) NOT NULL, requested_at DATETIME NOT NULL)`,
];
export async function signinSetup() {
  for (const sql of SCHEMA) await db().query(sql);
  // source_id (an unused id from the old sign-in server, never filled) is gone: drop it where an older table has it.
  const [[old]] = await db().query("SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'nurse_accounts' AND column_name = 'source_id'");
  if (old.n) await db().query('ALTER TABLE nurse_accounts DROP COLUMN source_id');
  await db().query('DELETE FROM nurse_sessions WHERE expires_at < NOW()');
  await mkdir(FILES, { recursive: true });
}

// --- SMS codes ----------------------------------------------------------------------------------------------------------
// 4 digits (the app has 4 boxes), through MSG91 like the family app: MSG91_AUTH_KEY, and NURSE_MSG91_TEMPLATE_ID (or the
// family app's MSG91_TEMPLATE_ID; a DLT-approved text with ##OTP##). A code lasts 10 minutes and allows 5 tries; a new
// one after 30 seconds, at most 10 an hour per number and 20 an hour from one address. Tests (NURSE_SMS_TEST=1) send
// nothing (lastTestCode). Before MSG91 is set up, NURSE_SMS_CONSOLE=1 prints the code in this server's window.
const CODE_MIN = 10;
const codeHash = (phone, code) => createHmac('sha256', process.env.NURSE_TOKEN_SECRET).update(`nurse-sms:${phone}:${code}`).digest('base64url');
const sameHash = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const testCodes = new Map();
export const lastTestCode = (phone) => testCodes.get(phone) ?? null;
// Google Play's reviewers cannot receive our SMS: NURSE_REVIEW_PHONE (10 digits) signs in with the fixed code
// NURSE_REVIEW_CODE (4 digits) and no SMS is sent. Both unset: off. Tries are limited like any code.
const reviewCode = (phone) => {
  const c = String(process.env.NURSE_REVIEW_CODE ?? '');
  return phone === mobile10(process.env.NURSE_REVIEW_PHONE ?? '') && /^\d{4}$/.test(c) ? c : null;
};

async function sms(phone, code) {
  if (process.env.NURSE_SMS_TEST === '1') { testCodes.set(phone, code); return; }
  const key = process.env.MSG91_AUTH_KEY, template = process.env.NURSE_MSG91_TEMPLATE_ID || process.env.MSG91_TEMPLATE_ID;
  if (!key || !template) {
    if (process.env.NURSE_SMS_CONSOLE === '1') { console.log(`SMS code for ${phone.slice(0, 2)}******${phone.slice(-2)}: ${code}`); return; }
    throw fail(503, 'SMS is not set up on the server yet. Please contact Cradlewell admin.');
  }
  const url = `https://control.msg91.com/api/v5/otp?${new URLSearchParams({ template_id: template, mobile: `91${phone}`, otp: code, otp_expiry: String(CODE_MIN) })}`;
  try {
    const r = await fetch(url, { method: 'POST', headers: { authkey: key, 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000) });
    const out = await r.json().catch(() => ({}));
    if (!r.ok || out.type !== 'success') throw new Error(out.message || `HTTP ${r.status}`);
    console.log(`Nurse SMS code handed to MSG91 (request ${String(out.request_id ?? out.message ?? '?').slice(0, 40)})`);
  } catch (e) {
    console.error('Nurse SMS failed:', String(e.message).slice(0, 120)); // MSG91's reason; no number or code is logged
    throw fail(502, 'Could not send the SMS. Please check the number and try again.');
  }
}

// Tries per key within a time (in memory: one server).
const tries = new Map();
function limit(key, max, ms, message) {
  const t = Date.now(), h = (tries.get(key) ?? []).filter((x) => x > t - ms);
  if (h.length >= max) throw fail(429, message);
  tries.set(key, [...h, t]);
  if (tries.size > 5000) for (const [k, v] of tries) if (!v.some((x) => x > t - 3600e3)) tries.delete(k);
}
// All codes this server sends: at most NURSE_SMS_HOURLY_MAX an hour and NURSE_SMS_DAILY_MAX a day (100 and 500), so a
// script using many addresses still cannot run up the MSG91 bill.
const budget = { hour: { n: 0, until: 0 }, day: { n: 0, until: 0 } };
function smsBudget() {
  const t = Date.now();
  for (const [k, ms] of [['hour', 3600e3], ['day', 864e5]]) if (budget[k].until <= t) budget[k] = { n: 0, until: t + ms };
  if (budget.hour.n >= (Number(process.env.NURSE_SMS_HOURLY_MAX) || 100) || budget.day.n >= (Number(process.env.NURSE_SMS_DAILY_MAX) || 500)) {
    console.error('Nurse SMS budget reached (NURSE_SMS_HOURLY_MAX / NURSE_SMS_DAILY_MAX).');
    throw fail(503, 'Sign-in is very busy right now. Please try again in a little while.');
  }
  budget.hour.n++; budget.day.n++;
}

async function sendCode(phone, ip) {
  const now = Date.now();
  const [[row]] = await db().query('SELECT * FROM nurse_sms_codes WHERE phone = ?', [phone]);
  if (row && now - row.sent_at < 30e3) throw fail(429, `Please wait ${Math.ceil((30e3 - (now - row.sent_at)) / 1000)} seconds before asking for a new code.`);
  const count = row && now - row.sent_at < 3600e3 ? row.sent_count + 1 : 1;
  if (count > 10) throw fail(429, 'Too many codes sent to this number. Please try again in an hour.');
  limit(`sms|${ip}`, 20, 3600e3, 'Too many codes asked for from this network. Please try again in an hour.');
  const review = reviewCode(phone);
  if (!review) smsBudget();
  const code = review ?? String(randomInt(10000)).padStart(4, '0');
  const fresh = [codeHash(phone, code), count, now, now + CODE_MIN * 60e3];
  // Claimed in one database step first, so two taps at once send one SMS.
  if (row) {
    const [u] = await db().query('UPDATE nurse_sms_codes SET code_hash = ?, tries = 0, sent_count = ?, sent_at = ?, expires_at = ? WHERE phone = ? AND sent_at = ?', [...fresh, phone, row.sent_at]);
    if (!u.affectedRows) throw fail(429, 'A code was just sent. Please wait 30 seconds before asking for a new one.');
  } else {
    try { await db().query('INSERT INTO nurse_sms_codes (phone, code_hash, tries, sent_count, sent_at, expires_at) VALUES (?,?,0,?,?,?)', [phone, ...fresh]); } catch (e) {
      if (e.code === 'ER_DUP_ENTRY') throw fail(429, 'A code was just sent. Please wait 30 seconds before asking for a new one.');
      throw e;
    }
  }
  try { if (!review) await sms(phone, code); } catch (e) {
    // Not sent: the number is as it was (an earlier code still works, and she can ask again at once).
    if (row) await db().query('UPDATE nurse_sms_codes SET code_hash = ?, tries = ?, sent_count = ?, sent_at = ?, expires_at = ? WHERE phone = ? AND sent_at = ?', [row.code_hash, row.tries, row.sent_count, row.sent_at, row.expires_at, phone, now]);
    else await db().query('DELETE FROM nurse_sms_codes WHERE phone = ? AND sent_at = ?', [phone, now]);
    throw e;
  }
}

async function checkCode(phone, code) {
  const [[row]] = await db().query('SELECT * FROM nurse_sms_codes WHERE phone = ?', [phone]);
  if (!row || row.expires_at < Date.now()) throw fail(400, 'This code has expired. Please ask for a new one.');
  if (row.tries >= 5) throw fail(429, 'Too many wrong codes. Please ask for a new one.');
  // Each try is counted before the code is compared, in one step, so tries at the same moment cannot skip the count.
  const [u] = await db().query('UPDATE nurse_sms_codes SET tries = tries + 1 WHERE phone = ? AND tries = ? AND sent_at = ?', [phone, row.tries, row.sent_at]);
  if (!u.affectedRows) throw fail(429, 'Please try again.');
  if (!sameHash(row.code_hash, codeHash(phone, code))) throw fail(400, 'The code is not right. Please check it and try again.');
  await db().query('UPDATE nurse_sms_codes SET expires_at = 0 WHERE phone = ?', [phone]); // used: it works once
}

// --- sign-ins -----------------------------------------------------------------------------------------------------------
export const isLocalToken = (t) => /^nsi_[\w-]{43}$/.test(String(t ?? ''));
const bearer = (req) => /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];

// Her sign-in from the request (verified: the SMS code was right). Anything else: 403 "Invalid session token", which the
// app answers by signing her out.
async function sessionOf(req, verified = true) {
  const token = bearer(req);
  const [[s]] = isLocalToken(token) ? await db().query('SELECT * FROM nurse_sessions WHERE token_hash = ? AND expires_at > NOW()', [hash(token)]) : [[]];
  if (!s || (verified && !s.verified)) throw fail(403, 'Invalid session token');
  return s;
}

// Her account for a mobile number she proved with an SMS code, made on her first sign-in. A number that is a nurse's in the
// Cradlewell dashboard is that nurse, approved. One at a time (a database lock), so two sign-ins cannot make two accounts.
async function accountFor(phone) {
  const c = await db().getConnection();
  try {
    const [[l]] = await c.query("SELECT GET_LOCK('nurse_accounts', 10) AS ok");
    if (!l.ok) throw fail(503, 'Busy, please try again.');
    let [[a]] = await c.query('SELECT * FROM nurse_accounts WHERE phone = ?', [phone]);
    // Her nurse was removed in the Cradlewell dashboard: she starts again as a new nurse. Her old account, profile and
    // files go, and below she gets a new account like any new number (she fills in her profile and the care team
    // approves it; when they already added her again with this mobile number, she is that nurse at once).
    if (a?.nurse_id) {
      const [[still]] = await c.query("SELECT id FROM professionals WHERE id = ? AND kind = 'nurse'", [a.nurse_id]);
      if (!still) {
        const [files] = await c.query('SELECT id, disk FROM nurse_account_files WHERE account_id = ?', [a.id]);
        await c.query('DELETE FROM nurse_accounts WHERE id = ?', [a.id]);
        await dropFiles(files);
        console.log(`Nurse sign-in: nurse ${a.nurse_id} was removed; her account ${a.id} starts again as a new nurse.`);
        a = undefined;
      }
    }
    if (!a?.nurse_id) {
      const [pros] = await c.query("SELECT id, phone FROM professionals WHERE kind = 'nurse' ORDER BY active DESC, id");
      const n = pros.find((x) => mobile10(x.phone) === phone);
      const [[other]] = n ? await c.query('SELECT * FROM nurse_accounts WHERE nurse_id = ?', [n.id]) : [[]];
      if (n && other && (!a || a.status === 'new')) {
        // Her number was changed in the Cradlewell dashboard: her account (profile, documents) moves to the new number.
        if (a) await c.query('DELETE FROM nurse_accounts WHERE id = ?', [a.id]);
        await c.query('UPDATE nurse_accounts SET phone = ? WHERE id = ?', [phone, other.id]);
        console.log(`Nurse sign-in: account of ${n.id} moved to her new mobile number.`);
      } else if (n && !other && a) {
        await c.query("UPDATE nurse_accounts SET nurse_id = ?, status = 'approved', decided_at = NOW() WHERE id = ?", [n.id, a.id]);
      } else if (n && !other) {
        await c.query("INSERT INTO nurse_accounts (phone, nurse_id, status, created_at, decided_at) VALUES (?,?,'approved',NOW(),NOW())", [phone, n.id]);
      } else if (!a) {
        await c.query("INSERT INTO nurse_accounts (phone, status, created_at) VALUES (?,'new',NOW())", [phone]);
      }
      [[a]] = await c.query('SELECT * FROM nurse_accounts WHERE phone = ?', [phone]);
    }
    return a;
  } finally {
    await c.query("SELECT RELEASE_LOCK('nurse_accounts')").catch(() => {});
    c.release();
  }
}

// Accounts of nurses removed in the Cradlewell dashboard (removed-nurses.mjs): the account with her profile and Aadhaar
// number, her photo and documents, her sign-ins and SMS code all go. Under the same lock as accountFor, so a sign-in at
// that moment is not cut. Answers the nurse ids whose accounts went.
export async function dropRemovedAccounts() {
  const c = await db().getConnection();
  try {
    const [[l]] = await c.query("SELECT GET_LOCK('nurse_accounts', 10) AS ok");
    if (!l.ok) return []; // busy: the next pass does it
    const [gone] = await c.query('SELECT a.id, a.phone, a.nurse_id FROM nurse_accounts a WHERE a.nurse_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM professionals p WHERE p.id = a.nurse_id)');
    if (!gone.length) return [];
    const [files] = await c.query('SELECT id, disk FROM nurse_account_files WHERE account_id IN (?)', [gone.map((a) => a.id)]);
    await c.query('DELETE FROM nurse_accounts WHERE id IN (?)', [gone.map((a) => a.id)]);
    for (const t of ['nurse_sessions', 'nurse_sms_codes']) await c.query(`DELETE FROM ${t} WHERE phone IN (?)`, [gone.map((a) => a.phone)]);
    await dropFiles(files);
    return gone.map((a) => a.nurse_id);
  } finally {
    await c.query("SELECT RELEASE_LOCK('nurse_accounts')").catch(() => {});
    c.release();
  }
}

// For POST /api/app/nurse/link: the account of a signed-in token from this server, matched again to the Cradlewell
// nurses (the care team may have added her since). null when the token is not signed in.
export async function accountForToken(token) {
  if (!isLocalToken(token)) return null;
  const [[s]] = await db().query('SELECT * FROM nurse_sessions WHERE token_hash = ? AND verified = 1 AND expires_at > NOW()', [hash(token)]);
  return s ? accountFor(s.phone) : null;
}

async function login(req, f) {
  const digits = String(f.phoneNumber ?? '').replace(/\D/g, '');
  const phone = mobile10(digits);
  if (!/^[6-9]\d{9}$/.test(phone) || digits.length > 12) throw fail(400, 'Enter a valid 10-digit mobile number.');
  await sendCode(phone, clientIp(req));
  const token = `nsi_${randomBytes(32).toString('base64url')}`;
  await db().query('INSERT INTO nurse_sessions (token_hash, phone, verified, created_at, expires_at) VALUES (?,?,0,NOW(),NOW() + INTERVAL 30 MINUTE)', [hash(token), phone]);
  return { message: 'OTP sent', token };
}

async function verify(req, f) {
  const s = await sessionOf(req, false);
  if (!s.verified) {
    const code = String(f.otp ?? '').trim();
    if (!/^\d{4}$/.test(code)) throw fail(400, 'Enter the 4-digit code.');
    await checkCode(s.phone, code);
    await db().query('UPDATE nurse_sessions SET verified = 1, expires_at = NOW() + INTERVAL 180 DAY WHERE token_hash = ?', [s.token_hash]);
  }
  await accountFor(s.phone);
  return { message: 'OTP verified' };
}

async function resend(req) {
  const s = await sessionOf(req, false);
  if (s.verified) throw fail(400, 'You are already signed in.');
  await sendCode(s.phone, clientIp(req));
  return { message: 'OTP sent' };
}

// POST /nurse/delete-account: from the app's Profile, or the page /delete-account after an SMS code. She is signed out on
// every phone. A nurse the care team has not added (new, waiting or rejected): her account, profile, Aadhaar number, photo,
// documents and SMS code go at once. An approved nurse: her request is kept for the care team (nurse admin, Nurses), who
// remove her in the Cradlewell dashboard once her visits have another nurse; removed-nurses.mjs then deletes everything
// this server keeps about her. Families' visit records stay there, as the Privacy Policy says.
async function deleteAccount(req) {
  const s = await sessionOf(req);
  const c = await db().getConnection();
  try {
    const [[l]] = await c.query("SELECT GET_LOCK('nurse_accounts', 10) AS ok");
    if (!l.ok) throw fail(503, 'Busy, please try again.');
    const [[a]] = await c.query('SELECT * FROM nurse_accounts WHERE phone = ?', [s.phone]);
    const [[n]] = a?.nurse_id ? await c.query("SELECT id, name FROM professionals WHERE id = ? AND kind = 'nurse'", [a.nurse_id]) : [[]];
    if (n) await c.query('INSERT IGNORE INTO nurse_delete_requests (nurse_id, name, requested_at) VALUES (?,?,NOW())', [n.id, n.name]);
    else {
      const [files] = a ? await c.query('SELECT id, disk FROM nurse_account_files WHERE account_id = ?', [a.id]) : [[]];
      if (a) await c.query('DELETE FROM nurse_accounts WHERE id = ?', [a.id]);
      await c.query('DELETE FROM nurse_sms_codes WHERE phone = ?', [s.phone]);
      await dropFiles(files);
    }
    await c.query('DELETE FROM nurse_sessions WHERE phone = ?', [s.phone]);
    return n ? { done: false, message: 'Your request to delete your account has been sent. The Cradlewell care team will delete your account and data within 7 days, after your upcoming visits are handed over.' }
      : { done: true, message: 'Your account and your data have been deleted.' };
  } finally {
    await c.query("SELECT RELEASE_LOCK('nurse_accounts')").catch(() => {});
    c.release();
  }
}

// For the care team: approved nurses who asked to delete their account. { requests: [{ nurseId, name, requestedAt }] }
export async function deleteRequests() {
  const [rows] = await db().query('SELECT nurse_id, name, requested_at FROM nurse_delete_requests ORDER BY requested_at');
  return { requests: rows.map((r) => ({ nurseId: r.nurse_id, name: r.name, requestedAt: r.requested_at })) };
}
// { nurseId }: she changed her mind (the care team spoke with her). Removing her in the Cradlewell dashboard needs no call.
export async function dismissDeleteRequest(body) {
  await db().query('DELETE FROM nurse_delete_requests WHERE nurse_id = ?', [String(body?.nurseId ?? '')]);
  return { ok: true };
}

// --- her profile --------------------------------------------------------------------------------------------------------
const FIELDS = { fullName: 80, email: 120, gender: 10, dob: 10, qualification: 80, specialization: 80, experience: 2, preferredWorkingHours: 60, time: 60, address: 300 };
const text = (v, n) => String(v ?? '').trim().replace(/[ \t]+/g, ' ').slice(0, n);

async function profileOf(a) {
  const p = parse(a.profile_json) ?? {};
  const out = Object.fromEntries(Object.keys(FIELDS).map((k) => [k, String(p[k] ?? '')]));
  // The Cradlewell dashboard's record wins for what it keeps (the care team may have corrected it there).
  const [[pro]] = a.nurse_id ? await db().query('SELECT name, email, qualification, experience FROM professionals WHERE id = ?', [a.nurse_id]) : [[]];
  if (pro) {
    out.fullName = pro.name || out.fullName;
    out.email = pro.email || out.email;
    out.qualification = pro.qualification || out.qualification;
    if (pro.experience) out.experience = String(pro.experience);
  }
  const [files] = await db().query('SELECT path, kind FROM nurse_account_files WHERE account_id = ? ORDER BY id', [a.id]);
  return { ...out, aadhaarNumber: unseal(a.aadhaar), image: files.filter((x) => x.kind === 'photo').at(-1)?.path ?? null,
    document: files.filter((x) => x.kind === 'document').map((x) => x.path), phoneNumber: a.phone, isApproved: a.status === 'approved' };
}

async function myAccount(req) {
  const s = await sessionOf(req);
  return accountFor(s.phone);
}

function checkProfile(f) {
  const p = Object.fromEntries(Object.entries(FIELDS).map(([k, n]) => [k, text(f[k], n)]));
  p.email = p.email.toLowerCase();
  if (!p.fullName) throw fail(400, 'Full name is required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) throw fail(400, 'Enter a valid email.');
  if (!['Male', 'Female', 'Other'].includes(p.gender)) throw fail(400, 'Choose a gender from the list.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.dob)) throw fail(400, 'Date of birth must be a date.');
  if (!/^\d{1,2}$/.test(p.experience)) throw fail(400, 'Experience must be a number of years.');
  if (!p.qualification || !p.specialization) throw fail(400, 'Enter your qualification and specialization.');
  const aadhaar = String(f.aadhaarNumber ?? '').replace(/\s/g, '');
  if (!/^\d{12}$/.test(aadhaar)) throw fail(400, 'Aadhaar number must be a 12-digit number.');
  return { p, aadhaar };
}

// A photo or document saved for her: a file in FILES and its row. f: decode()'s { data, ext, type, name }.
async function saveFile(accountId, kind, f) {
  const key = randomBytes(16).toString('hex');
  const name = String(f.name ?? '').replace(/[^\w.()-]/g, '_').replace(/^\.+/, '').slice(0, 100) || `${kind}.${f.ext}`;
  const disk = `${key}.${f.ext}`;
  await writeFile(join(FILES, disk), f.data);
  const path = `/nurse-files/${key}/${name}`;
  await db().query('INSERT INTO nurse_account_files (path, account_id, kind, disk, name, type, size, created_at) VALUES (?,?,?,?,?,?,?,NOW())',
    [path, accountId, kind, disk, name, f.type, f.data.length]);
  return path;
}
async function dropFiles(rows) {
  if (!rows.length) return;
  await db().query('DELETE FROM nurse_account_files WHERE id IN (?)', [rows.map((r) => r.id)]);
  for (const r of rows) await rm(join(FILES, r.disk), { force: true }).catch(() => {});
}
const PHOTO = ['jpg', 'png', 'webp'], DOCS = ['pdf', 'jpg', 'png', 'doc', 'docx'];

// A new nurse's profile (create-nurse-profile): her details, photo and 1 to 10 documents. She may send it again while it
// waits or after it was not approved; it then waits again.
async function createProfile(req, f, files) {
  const a = await myAccount(req);
  if (a.status === 'approved') throw fail(409, 'Your profile is already approved. Edit it from My Profile.');
  const { p, aadhaar } = checkProfile(f);
  const photo = files.image?.[0] ? decode(files.image[0], PHOTO, 5, 'photo') : null;
  if (!photo) throw fail(400, 'Add your photo.');
  const docs = (files.document ?? []).map((d) => decode(d, DOCS, 10, 'document'));
  if (!docs.length) throw fail(400, 'Add at least one document.');
  if (docs.length > 10) throw fail(400, 'You can add up to 10 documents.');
  const [[taken]] = await db().query("SELECT id, phone FROM professionals WHERE LOWER(email) = ? AND kind = 'nurse' LIMIT 1", [p.email]);
  if (taken && mobile10(taken.phone) !== a.phone) throw fail(409, 'This email is already used by another Cradlewell nurse. Please use your own email.');
  const [old] = await db().query('SELECT id, disk FROM nurse_account_files WHERE account_id = ?', [a.id]);
  await saveFile(a.id, 'photo', photo);
  for (const d of docs) await saveFile(a.id, 'document', d);
  await db().query("UPDATE nurse_accounts SET profile_json = ?, aadhaar = ?, status = 'pending', note = NULL, submitted_at = NOW() WHERE id = ?",
    [JSON.stringify(p), seal(aadhaar), a.id]);
  await dropFiles(old); // the earlier photo and documents, once the new ones are saved
  console.log(`Nurse sign-in: new nurse profile sent for approval (account ${a.id}).`);
  return { message: 'Profile created' };
}

// edit-nurse-profile: her latest approved change (profile-edit.mjs) saved to her profile here. The app then reports it
// applied (/api/app/nurse/profile-change/applied), which updates her Cradlewell record too. Saving one change twice
// (the app stopped in between) does nothing the second time.
const applying = new Set();
async function applyChange(req) {
  const a = await myAccount(req);
  if (a.status !== 'approved' || !a.nurse_id) throw fail(403, 'Your profile is waiting for approval.');
  if (applying.has(a.id)) throw fail(409, 'Your changes are being saved. Please wait a moment.');
  applying.add(a.id);
  try {
    const c = await approvedChange(a.nurse_id);
    if (!c) throw fail(409, 'There are no approved changes to save.');
    if (a.applied_change === c.id) return { message: 'Profile updated' };
    const p = { ...(parse(a.profile_json) ?? {}) };
    for (const k of ['fullName', 'email', 'gender', 'dob', 'qualification', 'specialization', 'experience', 'address']) {
      if (c.fields[k] !== undefined) p[k] = text(c.fields[k], FIELDS[k]);
    }
    const [files] = await db().query('SELECT * FROM nurse_account_files WHERE account_id = ?', [a.id]);
    const gone = [];
    if (c.photo) { await saveFile(a.id, 'photo', c.photo); gone.push(...files.filter((x) => x.kind === 'photo')); }
    if (c.keep) {
      for (const d of c.add) await saveFile(a.id, 'document', d);
      gone.push(...files.filter((x) => x.kind === 'document' && !c.keep.includes(x.path)));
    }
    await db().query('UPDATE nurse_accounts SET profile_json = ?, applied_change = ? WHERE id = ?', [JSON.stringify(p), c.id, a.id]);
    await dropFiles(gone);
    return { message: 'Profile updated' };
  } finally { applying.delete(a.id); }
}

// --- files --------------------------------------------------------------------------------------------------------------
async function sendStored(res, pathname) {
  const [[f]] = /^\/nurse-files\/[0-9a-f]{32}\/[\w.()-]+$/.test(pathname)
    ? await db().query('SELECT * FROM nurse_account_files WHERE path = ?', [pathname]) : [[]];
  let data;
  try { data = f && await readFile(join(FILES, f.disk)); } catch { data = null; }
  if (!data) throw fail(404, 'File not found.');
  const inline = /^image\/|^application\/pdf$/.test(f.type);
  res.writeHead(200, { 'Content-Type': f.type, 'Content-Length': data.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox", 'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex', 'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${f.name}"` });
  res.end(data);
}

// --- requests -----------------------------------------------------------------------------------------------------------
// Forms (what the app sends) or JSON. The body is read up to max bytes.
async function readForm(req, max) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw fail(413, 'The files are too large. The photo must be under 5 MB and each document under 10 MB.');
    chunks.push(c);
  }
  const buf = Buffer.concat(chunks), type = String(req.headers['content-type'] ?? '');
  if (!buf.length) return { fields: {}, files: {} };
  if (/^application\/json/i.test(type)) {
    try { const j = JSON.parse(buf.toString('utf8')); return { fields: j && typeof j === 'object' ? j : {}, files: {} }; } catch { throw fail(400, 'The form could not be read.'); }
  }
  let form;
  try { form = await new Response(buf, { headers: { 'Content-Type': type } }).formData(); } catch { throw fail(400, 'The form could not be read.'); }
  const fields = {}, files = {};
  for (const [k, v] of form) {
    if (typeof v === 'string') fields[k] = v;
    else (files[k] ??= []).push({ name: v.name, data: Buffer.from(await v.arrayBuffer()) });
  }
  return { fields, files };
}
// The rest of a body not needed (edit-nurse-profile), read and dropped without keeping it.
async function drain(req, max) {
  let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw fail(413, 'Request too large.'); }
}

// A new profile carries a photo and up to 10 documents: at most 3 read at once in all, 1 per address.
let bigAll = 0;
const bigIps = new Set();
async function big(req, fn) {
  const ip = clientIp(req);
  if (bigAll >= 3 || bigIps.has(ip)) throw fail(429, 'Another upload is still on its way. Please wait a moment and try again.');
  bigAll += 1; bigIps.add(ip);
  try { return await fn(); } finally { bigAll -= 1; bigIps.delete(ip); }
}

const SMALL = 64 * 1024, PROFILE_MAX = 112 * 1024 * 1024;
const ROUTES = {
  'POST /nurse/login': async (req) => { limit(`login|${clientIp(req)}`, 30, 3600e3, 'Too many tries. Please wait a while and try again.'); return login(req, (await readForm(req, SMALL)).fields); },
  'POST /nurse/verify-otp': async (req) => verify(req, (await readForm(req, SMALL)).fields),
  'POST /nurse/resend-otp': async (req) => { await drain(req, SMALL); return resend(req); },
  'GET /nurse/get-nurse': async (req) => ({ profile: await profileOf(await myAccount(req)) }),
  'GET /nurse/get-nurse-docs': async (req) => ({ document: (await profileOf(await myAccount(req))).document }),
  'POST /nurse/create-nurse-profile': async (req) => {
    await sessionOf(req); // signed in before a large body is read
    return big(req, async () => { const { fields, files } = await readForm(req, PROFILE_MAX); return createProfile(req, fields, files); });
  },
  'PUT /nurse/edit-nurse-profile': async (req) => { await sessionOf(req); await drain(req, PROFILE_MAX); return applyChange(req); },
  'GET /nurse/get-settings': async (req) => { await sessionOf(req); return { contactSupport: process.env.NURSE_SUPPORT_PHONE ?? '', emailSupport: process.env.NURSE_SUPPORT_EMAIL ?? '' }; },
  'GET /nurse/nurse-notifications': async (req) => { await sessionOf(req); return { notifications: [], unreadCount: 0 }; },
  'POST /nurse/delete-account': async (req) => { await drain(req, SMALL); return deleteAccount(req); },
};

// Answers a request to /nurse/... or /nurse-files/...; false for any other address.
export async function nurseRoute(req, res, url) {
  const p = url.pathname;
  if (!p.startsWith('/nurse/') && !p.startsWith('/nurse-files/')) return false;
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  try {
    const handler = req.method === 'GET' && p.startsWith('/nurse-files/') ? () => sendStored(res, p)
      : req.method === 'PUT' && /^\/nurse\/notifications\/[\w-]{1,40}$/.test(p) ? async () => { await sessionOf(req); return { message: 'ok' }; }
        : ROUTES[`${req.method} ${p}`];
    if (!handler) throw fail(404, 'Not found.');
    const out = await handler(req);
    if (!res.headersSent) send(200, out); // a file was sent already
  } catch (e) {
    if (!e.status) console.error(e);
    const message = e.status ? e.message : 'Something went wrong. Please try again.';
    if (!res.headersSent) send(e.status ?? 500, { message, error: message });
  }
  return true;
}

// --- the care team (page /admin, Nurses) -------------------------------------------------------------------------------
const masked = (n) => (n ? `•••• •••• ${n.slice(-4)}` : '');
// New nurses waiting for approval: { nurses: [{ id, phone, submittedAt, fields..., aadhaar (last 4), photo, documents }] }
export async function newNurses() {
  const [rows] = await db().query("SELECT * FROM nurse_accounts WHERE status = 'pending' ORDER BY submitted_at");
  return {
    nurses: await Promise.all(rows.map(async (a) => {
      const { aadhaarNumber, image, document, isApproved, ...p } = await profileOf(a);
      return { id: a.id, submittedAt: a.submitted_at, ...p, phone: a.phone, aadhaar: masked(aadhaarNumber), photo: image,
        documents: document.map((x) => ({ name: x.split('/').pop(), url: x })) };
    })),
  };
}

// { id, decision: 'approve' | 'reject', note }. Approved: she is added to the Cradlewell nurses (addNurse, from
// server.mjs) with her photo, and can use the app at her next open. Rejected: the app shows the note.
export async function decideNewNurse(body, addNurse) {
  const id = Number(body?.id), decision = body?.decision, note = text(body?.note, 200) || null;
  if (!Number.isInteger(id) || !['approve', 'reject'].includes(decision)) throw fail(400, "id and decision ('approve' or 'reject') are required.");
  const [[a]] = await db().query("SELECT * FROM nurse_accounts WHERE id = ? AND status = 'pending'", [id]);
  if (!a) throw fail(409, 'This profile was already answered. Reload the page.');
  if (decision === 'reject') {
    await db().query("UPDATE nurse_accounts SET status = 'rejected', note = ?, decided_at = NOW() WHERE id = ? AND status = 'pending'", [note, id]);
    return { ok: true };
  }
  const p = await profileOf(a);
  const n = await addNurse(p, a.phone, p.email.toLowerCase());
  if (!n) throw fail(409, 'Her mobile number or email is already on another Cradlewell nurse. Check the nurses in the Cradlewell dashboard first.');
  try {
    const [u] = await db().query("UPDATE nurse_accounts SET status = 'approved', nurse_id = ?, note = NULL, decided_at = NOW() WHERE id = ? AND status = 'pending'", [n.id, id]);
    if (!u.affectedRows) throw fail(409, 'This profile was already answered. Reload the page.');
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw fail(409, `She matches nurse ${n.id}, who already has a nurse app account. Check the nurses in the Cradlewell dashboard.`);
    throw e;
  }
  if (!n.photo && p.image) await photoToCradlewell(n.id, p.image);
  console.log(`Nurse sign-in: new nurse approved as ${n.id} (account ${id}).`);
  return { ok: true, nurseId: n.id };
}

// At start: approved nurses who still have no photo in the Cradlewell dashboard get the one they uploaded in the app
// (approved before photos could be copied). One the care team uploaded is never replaced.
export async function photoBackfill() {
  const [all] = await db().query(`SELECT a.nurse_id, (SELECT f.path FROM nurse_account_files f WHERE f.account_id = a.id AND f.kind = 'photo'
    ORDER BY f.id DESC LIMIT 1) AS path FROM nurse_accounts a JOIN professionals p ON p.id = a.nurse_id AND (p.photo IS NULL OR p.photo = '')
    WHERE a.status = 'approved'`);
  const rows = all.filter((r) => r.path);
  for (const r of rows) await photoToCradlewell(r.nurse_id, r.path);
  if (rows.length) console.log(`Nurse photo: ${rows.length} approved nurse(s) given their uploaded photo.`);
}

// Her photo copied into the main Cradlewell app's photos (CRADLEWELL_DIR/assets/uploads) and set on her nurse record.
async function photoToCradlewell(nurseId, path) {
  const dir = cradlewellDir();
  if (!dir) return console.log('Nurse photo: set CRADLEWELL_DIR (the main Cradlewell app folder) to copy photos.');
  try {
    const [[f]] = await db().query('SELECT disk FROM nurse_account_files WHERE path = ?', [path]);
    const rel = `assets/uploads/pro-${randomBytes(6).toString('hex')}.${f.disk.split('.').pop()}`;
    await mkdir(join(dir, 'assets/uploads'), { recursive: true });
    await writeFile(join(dir, rel), await readFile(join(FILES, f.disk)));
    const [u] = await db().query("UPDATE professionals SET photo = ? WHERE id = ? AND (photo IS NULL OR photo = '')", [rel, nurseId]);
    if (u.affectedRows) await db().query("UPDATE meta SET v = v + 1 WHERE k = 'version'");
  } catch (e) { console.log(`Nurse photo: could not copy for ${nurseId}: ${e.message}`); }
}
