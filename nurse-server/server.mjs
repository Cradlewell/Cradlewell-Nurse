// The nurse app's own server (separate from the Cradlewell app). Start: `npm start` in this folder.
// The nurse app (EXPO_PUBLIC_CRADLEWELL_URL) calls:
//   POST /api/app/nurse/link    { token, phone }   her sign-in on the nurse app's sign-in server -> { nurse: { nurseId, name, token } }
//   GET  /api/app/nurse/visits                     her visits (yesterday to 2 weeks ahead)
//   GET  /api/app/nurse/month?month=YYYY-MM        one month of visits and leaves (Schedule, Attendance)
//   POST /api/app/nurse/check   { bookingId, date, step, pin }   check in / out with the family's PIN
//   POST /api/app/nurse/device  { pushToken }      her phone, for notifications
//   POST /api/app/nurse/device/forget { pushToken }   sign-out: this phone gets no more of her notifications
//   GET  /api/app/nurse/inbox                       her notifications from this server (attendance), for the Notifications list
//   POST /api/app/nurse/inbox/read { id }           she opened one
//   GET  /api/app/nurse/attendance?month=YYYY-MM   her daily attendance (marked 7-9 AM; not marked = absent)
//   POST /api/app/nurse/attendance                 marks today present
//   GET  /api/app/nurse/leaves                     her leave requests
//   POST /api/app/nurse/leaves  { from, to, type, reason }   asks for leave (personal | sick | emergency)
//   GET  /api/app/nurse/profile-change             her latest profile change { state: none | pending | approved | applied | rejected }
//   POST /api/app/nurse/profile-change/documents   My Documents: add, delete or take back documents (added to a waiting change)
//   POST /api/app/nurse/profile-change { before, after, photo?, documents? }   sends changed details for approval
//   POST /api/app/nurse/profile-change/applied { id }   her app saved the approved change to her profile
//   GET  /api/app/nurse/profile-change/file?id&f   a photo or document she sent
//   POST /api/app/nurse/location { lat, lng, accuracy? }   her phone's position while a visit is tracked -> { live, start, visits }
//   GET  /api/app/nurse/chats                      every family she visits, latest message first, with unread counts
//   GET  /api/app/nurse/chat?customer&after        one family's messages (marks theirs read)
//   POST /api/app/nurse/chat    { customer, text }  sends a message to the family
//   POST /api/app/nurse/chat/file { customer, file: { name, data } }  sends a photo, PDF or Word file (under 10 MB)
//   GET  /api/app/nurse/chat/file?id&exp&sig       a chat file, through the signed link the chat gives
//   POST /api/app/nurse/chat/edit   { id, text }      edits her own text message
//   POST /api/app/nurse/chat/delete { id }            deletes her own message (for the family too)
//   POST /api/app/nurse/chat/pin    { id, pinned }    pins a message to the top of the chat (pinned: false unpins)
//   GET  /api/app/nurse/travel                     her travel bills, last 8 weeks (travel.mjs)
//   GET  /api/app/nurse/route?booking&date&lat&lng   road route from her position to a visit's home (route.mjs)
//   POST /api/app/nurse/travel  { date, file: { name, data }, replace? }   a bill photo (at most 10 a day); OCR reads amount and date
//   POST /api/app/nurse/travel/delete  { id }       she removes a bill not submitted yet
//   POST /api/app/nurse/travel/submit  { date }     she sends that day's uploaded bills to admin
//   POST /api/app/nurse/travel/request { date, type, other?, details, amount, file? }   a request about a day's travel, for admin (with a bill photo)
//   GET  /api/app/nurse/travel/request/photo?id   the photo of one of her requests
//   GET  /api/app/nurse/travel/photo?id            one of her bill photos
//   POST /api/app/nurse/error   { errors: [...] }  crashes and errors from the live app, also before sign-in (app-errors.mjs)
// Sign-in (SMS code), profile and documents at the old sign-in server's addresses: /nurse/... and /nurse-files/...
// (signin.mjs). /api/app/nurse/link takes those sign-ins as well as the old server's.
// The care team's dashboard /admin (today's attendance and visits, nurses, leave, profile edits and travel bills to approve), after signing in on /admin/login
// (NURSE_ADMIN_EMAIL and NURSE_ADMIN_PASSWORD).
// Visits come from the Cradlewell database (nurse_shifts), so a booking, a backup nurse or a date change made in the
// Cradlewell dashboard shows in the nurse app within seconds.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cradlewellDir, db, setup, now, mobile10, inboxList, inboxRead, clientIp, deviceKey, nurseKey, nurseToken, nurseClaim, nurseTokenValid, fail } from './lib.mjs';
import { nurseVisits, nurseMonth, verifyPin, unlockPin, alertPass, validPushToken, testPushes } from './visits.mjs';
import { attendanceMonth, markAttendance, absentPass, startAttendance, myLeaves, applyLeave, allLeaveRequests, decideLeave, cancelLeave, syncLeaves, attendanceReminderPass, finishApprovals, weeklyOff, takenLeave, setAttendance } from './attendance.mjs';
import { myChange, sendChange, changeDocuments, changeApplied, changeFile, allChanges, decideChange } from './profile-edit.mjs';
import { adminDay, adminNurses, adminVisits } from './dashboard.mjs';
import { visitRoute } from './route.mjs';
import { listAppErrors, saveAppErrors } from './app-errors.mjs';
import { trackingState, saveLocation, chatList, chatRead, chatSend, chatSendFile, chatFile, chatEdit, chatDelete, chatPin, chatExpirePass, chatDelivered } from './live.mjs';
import { travelSetup, myBills, uploadBill, removeBill, submitDay, billPhoto, adminWeek, decideBill, markPaid, ocrPass, travelReminderPass, sendRequest, decideRequest, requestPhoto } from './travel.mjs';
import { adminOnly, signedIn, rightLogin, sessionCookie, signOutCookie, passOk, frameAncestors, ADMIN_PAGE, LOGIN_PAGE } from './admin.mjs';
import { removedNursesPass } from './removed-nurses.mjs';
import { photoBackfill, signinSetup, nurseRoute, isLocalToken, accountForToken, newNurses, decideNewNurse, lastTestCode, deleteRequests, dismissDeleteRequest } from './signin.mjs';
const DELETE_PAGE = readFileSync(new URL('./delete-account.html', import.meta.url), 'utf8');

