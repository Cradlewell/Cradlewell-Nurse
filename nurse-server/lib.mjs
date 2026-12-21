// Shared helpers for the nurse server: settings, database, dates, sign-in tokens and visit PINs.
// The nurse server is separate from the Cradlewell app. It reads the same MySQL database (visits are in nurse_shifts,
// written by the Cradlewell app) and writes only check-in / check-out times (shift_checks) and its own nurse_* tables.
import { readFileSync, existsSync, appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import mysql from 'mysql2/promise';

// --- settings: environment variables, else nurse-server/.env.local (never committed) ---------------------------------
const ENV_FILE = new URL('./.env.local', import.meta.url);
if (existsSync(ENV_FILE)) {
  for (const line of readFileSync(ENV_FILE, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}
// The PINs families see are made by the Cradlewell app with this secret, so it must be the same value as there.
if (!process.env.VISIT_CODE_SECRET) throw new Error('Set VISIT_CODE_SECRET in nurse-server/.env.local (the same value as in the Cradlewell app).');
// This server's own secret for nurse sign-ins; made once and kept in .env.local.
if (!process.env.NURSE_TOKEN_SECRET) {
  process.env.NURSE_TOKEN_SECRET = randomBytes(32).toString('base64url');
  appendFileSync(ENV_FILE, `\n# Secret for nurse sign-ins on this server (local only, not committed)\nNURSE_TOKEN_SECRET=${process.env.NURSE_TOKEN_SECRET}\n`);
}

// The PIN opens this many minutes before the shift starts / ends. Keep it equal to PIN_OPENS_BEFORE_MIN in the Cradlewell
// app, which shows the family the PIN from then.
export const PIN_OPENS_BEFORE_MIN = Number(process.env.PIN_OPENS_BEFORE_MIN ?? 60);
// Reminders to check in / out are sent this many minutes before the shift starts / ends.
export const REMIND_BEFORE_MIN = Number(process.env.NURSE_REMIND_BEFORE_MIN ?? 30);
// A visit checked in but not checked out this many minutes after its end is overdue: the nurse is alerted and the
// admin dashboard shows it.
export const OVERDUE_AFTER_MIN = Number(process.env.NURSE_OVERDUE_AFTER_MIN ?? 30);

// --- database -----------------------------------------------------------------------------------------------------------
let pool;
export const db = () => (pool ??= mysql.createPool({
  host: process.env.MYSQL_HOST || '127.0.0.1', port: Number(process.env.MYSQL_PORT || 3307),
  user: process.env.MYSQL_USER || 'root', password: process.env.MYSQL_PASSWORD || '', database: process.env.MYSQL_DATABASE || 'cradlewell',
  dateStrings: true, connectionLimit: 10,
}));

// This server's own tables. The Cradlewell app's tables (nurse_shifts, shift_checks, professionals, ...) must already exist.
const SCHEMA = [
  // The Expo push token of each phone a nurse signed in on.
  `CREATE TABLE IF NOT EXISTS nurse_devices (
    token VARCHAR(250) PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL, nurse_key VARCHAR(64) NULL, updated_at DATETIME NOT NULL, INDEX (nurse_id))`,
  // Each nurse's last sign-in. state: 'approved', or 'pending' (not yet approved on the nurse app's sign-in server).
  // token_epoch: signed into her tokens; signing out adds 1, which ends every token given before.
  `CREATE TABLE IF NOT EXISTS nurse_app_links (
    nurse_id VARCHAR(20) PRIMARY KEY, state VARCHAR(10) NOT NULL, linked_at DATETIME NOT NULL, token_epoch INT NOT NULL DEFAULT 0)`,
  // The nurse app's sign-in account (its token's userId) locked to each nurse at her first match, used when the sign-in
  // server does not say which mobile number she signed in with. One account per nurse, one nurse per account.
  // confirmed 0: that mobile number came from the phone (anyone can send any), so the first sign-in for a nurse already in
  // Cradlewell waits until the care team confirms it on /admin (Nurses); name: the name on that sign-in account.
  `CREATE TABLE IF NOT EXISTS nurse_signin_users (
    signin_user_id VARCHAR(64) PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL UNIQUE, linked_at DATETIME NOT NULL,
    confirmed TINYINT NOT NULL DEFAULT 1, name VARCHAR(120) NULL)`,
  // Errors from the live nurse app (app-errors.mjs): at is when the server got it, phone_at the phone's own time.
  `CREATE TABLE IF NOT EXISTS nurse_app_errors (
    id INT AUTO_INCREMENT PRIMARY KEY, at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, nurse_id VARCHAR(20) NULL, kind VARCHAR(10) NOT NULL,
    message VARCHAR(500) NOT NULL, stack TEXT NULL, screen VARCHAR(120) NULL, phone_at VARCHAR(30) NULL, app_version VARCHAR(30) NULL,
    device VARCHAR(80) NULL, INDEX (at))`,
  // Sign-ins whose mobile number and email match no Cradlewell nurse (last 30 days).
  `CREATE TABLE IF NOT EXISTS nurse_app_unmatched (
    k VARCHAR(200) PRIMARY KEY, name VARCHAR(120) NULL, email VARCHAR(160) NULL, phone VARCHAR(20) NULL, tried_at DATETIME NOT NULL)`,
  // Her notifications from this server, kept for the app's Notifications list (shown even when push did not reach her
  // phone). kind: attendance (reminder) | attendance-missed. Kept 30 days.
  `CREATE TABLE IF NOT EXISTS nurse_inbox (
    id INT AUTO_INCREMENT PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL, kind VARCHAR(30) NOT NULL, title VARCHAR(120) NOT NULL,
    body VARCHAR(400) NOT NULL, created_at DATETIME NOT NULL, read_at DATETIME NULL, INDEX (nurse_id, created_at))`,
  // Notifications already sent, so each is sent once. kind: new | check-in | check-out | overdue (visits),
  // attend (attendance reminder: booking_id 'attendance').
  `CREATE TABLE IF NOT EXISTS nurse_alerts (
    booking_id VARCHAR(30) NOT NULL, date DATE NOT NULL, nurse_id VARCHAR(20) NOT NULL, kind VARCHAR(10) NOT NULL, sent_at DATETIME NOT NULL,
    PRIMARY KEY (booking_id, date, nurse_id, kind), INDEX (date))`,
  // Daily attendance, marked in the app between ATTENDANCE_OPENS and ATTENDANCE_CLOSES. status: present | absent
  // (absent: written after the window closes when she did not mark it).
  `CREATE TABLE IF NOT EXISTS nurse_attendance (
    nurse_id VARCHAR(20) NOT NULL, date DATE NOT NULL, status VARCHAR(10) NOT NULL, marked_at DATETIME NULL,
    PRIMARY KEY (nurse_id, date))`,
  // The first day attendance counts for each nurse (her first use of the app with attendance), so earlier days are not absent.
  `CREATE TABLE IF NOT EXISTS nurse_attendance_start (
    nurse_id VARCHAR(20) PRIMARY KEY, from_date DATE NOT NULL)`,
  // Leave the nurse asks for in the app. type: personal | sick | emergency. status: pending | approved | rejected | cancelled.
  // An approved request is also added to the Cradlewell leaves table (leave_id), so the dashboard plans cover.
  `CREATE TABLE IF NOT EXISTS nurse_leave_requests (
    id INT AUTO_INCREMENT PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL, from_date DATE NOT NULL, to_date DATE NOT NULL,
    type VARCHAR(10) NOT NULL, reason VARCHAR(300) NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'pending',
    note VARCHAR(200) NULL, leave_id INT NULL, created_at DATETIME NOT NULL, decided_at DATETIME NULL,
    INDEX (nurse_id), INDEX (status))`,
  // The rows each approved leave request added to the Cradlewell leaves table (one per run of days not already on
  // leave there), so cancelling the request removes exactly those.
  `CREATE TABLE IF NOT EXISTS nurse_leave_links (
    request_id INT NOT NULL, leave_id INT NOT NULL, PRIMARY KEY (request_id, leave_id), INDEX (leave_id))`,
  // Profile changes waiting for, or answered by, the care team (see profile-edit.mjs): her details before and after,
  // and any new photo or documents (files in uploads/profile-changes). status: pending | approved | applied | rejected | replaced.
  `CREATE TABLE IF NOT EXISTS nurse_profile_changes (
    id INT AUTO_INCREMENT PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL, status VARCHAR(10) NOT NULL DEFAULT 'pending',
    before_json TEXT NOT NULL, after_json TEXT NOT NULL, photo TEXT NULL, documents TEXT NULL, note VARCHAR(200) NULL,
    created_at DATETIME NOT NULL, decided_at DATETIME NULL, applied_at DATETIME NULL, INDEX (nurse_id), INDEX (status))`,
  // Shared with the Cradlewell app, which made them first (same columns): live tracking and chat (live.mjs).
  // Her starting point and latest position, the visits she reached (tracking ends), and chat with families.
  `CREATE TABLE IF NOT EXISTS nurse_locations (
    nurse_id VARCHAR(20) PRIMARY KEY, start_lat DECIMAL(9,6) NULL, start_lng DECIMAL(9,6) NULL, start_ms BIGINT NULL,
    lat DECIMAL(9,6) NULL, lng DECIMAL(9,6) NULL, accuracy INT NULL, at_ms BIGINT NULL)`,
  `CREATE TABLE IF NOT EXISTS nurse_arrivals (
    booking_id VARCHAR(30) NOT NULL, date DATE NOT NULL, arrived_at DATETIME NOT NULL, PRIMARY KEY (booking_id, date))`,
  `CREATE TABLE IF NOT EXISTS chat_messages (
    id INT AUTO_INCREMENT PRIMARY KEY, customer_id VARCHAR(20) NOT NULL, nurse_id VARCHAR(20) NOT NULL, sender VARCHAR(6) NOT NULL,
    body VARCHAR(1000) NOT NULL, at_ms BIGINT NOT NULL, read_ms BIGINT NULL, INDEX chat_pair (customer_id, nurse_id, id))`,
  // A file sent in a chat (photo, PDF or Word document, under 10 MB); its message's body is the file name.
  `CREATE TABLE IF NOT EXISTS chat_files (
    message_id INT PRIMARY KEY, name VARCHAR(160) NOT NULL, type VARCHAR(120) NOT NULL, size INT NOT NULL, data MEDIUMBLOB NOT NULL)`,
  // Wrong visit PINs per visit and step (visits.mjs verifyPin): n since the last wait, total in all, locked_until (ms).
  // Kept here, not in memory, so a restart does not reset them. Deleted on the right PIN or by the admin's unlock.
  `CREATE TABLE IF NOT EXISTS nurse_pin_tries (
    booking_id VARCHAR(30) NOT NULL, date DATE NOT NULL, step VARCHAR(10) NOT NULL, n INT NOT NULL DEFAULT 0,
    total INT NOT NULL DEFAULT 0, locked_until BIGINT NULL, PRIMARY KEY (booking_id, date, step))`,
  // The earlier "ask to edit" requests (no longer used; kept for their history).
  `CREATE TABLE IF NOT EXISTS nurse_edit_requests (
    id INT AUTO_INCREMENT PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL, reason VARCHAR(200) NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'pending', note VARCHAR(200) NULL,
    created_at DATETIME NOT NULL, decided_at DATETIME NULL, used_at DATETIME NULL, INDEX (nurse_id), INDEX (status))`,
];
export async function setup() {
  const [[had]] = await db().query("SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'nurse_alerts'");
  for (const sql of SCHEMA) await db().query(sql);
  // Chat messages she edited (edited_ms), the one pinned message of a chat (pinned_ms) and when a message reached the
  // other side's app (delivered_ms; also added by the Cradlewell server).
  const [cols] = await db().query("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'chat_messages'");
  for (const c of ['edited_ms', 'pinned_ms', 'delivered_ms']) if (!cols.some((x) => x.c === c)) await db().query(`ALTER TABLE chat_messages ADD COLUMN ${c} BIGINT NULL`);
  // For marking her waiting messages delivered (live.mjs chatDelivered) without reading the whole table.
  const [[ix]] = await db().query("SELECT COUNT(*) AS n FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'chat_messages' AND index_name = 'chat_delivered'");
  if (!ix.n) await db().query('ALTER TABLE chat_messages ADD INDEX chat_delivered (nurse_id, sender, delivered_ms)');
  // Each phone's push token is tied to the email and mobile she signed in with (nurse_key). Phones saved before that get
  // her details as they are now.
  const [dcols] = await db().query("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'nurse_devices'");
  if (!dcols.some((x) => x.c === 'nurse_key')) await db().query('ALTER TABLE nurse_devices ADD COLUMN nurse_key VARCHAR(64) NULL');
  const [lcols] = await db().query("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'nurse_app_links'");
  if (!lcols.some((x) => x.c === 'token_epoch')) await db().query('ALTER TABLE nurse_app_links ADD COLUMN token_epoch INT NOT NULL DEFAULT 0');
  // Sign-in accounts locked before confirmation existed stay confirmed (DEFAULT 1): those nurses keep signing in.
  const [scols] = await db().query("SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'nurse_signin_users'");
  if (!scols.some((x) => x.c === 'confirmed')) await db().query('ALTER TABLE nurse_signin_users ADD COLUMN confirmed TINYINT NOT NULL DEFAULT 1, ADD COLUMN name VARCHAR(120) NULL');
  const [old] = await db().query('SELECT d.token, p.email, p.phone FROM nurse_devices d JOIN professionals p ON p.id = d.nurse_id WHERE d.nurse_key IS NULL');
  for (const r of old) await db().query('UPDATE nurse_devices SET nurse_key = ? WHERE token = ?', [deviceKey(r), r.token]);
  // Leave approved before nurse_leave_links existed kept its one row in nurse_leave_requests.leave_id (no longer written).
  // Copied only while that row is still in leaves and linked to no request yet, so a removed or moved row never comes back.
  await db().query(`INSERT IGNORE INTO nurse_leave_links (request_id, leave_id) SELECT r.id, r.leave_id FROM nurse_leave_requests r
    JOIN leaves l ON l.id = r.leave_id WHERE NOT EXISTS (SELECT 1 FROM nurse_leave_links k WHERE k.leave_id = r.leave_id)`);
  await db().query('DELETE FROM nurse_pin_tries WHERE date < CURDATE() - INTERVAL 30 DAY'); // old visits
  // An approval cut off by a stop (status 'approving') is finished by attendance.mjs finishApprovals() at start.
  // First start: visits already assigned count as announced (no flood of "new visit" notifications).
  if (!had.n) {
    await db().query(`INSERT IGNORE INTO nurse_alerts (booking_id, date, nurse_id, kind, sent_at)
      SELECT booking_id, date, nurse_id, 'new', NOW() FROM nurse_shifts WHERE date >= CURDATE() - INTERVAL 1 DAY`);
  }
}

// --- dates: 'YYYY-MM-DD' and 'HH:MM' in India time ----------------------------------------------------------------------
const pad = (n) => String(n).padStart(2, '0');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const toUTC = (d) => { const [y, m, day] = d.split('-').map(Number); return new Date(Date.UTC(y, m - 1, day)); };
export function addDays(d, n) {
  const t = toUTC(d);
  t.setUTCDate(t.getUTCDate() + n);
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
}
// Day of the week, 0 = Sunday (as weekly_off in the Cradlewell dashboard).
export const dow = (d) => toUTC(d).getUTCDay();
export const diffDays = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 864e5);
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
export const fromMin = (m) => { const x = ((m % 1440) + 1440) % 1440; return `${pad(Math.floor(x / 60))}:${pad(x % 60)}`; };
export function fmtTime(t) {
  const [h, m] = t.split(':').map(Number);
  return `${h % 12 || 12}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`;
}
// "7–9 December, 12 December"
export function fmtDateRuns(dates) {
  const runs = [];
  for (const d of [...dates].sort()) {
    const last = runs[runs.length - 1];
    if (last && diffDays(last[1], d) === 1) last[1] = d; else runs.push([d, d]);
  }
  const day = (d) => toUTC(d).getUTCDate(), mon = (d) => MONTHS[toUTC(d).getUTCMonth()];
  return runs.map(([a, b]) => a === b ? `${day(a)} ${mon(a)}` : mon(a) === mon(b) ? `${day(a)}–${day(b)} ${mon(b)}` : `${day(a)} ${mon(a)} – ${day(b)} ${mon(b)}`).join(', ');
}
// Absolute minutes, to compare times across days (night shifts end the next morning).
export const absMin = (date, time) => diffDays('2000-01-01', date) * 1440 + toMin(time);
export const shiftEndAbs = (date, start, end) => absMin(date, end) + (toMin(end) <= toMin(start) ? 1440 : 0);
export const pinOpensAbs = (s, step, before) => (step === 'check-in' ? absMin(s.date, s.start) : shiftEndAbs(s.date, s.start, s.end)) - before;

// Now in India. NURSE_FIXED_CLOCK=YYYY-MM-DDTHH:MM (tests only) fixes the clock.
export function now() {
  const fixed = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(process.env.NURSE_FIXED_CLOCK ?? '');
  if (fixed) return { date: fixed[1], time: fixed[2] };
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const get = (t) => parts.find((p) => p.type === t).value;
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

// --- nurse sign-in tokens ------------------------------------------------------------------------------------------------
// Signed together with the nurse's email and mobile number, so changing either in the Cradlewell dashboard ends the sign-in.
// 24 hours: the app then links again with its sign-in server sign-in (on its own), so a sign-in that server has ended,
// or an approval it has taken back, stops working here within a day.
const TOKEN_MS = 24 * 3600e3;
const sign = (s) => createHmac('sha256', process.env.NURSE_TOKEN_SECRET).update(`nurse:${s}`).digest('base64url');
// --- small helpers used by every module ------------------------------------------------------------------------------
// An error the routes answer with its status and message (others are a 500).
// The main Cradlewell app's folder, where its admin keeps uploaded photos (assets/uploads): CRADLEWELL_DIR, else the
// folder next to this repo's (on the live server /srv/cradlewell beside /srv/cradlewell-nurse). '' when not found.
const NEXT_DOOR = fileURLToPath(new URL('../../cradlewell', import.meta.url));
export const cradlewellDir = () => process.env.CRADLEWELL_DIR || (existsSync(`${NEXT_DOOR}/server.mjs`) ? NEXT_DOOR : '');

export const fail = (status, message) => Object.assign(new Error(message), { status });
// A JSON column: mysql2 gives an object, some setups a string.
export const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
// now() as a DATETIME value.
export const stamp = (now) => `${now.date} ${now.time}:00`;
// A real calendar day as YYYY-MM-DD (2030-02-30 is not).
export const isDate = (d) => /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d ?? '') && addDays(d, 0) === d;

export const mobile10 = (v) => String(v ?? '').replace(/\D/g, '').slice(-10);
export const nurseKey = (n) => `${String(n.email ?? '').trim().toLowerCase()}|${mobile10(n.phone)}`;
// A phone's push token is saved with deviceKey(her details at sign-in). When her email or mobile changes (her sign-in has
// ended), that phone gets no more notifications and is removed.
export const deviceKey = (n) => createHash('sha256').update(`device:${nurseKey(n)}`).digest('base64url');
// Adds one notification to each nurse's list in the app (GET /api/app/nurse/inbox).
export async function inboxAdd(nurseIds, { kind, title, body }) {
  if (!nurseIds.length) return;
  // Cut to the columns' size: the database refuses longer text, and the notification would be lost.
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  await db().query('INSERT INTO nurse_inbox (nurse_id, kind, title, body, created_at) VALUES ?',
    [nurseIds.map((id) => [id, kind.slice(0, 30), cut(title, 120), cut(body, 400), new Date()])]);
}
// Her list: the last 30 days, newest first (at most 50). { notifications: [{ id, kind, title, body, createdAt, read }], unread }.
export async function inboxList(nurseId) {
  await db().query('DELETE FROM nurse_inbox WHERE created_at < NOW() - INTERVAL 30 DAY');
  const [rows] = await db().query('SELECT id, kind, title, body, created_at, read_at FROM nurse_inbox WHERE nurse_id = ? ORDER BY created_at DESC, id DESC LIMIT 50', [nurseId]);
  const notifications = rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body,
    createdAt: new Date(String(r.created_at).replace(' ', 'T')).toISOString(), read: !!r.read_at })); // ISO: every phone reads it
  return { notifications, unread: notifications.filter((x) => !x.read).length };
}
export async function inboxRead(nurseId, id) {
  await db().query('UPDATE nurse_inbox SET read_at = NOW() WHERE id = ? AND nurse_id = ? AND read_at IS NULL', [Number(id) || 0, nurseId]);
  return { ok: true };
}

