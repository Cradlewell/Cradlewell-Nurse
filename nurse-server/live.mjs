// Live tracking and chat for the nurse app. The family sees both in the Cradlewell app, which reads the same tables
// (nurse_locations, nurse_arrivals, chat_messages); the rules match the Cradlewell server (src/lib/tracking.js there):
//  - Starting point: saved once, the first time her app sends a position within 2 hours before a shift.
//  - Live position: from 1 hour before a shift starts until she checks in with the family's PIN; reaching the home
//    (within 100 m) tells the family she has arrived but does not stop it. If she never checks in, until 2 hours after the shift ends. Outside those times positions are dropped.
//  - Chat: with any family she has (or had) a non-cancelled visit with. A family's message alerts her phone through
//    the Cradlewell server (nurse_devices).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { db, addDays, absMin, shiftEndAbs, fail, json } from './lib.mjs';
import { decode } from './profile-edit.mjs';

const START_SAVE_BEFORE_MIN = 120, TRACK_BEFORE_MIN = 60, TRACK_AFTER_END_MIN = 120, REACHED_M = 100;

const trackOpen = (s, t) => {
  const n = absMin(t.date, t.time);
  return n >= absMin(s.date, s.start) - TRACK_BEFORE_MIN && n < shiftEndAbs(s.date, s.start, s.end) + TRACK_AFTER_END_MIN;
};
const startOpen = (s, t) => { const n = absMin(t.date, t.time), st = absMin(s.date, s.start); return n >= st - START_SAVE_BEFORE_MIN && n < st; };
export function metres(a, b) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742e3 * Math.asin(Math.sqrt(h));
}

// Her visits from yesterday to today not yet checked in, with the family's home spot and when she reached it (or null).
async function openShifts(nurseId, t) {
  const [rows] = await db().query(`SELECT s.booking_id, s.date, s.start, s.end, s.customer_id, a.arrived_at, b.data
    FROM nurse_shifts s LEFT JOIN shift_checks c ON c.booking_id = s.booking_id AND c.date = s.date
    LEFT JOIN nurse_arrivals a ON a.booking_id = s.booking_id AND a.date = s.date LEFT JOIN bookings b ON b.id = s.booking_id
    WHERE s.nurse_id = ? AND s.date BETWEEN ? AND ? AND c.checked_in_at IS NULL AND (b.status IS NULL OR b.status <> 'cancelled')`, [nurseId, addDays(t.date, -1), t.date]);
  return rows.map((r) => {
    const a = json(r.data)?.address, lat = Number(a?.lat), lng = Number(a?.lng);
    return { ...r, home: a?.lat != null && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null };
  });
}

// What her app should send now. { live: send her position every few seconds, start: her starting point is wanted,
// visits: [{ bookingId, date }] the visits being tracked } (also part of GET /visits, so the app knows when to start).
// open: her open shifts when the caller has them already (saveLocation), so they are not read again.
export async function trackingState(nurseId, t, open = null) {
  const [shifts, [[loc]]] = await Promise.all([open ?? openShifts(nurseId, t), db().query('SELECT start_ms FROM nurse_locations WHERE nurse_id = ?', [nurseId])]);
  const live = shifts.filter((s) => trackOpen(s, t));
  return { live: live.length > 0, start: loc?.start_ms == null && shifts.some((s) => startOpen(s, t)),
    visits: live.map((s) => ({ bookingId: s.booking_id, date: s.date })) };
}

