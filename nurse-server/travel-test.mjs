// Test for the travel allowance (travel.mjs), against a TEST copy of the Cradlewell database (never the live one).
// Run: MYSQL_DATABASE=cradlewell_test node travel-test.mjs
// Uses a fixed clock (Wednesday 13 March 2030) and made-up bill photos drawn here, and removes what it wrote at the end.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import assert from 'node:assert/strict';
import sharp from 'sharp';

const DB = process.env.MYSQL_DATABASE;
if (!DB || !/test/.test(DB)) { console.error('Set MYSQL_DATABASE to a test database (its name must contain "test").'); process.exit(1); }
const { db, setup, mobile10 } = await import('./lib.mjs');
const { travelSetup, billAmount, billDate, billTime, weekOf, paymentOk } = await import('./travel.mjs');
await setup();
await travelSetup();

let passed = 0;
const ok = (name) => { passed += 1; console.log(`ok  ${name}`); };

// ---- reading the amount from bill text (no server needed) ----
assert.equal(billAmount('City Auto\nDate: 17/12/2026\nDistance 7.2 km\nTotal Fare: Rs. 160.00'), 160); ok('amount: "Total Fare: Rs. 160.00"');
assert.equal(billAmount('Base fare 120\nTaxes 18\nGrand Total ₹ 1,338.50'), 1338.5); ok('amount: grand total wins, commas, exact paise');
assert.equal(billAmount('Ride fare ₹212\nYou paid ₹ 212'), 212); ok('amount: a cab app screenshot');
assert.equal(billAmount('TSRTC\nTicket 4471823\nRs 30/-'), 30); ok('amount: "Rs 30/-" on a bus ticket');
assert.equal(billAmount('Total 12/03/2030 10:45 Rs 95'), 95); ok('amount: a date and time on the total line are skipped');
assert.equal(billAmount('Call 9876543210\nThank you'), null); ok('amount: a phone number is not an amount');
assert.equal(billAmount(''), null); ok('amount: nothing read');
assert.equal(billAmount('Hoodi\nJ 90.0\nPurchased On: 06-12-2026 06:22:12\nPayment ID : 32186437111'), 90); ok('amount: ₹ read as a letter on a metro ticket');
assert.equal(billAmount('Distance 7.2 km\nThank you'), null); ok('amount: a distance is not a price');
// What Tesseract really read from an Uber and a Rapido screenshot (₹ read as 3 and as 2).
const UBER = 'Trip details\nBike Saver ride\nwith A DRIVER (3)\nMANDAL\n5 Dec 9:00PM\n341.04 - Honda SP 125\n[Zl Receipt [El Invoice\n5 Hoodi, Seetharampalya, SEEN';
const RAPIDO = 'Details\nBike Rated by oy\n22 Nov 2026 « 07:29 AM\n2104 (es) ASH\nRide ID #RD17953127435270413\n1st Stage, BTM 1st Stage, Bengaluru,\nKarnataka 560068, India\n15.7 mins 9.6 kms (est)';
// Bus tickets: a count or a quantity next to the fare, the label above the price, O read for 0.
assert.equal(billAmount('BMTC\nTicket No: 14523\nDate: 06/12/2026 Time: 08:07\nAdult 1 x 25.00\nFARE: Rs. 25.00'), 25);
assert.equal(billAmount('BMTC\nFare 25 Adult 1\nTkt No 04521'), 25); assert.equal(billAmount('TOTAL FARE\n45.00'), 45);
assert.equal(billAmount('FARE: 2O.OO'), 20); assert.equal(billAmount('KSRTC\nAdult: 2 Child: 1\nFare 15.00 x 2\nTotal Rs 30'), 30);
assert.equal(billAmount('No Of Stops 12\nFare 15'), 15); ok('amount: bus tickets');
assert.equal(billAmount('AD: 1x%10.00 = %10.00\nj - Total: ¥i10.00 (UPI) x\nfp mOrdinavy KABAPGQR4 3498) o&'), 10);
assert.equal(billAmount('GST 18% 12.50\nTotal 150.00'), 150); ok('amount: BMTC ticket where ₹ was read as % or ¥i; a percent is not ₹');
assert.equal(billAmount(UBER), 41.04); assert.equal(billAmount(RAPIDO), 104); ok('amount: cab app screenshots where ₹ was misread');
assert.equal(billDate(UBER, '2026-12-17'), '2026-12-05'); assert.equal(billDate(RAPIDO, '2026-12-17'), '2026-11-22'); ok('date: "5 Dec" without a year takes it from the day chosen');
// A KSRTC ticket's faded "09/12/25" read as "09/12/55": the year is put right from lookalike digits.
assert.equal(billDate('Re Na: 012235, 09/12/55 1356.04', '2026-12-17'), '2025-12-09'); assert.equal(billDate('Date 17/12/2028', '2026-12-17'), '2026-12-17');
assert.equal(billDate('1Jan 2025, 12:41pm', '2026-12-17'), '2025-01-01'); assert.equal(billDate('25/08/26 10:02:26', '2026-12-17'), '2026-08-25'); ok('date: a misread year is put right, a real one kept');
assert.equal(billDate('31 Dec 9:00PM', '2027-01-02'), '2026-12-31'); assert.equal(billDate('5 Dec'), null); ok('date: a year-less date is never after the day chosen');
assert.equal(billDate('City Auto\nDate: 17/12/2026\nTotal 160'), '2026-12-17'); ok('date: 17/12/2026, day first');
assert.equal(billDate('Dt 17-12-26 10:45'), '2026-12-17'); assert.equal(billDate('17 Dec 2026'), '2026-12-17'); assert.equal(billDate('Dec 17, 2026'), '2026-12-17');
assert.equal(billDate('2026-12-17'), '2026-12-17'); assert.equal(billDate('Date:13/O3/2030'), '2030-03-13'); ok('date: other ways bills write it');
assert.equal(billDate('31/02/2026'), null); assert.equal(billDate('Fare 160 Total 205\nCall 9876543210'), null); ok('date: no real date, none');
// Payment app screenshots: only for BMTC or Metro. (What Tesseract read from a Google Pay metro payment, and made-up others.)
const GPAY_METRO = "ICICI Bank 7891\nPayment of %47.50 completed\nReceiver's bank has confirmed deposit of\nmoney to Bangalore Metro Rail Corporation\nLtd's bank account\n1Jan 2025, 12:41pm";
assert.equal(paymentOk(GPAY_METRO), true); assert.equal(paymentOk('PhonePe\nPaid to BMTC Depot 12\nRs 25\nUPI Ref 4412'), true);
assert.equal(paymentOk('Google Pay\nPaid to NAMMA METRO\n₹60'), true); assert.equal(paymentOk('Paytm\nPaid to B.M.T.C\n₹15'), true); assert.equal(paymentOk('PhonePe\nPaid to\nfo BMmTC 10\nDebited from'), true); ok('payment screenshot: to BMTC or Metro, allowed');
assert.equal(paymentOk('PhonePe\nPaid to Ramesh Kumar\n₹50\nUPI Ref No 3321'), false); assert.equal(paymentOk('Google Pay\nPaid to Sri Sai Fuels\n₹200'), false);
assert.equal(paymentOk('Payment of ₹120 completed\nTo: Hotel Annapoorna\nUPI transaction ID 51234'), false); ok('payment screenshot: to anyone else, refused');
assert.equal(paymentOk(UBER + '\nPaid by UPI'), true); assert.equal(paymentOk(RAPIDO), true); assert.equal(paymentOk('KSRTC\nTicket 1234\nRs 573'), true); ok('cab app screenshots and tickets are not payment screenshots');
assert.equal(paymentOk('T No:21746A62633 366L/1\n18/12/26 09:38:46\nGurappanapalya TO Bilekahalli\nAD: 1x₹10.00 = ₹10.00\nTotal: ₹10.00 (UPI)\nOrdinary KA57F4686 11268'), true);
assert.equal(paymentOk('TT No:21746A62633 3660/1 18/12/26 Total: ¥10.00 (UPI) Ordinary KALB7F4686 11268'), true); ok('a printed BMTC ticket paid by UPI is a ticket');
assert.equal(paymentOk('PhonePe\nPaid to Ramesh Kumar\nTicket booking\n₹50'), false); ok('a payment app screenshot stays one even if it says ticket');
assert.equal(billTime('T No:21746A62633 366L/1\n18/12/26 09:38:46\nTotal: ₹10.00 (UPI)'), 9 * 3600 + 38 * 60 + 46);
assert.equal(billTime('Paid to BMTC\n18 Dec 2026, 9:38 pm\n₹10.00'), 21 * 3600 + 38 * 60); assert.equal(billTime('Total ₹10.00 T No:21746'), null);
assert.equal(billTime('12:05 am 18 Dec'), 5 * 60);
assert.equal(billTime('9:31 4G 80%\nPaid to BMTC\n₹10\n18 Dec 2026, 9:02 am'), 9 * 3600 + 2 * 60); // not the phone's clock
assert.equal(billTime('9:31 4G 80%\nPaid to BMTC\n₹10\n18 Dec 2026'), null); ok('bill time: read from the ticket or screenshot, never from an amount');
assert.equal(weekOf('2030-03-13'), '2030-03-11'); assert.equal(weekOf('2030-03-17'), '2030-03-11'); assert.equal(weekOf('2030-03-11'), '2030-03-11'); ok('weeks run Monday to Sunday');

