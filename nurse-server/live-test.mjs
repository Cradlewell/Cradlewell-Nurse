// Test for live tracking and chat (live.mjs), against a TEST copy of the Cradlewell database (never the live one).
// Run: MYSQL_DATABASE=cradlewell_test node live-test.mjs
// Uses a made-up family and a visit on 10 March 2030 with a fixed clock, and removes what it wrote at the end.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';

const DB = process.env.MYSQL_DATABASE;
if (!DB || !/test/.test(DB)) { console.error('Set MYSQL_DATABASE to a test database (its name must contain "test").'); process.exit(1); }
const { db, setup, mobile10, visitPin } = await import('./lib.mjs');
await setup();

const [[p]] = await db().query("SELECT id, phone FROM professionals WHERE kind = 'nurse' AND active = 1 ORDER BY id LIMIT 1");
assert.ok(p, 'The test database has no active nurse.');
const oldPhone = p.phone;
const phone = mobile10(p.phone).length === 10 ? p.phone : '9000000001';
await db().query('UPDATE professionals SET phone = ? WHERE id = ?', [phone, p.id]);
const [[oldLoc]] = await db().query('SELECT * FROM nurse_locations WHERE nurse_id = ?', [p.id]);
const [[oldShift]] = await db().query("SELECT * FROM nurse_shifts WHERE nurse_id = ? AND date = '2030-03-10'", [p.id]);

const FAM = 'LIVE-FAMILY', BOOK = 'LIVE-TEST', HOME = { lat: 17.4, lng: 78.4 };
const cleanup = async () => {
  await db().query('DELETE f FROM chat_files f JOIN chat_messages m ON m.id = f.message_id WHERE m.customer_id = ?', [FAM]);
  await db().query('DELETE FROM chat_messages WHERE customer_id = ?', [FAM]);
  await db().query('DELETE FROM nurse_arrivals WHERE booking_id = ?', [BOOK]);
  await db().query('DELETE FROM shift_checks WHERE booking_id = ?', [BOOK]);
  await db().query('DELETE FROM nurse_shifts WHERE booking_id = ?', [BOOK]);
  await db().query('DELETE FROM bookings WHERE id = ?', [BOOK]);
  await db().query('DELETE FROM customers WHERE id = ?', [FAM]);
  await db().query('DELETE FROM nurse_locations WHERE nurse_id = ?', [p.id]);
};
await cleanup();
if (oldShift) await db().query('DELETE FROM nurse_shifts WHERE id = ?', [oldShift.id]);
// Her earlier visits, set aside for the run: one still missing a PIN would lock every check-in here (no cut-off).
const [earlier] = await db().query("SELECT * FROM nurse_shifts WHERE nurse_id = ? AND date < '2030-03-10'", [p.id]);
if (earlier.length) await db().query('DELETE FROM nurse_shifts WHERE id IN (?)', [earlier.map((s) => s.id)]);
await db().query("INSERT INTO customers (id, name, mobile, state) VALUES (?, 'Live Test Family', '9000000002', '{}')", [FAM]);
await db().query(`INSERT INTO bookings (id, customer_id, type, service_id, pro_id, status, created_at, data)
  VALUES (?, ?, 'nurse', 'test', ?, 'confirmed', '2030-03-01', ?)`, [BOOK, FAM, p.id, JSON.stringify({ address: { line1: 'Test road', ...HOME } })]);
await db().query("INSERT INTO nurse_shifts (nurse_id, date, start, end, shift_type, customer_id, booking_id) VALUES (?, '2030-03-10', '10:00', '14:00', 'day', ?, ?)", [p.id, FAM, BOOK]);
for (const d of ['2030-03-11', '2030-03-12', '2030-03-13']) {
  await db().query("INSERT INTO nurse_shifts (nurse_id, date, start, end, shift_type, customer_id, booking_id) VALUES (?, ?, '10:00', '14:00', 'day', ?, ?)", [p.id, d, FAM, BOOK]);
}

const fake = createServer((req, res) => {
  res.writeHead(req.headers.authorization === 'Bearer good' ? 200 : 401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ profile: { phoneNumber: mobile10(phone), fullName: 'Test nurse' } }));
}).listen(5196);