// POST /location { lat, lng, accuracy? }: saved only when wanted, else dropped. Within 100 m of a family's home that
// visit counts as reached (the family's app shows she has arrived; tracking goes on until she checks in). Answers trackingState after.
export async function saveLocation(nurseId, body, t) {
  const lat = Number(body?.lat), lng = Number(body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw fail(400, 'That location is not valid.');
  const acc = Number(body?.accuracy), accuracy = Number.isFinite(acc) ? Math.min(Math.max(Math.round(acc), 0), 1e6) : null;
  const shifts = await openShifts(nurseId, t), ms = Date.now();
  const startWanted = shifts.some((s) => startOpen(s, t));
  if (startWanted) {
    await db().query(`INSERT INTO nurse_locations (nurse_id, start_lat, start_lng, start_ms) VALUES (?,?,?,?)
      ON DUPLICATE KEY UPDATE start_lat = COALESCE(start_lat, VALUES(start_lat)), start_lng = COALESCE(start_lng, VALUES(start_lng)), start_ms = COALESCE(start_ms, VALUES(start_ms))`, [nurseId, lat, lng, ms]);
  }
  const live = shifts.filter((s) => trackOpen(s, t));
  if (live.length) {
    await db().query(`INSERT INTO nurse_locations (nurse_id, lat, lng, accuracy, at_ms) VALUES (?,?,?,?,?)
      ON DUPLICATE KEY UPDATE lat = VALUES(lat), lng = VALUES(lng), accuracy = VALUES(accuracy), at_ms = VALUES(at_ms)`, [nurseId, lat, lng, accuracy, ms]);
    for (const s of live) {
      if (s.arrived_at || !s.home || metres({ lat, lng }, s.home) > REACHED_M) continue;
      const [r] = await db().query('INSERT IGNORE INTO nurse_arrivals (booking_id, date, arrived_at) VALUES (?,?,?)', [s.booking_id, s.date, `${t.date} ${t.time}:00`]);
      if (r.affectedRows) await db().query('UPDATE customers SET version = version + 1 WHERE id = ?', [s.customer_id]); // the family's app reloads
    }
  }
  return trackingState(nurseId, t, shifts);
}

// ---- chat ----------------------------------------------------------------------------------------------------------
const isPair = async (customerId, nurseId) => (await db().query(
  "SELECT 1 FROM nurse_shifts s JOIN bookings b ON b.id = s.booking_id WHERE s.customer_id = ? AND s.nurse_id = ? AND b.status <> 'cancelled' LIMIT 1",
  [String(customerId ?? ''), nurseId]))[0].length > 0;

// Every family she has visits with, latest message first: { chats: [{ customerId, family, unread, last }] }.
export async function chatList(nurseId) {
  const [fams] = await db().query(`SELECT DISTINCT s.customer_id, cu.name FROM nurse_shifts s JOIN bookings b ON b.id = s.booking_id
    LEFT JOIN customers cu ON cu.id = s.customer_id WHERE s.nurse_id = ? AND b.status <> 'cancelled'`, [nurseId]);
  if (!fams.length) return { chats: [] };
  const [last] = await db().query(`SELECT m.customer_id, m.sender, m.body, m.at_ms FROM chat_messages m JOIN (SELECT customer_id, MAX(id) AS id
    FROM chat_messages WHERE nurse_id = ? GROUP BY customer_id) x ON x.id = m.id`, [nurseId]);
  const [unread] = await db().query("SELECT customer_id, COUNT(*) AS c FROM chat_messages WHERE nurse_id = ? AND sender = 'family' AND read_ms IS NULL GROUP BY customer_id", [nurseId]);
  const lastOf = Object.fromEntries(last.map((r) => [r.customer_id, { text: r.body, from: r.sender, atMs: Number(r.at_ms) }]));
  const unreadOf = Object.fromEntries(unread.map((r) => [r.customer_id, Number(r.c)]));
  const chats = fams.map((f) => ({ customerId: f.customer_id, family: f.name ?? 'Family', unread: unreadOf[f.customer_id] ?? 0, last: lastOf[f.customer_id] ?? null }));
  chats.sort((a, b) => (b.last?.atMs ?? 0) - (a.last?.atMs ?? 0) || a.family.localeCompare(b.family));
  return { chats };
}

const MSG = `SELECT m.id, m.sender, m.body, m.at_ms, m.read_ms, m.delivered_ms, m.edited_ms, m.pinned_ms, f.name AS file_name, f.type AS file_type,
  f.size AS file_size FROM chat_messages m LEFT JOIN chat_files f ON f.message_id = m.id`;
const msgOut = (r) => ({ id: r.id, from: r.sender, text: r.body, atMs: Number(r.at_ms), read: r.read_ms != null,
  status: r.read_ms != null ? 'read' : r.delivered_ms != null ? 'delivered' : 'sent', edited: r.edited_ms != null,
  pinned: r.pinned_ms != null, file: r.file_name ? fileOut(r.id, r.file_name, r.file_type, r.file_size) : null });

// One family's messages after id `after` (the latest 200 when 0), oldest first; the family's are marked read.
export async function chatRead(nurseId, customerId, after) {
  if (!await isPair(customerId, nurseId)) throw fail(404, 'This family has no visits with you.');
  const [rows] = await db().query(`${MSG} WHERE m.customer_id = ? AND m.nurse_id = ? AND m.id > ? ORDER BY m.id DESC LIMIT 200`, [customerId, nurseId, Number(after) || 0]);
  const [[pin]] = await db().query(`${MSG} WHERE m.customer_id = ? AND m.nurse_id = ? AND m.pinned_ms IS NOT NULL ORDER BY m.pinned_ms DESC LIMIT 1`, [customerId, nurseId]);
  const t = Date.now();
  await db().query("UPDATE chat_messages SET read_ms = ?, delivered_ms = COALESCE(delivered_ms, ?) WHERE customer_id = ? AND nurse_id = ? AND sender = 'family' AND read_ms IS NULL", [t, t, customerId, nurseId]);
  const [[cu]] = await db().query('SELECT name, mobile FROM customers WHERE id = ?', [customerId]);
  return { family: cu?.name ?? 'Family', phone: cu?.mobile ?? '', pinned: pin ? msgOut(pin) : null, messages: rows.reverse().map(msgOut) };
}

const cleanText = (v) => {
  const text = String(v ?? '').replace(/\r\n/g, '\n').trim();
  if (!text) throw fail(400, 'Type a message.');
  if (text.length > 1000) throw fail(400, 'Messages can be up to 1000 characters.');
  return text;
};

// One message of a chat she is in: { id, customer_id, sender, has_file }, or a 404.
async function ownMessage(nurseId, id) {
  const [[m]] = await db().query(`SELECT m.id, m.customer_id, m.sender, f.message_id IS NOT NULL AS has_file FROM chat_messages m
    LEFT JOIN chat_files f ON f.message_id = m.id WHERE m.id = ? AND m.nurse_id = ?`, [Number(id) || 0, nurseId]);
  if (!m || !await isPair(m.customer_id, nurseId)) throw fail(404, 'Message not found.');
  return m;
}

// Edit: her own text messages. Delete: her own messages (and their file); gone for the family too.
// Pin: any message of the chat; one pinned message per chat (pinning another replaces it), pinned: false unpins.
export async function chatEdit(nurseId, body) {
  const m = await ownMessage(nurseId, body?.id);
  if (m.sender !== 'nurse') throw fail(403, 'You can only edit your own messages.');
  if (m.has_file) throw fail(400, 'A file cannot be edited. Delete it and send it again.');
  const text = cleanText(body?.text);
  await db().query('UPDATE chat_messages SET body = ?, edited_ms = ? WHERE id = ?', [text, Date.now(), m.id]);
  return { ok: true, id: m.id, text };
}
export async function chatDelete(nurseId, body) {
  const m = await ownMessage(nurseId, body?.id);
  if (m.sender !== 'nurse') throw fail(403, 'You can only delete your own messages.');
  await db().query('DELETE FROM chat_files WHERE message_id = ?', [m.id]);
  await db().query('DELETE FROM chat_messages WHERE id = ?', [m.id]);
  return { ok: true, id: m.id };
}
export async function chatPin(nurseId, body) {
  const m = await ownMessage(nurseId, body?.id);
  await db().query('UPDATE chat_messages SET pinned_ms = NULL WHERE customer_id = ? AND nurse_id = ? AND pinned_ms IS NOT NULL', [m.customer_id, nurseId]);
  if (body?.pinned !== false) await db().query('UPDATE chat_messages SET pinned_ms = ? WHERE id = ?', [Date.now(), m.id]);
  return { ok: true, id: m.id, pinned: body?.pinned !== false };
}

// Her app reached this server, so she is online: the family's messages waiting for her count as delivered (two ticks).
export const chatDelivered = (nurseId) => db().query("UPDATE chat_messages SET delivered_ms = ? WHERE nurse_id = ? AND sender = 'family' AND delivered_ms IS NULL", [Date.now(), nurseId])
  .catch((e) => console.log('Chat delivered mark failed:', e.message));

export async function chatSend(nurseId, body) {
  const text = cleanText(body?.text), customer = String(body?.customer ?? '');
  if (!await isPair(customer, nurseId)) throw fail(404, 'This family has no visits with you.');
  const at = Date.now();
  const [r] = await db().query("INSERT INTO chat_messages (customer_id, nurse_id, sender, body, at_ms) VALUES (?,?,'nurse',?,?)", [customer, nurseId, text, at]);
  return { message: { id: r.insertId, from: 'nurse', text, atMs: at, read: false, status: 'sent' } };
}

// ---- temporary chats --------------------------------------------------------------------------------------------
// Messages (and their files) are deleted 2 days after they were sent, for the family too. NURSE_CHAT_KEEP_HOURS changes it.
const CHAT_KEEP_MS = Number(process.env.NURSE_CHAT_KEEP_HOURS ?? 48) * 3600e3;
export async function chatExpirePass(nowMs = Date.now()) {
  const before = nowMs - CHAT_KEEP_MS;
  await db().query('DELETE f FROM chat_files f JOIN chat_messages m ON m.id = f.message_id WHERE m.at_ms < ?', [before]);
  const [r] = await db().query('DELETE FROM chat_messages WHERE at_ms < ?', [before]);
  if (r.affectedRows) console.log(`Chat: deleted ${r.affectedRows} message(s) older than ${CHAT_KEEP_MS / 3600e3} hours.`);
  return r.affectedRows;
}

// ---- chat files ----------------------------------------------------------------------------------------------------
// A photo (JPG, PNG, WEBP), PDF or Word document under 10 MB, kept in chat_files. The app opens it through a link
// signed for 24 hours, so a phone browser can download it without her sign-in.
const FILE_TYPES = ['jpg', 'png', 'webp', 'pdf', 'doc', 'docx'], LINK_MS = 24 * 3600e3;
const sign = (id, exp) => createHmac('sha256', process.env.NURSE_TOKEN_SECRET).update(`chat-file|${id}|${exp}`).digest('base64url');
function fileOut(id, name, type, size) {
  const exp = Date.now() + LINK_MS;
  return { name, type, size: Number(size), url: `/api/app/nurse/chat/file?id=${id}&exp=${exp}&sig=${sign(id, exp)}` };
}

// At most FILES_A_DAY files and FILE_MB_A_DAY MB a day per nurse, so one sign-in cannot fill the database.
const FILES_A_DAY = Number(process.env.NURSE_CHAT_FILES_A_DAY ?? 30), FILE_MB_A_DAY = Number(process.env.NURSE_CHAT_FILE_MB_A_DAY ?? 100);
export async function chatSendFile(nurseId, body) {
  const customer = String(body?.customer ?? '');
  if (!await isPair(customer, nurseId)) throw fail(404, 'This family has no visits with you.');
  const f = decode(body?.file, FILE_TYPES, 10, 'file');
  const [[used]] = await db().query(`SELECT COUNT(*) AS n, COALESCE(SUM(f.size), 0) AS bytes FROM chat_files f JOIN chat_messages m ON m.id = f.message_id
    WHERE m.nurse_id = ? AND m.sender = 'nurse' AND m.at_ms > ?`, [nurseId, Date.now() - 24 * 3600e3]);
  if (Number(used.n) >= FILES_A_DAY || Number(used.bytes) + f.data.length > FILE_MB_A_DAY * 1024 * 1024) throw fail(429, 'You have sent many files today. Please try again tomorrow.');
  const name = f.name.slice(0, 160), at = Date.now();
  const [r] = await db().query("INSERT INTO chat_messages (customer_id, nurse_id, sender, body, at_ms) VALUES (?,?,'nurse',?,?)", [customer, nurseId, name, at]);
  await db().query('INSERT INTO chat_files (message_id, name, type, size, data) VALUES (?,?,?,?,?)', [r.insertId, name, f.type, f.data.length, f.data]);
  return { message: { id: r.insertId, from: 'nurse', text: name, atMs: at, read: false, status: 'sent', file: fileOut(r.insertId, name, f.type, f.data.length) } };
}

// The file behind a signed link: { name, type, data }, or a 404 when the link is wrong or expired.
export async function chatFile(query) {
  const id = Number(query.get('id')), exp = Number(query.get('exp')), sig = Buffer.from(String(query.get('sig') ?? ''));
  const want = Buffer.from(sign(id, exp));
  if (!id || !(exp > Date.now()) || sig.length !== want.length || !timingSafeEqual(sig, want)) throw fail(404, 'This link has expired. Open the chat again.');
  const [[f]] = await db().query('SELECT name, type, data FROM chat_files WHERE message_id = ?', [id]);
  if (!f) throw fail(404, 'File not found.');
  return f;
}