// ---- the server ----
const [[p]] = await db().query("SELECT id, phone FROM professionals WHERE kind = 'nurse' AND active = 1 ORDER BY id LIMIT 1");
assert.ok(p, 'The test database has no active nurse.');
const oldPhone = p.phone, phone = mobile10(p.phone).length === 10 ? p.phone : '9000000001';
await db().query('UPDATE professionals SET phone = ? WHERE id = ?', [phone, p.id]);
const PHONE_TOK = 'ExponentPushToken[travel-test]';
const cleanup = async () => {
  await db().query("DELETE FROM nurse_travel_bills WHERE nurse_id = ? AND date BETWEEN '2030-03-01' AND '2030-03-31'", [p.id]);
  await db().query("DELETE FROM nurse_alerts WHERE booking_id = 'travel' AND nurse_id = ? AND date BETWEEN '2030-03-01' AND '2030-03-31'", [p.id]);
  await db().query('DELETE FROM nurse_devices WHERE token = ?', [PHONE_TOK]);
  await db().query("DELETE x FROM nurse_travel_request_photos x JOIN nurse_travel_requests r ON r.id = x.request_id WHERE r.nurse_id = ? AND r.date BETWEEN '2030-01-01' AND '2030-03-31'", [p.id]).catch(() => {});
  await db().query("DELETE FROM nurse_travel_requests WHERE nurse_id = ? AND date BETWEEN '2030-01-01' AND '2030-03-31'", [p.id]);
};
await cleanup();