const PORT = 5183;
let server;
async function at(clock) {
  server?.kill();
  server = spawn(process.execPath, ['server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: String(PORT), NURSE_BACKEND_URL: 'http://localhost:5196', NURSE_LINK_TRUST_APP: '1', NURSE_PUSH_TEST: '1', NURSE_FIXED_CLOCK: clock, NURSE_CHAT_FILES_A_DAY: '2' } });
  await new Promise((ok) => server.stdout.on('data', (x) => String(x).includes('Nurse server on') && ok()));
}
const call = async (path, { method = 'GET', body, token } = {}) => {
  const r = await fetch(`http://localhost:${PORT}/api/app/nurse${path}`, { method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, ...(body && { body: JSON.stringify(body) }) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
const loc = async () => (await db().query('SELECT * FROM nurse_locations WHERE nurse_id = ?', [p.id]))[0][0];

let passed = 0;
const ok = (name) => { passed += 1; console.log(`ok  ${name}`); };
try {
  // 7:30 AM: more than 2 hours before the 10:00 visit. Nothing is wanted, a position is dropped.
  await at('2030-03-10T07:30');
  const { nurse } = await call('/link', { method: 'POST', body: { token: 'good' } });
  const token = nurse.token;
  let v = await call('/visits', { token });
  assert.deepEqual(v.track, { live: false, start: false, visits: [] }); ok('7:30: no tracking yet');
  assert.equal(v.visits.find((x) => x.bookingId === BOOK).customerId, FAM); ok('visits carry the family id (for chat)');
  await call('/location', { method: 'POST', token, body: { lat: 17.5, lng: 78.5 } });
  assert.equal(await loc(), undefined); ok('7:30: a position is dropped');

  // 8:30 AM: her starting point is wanted, not yet her live position.
  await at('2030-03-10T08:30');
  v = await call('/visits', { token });
  assert.equal(v.track.start, true); assert.equal(v.track.live, false); ok('8:30: starting point wanted');
  let r = await call('/location', { method: 'POST', token, body: { lat: 17.5, lng: 78.5, accuracy: 12 } });
  assert.equal(r.start, false); ok('8:30: starting point saved once');
  let l = await loc();
  assert.equal(Number(l.start_lat), 17.5); assert.equal(l.lat, null); ok('8:30: start saved, no live position');
  await call('/location', { method: 'POST', token, body: { lat: 17.6, lng: 78.6 } });
  assert.equal(Number((await loc()).start_lat), 17.5); ok('the starting point is not overwritten');

  // 9:15 AM: live tracking is on (from 1 hour before).
  await at('2030-03-10T09:15');
  v = await call('/visits', { token });
  assert.equal(v.track.live, true); assert.deepEqual(v.track.visits, [{ bookingId: BOOK, date: '2030-03-10' }]); ok('9:15: live tracking on');
  r = await call('/location', { method: 'POST', token, body: { lat: 17.45, lng: 78.45, accuracy: 9 } });
  l = await loc();
  assert.equal(Number(l.lat), 17.45); assert.equal(l.accuracy, 9); assert.equal(r.live, true); ok('9:15: live position saved');
  assert.equal((await call('/location', { method: 'POST', token, body: { lat: 'x', lng: 1 } })).status, 400); ok('a bad position is refused');
  assert.equal((await call('/location', { method: 'POST', body: { lat: 1, lng: 1 } })).status, 401); ok('a position needs her sign-in');

  // At the door (about 50 m away): the visit is reached, and tracking goes on until she checks in.
  r = await call('/location', { method: 'POST', token, body: { lat: HOME.lat + 0.0004, lng: HOME.lng } });
  assert.equal(r.live, true); ok('within 100 m: tracking goes on');
  const [[arr]] = await db().query('SELECT arrived_at FROM nurse_arrivals WHERE booking_id = ?', [BOOK]);
  assert.ok(arr); ok('within 100 m: the family sees she has arrived');
  assert.equal((await call('/visits', { token })).visits.find((x) => x.bookingId === BOOK && x.date === '2030-03-10').arrivedAt, '09:15'); ok('her visit shows she has arrived (Call and Chat on Home)');
  r = await call('/location', { method: 'POST', token, body: { lat: HOME.lat + 0.0001, lng: HOME.lng } });
  assert.equal(Number((await loc()).lat), HOME.lat + 0.0001); assert.equal(r.live, true); ok('after arriving: her position is still saved');
  await db().query("INSERT INTO shift_checks (booking_id, date, checked_in_at) VALUES (?, '2030-03-10', '2030-03-10 09:58:00')", [BOOK]);
  r = await call('/location', { method: 'POST', token, body: { lat: HOME.lat, lng: HOME.lng } });
  assert.equal(r.live, false); ok('checked in: tracking ends');
  await db().query('DELETE FROM shift_checks WHERE booking_id = ?', [BOOK]);

  // Chat.
  let c = await call('/chats', { token });
  const mine = c.chats.find((x) => x.customerId === FAM);
  assert.equal(mine.family, 'Live Test Family'); assert.equal(mine.unread, 0); assert.equal(mine.last, null); ok('chats: lists the family with no messages');
  await db().query("INSERT INTO chat_messages (customer_id, nurse_id, sender, body, at_ms) VALUES (?, ?, 'family', 'Hello nurse', ?)", [FAM, p.id, Date.now()]);
  c = await call('/chats', { token });
  assert.equal(c.chats.find((x) => x.customerId === FAM).unread, 1); assert.equal((await call('/visits', { token })).chatUnread >= 1, true); ok('a family message shows as unread');
  let t = await call(`/chat?customer=${FAM}`, { token });
  assert.equal(t.family, 'Live Test Family'); assert.deepEqual(t.messages.map((m) => [m.from, m.text]), [['family', 'Hello nurse']]); ok('chat: reads the messages');
  assert.equal((await call('/chats', { token })).chats.find((x) => x.customerId === FAM).unread, 0); ok('reading marks them read');
  const s = await call('/chat', { method: 'POST', token, body: { customer: FAM, text: '  On my way  ' } });
  assert.equal(s.message.text, 'On my way'); assert.equal(s.message.from, 'nurse'); ok('chat: sends a message');
  t = await call(`/chat?customer=${FAM}&after=${t.messages[0].id}`, { token });
  assert.deepEqual(t.messages.map((m) => m.text), ['On my way']); ok('chat: only newer messages after an id');
  const [[saved]] = await db().query("SELECT sender FROM chat_messages WHERE customer_id = ? AND body = 'On my way'", [FAM]);
  assert.equal(saved.sender, 'nurse'); ok('the message is in the table the family app reads');
  // Ticks: one (sent), two once the family's app is online (delivered_ms, set by the Cradlewell server), green once read.
  const tick = async () => (await call(`/chat?customer=${FAM}`, { token })).messages.find((m) => m.id === s.message.id).status;
  assert.equal(s.message.status, 'sent'); assert.equal(await tick(), 'sent'); ok('ticks: sent while the family is offline');
  await db().query('UPDATE chat_messages SET delivered_ms = ? WHERE id = ?', [Date.now(), s.message.id]);
  assert.equal(await tick(), 'delivered'); ok('ticks: delivered once their app is online');
  await db().query('UPDATE chat_messages SET read_ms = ? WHERE id = ?', [Date.now(), s.message.id]);
  assert.equal(await tick(), 'read'); ok('ticks: read once they open the chat');
  await db().query("INSERT INTO chat_messages (customer_id, nurse_id, sender, body, at_ms) VALUES (?, ?, 'family', 'Are you near?', ?)", [FAM, p.id, Date.now()]);
  await call('/chats', { token });
  await new Promise((r) => setTimeout(r, 200));
  const [[near]] = await db().query("SELECT delivered_ms FROM chat_messages WHERE customer_id = ? AND body = 'Are you near?'", [FAM]);
  assert.ok(near.delivered_ms); ok("the family's message counts as delivered when her app calls in");
  assert.equal((await call('/chat', { method: 'POST', token, body: { customer: FAM, text: '   ' } })).status, 400); ok('an empty message is refused');
  assert.equal((await call('/chat', { method: 'POST', token, body: { customer: FAM, text: 'x'.repeat(1001) } })).status, 400); ok('a message over 1000 characters is refused');
  assert.equal((await call('/chat', { method: 'POST', token, body: { customer: 'NOT-HERS', text: 'Hi' } })).status, 404); ok('a family she does not visit is refused');
  assert.equal((await call('/chat?customer=NOT-HERS', { token })).status, 404); ok("another family's chat cannot be read");

  // Files: a photo, PDF or Word file under 10 MB, opened through a signed link.
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(100, 1)]);
  const sent = await call('/chat/file', { method: 'POST', token, body: { customer: FAM, file: { name: 'wound photo.png', data: png.toString('base64') } } });
  assert.equal(sent.message.file.type, 'image/png'); assert.equal(sent.message.file.size, png.length); ok('chat: sends a photo');
  const got = (await call(`/chat?customer=${FAM}`, { token })).messages.find((m) => m.id === sent.message.id);
  assert.equal(got.file.name, 'wound photo.png'); assert.equal(got.text, 'wound photo.png'); ok('the photo shows in the chat');
  const dl = await fetch(`http://localhost:${PORT}${got.file.url}`);
  assert.equal(dl.status, 200); assert.equal(dl.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()), png); ok('the signed link downloads the same file');
  assert.equal((await fetch(`http://localhost:${PORT}${got.file.url.replace(/sig=./, 'sig=X')}`)).status, 404); ok('a changed link is refused');
  const big = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(10 * 1024 * 1024)]);
  const tooBig = await call('/chat/file', { method: 'POST', token, body: { customer: FAM, file: { name: 'big.pdf', data: big.toString('base64') } } });
  assert.equal(tooBig.status, 413); assert.match(tooBig.error, /under 10 MB/); ok('a file over 10 MB is refused');
  assert.equal((await call('/chat/file', { method: 'POST', token, body: { customer: FAM, file: { name: 'x.exe', data: Buffer.from('MZ....').toString('base64') } } })).status, 400); ok('a program file is refused');
  assert.equal((await call('/chat/file', { method: 'POST', token, body: { customer: 'NOT-HERS', file: { name: 'a.png', data: png.toString('base64') } } })).status, 404); ok('a file to a family she does not visit is refused');
  const second = await call('/chat/file', { method: 'POST', token, body: { customer: FAM, file: { name: 'second.png', data: png.toString('base64') } } });
  assert.equal(second.message.file.type, 'image/png');
  const third = await call('/chat/file', { method: 'POST', token, body: { customer: FAM, file: { name: 'third.png', data: png.toString('base64') } } });
  assert.equal(third.status, 429); ok('files a day are capped (NURSE_CHAT_FILES_A_DAY)');

  // Edit, delete and pin.
  const famMsg = (await call(`/chat?customer=${FAM}`, { token })).messages.find((m) => m.from === 'family');
  const own = (await call('/chat', { method: 'POST', token, body: { customer: FAM, text: 'Reaching at 9' } })).message;
  assert.equal((await call('/chat/edit', { method: 'POST', token, body: { id: own.id, text: 'Reaching at 9:15' } })).ok, true);
  const msgs = (await call(`/chat?customer=${FAM}`, { token })).messages;
  assert.equal(msgs.find((m) => m.id === own.id).text, 'Reaching at 9:15'); assert.equal(msgs.find((m) => m.id === own.id).edited, true); ok('edits her message');
  assert.equal((await call('/chat/edit', { method: 'POST', token, body: { id: famMsg.id, text: 'x' } })).status, 403); ok("the family's message cannot be edited");
  assert.equal((await call('/chat/edit', { method: 'POST', token, body: { id: sent.message.id, text: 'x' } })).status, 400); ok('a file cannot be edited');
  assert.equal((await call('/chat/pin', { method: 'POST', token, body: { id: famMsg.id } })).ok, true);
  assert.equal((await call(`/chat?customer=${FAM}`, { token })).pinned.id, famMsg.id); ok('pins a message');
  await call('/chat/pin', { method: 'POST', token, body: { id: own.id } });
  const pc = await call(`/chat?customer=${FAM}`, { token });
  assert.equal(pc.pinned.id, own.id); assert.equal(pc.messages.filter((m) => m.pinned).length, 1); ok('pinning another replaces it');
  await call('/chat/pin', { method: 'POST', token, body: { id: own.id, pinned: false } });
  assert.equal((await call(`/chat?customer=${FAM}`, { token })).pinned, null); ok('unpins');
  assert.equal((await call('/chat/delete', { method: 'POST', token, body: { id: famMsg.id } })).status, 403); ok("the family's message cannot be deleted");
  assert.equal((await call('/chat/delete', { method: 'POST', token, body: { id: sent.message.id } })).ok, true);
  const [[gone]] = await db().query('SELECT COUNT(*) AS n FROM chat_files WHERE message_id = ?', [sent.message.id]);
  assert.equal(gone.n, 0); assert.equal((await fetch(`http://localhost:${PORT}${got.file.url}`)).status, 404); ok('deleting a file removes it');
  assert.equal((await call('/chat/delete', { method: 'POST', token, body: { id: own.id } })).ok, true);
  assert.equal((await call(`/chat?customer=${FAM}`, { token })).messages.some((m) => m.id === own.id), false); ok('deletes her message');
  assert.equal((await call('/chat/delete', { method: 'POST', token, body: { id: 999999999 } })).status, 404); ok('an unknown message is refused');

  // Her bookings with the family cancelled: her messages there can no longer be changed, and the visits she had not
  // checked in to leave her list.
  const kept = (await call('/chat', { method: 'POST', token, body: { customer: FAM, text: 'See you tomorrow' } })).message;
  const open = async () => (await call('/visits', { token })).visits.filter((x) => x.bookingId === BOOK && !x.checkedInAt).length;
  assert.ok(await open() > 0);
  await db().query("UPDATE bookings SET status = 'cancelled' WHERE id = ?", [BOOK]);
  for (const [path, body] of [['/chat/edit', { id: kept.id, text: 'x' }], ['/chat/pin', { id: kept.id }], ['/chat/delete', { id: kept.id }]]) {
    assert.equal((await call(path, { method: 'POST', token, body })).status, 404);
  }
  ok('booking cancelled: her message there cannot be edited, pinned or deleted');
  assert.equal(await open(), 0); ok('... and the visits she had not checked in to leave her list');
  await db().query("UPDATE bookings SET status = 'confirmed' WHERE id = ?", [BOOK]);
  assert.equal((await call('/chat/delete', { method: 'POST', token, body: { id: kept.id } })).ok, true);

  // Temporary chats: messages and files over 2 days old are deleted.
  const { chatExpirePass } = await import('./live.mjs');
  const T0 = Date.now();
  const [o] = await db().query("INSERT INTO chat_messages (customer_id, nurse_id, sender, body, at_ms) VALUES (?, ?, 'nurse', 'old.png', ?)", [FAM, p.id, T0 - 48 * 3600e3 - 1000]);
  await db().query("INSERT INTO chat_files (message_id, name, type, size, data) VALUES (?, 'old.png', 'image/png', 1, 'x')", [o.insertId]);
  const [y] = await db().query("INSERT INTO chat_messages (customer_id, nurse_id, sender, body, at_ms) VALUES (?, ?, 'family', 'still here', ?)", [FAM, p.id, T0 - 47 * 3600e3]);
  assert.ok(await chatExpirePass(T0) >= 1);
  const [[left]] = await db().query('SELECT (SELECT COUNT(*) FROM chat_messages WHERE id = ?) AS old, (SELECT COUNT(*) FROM chat_files WHERE message_id = ?) AS file, (SELECT COUNT(*) FROM chat_messages WHERE id = ?) AS young', [o.insertId, o.insertId, y.insertId]);
  assert.deepEqual([left.old, left.file, left.young], [0, 0, 1]); ok('over 2 days old: message and file deleted; newer kept');

  // Check-out stays open after the shift ends (no closing time).
  const D = '2030-03-10', pin = (step) => visitPin(BOOK, D, step);
  await at('2030-03-10T10:05');
  assert.equal((await call('/check', { method: 'POST', token, body: { bookingId: BOOK, date: D, step: 'check-in', pin: pin('check-in') } })).ok, true); ok('checked in at 10:05');
  await at('2030-03-10T23:30');
  const vv = (await call('/visits', { token })).visits.find((x) => x.bookingId === BOOK);
  assert.equal(vv.open, true); assert.equal('closed' in vv, false); ok('11:30 PM: check-out still open');
  const late = await call('/check', { method: 'POST', token, body: { bookingId: BOOK, date: D, step: 'check-out', pin: pin('check-out') } });
  assert.equal(late.ok, true); ok('a late check-out is accepted');

  // A visit ended without both PINs shows as pending, and locks the next check-in until it is entered.
  const pinOn = (d, step) => visitPin(BOOK, d, step);
  const check = (d, step) => call('/check', { method: 'POST', token, body: { bookingId: BOOK, date: d, step, pin: pinOn(d, step) } });
  const visitOn = async (d) => (await call('/visits', { token })).visits.find((x) => x.bookingId === BOOK && x.date === d);
  await at('2030-03-11T10:00');
  assert.equal((await check('2030-03-11', 'check-in')).ok, true);
  assert.equal((await visitOn('2030-03-11')).pending, null); ok('on shift: nothing pending');
  await at('2030-03-12T09:30');
  let v11 = await visitOn('2030-03-11'), v12 = await visitOn('2030-03-12');
  assert.equal(v11.pending, 'check-out'); ok('yesterday checked in only: check-out pending');
  assert.deepEqual(v12.blockedBy, { family: 'Live Test Family', date: '2030-03-11', pin: 'check-out' }); ok('next visit locked by the missing check-out');
  const refused = await check('2030-03-12', 'check-in');
  assert.equal(refused.status, 409); assert.match(refused.error, /Finish your visit with Live Test Family/); ok('server refuses the locked check-in');
  assert.equal((await check('2030-03-11', 'check-out')).ok, true);
  assert.equal((await visitOn('2030-03-11')), undefined); ok('once checked out, yesterday leaves Home');
  assert.equal((await visitOn('2030-03-12')).blockedBy, null); ok('the next visit unlocks');
  await at('2030-03-13T09:30');
  v12 = await visitOn('2030-03-12');
  assert.equal(v12.pending, 'check-in'); ok('never checked in: check-in pending');
  assert.equal((await visitOn('2030-03-13')).blockedBy.pin, 'check-in'); ok('next visit locked by the missing check-in');
  assert.equal((await check('2030-03-12', 'check-in')).ok, true);
  assert.equal((await visitOn('2030-03-12')).pending, 'check-out'); ok('late check-in: check-out pending next');
  assert.equal((await check('2030-03-12', 'check-out')).ok, true);
  assert.equal((await check('2030-03-13', 'check-in')).ok, true); ok('both PINs in: next check-in accepted');
  // No cut-off: a visit 12 days back still missing its check-out stays on Home and locks the next check-in.
  await db().query("INSERT INTO nurse_shifts (nurse_id, date, start, end, shift_type, customer_id, booking_id) VALUES (?, '2030-03-25', '10:00', '14:00', 'day', ?, ?)", [p.id, FAM, BOOK]);
  await at('2030-03-25T09:30');
  assert.equal((await visitOn('2030-03-13')).pending, 'check-out'); ok('12 days later: the missing check-out still pending');
  assert.equal((await visitOn('2030-03-25')).blockedBy.date, '2030-03-13');
  assert.equal((await check('2030-03-25', 'check-in')).status, 409); ok('12 days later: next check-in still locked');
  assert.equal((await check('2030-03-13', 'check-out')).ok, true);
  assert.equal((await check('2030-03-25', 'check-in')).ok, true); ok('old check-out entered: next check-in accepted');
  // Reminders 30 minutes after the start (no check-in) and 30 minutes after the end (no check-out / no check-in at all).
  const { dueAlerts } = await import('./visits.mjs');
  const V = { bookingId: 'X', date: '2030-05-01', start: '09:00', end: '17:00', nurseId: 'N', family: 'F' };
  const kinds = (time, v) => dueAlerts([{ ...V, ...v }], { date: '2030-05-01', time }).map((a) => a.kind).filter((k) => k !== 'new' && k !== 'check-in' && k !== 'check-out');
  assert.deepEqual(kinds('09:29', {}), []); assert.deepEqual(kinds('09:30', {}), ['late']); ok('9:30: check-in pending reminder, not before');
  assert.deepEqual(kinds('09:30', { checkedIn: true }), []); ok('checked in: no late reminder');
  assert.deepEqual(kinds('17:29', { checkedIn: true }), []); assert.deepEqual(kinds('17:30', { checkedIn: true }), ['overdue']); ok('5:30 PM: check-out pending reminder');
  assert.deepEqual(kinds('17:30', {}), ['missed']); ok('5:30 PM, never checked in: both PINs pending reminder');
  assert.deepEqual(kinds('17:30', { checkedIn: true, checkedOut: true }), []); ok('both PINs in: no reminder');
  console.log(`\n${passed} passed`);
} finally {
  server?.kill();
  fake.close();
  await cleanup();
  if (oldShift) { const { id: _i, ...row } = oldShift; await db().query('INSERT INTO nurse_shifts SET ?', [row]); }
  for (const row of earlier) await db().query('INSERT INTO nurse_shifts SET ?', [row]);
  if (oldLoc) await db().query('INSERT INTO nurse_locations SET ?', [oldLoc]);
  await db().query('UPDATE professionals SET phone = ? WHERE id = ?', [oldPhone, p.id]);
  await db().end();
}