const PORT = Number(process.env.PORT || 5180);
const FAVICON = readFileSync(new URL('./favicon.png', import.meta.url));
// The policies the app shows (constants/policies.js is the one source); loaded as a module from its text, since the
// app folder is not marked "type": "module".
const POLICIES = await import('data:text/javascript,' + encodeURIComponent(readFileSync(new URL('../constants/policies.js', import.meta.url), 'utf8')));
const NURSE_BACKEND = (process.env.NURSE_BACKEND_URL || 'https://prod.cradlewell.com').replace(/\/$/, '');

// --- the signed-in nurse ----------------------------------------------------------------------------------------------
async function nurseOnly(req) {
  const claim = nurseClaim(/^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]);
  if (claim) {
    const [[n]] = await db().query(`SELECT p.id, p.name, p.phone, p.email, p.staff_id, l.state, l.token_epoch FROM professionals p
      LEFT JOIN nurse_app_links l ON l.nurse_id = p.id WHERE p.id = ? AND p.kind = 'nurse' AND p.active = 1`, [claim.id]);
    if (n?.state === 'approved' && mobile10(n.phone).length === 10 && nurseTokenValid(claim, tokenKey(n))) return n;
  }
  throw fail(401, 'Please sign in again.');
}


// What her token is signed with: her email and mobile, and the link's epoch (sign-out moves it on).
const tokenKey = (n) => `${nurseKey(n)}|${n.token_epoch ?? 0}`;

// Sign-in attempts per address: 30 an hour (a nurse sign-in that worked is taken off again).
const hits = new Map();
function rateLimit(ip) {
  const t = Date.now(), h = (hits.get(ip) ?? []).filter((x) => x > t - 3600e3);
  if (h.length >= 30) throw fail(429, 'Too many tries. Please wait a while and try again.');
  hits.set(ip, [...h, t]);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((x) => x > t - 3600e3)) hits.delete(k);
}

// Requests per nurse for one kind of call: at most max within ms.
const calls = new Map();
function limit(id, kind, max, ms) {
  const k = `${kind}|${id}`, t = Date.now(), h = (calls.get(k) ?? []).filter((x) => x > t - ms);
  if (h.length >= max) throw fail(429, 'Too many requests. Please wait a moment.');
  calls.set(k, [...h, t]);
  if (calls.size > 5000) calls.clear();
}

// Approval is decided on the nurse app's sign-in server: its field isApproved (or NURSE_APPROVAL_FIELD), missing = not approved.
// Never a general field like status or verified: those can be "active" for a nurse not yet approved.
const APPROVAL_FIELDS = [process.env.NURSE_APPROVAL_FIELD || 'isApproved'];
function approvedThere(pr) {
  const f = APPROVAL_FIELDS.find((k) => pr[k] !== undefined && pr[k] !== null);
  if (!f) { console.log('Nurse link: no approval field in the sign-in server profile. Fields:', Object.keys(pr).join(', ')); return false; }
  const yes = pr[f] === true || /^(true|1|approved|active|verified|accepted)$/i.test(String(pr[f]));
  // Names the field and its value, so a wrong field shows here (set NURSE_APPROVAL_FIELD to fix it).
  if (!yes) console.log(`Nurse link: not approved, ${f} = ${String(pr[f]).slice(0, 30)}.`);
  return yes;
}
let loggedLife = false;
// The fields inside a JWT sign-in token (its middle part), or {} when it is not one.
function tokenClaims(t) {
  try { const c = JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()); return c && typeof c === 'object' ? c : {}; }
  catch { return {}; }
}
const lowEmail = (v) => String(v ?? '').trim().toLowerCase();

// Inactive nurses count too (an active one first): a nurse the care team made inactive is refused, never added again.
const findNurse = async (mobile, email, trustApp) => {
  const [rows] = await db().query("SELECT id, name, email, phone, photo, active FROM professionals WHERE kind = 'nurse' ORDER BY active DESC");
  return rows.find((x) => mobile10(x.phone) === mobile && ((trustApp && !email) || lowEmail(x.email) === email));
};
// Adds an approved new nurse to the Cradlewell nurses (professionals) with her profile from the sign-in server, as the
// next CW-N-### id. One add at a time (a database lock), and the match is checked again inside it, so no doubles.
async function addNurse(pr, mobile, email) { // undefined: not added
  const c = await db().getConnection();
  try {
    const [[l]] = await c.query("SELECT GET_LOCK('nurse_app_add', 10) AS ok");
    if (!l.ok) throw fail(503, 'Busy, please try again.');
    // Her email or mobile already on a Cradlewell nurse, but not both: not added (it would double that nurse).
    const [used] = await c.query("SELECT id, name, email, phone, photo, active FROM professionals WHERE kind = 'nurse' ORDER BY active DESC");
    const same = used.filter((x) => mobile10(x.phone) === mobile || lowEmail(x.email) === email);
    if (same.length) return same.find((x) => mobile10(x.phone) === mobile && lowEmail(x.email) === email);
    // The id: one more than both the highest CW-N id and the Cradlewell admin's counter that only goes up (its
    // pro-seq-CW-N-), which is moved on too, so a removed nurse's id (and her visits, chats and bills) is never reused.
    await c.beginTransaction();
    const [[m]] = await c.query("SELECT MAX(CAST(SUBSTRING(id, 6) AS UNSIGNED)) AS n, MAX(sort_order) AS s FROM professionals WHERE id LIKE 'CW-N-%'");
    const [[seq]] = await c.query("SELECT v FROM meta WHERE k = 'pro-seq-CW-N-' FOR UPDATE");
    const next = Math.max(Number(m.n ?? 0), Number(seq?.v ?? 0)) + 1;
    const id = `CW-N-${String(next).padStart(3, '0')}`;
    await c.query("INSERT INTO meta (k, v) VALUES ('pro-seq-CW-N-', ?) ON DUPLICATE KEY UPDATE v = VALUES(v)", [next]);
    // Sign-in rows left under this id (from before the counter) are not hers.
    await c.query('DELETE FROM nurse_signin_users WHERE nurse_id = ?', [id]);
    await c.query('DELETE FROM nurse_app_links WHERE nurse_id = ?', [id]);
    const txt = (v, max) => String(v ?? '').trim().slice(0, max);
    const name = txt(pr.fullName ?? pr.name, 80) || 'New nurse', qual = txt(pr.qualification, 120), spec = txt(pr.specialization, 80);
    await c.query(`INSERT INTO professionals (id, kind, name, role, designation, qualification, experience, phone, email, languages,
        specialisations, education, certifications, verified, active, skills, shift_types, weekly_off, sort_order, sample)
      VALUES (?, 'nurse', ?, 'nurse', 'Newborn Nurse', ?, ?, ?, ?, '[]', ?, ?, '[]', 1, 1, '["newborn-nursing"]', '["day","night"]', '[0]', ?, 0)`,
    [id, name, qual, Math.min(60, Math.max(0, parseInt(pr.experience, 10) || 0)), mobile, email,
      JSON.stringify(spec ? [spec] : []), JSON.stringify(qual ? [qual] : []), (m.s ?? 0) + 1]);
    // The main Cradlewell app's change counter, as when the care team adds a nurse: open dashboards reload the team.
    await c.query("UPDATE meta SET v = v + 1 WHERE k = 'version'");
    await c.commit();
    console.log(`Nurse link: added new approved nurse ${id}.`);
    return { id, name, email, phone: mobile, photo: null, active: 1 };
  } catch (e) {
    await c.rollback().catch(() => {});
    throw e;
  } finally {
    await c.query("SELECT RELEASE_LOCK('nurse_app_add')").catch(() => {});
    c.release();
  }
}