const fake = createServer((req, res) => {
  res.writeHead(req.headers.authorization === 'Bearer good' ? 200 : 401, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ profile: { phoneNumber: mobile10(phone), fullName: 'Test nurse' } }));
}).listen(5197);
const PORT = 5184, ADMIN = 'travel-test-password';
const server = spawn(process.execPath, ['server.mjs'], { stdio: ['ignore', 'pipe', 'inherit'],
  env: { ...process.env, PORT: String(PORT), NURSE_BACKEND_URL: 'http://localhost:5197', NURSE_LINK_TRUST_APP: '1', NURSE_PUSH_TEST: '1',
    NURSE_FIXED_CLOCK: '2030-03-13T19:00', TRAVEL_REMIND_AT: '18:00', NURSE_ALERT_TICK_MS: '3600000', NURSE_ADMIN_PASSWORD: ADMIN, NURSE_ADMIN_EMAIL: 'care@example.test' } });
await new Promise((done) => server.stdout.on('data', (x) => String(x).includes('Nurse server on') && done()));

const raw = (path, init) => fetch(`http://localhost:${PORT}${path}`, init);
const call = async (path, { method = 'GET', body, token, cookie } = {}) => {
  const r = await raw(path, { method, headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }),
    ...(cookie && { Cookie: cookie, 'X-Admin': '1' }) }, ...(body && { body: JSON.stringify(body) }) });
  return { status: r.status, ...(await r.json().catch(() => ({}))) };
};
// A photo of a printed bill, drawn here: what a nurse's phone would send.
const bill = async (lines) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="${80 + lines.length * 60}"><rect width="100%" height="100%" fill="white"/>${
    lines.map((l, i) => `<text x="30" y="${70 + i * 60}" font-size="30" font-family="Arial">${l}</text>`).join('')}</svg>`;
  return { name: 'bill.jpg', data: (await sharp(Buffer.from(svg)).jpeg().toBuffer()).toString('base64') };
};
const read = async (token, id) => { // waits for OCR (the first run downloads the language file)
  for (let i = 0; i < 120; i += 1) {
    const b = (await call('/api/app/nurse/travel', { token })).bills.find((x) => x.id === id);
    if (!b.reading) return b;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('OCR did not finish');
};

try {
  const { nurse } = await call('/api/app/nurse/link', { method: 'POST', body: { token: 'good' } });
  const token = nurse.token;
  const login = await raw('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin': '1' }, body: JSON.stringify({ email: 'care@example.test', password: ADMIN }) });
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];

  let r = await call('/api/app/nurse/travel', { token });
  assert.equal(r.from, '2030-03-07'); assert.deepEqual(r.bills, []); ok('no bills yet; she can upload for the last 7 days');
  assert.deepEqual(r.limits, { bill: 500, day: 1000 }); ok('the limits: ₹500 a bill, ₹1,000 a day');
  assert.equal((await call('/api/app/nurse/device', { method: 'POST', token, body: { pushToken: PHONE_TOK } })).ok, true);
  const told = async () => (await call(`/api/test/nurse-alerts?to=${encodeURIComponent(PHONE_TOK)}`, { method: 'POST' })).sent.filter((x) => x.data.kind === 'travel');
  assert.equal((await call('/api/app/nurse/travel')).status, 401); ok('bills need her sign-in');

  const up = (body) => call('/api/app/nurse/travel', { method: 'POST', token, body });
  const TO = ['City Auto Service', 'Ticket No 48213907', 'Date: 13/03/2030 Time 08:42', 'Total Fare: Rs. 160.00'];
  const toFile = await bill(TO);
  const to = await up({ date: '2030-03-13', file: toFile });
  assert.equal(to.status, 200); assert.equal(to.bill.status, 'draft'); ok('upload: a bill, a draft until she submits');
  const toRead = await read(token, to.bill.id);
  assert.equal(toRead.readAmount, 160); ok('OCR reads ₹160 from the photo');
  assert.equal(toRead.readDate, '2030-03-13'); assert.equal(toRead.dateMatches, true); ok('OCR reads the bill date: it matches the day');
  // A bill dated another day is not added: she is told which day it belongs to.
  const wrong = await up({ date: '2030-03-13', file: await bill(['Metro Rail', 'Date: 12/03/2030', 'Fare Rs 45']) });
  assert.equal(wrong.status, 422); assert.match(wrong.error, /^This bill is dated Tue, 12 Mar 2030, not Wed, 13 Mar 2030\.$/); ok('a bill dated the day before: refused, not added');
  const older = await up({ date: '2030-03-13', file: await bill(['Metro Rail', 'Date: 02/03/2030', 'Fare Rs 45']) });
  assert.equal(older.status, 422); assert.match(older.error, /dated Sat, 2 Mar 2030/); ok('a bill dated before the 7 days: refused');
  const undated = await up({ date: '2030-03-13', file: await bill(['Metro Rail', 'Ticket 77120931', 'Fare Rs 45']) });
  assert.equal(undated.status, 422); assert.match(undated.error, /No date could be read on this bill\./); ok('a bill with no date: refused, not added');
  const bmtcNoDate = await up({ date: '2030-03-13', file: await bill(['BMTC', 'Ticket No 66120458', 'Fare Rs 15.00']) });
  assert.equal(bmtcNoDate.status, 422); assert.match(bmtcNoDate.error, /No date could be read/); ok('a BMTC ticket with no date: refused too');
  const noAmount = await up({ date: '2030-03-13', file: await bill(['BMTC', 'Ticket No 66120459', 'Date: 13/03/2030']) });
  assert.equal(noAmount.status, 422); assert.match(noAmount.error, /No amount could be read on this bill\./); ok('a bill with no amount: refused, not added');
  const upi = await up({ date: '2030-03-13', file: await bill(['PhonePe', 'Paid to Ramesh Kumar', 'Date: 13/03/2030', 'Rs 50.00', 'UPI Ref 88213409']) });
  assert.equal(upi.status, 422); assert.match(upi.error, /not for BMTC or Metro/); ok('a PhonePe payment to a person: refused');
  const back = await up({ date: '2030-03-13', file: await bill(['Metro Rail', 'Date: 13/03/2030', 'Fare Rs 45']) });
  const backRead = await read(token, back.bill.id);
  assert.equal(backRead.readAmount, 45); assert.equal(backRead.dateMatches, true); ok('a second bill of the day: ₹45, the date matches');
  assert.equal((await call('/api/app/nurse/travel', { token })).bills.filter((b) => b.date === '2030-03-13').length, 2); ok('the 4 refused bills were not added');
  assert.equal(toRead.copyOf, null); assert.equal(backRead.copyOf, null); assert.equal(toRead.overLimit, false); ok('not a copy, not over the limit');

  // The same photo twice, or another photo of the same bill: not added.
  const twice = await up({ date: '2030-03-10', file: toFile });
  assert.equal(twice.status, 409); assert.match(twice.error, /already uploaded this photo/); ok('the same photo again: refused');
  const copy = await up({ date: '2030-03-13', file: await bill(['', ...TO]) });
  assert.equal(copy.status, 409); assert.match(copy.error, /same bill as one you uploaded for Wed, 13 Mar 2030\. A bill is paid once/); ok('another photo of the same bill: refused');
  const big = await up({ date: '2030-03-10', file: await bill(['KSRTC Volvo', 'Date: 10/03/2030', 'Ticket 99120344 Dep 06:15', 'Total Rs 650.00']) });
  const bigRead = await read(token, big.bill.id);
  assert.equal(bigRead.readAmount, 650); assert.equal(bigRead.overLimit, true); assert.equal(bigRead.copyOf, null); ok('a ₹650 bill: over the ₹500 limit, flagged');
  // A copy found later (read after upload, when reading was down): the day cannot be submitted until it is gone.
  await db().query('UPDATE nurse_travel_bills SET copy_of = ? WHERE id = ?', [to.bill.id, big.bill.id]);
  const blocked = await call('/api/app/nurse/travel/submit', { method: 'POST', token, body: { date: '2030-03-10' } });
  assert.equal(blocked.status, 409); assert.match(blocked.error, /same as one already uploaded for Wed, 13 Mar 2030\. Remove it/); ok('a day with a copied bill cannot be submitted');
  await db().query('UPDATE nurse_travel_bills SET copy_of = NULL WHERE id = ?', [big.bill.id]);
  const bigDay = await call('/api/app/nurse/travel/submit', { method: 'POST', token, body: { date: '2030-03-10' } });
  assert.equal(bigDay.submitted, 1); assert.equal(bigDay.approved, 0); ok('no copy: the day submits; over the limit it waits for admin');

  const file = await bill(['Total 50']);
  let n = 0;
  const one = () => bill(['Date: 12/03/2030', 'Total 50', `Ticket ${(n += 1)}`]); // a different photo each time
  assert.equal((await up({ date: '2030-03-14', file })).status, 400); ok('refused: a day after today');
  assert.equal((await up({ date: '2030-03-06', file })).status, 400); ok('refused: more than 7 days ago');
  assert.equal((await up({ date: '2030-03-13', file: { name: 'x.pdf', data: Buffer.from('%PDF-1.4 x').toString('base64') } })).status, 400); ok('refused: not a photo');

  // At most 10 a day: 8 more make 10, the 11th is refused; she removes one of them.
  const extra = [];
  for (let i = 0; i < 10; i += 1) extra.push((await up({ date: '2030-03-12', file: await one() })).bill?.id);
  assert.ok(extra.every(Boolean));
  const eleventh = await up({ date: '2030-03-12', file: await one() });
  assert.equal(eleventh.status, 400); assert.match(eleventh.error, /10/); ok('the 11th bill of a day is refused');
  assert.equal((await call('/api/app/nurse/travel/delete', { method: 'POST', token, body: { id: extra[0] } })).ok, true); ok('she removes a draft bill');
  assert.equal((await up({ date: '2030-03-12', file: await one() })).status, 200); ok('then one more fits');

  // The evening reminder: bills uploaded, not submitted (13, 12 and 10 March); once a day.
  const remind = (await told()).filter((x) => x.title === 'Travel bills not submitted');
  assert.equal(remind.length, 1); assert.match(remind[0].body, /You have 12 travel bills/); ok('evening reminder: 12 bills not submitted');
  assert.equal((await told()).filter((x) => x.title === 'Travel bills not submitted').length, 1); ok('the reminder is sent once a day');

  // Admin sees nothing until she submits.
  let w = await call('/api/admin/travel?week=2030-03-13', { cookie });
  assert.equal(w.nurses.find((x) => x.nurseId === p.id), undefined); ok('admin: drafts are not shown');
  assert.equal((await call('/api/app/nurse/travel/submit', { method: 'POST', token, body: { date: '2030-03-11' } })).status, 409); ok('submit: a day with no bills is refused');
  const sent = await call('/api/app/nurse/travel/submit', { method: 'POST', token, body: { date: '2030-03-13' } });
  assert.equal(sent.submitted, 2); assert.equal(sent.approved, 2); ok('she submits the day: 2 bills read well, approved at once');
  const auto = (await call('/api/app/nurse/travel', { token })).bills.filter((b) => b.date === '2030-03-13');
  assert.deepEqual(auto.map((b) => `${b.status} ${b.amount}`).sort(), ['approved 160', 'approved 45']); ok('she sees them approved with the amounts read');
  w = await call('/api/admin/travel?week=2030-03-13', { cookie });
  assert.equal(w.nurses.find((x) => x.nurseId === p.id).waiting, 0); ok('admin: nothing to approve for them');
  assert.equal((await call('/api/app/nurse/travel/submit', { method: 'POST', token, body: { date: '2030-03-13' } })).status, 409); ok('submit twice: nothing left');

  // Admin: bills that wait for admin (over the limit, or not read), set here on the two bills: approve one (amount
  // corrected), send one back.
  await db().query("UPDATE nurse_travel_bills SET status = 'pending', amount = NULL, decided_at = NULL WHERE id IN (?)", [[to.bill.id, back.bill.id]]);
  w = await call('/api/admin/travel?week=2030-03-13', { cookie });
  assert.equal(w.week, '2030-03-11'); const mine = w.nurses.find((x) => x.nurseId === p.id);
  assert.equal(mine.bills.length, 2); assert.equal(mine.waiting, 2); assert.match(mine.bills[0].readText, /Fare/); ok('admin: the submitted bills and the text read');
  assert.equal(mine.bills.find((b) => b.id === back.bill.id).dateMatches, true); ok('admin: sees the bill date matches');
  assert.equal((await call('/api/admin/travel?week=2030-03-13')).status, 401); ok('admin: needs the admin sign-in');
  // Admin's answer carries when the photo was uploaded, as the page got it: a new photo since then is refused.
  const seenAt = (id) => mine.bills.find((b) => b.id === id)?.uploadedAt ?? '2030-03-13 00:00:00';
  const decideB = (body) => call('/api/admin/travel/decide', { method: 'POST', cookie, body: { uploadedAt: seenAt(body.id), ...body } });
  assert.match(seenAt(to.bill.id), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/); ok('admin: each bill comes with when its photo was uploaded');
  assert.equal((await decideB({ id: to.bill.id, uploadedAt: undefined, decision: 'approve', amount: 160 })).status, 400); ok('approve: needs uploadedAt');
  const stale = await decideB({ id: to.bill.id, uploadedAt: '2000-01-01 00:00:00', decision: 'approve', amount: 160 });
  assert.equal(stale.status, 409); assert.match(stale.error, /new photo/); ok('approve: a photo admin did not see is refused');
  assert.equal((await decideB({ id: extra[1], decision: 'approve', amount: 50 })).status, 409); ok('admin: a draft cannot be approved');
  assert.equal((await decideB({ id: to.bill.id, decision: 'approve', amount: 0 })).status, 400); ok('approve: needs an amount');
  assert.equal((await decideB({ id: to.bill.id, decision: 'approve', amount: 41.041 })).status, 400); ok('approve: at most 2 decimals');
  assert.equal((await decideB({ id: to.bill.id, decision: 'approve', amount: 165.5 })).ok, true); ok('approve with a corrected amount, with paise');
  assert.ok((await told()).some((x) => x.title === 'Travel bill approved' && x.body === 'Your travel bill for Wed, 13 Mar 2030 is approved: ₹165.50.')); ok('she is told it is approved, with the amount');
  assert.equal((await decideB({ id: to.bill.id, decision: 'approve', amount: 165 })).status, 409); ok('approve twice: refused');
  assert.equal((await decideB({ id: back.bill.id, decision: 'return', note: '' })).status, 400); ok('send back: needs a reason');
  // A copy found after she submitted (it was still being read): admin cannot approve it, only send it back.
  await db().query('UPDATE nurse_travel_bills SET copy_of = ? WHERE id = ?', [to.bill.id, back.bill.id]);
  const copyApprove = await decideB({ id: back.bill.id, decision: 'approve', amount: 45 });
  assert.equal(copyApprove.status, 409); assert.match(copyApprove.error, /copy/); ok('admin: a copied bill cannot be approved');
  assert.equal((await decideB({ id: back.bill.id, decision: 'return', note: 'Wrong date on the bill.' })).ok, true); ok('send back with a reason');
  assert.ok((await told()).some((x) => x.title === 'Travel bill sent back' && /Wrong date on the bill/.test(x.body))); ok('she is told it is sent back, with the reason');

  let r2 = await call('/api/app/nurse/travel', { token });
  const mTo = r2.bills.find((x) => x.id === to.bill.id), mBack = r2.bills.find((x) => x.id === back.bill.id);
  assert.equal(mTo.status, 'approved'); assert.equal(mTo.amount, 165.5); ok('she sees it approved for ₹165.50');
  assert.equal(mBack.status, 'returned'); assert.equal(mBack.note, 'Wrong date on the bill.'); ok('she sees the one sent back, with the reason');
  assert.equal((await up({ date: '2030-03-13', file, replace: to.bill.id })).status, 409); ok('an approved bill cannot be replaced');
  assert.equal((await call('/api/app/nurse/travel/delete', { method: 'POST', token, body: { id: to.bill.id } })).status, 409); ok('an approved bill cannot be removed');
  // A new photo for the bill sent back that is a copy of a bill uploaded after it: refused too.
  const LATER = ['Metro Rail', 'Ticket No 55102938', 'Date: 13/03/2030 Time 09:15', 'Fare Rs 38.00'];
  const later = await up({ date: '2030-03-13', file: await bill(LATER) });
  assert.equal(later.status, 200); assert.equal((await read(token, later.bill.id)).readAmount, 38);
  const copyLater = await up({ date: '2030-03-13', file: await bill(['', ...LATER]), replace: back.bill.id });
  assert.equal(copyLater.status, 409); assert.match(copyLater.error, /same bill as one you uploaded for Wed, 13 Mar 2030/); ok('a new photo that copies a newer bill: refused');
  assert.equal((await call('/api/app/nurse/travel/delete', { method: 'POST', token, body: { id: later.bill.id } })).ok, true);
  const again = await up({ date: '2030-03-13', file: await bill(['Metro Rail', 'Date: 13/03/2030', 'Total Rs 545']), replace: back.bill.id }); // over the limit: waits for admin
  assert.equal(again.bill.id, back.bill.id); assert.equal(again.bill.status, 'draft'); assert.equal(again.bill.note, null); assert.equal(again.bill.copyOf, null); ok('a new photo for the bill sent back: same bill, a draft again');
  await call('/api/app/nurse/travel/submit', { method: 'POST', token, body: { date: '2030-03-13' } });
  const lockedNew = await up({ date: '2030-03-13', file: await bill(['Metro Rail', 'Date: 13/03/2030', 'Total Rs 46']), replace: back.bill.id });
  assert.equal(lockedNew.status, 409); assert.match(lockedNew.error, /submitted/); ok('a submitted bill cannot get a new photo');
  assert.equal((await call('/api/app/nurse/travel/delete', { method: 'POST', token, body: { id: back.bill.id } })).status, 409); ok('a submitted bill cannot be removed');

  // Photos: hers only; admin any.
  const photo = await raw(`/api/app/nurse/travel/photo?id=${to.bill.id}`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(photo.status, 200); assert.equal(photo.headers.get('content-type'), 'image/jpeg'); ok('she can open her bill photo');
  assert.equal((await raw(`/api/app/nurse/travel/photo?id=${to.bill.id}`)).status, 401); ok('a bill photo needs a sign-in');
  assert.equal((await raw(`/api/admin/travel/photo?id=${to.bill.id}`, { headers: { Cookie: cookie } })).status, 200); ok('admin can open it');

  // Paid: the approved bill of the week; the one waiting again stays.
  assert.equal((await call('/api/admin/travel/paid', { method: 'POST', cookie, body: { nurseId: p.id, week: '2030-03-13' } })).status, 400); ok('paid: the week must be its Monday');
  const paid = await call('/api/admin/travel/paid', { method: 'POST', cookie, body: { nurseId: p.id, week: '2030-03-11' } });
  assert.equal(paid.paid, 1); assert.equal(paid.total, 165.5); ok('mark the week paid');
  assert.ok((await told()).some((x) => x.title === 'Travel allowance paid' && /₹165.50 for 1 travel bill of the week from Mon, 11 Mar 2030/.test(x.body))); ok('she is told it is paid, with the total');
  w = await call('/api/admin/travel?week=2030-03-11', { cookie });
  const after = w.nurses.find((x) => x.nurseId === p.id);
  assert.equal(after.paid, 165.5); assert.equal(after.waiting, 1); ok('admin: ₹165.50 paid, 1 bill still waiting');
  assert.equal((await call('/api/admin/travel/paid', { method: 'POST', cookie, body: { nurseId: p.id, week: '2030-03-11' } })).status, 409); ok('paid twice: nothing left to pay');

  // Requests: she asks admin about a day's travel; admin accepts or declines with a reply; she is told.
  const ask = (body) => call('/api/app/nurse/travel/request', { method: 'POST', token, body });
  assert.equal((await ask({ date: '2030-03-12', type: 'nope', details: 'Auto had no bill.' })).status, 400); ok('request: the type must be one of the list');
  assert.equal((await ask({ date: '2030-03-12', type: 'other', details: 'Auto had no bill.' })).status, 400); ok('request: Other needs what it is');
  assert.equal((await ask({ date: '2030-03-12', type: 'nobill', details: 'x'.repeat(501) })).status, 400); ok('request: details at most 500 letters');
  assert.equal((await ask({ date: '2030-03-12', type: 'nobill', details: 'Auto had no bill.', amount: '12.345' })).status, 400); ok('request: amount with at most 2 decimals');
  const noAmt = await ask({ date: '2030-03-12', type: 'nobill', details: 'Auto had no bill.' });
  assert.equal(noAmt.status, 400); assert.match(noAmt.error, /Write the amount/); ok('request: the amount is needed');
  assert.equal((await ask({ date: '2030-03-14', type: 'nobill', details: 'Auto had no bill.' })).status, 400); ok('request: not for a future day');
  const q1 = await ask({ date: '2030-03-12', type: 'nobill', details: 'Shared auto to the family, the driver gives no bill.', amount: '60' });
  assert.equal(q1.status, 200); assert.equal(q1.request.label, 'Travelled without a bill'); assert.equal(q1.request.amount, 60); assert.equal(q1.request.status, 'open'); ok('request sent: travelled without a bill, ₹60');
  const q2 = await ask({ date: '2030-03-12', type: 'other', other: '  Parking   fee ', details: 'Paid parking at the hospital.', amount: '20' });
  assert.equal(q2.request.label, 'Parking fee'); assert.equal(q2.request.amount, 20); ok('request sent: Other, with what it is');
  const twiceReq = await ask({ date: '2030-03-12', type: 'nobill', details: 'Same again.', amount: '60' });
  assert.equal(twiceReq.status, 200); assert.notEqual(twiceReq.request.id, q1.request.id); ok('the same request again for a day: sent too (admin decides)');
  const shot = await bill(['Bus ticket', 'Fare Rs 10']);
  const noPhoto = await ask({ date: '2030-03-12', type: 'date', amount: '10' });
  assert.equal(noPhoto.status, 400); assert.match(noPhoto.error, /Add a photo of the bill/); ok('request about a bill: needs its photo');
  for (const type of ['date', 'unread', 'limit']) {
    const q = await ask({ date: '2030-03-12', type, amount: '10', file: type === 'date' ? shot : await bill(['Bus ticket', `Fare Rs 10 ${type}`]) });
    assert.equal(q.status, 200); assert.equal(q.request.hasPhoto, true);
  }
  assert.equal(q1.request.hasPhoto, false); ok('request: the photo is kept with it (none needed without a bill)');
  ok('request: details are optional');
  const sameShot = await ask({ date: '2030-03-12', type: 'amount', amount: '10', file: shot });
  assert.equal(sameShot.status, 409); assert.match(sameShot.error, /already sent with a request/); ok('request: a photo already sent with a request is refused');
  const billShot = await ask({ date: '2030-03-12', type: 'amount', amount: '160', file: toFile });
  assert.equal(billShot.status, 409); assert.match(billShot.error, /already sent as a bill/); ok('request: a photo already sent as a bill is refused');
  assert.equal((await ask({ date: '2030-03-12', type: 'amount', details: 'One more please', amount: '10', file: await bill(['Bus ticket', 'Fare Rs 10 more']) })).status, 200); ok('no cap on requests a day (admin decides each)');
  assert.equal((await call('/api/app/nurse/travel', { token })).requests.filter((x) => x.date === '2030-03-12').length, 7); ok('she sees her requests');
  w = await call('/api/admin/travel?week=2030-03-11', { cookie });
  const seen = w.requests.find((x) => x.id === q1.request.id);
  assert.equal(seen.nurseId, p.id); assert.match(seen.details, /driver gives no bill/); assert.ok(w.openRequests >= 5); ok('admin: sees the open requests with the nurse');
  const decide = (body) => call('/api/admin/travel/request', { method: 'POST', cookie, body });
  assert.equal((await call('/api/admin/travel/request', { method: 'POST', body: { id: q1.request.id, decision: 'accept' } })).status, 401); ok('admin: answering needs the admin sign-in');
  assert.equal((await decide({ id: q2.request.id, decision: 'decline' })).status, 400); ok('decline: needs a reply');
  assert.equal((await decide({ id: q1.request.id, decision: 'accept', reply: 'Added to your week.', amount: '55.5' })).ok, true); ok('admin accepts with a reply and ₹55.50 to pay');
  assert.equal((await decide({ id: q1.request.id, decision: 'decline', reply: 'No.' })).status, 409); ok('answered twice: refused');
  assert.equal((await decide({ id: q2.request.id, decision: 'decline', reply: 'Parking is not paid.' })).ok, true); ok('admin declines with a reply');
  const news = await told();
  assert.ok(news.some((x) => x.title === 'Travel request accepted' && x.body === 'Your request for Tue, 12 Mar 2030 (Travelled without a bill) is accepted, ₹55.50 added to your travel allowance: Added to your week.')); ok('she is told it is accepted');
  assert.ok(news.some((x) => x.title === 'Travel request declined' && /\(Parking fee\) is declined: Parking is not paid\./.test(x.body))); ok('she is told it is declined, with the reason');
  const mineNow = (await call('/api/app/nurse/travel', { token })).requests.find((x) => x.id === q1.request.id);
  assert.equal(mineNow.status, 'accepted'); assert.equal(mineNow.reply, 'Added to your week.'); assert.equal(mineNow.amount, 55.5); ok('she sees the answer and the amount');
  // The accepted amount counts in her week and is paid with it.
  w = await call('/api/admin/travel?week=2030-03-11', { cookie });
  const her = w.nurses.find((x) => x.nurseId === p.id);
  assert.equal(her.fromRequests, 55.5); assert.ok(her.approved >= 55.5); ok('admin: the accepted ₹55.50 is in her week to pay');
  const paidReq = await call('/api/admin/travel/paid', { method: 'POST', cookie, body: { nurseId: p.id, week: '2030-03-11' } });
  assert.equal(paidReq.total, her.approved); assert.equal(paidReq.requests, 1); ok('mark paid: the request is paid with the week');
  assert.equal((await call('/api/app/nurse/travel', { token })).requests.find((x) => x.id === q1.request.id).status, 'paid'); ok('she sees the request paid');
  assert.ok((await told()).some((x) => x.title === 'Travel allowance paid' && / for 1 request of the week/.test(x.body))); ok('she is told it is paid');

  console.log(`\n${passed} passed`);
} finally {
  server.kill();
  fake.close();
  await cleanup();
  await db().query('UPDATE professionals SET phone = ? WHERE id = ?', [oldPhone, p.id]);
  await db().end();
}