export async function devicesOf(nurseIds) {
  if (!nurseIds.length) return [];
  const [rows] = await db().query(`SELECT d.token, d.nurse_id, d.nurse_key, p.email, p.phone FROM nurse_devices d
      JOIN nurse_app_links l ON l.nurse_id = d.nurse_id AND l.state = 'approved'
      JOIN professionals p ON p.id = d.nurse_id AND p.active = 1 WHERE d.nurse_id IN (?)`, [nurseIds]);
  const stale = rows.filter((r) => r.nurse_key !== deviceKey(r)).map((r) => r.token);
  if (stale.length) await db().query('DELETE FROM nurse_devices WHERE token IN (?)', [stale]);
  return rows.filter((r) => r.nurse_key === deviceKey(r)).map((r) => ({ token: r.token, nurse_id: r.nurse_id }));
}
// The visitor's address. Behind nginx on the live server (TRUST_PROXY=1) every request comes from nginx itself, so its
// X-Forwarded-For says who it is: the last entry, the one nginx added (the ones before it the visitor can make up).
export const clientIp = (req) => (process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() : '')
  || req.socket.remoteAddress || '';
export function nurseToken(nurseId, key) {
  const body = `${nurseId}.${Date.now() + TOKEN_MS}`;
  return `${body}.${sign(`${body}|${key}`)}`;
}
export function nurseClaim(token) {
  const m = /^(CW-N-\d+)\.(\d+)\.([\w-]+)$/.exec(token ?? '');
  return m && Number(m[2]) >= Date.now() ? { id: m[1], body: `${m[1]}.${m[2]}`, sig: m[3] } : null;
}
export function nurseTokenValid(claim, key) {
  const want = sign(`${claim.body}|${key}`);
  return claim.sig.length === want.length && timingSafeEqual(Buffer.from(claim.sig), Buffer.from(want));
}

// --- visit PINs: the same formula as the Cradlewell app (server/visit-codes.mjs), so the family's PIN works here ------------
const SALT = { 'check-in': 'start', 'check-out': 'end' };
export function visitPin(bookingId, date, step) {
  const h = createHmac('sha256', process.env.VISIT_CODE_SECRET).update(`${bookingId}|${date}|${SALT[step]}`).digest();
  return String(h.readUInt32BE(0) % 10000).padStart(4, '0');
}