// Her profile photo from the sign-in server, copied into the main Cradlewell app's photos (CRADLEWELL_DIR/assets/uploads,
// where its admin saves uploaded photos) and set on her nurse record, only when she has no photo there yet.
// JPEG, PNG or WebP under 5 MB; anything else is skipped with a log line.
async function copyPhoto(nurseId, image) {
  try {
    const dir = cradlewellDir();
    if (!dir) return console.log('Nurse photo: set CRADLEWELL_DIR (the main Cradlewell app folder) to copy photos.');
    const url = new URL(String(image), `${NURSE_BACKEND}/`);
    // Only from the sign-in server itself, no redirects, and at most 5 MB read.
    if (url.origin !== new URL(NURSE_BACKEND).origin) return console.log(`Nurse photo: skipped for ${nurseId} (not on the sign-in server).`);
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
    const parts = [];
    let size = 0;
    for await (const c of r.body ?? []) {
      size += c.length;
      if (size > 5 * 1024 * 1024) return console.log(`Nurse photo: skipped for ${nurseId} (over 5 MB).`);
      parts.push(c);
    }
    const buf = Buffer.concat(parts);
    const ext = buf[0] === 0xff && buf[1] === 0xd8 ? 'jpg' : buf[0] === 0x89 && buf[1] === 0x50 ? 'png'
      : buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null;
    if (!r.ok || !ext || buf.length > 5 * 1024 * 1024) return console.log(`Nurse photo: skipped for ${nurseId} (status ${r.status}, ${ext ?? 'not an image'}, ${buf.length} bytes).`);
    const rel = `assets/uploads/pro-${randomBytes(6).toString('hex')}.${ext}`;
    await mkdir(join(dir, 'assets/uploads'), { recursive: true });
    await writeFile(join(dir, rel), buf);
    const [res] = await db().query('UPDATE professionals SET photo = ? WHERE id = ? AND (photo IS NULL OR photo = \'\')', [rel, nurseId]);
    if (res.affectedRows) await db().query("UPDATE meta SET v = v + 1 WHERE k = 'version'");
    console.log(`Nurse photo: copied for ${nurseId}.`);
  } catch (e) { console.log(`Nurse photo: could not copy for ${nurseId}: ${e.message}`); }
}

// Her sign-in on the nurse app's sign-in server (mobile number checked there with a text code) becomes a sign-in here when
// her mobile number and email are those of one active nurse in the Cradlewell dashboard and her account is approved there.
// 403 while she waits for approval; 404 when nothing matches.
async function link(req, body) {
  rateLimit(clientIp(req));
  const token = String(body?.token ?? '');
  if (!token || token.length > 4000) throw fail(400, 'token is required.');
  if (isLocalToken(token)) return linkLocal(req, token);
  let r;
  try {
    r = await fetch(`${NURSE_BACKEND}/nurse/get-nurse`, { signal: AbortSignal.timeout(10000), headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
  } catch { throw fail(503, 'Could not reach the sign-in server. Please try again.'); }
  if (r.status !== 200) throw fail(401, 'Please sign in again.');
  const data = await r.json().catch(() => ({}));
  const pr = { ...data, ...(data?.profile ?? data?.nurse) };
  // Testing only (NURSE_LINK_TRUST_APP=1): no approval needed, the mobile may come from the app itself, and with no
  // email the match is by mobile alone. Never turn this on for real nurses.
  const trustApp = process.env.NURSE_LINK_TRUST_APP === '1';
  // Otherwise the mobile number comes from the sign-in server only: one the phone sends could be anybody's.
  // The sign-in server's profile has no mobile field, but its sign-in token (just accepted by that server, so not forged)
  // may carry the number the code was sent to.
  const tk = tokenClaims(token);
  // How long the sign-in server's sign-ins last (from its token's iat and exp), logged once per server start.
  if (!loggedLife && Number(tk.exp) > Number(tk.iat)) {
    loggedLife = true;
    const days = (tk.exp - tk.iat) / 86400, left = (tk.exp - Date.now() / 1000) / 86400;
    console.log(`Nurse link: sign-in server sign-ins last ${days.toFixed(1)} days (this one ends in ${left.toFixed(1)} days).`);
  }
  const trusted = mobile10(pr.phoneNumber ?? pr.phone ?? pr.mobile ?? pr.mobileNumber ?? tk.phoneNumber ?? tk.phone ?? tk.mobile ?? tk.mobileNumber);
  // When the sign-in server does not give it, the number she just verified with the code comes from the app. It is only
  // used together with the email from the sign-in server, and the sign-in account is then locked to that nurse (below).
  const userId = String(tk.userId ?? tk.id ?? tk.sub ?? '').slice(0, 64);
  const mobile = trusted || (trustApp || userId ? mobile10(body?.phone) : '');
  const email = lowEmail(pr.email ?? pr.emailId);
  if (mobile.length !== 10 || (!email && !trustApp)) {
    console.log('Nurse link: no mobile number or email. Profile fields:', Object.keys(pr).join(', '), '| token fields:', Object.keys(tk).join(', '));
    throw fail(404, 'Your mobile number or email could not be read. Please add them to your profile or contact Cradlewell admin.');
  }
  const approved = trustApp || approvedThere(pr);
  let n = await findNurse(mobile, email, trustApp);
  // A new nurse is added to Cradlewell only once her profile is approved on the sign-in server; until then she waits.
  if (!n && approved && email) n = await addNurse(pr, mobile, email);
  if (n && !n.active) {
    console.log(`Nurse link: nurse ${n.id} is inactive in Cradlewell.`);
    throw fail(403, 'Your Cradlewell account is not active. Please contact Cradlewell admin.');
  }
  if (!n) {
    if (!approved) throw fail(403, 'Your profile has been sent to Cradlewell admin. You can use the app once they approve it.');
    await db().query(`INSERT INTO nurse_app_unmatched (k, name, email, phone, tried_at) VALUES (?,?,?,?,NOW())
      ON DUPLICATE KEY UPDATE name = VALUES(name), tried_at = NOW()`,
    [`${email}|${mobile}`.slice(0, 200), String(pr.fullName ?? pr.name ?? '').slice(0, 120) || null, email.slice(0, 160), mobile]);
    await db().query('DELETE FROM nurse_app_unmatched WHERE tried_at < NOW() - INTERVAL 30 DAY');
    throw fail(404, 'Your mobile number and email do not match a Cradlewell nurse. Please ask Cradlewell admin to check them.');
  }
  if (!trusted && !trustApp) {
    // The mobile number came from the phone and the email can be changed on the sign-in server, so a nurse already in
    // Cradlewell is not given to a new sign-in account until the care team confirms it on /admin (Nurses). A nurse just
    // added here waits too: her mobile number is saved on her Cradlewell profile, so the care team checks it first.
    await db().query('INSERT IGNORE INTO nurse_signin_users (signin_user_id, nurse_id, linked_at, confirmed, name) VALUES (?,?,NOW(),0,?)',
      [userId, n.id, String(pr.fullName ?? pr.name ?? '').slice(0, 120) || null]);
    const [[pin]] = await db().query('SELECT signin_user_id, confirmed FROM nurse_signin_users WHERE nurse_id = ?', [n.id]);
    if (pin?.signin_user_id !== userId) {
      console.log(`Nurse link: nurse ${n.id} is locked to another sign-in account.`);
      throw fail(404, 'These details are already used by another account. Please contact Cradlewell admin.');
    }
    if (!pin.confirmed) {
      hits.get(clientIp(req))?.pop(); // waiting for the care team is not a wrong try
      throw fail(403, 'Your sign-in has been sent to Cradlewell admin. You can use the app once they confirm it.');
    }
  }
  if (!approved) {
    await db().query("INSERT INTO nurse_app_links (nurse_id, state, linked_at) VALUES (?,'pending',NOW()) ON DUPLICATE KEY UPDATE state = VALUES(state), linked_at = NOW()", [n.id]);
    throw fail(403, 'Your account is waiting for approval. You can use the app once Cradlewell admin approves it.');
  }
  if (!n.photo && pr.image) copyPhoto(n.id, pr.image); // not awaited: sign-in does not wait for the photo
  return signedInAs(req, n);
}

// A sign-in made on this server (signin.mjs, the mobile number proved with an SMS code): her account says which nurse she
// is and whether the care team approved her.
async function linkLocal(req, token) {
  const a = await accountForToken(token);
  if (!a) throw fail(401, 'Please sign in again.');
  if (a.status === 'rejected') throw fail(403, `Your profile was not approved${a.note ? ` (${a.note})` : ''}. Please contact Cradlewell admin.`);
  if (a.status === 'new') throw fail(403, 'Please fill in your profile first.');
  if (a.status !== 'approved' || !a.nurse_id) throw fail(403, 'Your profile has been sent to Cradlewell admin. You can use the app once they approve it.');
  const [[n]] = await db().query("SELECT id, name, email, phone, photo, active FROM professionals WHERE id = ? AND kind = 'nurse'", [a.nurse_id]);
  if (!n) throw fail(404, 'Your Cradlewell nurse record was not found. Please contact Cradlewell admin.');
  if (!n.active) throw fail(403, 'Your Cradlewell account is not active. Please contact Cradlewell admin.');
  // Her mobile number was changed in the Cradlewell dashboard: she signs in again with the new one.
  if (mobile10(n.phone) !== a.phone) throw fail(401, 'Please sign in again.');
  return signedInAs(req, n);
}

// Signed in as nurse n: her link is approved and she gets this server's token (24 hours, see lib.mjs).
async function signedInAs(req, n) {
  await db().query("INSERT INTO nurse_app_links (nurse_id, state, linked_at) VALUES (?,'approved',NOW()) ON DUPLICATE KEY UPDATE state = VALUES(state), linked_at = NOW()", [n.id]);
  const [[link]] = await db().query('SELECT token_epoch FROM nurse_app_links WHERE nurse_id = ?', [n.id]);
  await startAttendance(n.id, now());
  hits.get(clientIp(req))?.pop(); // a sign-in that worked is not a try against the limit
  return { nurse: { nurseId: n.id, name: n.name, token: nurseToken(n.id, tokenKey({ ...n, token_epoch: link.token_epoch })) } };
}

// First sign-ins waiting for the care team (link above): the nurse they claim and the sign-in account's own name.
async function waitingSignins() {
  const [rows] = await db().query(`SELECT s.nurse_id, s.name AS account_name, s.linked_at, p.name, p.phone, p.email FROM nurse_signin_users s
    JOIN professionals p ON p.id = s.nurse_id WHERE s.confirmed = 0 ORDER BY s.linked_at`);
  return rows.map((r) => ({ nurseId: r.nurse_id, name: r.name, phone: r.phone ?? '', email: r.email ?? '', accountName: r.account_name ?? '', at: r.linked_at }));
}
// { nurseId, decision: 'confirm' | 'reject' }. Reject frees the nurse: the next sign-in with her details waits again.
async function decideSignin(body) {
  const nurseId = String(body?.nurseId ?? ''), decision = body?.decision;
  if (!nurseId || !['confirm', 'reject'].includes(decision)) throw fail(400, "nurseId and decision ('confirm' or 'reject') are required.");
  const [r] = decision === 'confirm'
    ? await db().query('UPDATE nurse_signin_users SET confirmed = 1 WHERE nurse_id = ? AND confirmed = 0', [nurseId])
    : await db().query('DELETE FROM nurse_signin_users WHERE nurse_id = ? AND confirmed = 0', [nurseId]);
  if (!r.affectedRows) throw fail(409, 'This sign-in was already answered. Reload the page.');
  console.log(`Nurse link: sign-in for ${nurseId} ${decision === 'confirm' ? 'confirmed' : 'rejected'} by admin.`);
  return { ok: true };
}

// --- routes -------------------------------------------------------------------------------------------------------------
const routes = {
  'GET /api/health': async () => ({ ok: true }),
  'POST /api/app/nurse/link': ({ req, body }) => link(req, body),
  // Errors from the live app, also from before sign-in (then without a nurse). 30 posts an hour per address.
  'POST /api/app/nurse/error': async ({ req, body }) => {
    limit(clientIp(req), 'app-error', 30, 3600e3);
    const n = await nurseOnly(req).catch(() => null);
    return saveAppErrors(n?.id ?? null, body);
  },
  'GET /api/app/nurse/visits': async ({ req }) => {
    const n = await nurseOnly(req);
    chatDelivered(n.id); // her app is open: the family's waiting messages count as delivered
    const t = now();
    const [[{ done }]] = await db().query('SELECT COUNT(*) AS done FROM shift_checks WHERE checked_out_by = ?', [n.id]);
    const [visits, track, { chats }] = await Promise.all([nurseVisits(n.id, t), trackingState(n.id, t), chatList(n.id)]);
    // staffId: the Nurse ID the care team typed in the Cradlewell dashboard ('' when none yet).
    return { nurse: { id: n.id, name: n.name, phone: n.phone ?? '', email: n.email, staffId: n.staff_id ?? '' }, now: t, done: Number(done), visits, track,
      chatUnread: chats.reduce((sum, c) => sum + c.unread, 0) };
  },
  'GET /api/app/nurse/month': async ({ req, query }) => {
    const n = await nurseOnly(req);
    const t = now();
    const month = query.get('month') || t.date.slice(0, 7);
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw fail(400, 'month must be YYYY-MM.');
    return { now: t, ...await nurseMonth(n.id, month) };
  },
  'POST /api/app/nurse/check': async ({ req, body }) => {
    const n = await nurseOnly(req);
    limit(n.id, 'check', 20, 10 * 60e3); // with the 5-tries lock per visit: no guessing across many visits at once
    return verifyPin({ ...(body ?? {}), nurseId: n.id }, now());
  },
  // Live tracking: her phone sends its position every few seconds while a visit is tracked (see live.mjs).
  'POST /api/app/nurse/location': async ({ req, body }) => {
    const n = await nurseOnly(req);
    limit(n.id, 'location', 30, 60e3); // about every 5 seconds is enough; a stuck app cannot flood the database
    return saveLocation(n.id, body, now());
  },
  // The road route from her phone to one of her visits, for the map in the app (route.mjs).
  'GET /api/app/nurse/route': async ({ req, query }) => {
    const n = await nurseOnly(req);
    limit(n.id, 'route', 40, 10 * 60e3); // the app asks again only after she has moved or a minute has passed
    const t = now();
    const v = (await nurseVisits(n.id, t)).find((x) => String(x.bookingId) === query.get('booking') && x.date === query.get('date'));
    if (!v) throw fail(404, 'This visit is not in your schedule.');
    // One Google route per nurse, visit and day: later asks that day get the same route (route.mjs).
    return visitRoute(v, Number(query.get('lat')), Number(query.get('lng')), n.id, t.date);
  },
  // Chat with the families she visits.
  'GET /api/app/nurse/chats': async ({ req }) => { const n = await nurseOnly(req); limit(n.id, 'chat-read', 120, 60e3); chatDelivered(n.id); return chatList(n.id); },
  'GET /api/app/nurse/chat': async ({ req, query }) => {
    const n = await nurseOnly(req);
    limit(n.id, 'chat-read', 120, 60e3);
    chatDelivered(n.id);
    return chatRead(n.id, query.get('customer'), query.get('after'));
  },
  'POST /api/app/nurse/chat': async ({ req, body }) => { const n = await nurseOnly(req); limit(n.id, 'chat-send', 30, 60e3); return chatSend(n.id, body); },
  'POST /api/app/nurse/chat/file': async ({ req, body }) => { const n = await nurseOnly(req); limit(n.id, 'chat-file', 10, 60e3); return chatSendFile(n.id, body); },
  'POST /api/app/nurse/chat/edit': async ({ req, body }) => { const n = await nurseOnly(req); limit(n.id, 'chat-send', 30, 60e3); return chatEdit(n.id, body); },
  'POST /api/app/nurse/chat/delete': async ({ req, body }) => { const n = await nurseOnly(req); limit(n.id, 'chat-send', 30, 60e3); return chatDelete(n.id, body); },
  'POST /api/app/nurse/chat/pin': async ({ req, body }) => { const n = await nurseOnly(req); limit(n.id, 'chat-send', 30, 60e3); return chatPin(n.id, body); },
  // Travel allowance: up to 10 bill photos a day; admin checks the amount OCR read (travel.mjs).
  'GET /api/app/nurse/travel': async ({ req }) => myBills((await nurseOnly(req)).id, now()),
  'POST /api/app/nurse/travel': async ({ req, body }) => { const n = await nurseOnly(req); limit(n.id, 'travel', 80, 60 * 60e3); return uploadBill(n.id, body, now()); },
  'POST /api/app/nurse/travel/delete': async ({ req, body }) => removeBill((await nurseOnly(req)).id, body),
  'POST /api/app/nurse/travel/submit': async ({ req, body }) => submitDay((await nurseOnly(req)).id, body, now()),
  'POST /api/app/nurse/travel/request': async ({ req, body }) => { const n = await nurseOnly(req); limit(n.id, 'travel-request', 20, 60 * 60e3); return sendRequest(n.id, body, now()); },
  'GET /api/app/nurse/travel/photo': async ({ req, res, query }) => sendFile(res, await billPhoto(query.get('id'), (await nurseOnly(req)).id)),
  'GET /api/app/nurse/travel/request/photo': async ({ req, res, query }) => sendFile(res, await requestPhoto(query.get('id'), (await nurseOnly(req)).id)),
  'GET /api/app/nurse/chat/file': async ({ res, query }) => sendFile(res, await chatFile(query)),
  'POST /api/app/nurse/device': async ({ req, body }) => {
    const n = await nurseOnly(req);
    const t = String(body?.pushToken ?? '');
    if (!validPushToken(t)) throw fail(400, 'pushToken must be an Expo push token.');
    await db().query(`INSERT INTO nurse_devices (token, nurse_id, nurse_key, updated_at) VALUES (?,?,?,NOW())
      ON DUPLICATE KEY UPDATE nurse_id = VALUES(nurse_id), nurse_key = VALUES(nurse_key), updated_at = NOW()`, [t, n.id, deviceKey(n)]);
    return { ok: true };
  },
  // Sign-out: this phone stops getting her notifications.
  // Her notifications from this server, for the app's Notifications list (with the sign-in server's own).
  'GET /api/app/nurse/inbox': async ({ req }) => inboxList((await nurseOnly(req)).id),
  'POST /api/app/nurse/inbox/read': async ({ req, body }) => inboxRead((await nurseOnly(req)).id, body?.id),
  'POST /api/app/nurse/device/forget': async ({ req, body }) => {
    const n = await nurseOnly(req);
    await db().query('DELETE FROM nurse_devices WHERE token = ? AND nurse_id = ?', [String(body?.pushToken ?? ''), n.id]);
    await db().query('UPDATE nurse_app_links SET token_epoch = token_epoch + 1 WHERE nurse_id = ?', [n.id]); // her tokens end
    return { ok: true };
  },
  'GET /api/app/nurse/attendance': async ({ req, query }) => {
    const n = await nurseOnly(req);
    const t = now();
    const month = query.get('month') || t.date.slice(0, 7);
    if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) throw fail(400, 'month must be YYYY-MM.');
    return { now: t, ...await attendanceMonth(n.id, month, t) };
  },
  'POST /api/app/nurse/attendance': async ({ req }) => markAttendance((await nurseOnly(req)).id, now()),
  'GET /api/app/nurse/leaves': async ({ req }) => {
    const { id } = await nurseOnly(req);
    // weeklyOff: 0 Sunday .. 6 Saturday. taken: [{ from, to }] days already on leave (not offered for a new request).
    return { now: now(), leaves: await myLeaves(id, now()), weeklyOff: [...await weeklyOff(id)], taken: await takenLeave(id, now()) };
  },
  'POST /api/app/nurse/leaves': async ({ req, body }) => applyLeave((await nurseOnly(req)).id, body, now()),
  'GET /api/app/nurse/profile-change': async ({ req }) => myChange((await nurseOnly(req)).id),
  'POST /api/app/nurse/profile-change': async ({ req, body }) => sendChange((await nurseOnly(req)).id, body, now()),
  'POST /api/app/nurse/profile-change/documents': async ({ req, body }) => changeDocuments((await nurseOnly(req)).id, body, now()),
  'POST /api/app/nurse/profile-change/applied': async ({ req, body }) => changeApplied((await nurseOnly(req)).id, body, now()),
  'GET /api/app/nurse/profile-change/file': async ({ req, res, query }) => sendFile(res, await changeFile(query.get('id'), query.get('f'), (await nurseOnly(req)).id)),
  // The care team (page /admin, signed in on /admin/login)
  'POST /api/admin/login': async ({ req, res, body }) => {
    if (req.headers['x-admin'] !== '1') throw fail(403, 'Not allowed.');
    rateLimit(`admin:${clientIp(req)}`);
    if (!rightLogin(body?.email, body?.password)) throw fail(401, 'The email or password is not right.');
    res.setHeader('Set-Cookie', sessionCookie());
    return { ok: true };
  },
  'POST /api/admin/logout': async ({ req, res }) => {
    if (req.headers['x-admin'] !== '1') throw fail(403, 'Not allowed.');
    res.setHeader('Set-Cookie', signOutCookie);
    return { ok: true };
  },
  'GET /api/admin/day': async ({ req, query }) => { adminOnly(req); return adminDay(query.get('date'), now()); },
  'GET /api/admin/nurses': async ({ req, query }) => { adminOnly(req); return adminNurses(query.get('month'), now()); },
  'GET /api/admin/visits': async ({ req, query }) => { adminOnly(req); return adminVisits(query.get('month'), now()); },
  'GET /api/admin/leave-requests': async ({ req }) => { adminOnly(req); return { leaves: await allLeaveRequests(now()) }; },
  'POST /api/admin/leave-requests/decide': async ({ req, body }) => { adminOnly(req, true); return decideLeave(body, now()); },
  'POST /api/admin/attendance': async ({ req, body }) => { adminOnly(req, true); return setAttendance(body, now()); },
  'POST /api/admin/leave-requests/cancel': async ({ req, body }) => { adminOnly(req, true); return cancelLeave(body, now()); },
  // { bookingId, date, step? }: a visit locked after 10 wrong PINs can be checked in / out again (visits.mjs).
  'GET /api/admin/signins': async ({ req }) => { adminOnly(req); return { signins: await waitingSignins() }; },
  'GET /api/admin/app-errors': async ({ req }) => { adminOnly(req); return listAppErrors(); },
  'POST /api/admin/signins/decide': async ({ req, body }) => { adminOnly(req, true); return decideSignin(body); },
  // New nurses who signed up in the app with an SMS code (signin.mjs), waiting for approval.
  'GET /api/admin/new-nurses': async ({ req }) => { adminOnly(req); return newNurses(); },
  'POST /api/admin/new-nurses/decide': async ({ req, body }) => { adminOnly(req, true); return decideNewNurse(body, addNurse); },
  // Approved nurses who asked to delete their account in the app or at /delete-account (signin.mjs).
  'GET /api/admin/delete-requests': async ({ req }) => { adminOnly(req); return deleteRequests(); },
  'POST /api/admin/delete-requests/dismiss': async ({ req, body }) => { adminOnly(req, true); return dismissDeleteRequest(body); },
  'POST /api/admin/visit-pin/unlock': async ({ req, body }) => { adminOnly(req, true); return unlockPin(body); },
  'GET /api/admin/profile-changes': async ({ req }) => { adminOnly(req); return { changes: await allChanges() }; },
  'POST /api/admin/profile-changes/decide': async ({ req, body }) => { adminOnly(req, true); return decideChange(body, now()); },
  'GET /api/admin/travel': async ({ req, query }) => { adminOnly(req); return adminWeek(query.get('week'), now()); },
  'POST /api/admin/travel/decide': async ({ req, body }) => { adminOnly(req, true); return decideBill(body); },
  'POST /api/admin/travel/paid': async ({ req, body }) => { adminOnly(req, true); return markPaid(body); },
  'POST /api/admin/travel/request': async ({ req, body }) => { adminOnly(req, true); return decideRequest(body); },
  'GET /api/admin/travel/photo': async ({ req, res, query }) => { adminOnly(req); return sendFile(res, await billPhoto(query.get('id'))); },
  'GET /api/admin/travel/request/photo': async ({ req, res, query }) => { adminOnly(req); return sendFile(res, await requestPhoto(query.get('id'))); },
  'GET /api/admin/profile-changes/file': async ({ req, res, query }) => { adminOnly(req); return sendFile(res, await changeFile(query.get('id'), query.get('f'))); },
};
// Tests only (NURSE_PUSH_TEST=1): run the notification check now; answers what was "sent" to one phone.
if (process.env.NURSE_PUSH_TEST === '1') {
  routes['POST /api/test/nurse-alerts'] = async ({ query }) => {
    await alertPass(now());
    await travelReminderPass(now());
    return { sent: testPushes.filter((m) => m.to === query.get('to')) };
  };
}
// Tests only (NURSE_SMS_TEST=1): the last sign-in code "sent" to a number.
if (process.env.NURSE_SMS_TEST === '1') routes['GET /api/test/nurse-sms'] = async ({ query }) => ({ code: lastTestCode(query.get('phone')) });

// A photo or document, shown in the page (images, PDF) or downloaded (Word), never run as a page of this site.
function sendFile(res, { data, type, name }) {
  const inline = /^image\/|^application\/pdf$/.test(type);
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': data.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${name.replace(/[^\w .()-]/g, '_')}"` });
  res.end(data);
}

// Bodies are small JSON, except profile changes, which may carry a photo and documents (base64), chat files and bill photos.
const BIG = new Set(['POST /api/app/nurse/profile-change', 'POST /api/app/nurse/profile-change/documents', 'POST /api/app/nurse/chat/file', 'POST /api/app/nurse/travel', 'POST /api/app/nurse/travel/request']);
// Large uploads being received or worked on: at most 2 per nurse (the app sends one at a time) and BIG_MAX in all,
// checked before the body is read, so a burst cannot hold many 15 MB bodies in memory.
const BIG_MAX = Number(process.env.NURSE_BIG_MAX ?? 16);
const bigNow = new Map();
let bigAll = 0;
function bigStart(id) {
  if ((bigNow.get(id) ?? 0) >= 2 || bigAll >= BIG_MAX) throw fail(429, 'Another upload is still on its way. Please wait a moment and try again.');
  bigNow.set(id, (bigNow.get(id) ?? 0) + 1);
  bigAll += 1;
  return () => { bigAll -= 1; const n = bigNow.get(id) - 1; if (n > 0) bigNow.set(id, n); else bigNow.delete(id); };
}
async function readJson(req, max = 64 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw fail(413, 'Request too large.');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw fail(400, 'Request body must be JSON.'); }
}

// The nurse app in a browser: the web build (npx expo export -p web, in ../dist) at this server's own address, so
// https://nurse.cradlewell.com opens the app like the phone does. Its files as they are; any other page address
// (/travel, /settings, ...) gets index.html, and the app shows that screen. Without a build: the start page below.
const WEB = resolve(process.env.NURSE_WEB_DIR || fileURLToPath(new URL('../dist', import.meta.url)));
const webBuilt = () => existsSync(join(WEB, 'index.html'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json' };
async function sendApp(res, pathname) {
  if (!webBuilt()) return false;
  let file;
  try { file = resolve(WEB, `.${decodeURIComponent(pathname)}`); } catch { return false; }
  if (file !== WEB && !file.startsWith(WEB + sep)) return false; // nothing outside the build
  const page = !extname(file) || file === WEB;
  if (page) file = join(WEB, 'index.html');
  let data;
  try { data = await readFile(file); } catch { return false; }
  res.writeHead(200, { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff',
    // index.html always fresh (it names the new files after an update); the named files never change.
    'Cache-Control': page ? 'no-cache' : pathname.startsWith('/_expo/static/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
    ...(page && { 'X-Frame-Options': 'DENY' }) });
  res.end(data);
  return true;
}

// A mistake in one request is logged and never stops the server (a restart would also clear the in-memory limits).
process.on('unhandledRejection', (e) => console.error('Unhandled error:', e));
const server = createServer(async (req, res) => {
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { return send(400, { error: 'Bad request address.' }); }
  const started = Date.now();
  res.on('finish', () => console.log(`${new Date().toTimeString().slice(0, 8)} ${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - started}ms`));
  // Admin pages: only this server and the main Cradlewell admin may show them inside a page.
  const page = (html) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': `frame-ancestors ${frameAncestors()}` });
    res.end(html);
  };
  const go = (to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
  // The app opened in a browser for testing (expo start --web) runs on localhost or the home network; allow only those.
  const origin = req.headers.origin ?? '';
  if (/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3})(:\d+)?$/.test(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  }
  // The Cradlewell logo for the browser tab.
  if (req.method === 'GET' && (url.pathname === '/favicon.png' || url.pathname === '/favicon.ico')) {
    res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
    return res.end(FAVICON);
  }
  // The app's Privacy Policy and Terms as public pages (Google Play needs a link to the policy).
  if (req.method === 'GET' && (url.pathname === '/privacy' || url.pathname === '/terms')) {
    const privacy = url.pathname === '/privacy';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
    return res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${privacy ? 'Privacy Policy' : 'Terms & Conditions'} · Cradlewell Nurse</title><link rel="icon" type="image/png" href="/favicon.png">
<body style="margin:0;font-family:system-ui,sans-serif;background:#F8FAFD;color:#1A2230;line-height:1.55"><main style="max-width:760px;margin:0 auto;padding:32px 20px 48px">${privacy ? POLICIES.PRIVACY_POLICY : POLICIES.TERMS}</main></body></html>`);
  }
  // Google Play's account deletion link: a nurse deletes her account with her mobile number and an SMS code.
  if (req.method === 'GET' && url.pathname === '/delete-account') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
    return res.end(DELETE_PAGE);
  }
  // Start page (only while the app has no web build; then also at /server): shows the server is running.
  if (req.method === 'GET' && (url.pathname === '/server' || (url.pathname === '/' && !webBuilt()))) {
    const ready = (process.env.NURSE_ADMIN_PASSWORD ?? '').length >= 8;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
    return res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Cradlewell Nurse server</title><link rel="icon" type="image/png" href="/favicon.png">
<body style="margin:0;font-family:system-ui,sans-serif;background:#F8FAFD;color:#1A2230;display:grid;place-items:center;min-height:100vh">
<main style="background:#fff;border:1px solid #D8E0EA;border-radius:16px;padding:32px;max-width:420px;width:calc(100% - 48px)">
<h1 style="margin:0 0 4px;font-size:22px;color:#0E3A66">Cradlewell Nurse server</h1>
<p style="margin:0 0 20px;color:#1B7F45;font-weight:600">&#9679; Running</p>
<p style="margin:0 0 20px;color:#526070">The nurse app talks to this server for attendance, leave and profile edits.</p>
${ready ? '<a href="/admin" style="display:block;text-align:center;background:#378ADD;color:#fff;text-decoration:none;padding:14px;border-radius:999px;font-weight:600">Open the admin dashboard</a>'
    : '<p style="margin:0;background:#FFEFC8;color:#5A3B00;padding:12px 14px;border-radius:12px">To open the requests page, set NURSE_ADMIN_PASSWORD (8 characters or more) in nurse-server/.env.local and restart the server.</p>'}
</main></body>`);
  }
  // From the main Cradlewell admin: its one-time pass signs this browser in, then the dashboard opens (embed: no own menu).
  if (req.method === 'GET' && url.pathname === '/admin/sso') {
    let ok = false;
    try { ok = passOk(url.searchParams.get('t')); if (ok) res.setHeader('Set-Cookie', sessionCookie()); } catch (e) { return send(e.status ?? 500, { error: e.message }); }
    const to = /^[a-z]+$/.test(url.searchParams.get('to') ?? '') ? '#' + url.searchParams.get('to') : ''; // the page to open
    return go(ok ? '/admin?embed=1' + to : '/admin/login');
  }
  if (req.method === 'GET' && ['/admin', '/admin/', '/admin/login'].includes(url.pathname)) {
    let inside;
    try { inside = signedIn(req); } catch (e) { return send(e.status ?? 500, { error: e.message }); }
    if (url.pathname === '/admin/login') return inside ? go('/admin') : page(LOGIN_PAGE);
    return inside ? page(ADMIN_PAGE) : go('/admin/login');
  }
  // Sign-in, profile and documents, at the old sign-in server's addresses (signin.mjs).
  if (await nurseRoute(req, res, url)) return;
  const handler = routes[`${req.method} ${url.pathname}`];
  if (!handler) {
    const app = (req.method === 'GET' || req.method === 'HEAD') && !/^\/(api|admin|nurse|nurse-files)(\/|$)/.test(url.pathname) && await sendApp(res, url.pathname);
    return app || send(404, { error: 'Not found.' });
  }
  let bigDone = null;
  try {
    const key = `${req.method} ${url.pathname}`;
    if (BIG.has(key)) bigDone = bigStart((await nurseOnly(req)).id); // only a signed-in nurse may send a large body
    // A photo (5 MB) and one document (10 MB) in base64 at most; the app sends further documents one at a time.
    const body = req.method === 'POST' ? await readJson(req, key === 'POST /api/app/nurse/profile-change' ? 22 * 1024 * 1024 : BIG.has(key) ? 15 * 1024 * 1024 : undefined) : undefined;
    const out = await handler({ req, res, body, query: url.searchParams });
    if (!res.headersSent) send(200, out); // a file was sent already
  } catch (e) {
    if (!e.status) console.error(e);
    else if (e.status === 409 || e.status === 422) console.log(`  refused: ${e.message}`); // shown to her too
    send(e.status ?? 500, { error: e.status ? e.message : 'Something went wrong. Please try again.' });
  } finally { bigDone?.(); }
});

await setup();
await signinSetup();
photoBackfill().catch((e) => console.log('Nurse photo backfill:', e.message)); // not awaited: start does not wait
await travelSetup();
ocrPass().catch((e) => console.log('Bill reading failed:', e.message)); // bills left waiting by a restart; not awaited
await removedNursesPass().catch((e) => console.log('Removing deleted nurses failed:', e.message));
await finishApprovals();
// HOST=127.0.0.1 on the live server: reachable only through nginx. Unset: the whole network (phones testing at home).
server.listen(PORT, process.env.HOST || undefined, () => console.log(`Nurse server on http://${process.env.HOST || 'localhost'}:${PORT}`));

// Notifications (new visits, check-in and check-out reminders, travel bills not submitted), deleting chat messages over 2 days old
// and the data of nurses deleted in the Cradlewell dashboard, once a minute.
let alerting = false;
setInterval(async () => {
  if (alerting) return;
  alerting = true;
  try { await removedNursesPass(); } catch (e) { console.log('Removing deleted nurses failed:', e.message); }
  try { await alertPass(now()); } catch (e) { console.log('Nurse notifications failed:', e.message); }
  try { await absentPass(now()); } catch (e) { console.log('Absent marking failed:', e.message); }
  try { await attendanceReminderPass(now()); } catch (e) { console.log('Attendance reminders failed:', e.message); }
  try { await finishApprovals(); } catch (e) { console.log('Finishing leave approvals failed:', e.message); }
  try { await syncLeaves(now()); } catch (e) { console.log('Leave sync failed:', e.message); }
  try { await chatExpirePass(); } catch (e) { console.log('Chat clean-up failed:', e.message); }
  try { await travelReminderPass(now()); } catch (e) { console.log('Travel bill reminders failed:', e.message); }
  ocrPass().catch((e) => console.log('Bill reading failed:', e.message)); // bills left waiting by a restart; not awaited
  alerting = false;
}, Number(process.env.NURSE_ALERT_TICK_MS ?? 60000)).unref();
