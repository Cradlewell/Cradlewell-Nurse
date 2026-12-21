// Travel allowance. Every day a nurse uploads her bill photos (at most 10 a day), nothing else. Tesseract (OCR, on this server, no outside service) reads the amount on each bill;
// Cradlewell admin checks it on /admin (approve with the right amount, or send the photo back with a note), and marks
// each nurse's week paid. Weeks run Monday to Sunday.
// Bill status: draft (uploaded, she has not submitted the day yet; admin does not see it) | pending (submitted, waiting
// for admin: over the limit or not read) | approved (by admin, or at once on submit when read well) | returned (she
// uploads it again) | paid.
// OCR also reads the date printed on the bill, so she and admin see when it is not the day she chose.
// OCR state: waiting | done | failed (failed: admin types the amount).
// Checks: the same photo cannot be uploaded twice (any nurse); a different photo of a bill already uploaded (same amount,
// date and ticket numbers / times) is a copy: her day cannot be submitted and admin cannot approve it until it is removed
// (or the first bill is removed, sent back or replaced). Bills over the limits are flagged, not refused (admin decides).
// A bill is read while she waits: one dated another day than the day she chose, with no date found, a copy, or a
// payment app screenshot (PhonePe, Google Pay, Paytm, UPI) that is not for BMTC or Metro, is refused, not added.
// When the reader got it wrong, she sends admin a request ("Bill dated a different day" or "Bill could not be read").
// She is told when a bill is approved, sent back or paid, and reminded in the evening of bills she has not submitted.
// Requests: about a day's travel she can ask admin something (a bill dated another day, travel without a bill, a wrong
// amount, ... or anything else); admin accepts or declines it with a reply, on the Travel bills page, and she is told.
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';
import { db, addDays, dow, devicesOf, fail } from './lib.mjs';
import { decode } from './profile-edit.mjs';
import { push, tellNurse } from './visits.mjs';

export const DAY_MAX = 10; // bill photos a day
const UPLOAD_DAYS = 7; // she can upload for today and the 6 days before
const KEEP_DAYS = 56; // the app shows her last 8 weeks
// Money to the paisa, without floating-point leftovers (0.1 + 0.2): rounded to 2 decimals. DECIMAL columns arrive as text.
const paise = (n) => Math.round(Number(n) * 100) / 100;
const money = (v) => (v == null ? null : paise(v));
const MAX_AMOUNT = 20000; // rupees: a larger number on a bill is a phone number or a ticket number, not the fare
// Above these admin is warned (a long bus trip can cost more; admin decides). 0: no limit.
const LIMITS = { bill: Number(process.env.TRAVEL_BILL_LIMIT ?? 500), day: Number(process.env.TRAVEL_DAY_LIMIT ?? 1000) };
const REMIND_AT = process.env.TRAVEL_REMIND_AT ?? '20:00'; // the evening reminder of bills not submitted

const TRAVEL_SCHEMA = `CREATE TABLE IF NOT EXISTS nurse_travel_bills (
  id INT AUTO_INCREMENT PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL, date DATE NOT NULL,
  status VARCHAR(10) NOT NULL DEFAULT 'draft', amount DECIMAL(8,2) NULL, ocr_state VARCHAR(8) NOT NULL DEFAULT 'waiting',
  ocr_amount DECIMAL(8,2) NULL, ocr_date DATE NULL, ocr_text VARCHAR(2000) NULL, note VARCHAR(200) NULL, photo MEDIUMBLOB NULL,
  photo_hash CHAR(64) NULL, copy_of INT NULL, uploaded_at DATETIME NOT NULL, decided_at DATETIME NULL, paid_at DATETIME NULL,
  INDEX nurse_day (nurse_id, date), INDEX (status), INDEX (date), INDEX ocr_state (ocr_state), UNIQUE KEY photo_hash (photo_hash))`;
// The table, brought up to date when it was made by an earlier version (2 bills a day, one per trip, no bill date).
export async function travelSetup() {
  await db().query(TRAVEL_SCHEMA);
  await db().query(REQUEST_SCHEMA);
  await db().query(REQUEST_PHOTO_SCHEMA);
  const done = (...codes) => (e) => { if (!codes.includes(e.errno)) throw e; }; // 1060 column there, 1061 index there, 1091 nothing to drop
  await db().query('ALTER TABLE nurse_travel_bills ADD COLUMN ocr_date DATE NULL AFTER ocr_amount').catch(done(1060));
  // The time printed on the bill (seconds after midnight): two bills of hers less than 2 minutes apart are one trip.
  await db().query('ALTER TABLE nurse_travel_bills ADD COLUMN ocr_time INT NULL AFTER ocr_date').catch(done(1060));
  await db().query('ALTER TABLE nurse_travel_requests ADD COLUMN paid_at DATETIME NULL AFTER decided_at').catch(done(1060));
  // A request's photo, hashed like a bill's, so one photo is not paid twice (kept after the photo itself is let go).
  await db().query('ALTER TABLE nurse_travel_requests ADD COLUMN photo_hash CHAR(64) NULL, ADD INDEX photo_hash (photo_hash)').catch(done(1060));
  // Amounts in rupees and paise (₹41.04), not whole rupees.
  await db().query('ALTER TABLE nurse_travel_bills MODIFY amount DECIMAL(8,2) NULL, MODIFY ocr_amount DECIMAL(8,2) NULL');
  await db().query('ALTER TABLE nurse_travel_bills ADD INDEX nurse_day (nurse_id, date)').catch(done(1061));
  await db().query('ALTER TABLE nurse_travel_bills DROP INDEX one_bill').catch(done(1091));
  await db().query('ALTER TABLE nurse_travel_bills DROP COLUMN leg').catch(done(1091));
  // The same photo once only (photo_hash), and a bill that looks like one uploaded before (copy_of: that bill's id).
  await db().query('ALTER TABLE nurse_travel_bills ADD COLUMN photo_hash CHAR(64) NULL AFTER photo, ADD COLUMN copy_of INT NULL AFTER photo_hash').catch(done(1060));
  await db().query('ALTER TABLE nurse_travel_bills ADD UNIQUE KEY photo_hash (photo_hash)').catch(done(1061));
  // The reader looks for waiting bills every minute; old photos are let go (photo NULL), so the column allows NULL.
  await db().query('ALTER TABLE nurse_travel_bills ADD INDEX ocr_state (ocr_state)').catch(done(1061));
  const [[col]] = await db().query("SHOW COLUMNS FROM nurse_travel_bills LIKE 'photo'");
  if (col.Null === 'NO') await db().query('ALTER TABLE nurse_travel_bills MODIFY photo MEDIUMBLOB NULL');
  // Bills uploaded before photo_hash: hashed once; the later of two identical photos is marked a copy of the first.
  const [old] = await db().query('SELECT id FROM nurse_travel_bills WHERE photo_hash IS NULL AND photo IS NOT NULL ORDER BY id');
  for (const { id } of old) {
    const [[b]] = await db().query('SELECT photo FROM nurse_travel_bills WHERE id = ?', [id]);
    const hash = createHash('sha256').update(b.photo).digest('hex');
    await db().query('UPDATE nurse_travel_bills SET photo_hash = ? WHERE id = ?', [hash, id]).catch(async (e) => {
      if (e.errno !== 1062) throw e;
      await db().query('UPDATE nurse_travel_bills SET copy_of = (SELECT id FROM (SELECT id FROM nurse_travel_bills WHERE photo_hash = ?) x) WHERE id = ?', [hash, id]);
    });
  }
}

const REQUEST_SCHEMA = `CREATE TABLE IF NOT EXISTS nurse_travel_requests (
  id INT AUTO_INCREMENT PRIMARY KEY, nurse_id VARCHAR(20) NOT NULL, date DATE NOT NULL, type VARCHAR(10) NOT NULL, other VARCHAR(80) NULL,
  details VARCHAR(500) NOT NULL, amount DECIMAL(8,2) NULL, status VARCHAR(10) NOT NULL DEFAULT 'open', reply VARCHAR(200) NULL,
  created_at DATETIME NOT NULL, decided_at DATETIME NULL, paid_at DATETIME NULL, photo_hash CHAR(64) NULL,
  INDEX nurse_day (nurse_id, date), INDEX (status), INDEX photo_hash (photo_hash))`;
// The photo sent with a request (its own table, so the request lists do not carry photos). Let go like bill photos.
const REQUEST_PHOTO_SCHEMA = `CREATE TABLE IF NOT EXISTS nurse_travel_request_photos (
  request_id INT PRIMARY KEY, photo MEDIUMBLOB NOT NULL)`;
// has_photo for a request row read as r.
const HAS_PHOTO = 'EXISTS(SELECT 1 FROM nurse_travel_request_photos x WHERE x.request_id = r.id) AS has_photo';

// 'Fri, 13 Mar 2030'.
const dayText = (d) => { const x = new Date(`${d}T00:00:00Z`); return `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][x.getUTCDay()]}, ${x.getUTCDate()} ${MONTH_NAMES[x.getUTCMonth()]} ${x.getUTCFullYear()}`; };
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const rs = (n) => `₹${Number(n).toLocaleString('en-IN', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`;
// A notification to one nurse's phones (not her Notifications list); a failure is logged, never stops what admin did.
const tell = (nurseId, title, body) => tellNurse(nurseId, { kind: 'travel', title, body }, { inbox: false });

// Monday of the week of date d ('YYYY-MM-DD').
export const weekOf = (d) => addDays(d, -((dow(d) + 6) % 7));

// ---- reading the amount -----------------------------------------------------------------------------------------------
// Every number on the bill that could be the fare gets a score; the best one wins. Highest: written with ₹, Rs or INR;
// then on a total / fare / amount / paid line (or just under its label); then a fare whose ₹ the OCR read as a letter or
// digit ("J 90.0", "341.04 - Honda" is ₹41.04); then a price alone on its line. Never a count ("Adult 1", "1 x 25"), a
// distance or a time ("7.2 km", "15 mins"), a date, or an ID (longer than the largest fare). Exact, with paise: ₹41.04.
const KEYS = [[/grand\s*total|net\s*(amount|payable)|amount\s*(payable|paid)|total\s*(payable|amount|fare)|you\s*paid|paid\s*amount/i, 6],
  [/total/i, 5], [/fare|amount|amt\b|paid|payable|cash|price|charges?\b/i, 4]];
const MONEY = /(?:₹|\bRs\.?|\bINR)\s*:?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/gi;
const NUM = /(?<![\w.,])(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?(?!\w|\.\d)/g;
const NOT_MONEY_AFTER = /^\s*(km|kms|kilo|mins?\b|minutes|hrs?\b|hours|x\b|nos?\b|%|kg|stops?\b|ltrs?)/i;
const COUNT_BEFORE = /(adults?|child(ren)?|pax|qty|nos?\.?|passengers?|persons?|seats?|stops?|\bx|no\s*of\s*\w+)\s*[:.-]?\s*$/i;
const DATE_TIME = /\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]\.?m\.?)?/gi;
const rupees = (s) => { const n = Number(String(s).replace(/,/g, '')); return n > 0 && n <= MAX_AMOUNT ? paise(n) : null; };
// OCR reads 0 as the letter O next to digits: "2O.OO" is 20.00. It reads ₹ as %, ¥, ®, € or £, sometimes with a stray
// i, l or | after it ("Total: ¥i10.00", "1x%10.00" on a BMTC ticket): those right before a number are ₹.
const fixDigits = (l) => {
  for (let x = ''; x !== l;) { x = l; l = l.replace(/(?<=\d|\d[.,])[Oo]|[Oo](?=\d)/, '0'); }
  return l.replace(/(?<!\d\s?)[%¥®€£]\s?[il|]?(?=\d)/g, '₹'); // not "GST 18% 12.50"
};
// The numbers on a line that can be money: [{ n, dec (written with paise) }].
const moneyNums = (line) => [...line.matchAll(NUM)].filter((m) => !NOT_MONEY_AFTER.test(line.slice(m.index + m[0].length)) && !COUNT_BEFORE.test(line.slice(0, m.index)))
  .map((m) => ({ n: rupees(m[2] ? `${m[1]}.${m[2]}` : m[1]), dec: m[2] ? 1 : 0 })).filter((x) => x.n != null);
// { amount: score } for one OCR text.
function amountScores(text) {
  const lines = String(text ?? '').split(/\r?\n/).map(fixDigits).filter((l) => l.trim());
  const score = new Map();
  const add = (n, s) => { if (n != null) score.set(n, Math.max(score.get(n) ?? 0, s) + (score.has(n) ? 0.5 : 0)); };
  lines.forEach((raw, i) => {
    const line = raw.replace(DATE_TIME, ' ');
    const key = KEYS.find(([re]) => re.test(line))?.[1] ?? 0;
    for (const m of line.matchAll(MONEY)) add(rupees(m[2] ? `${m[1]}.${m[2]}` : m[1]), 7 + (m[2] ? 1 : 0) + key);
    if (key) {
      const nums = moneyNums(line);
      nums.forEach((x, k) => add(x.n, key + x.dec + (k === nums.length - 1 ? 1 : 0)));
      if (!nums.length && lines[i + 1]) moneyNums(lines[i + 1].replace(DATE_TIME, ' ')).forEach((x) => add(x.n, key - 1 + x.dec)); // "Total fare" / "45.00"
    }
    const misread = line.match(/^\W*[23%ZzJFf?¥R]\s?(\d{1,5})(?:\.(\d{1,2}))?\s*(?:$|[-–(•|/])/);
    if (misread) add(rupees(misread[2] ? `${misread[1]}.${misread[2]}` : misread[1]), 4 + (misread[2] ? 1 : 0));
    const alone = line.match(/^\W*[A-Za-z]{0,2}\W*(\d{1,5})\.(\d{1,2})\W*(?:\/-)?\s*$/);
    if (alone) add(rupees(`${alone[1]}.${alone[2]}`), 3);
  });
  return score;
}
const best = (score) => [...score].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;
export const billAmount = (text) => best(amountScores(text));

// The date printed on a bill's text, 'YYYY-MM-DD', or null. Indian bills write the day first: 17/12/2026, 17-12-26,
// 17.12.2026, 17 Dec 2026, Dec 17, 2026; also 2026-12-17. The first real date wins. Cab apps leave out the year ("5 Dec
// 9:00PM"): then near ('YYYY-MM-DD', the day she chose) gives it, the latest such date not after near.
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DATES = [
  [/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g, (m) => [m[1], m[2], m[3]]],
  [/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?!\d)/g, (m) => [m[3], m[2], m[1]]],
  [/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]*([a-z]{3})[a-z]*[\s,'-]*(\d{4}|\d{2})(?!\d)/gi, (m) => [m[3], m[2], m[1]]],
  [/\b([a-z]{3})[a-z]*[\s-]*(\d{1,2})(?:st|nd|rd|th)?[\s,'-]+(\d{4}|\d{2})(?!\d)/gi, (m) => [m[3], m[1], m[2]]],
];
const NO_YEAR = [
  [/\b(\d{1,2})(?:st|nd|rd|th)?[\s-]*([a-z]{3})[a-z]*\b/gi, (m) => [m[2], m[1]]],
  [/\b([a-z]{3})[a-z]*[\s-]*(\d{1,2})(?:st|nd|rd|th)?\b(?!\d)/gi, (m) => [m[1], m[2]]],
];
// Digits OCR mixes up on faded or small print: a year that cannot be right ("09/12/55" for 09/12/25) is tried with them.
const LOOKALIKE = { 0: '869', 1: '74', 2: '57', 3: '85', 4: '19', 5: '263', 6: '58', 7: '12', 8: '360', 9: '04' };
const isoOf = (y, mo, d) => { const day = new Date(Date.UTC(y, mo - 1, d)); return day.getUTCMonth() === mo - 1 && day.getUTCDate() === d ? day.toISOString().slice(0, 10) : null; };
export function billDate(text, near) {
  const t = String(text ?? '').split(/\r?\n/).map(fixDigits).join('\n');
  const hasNear = /^\d{4}-\d{2}-\d{2}$/.test(String(near));
  // A believable bill date: from 3 years before the day she chose to a week after it (any date without near).
  const believable = (iso) => !hasNear || (iso >= addDays(near, -3 * 366) && iso <= addDays(near, 7));
  const found = []; // [position in the text, date]
  const doubtful = []; // [position, year as written, month, day]: a real day and month, a year that cannot be right
  for (const [re, parts] of DATES) {
    for (const m of t.matchAll(re)) {
      const [ys, mos, ds] = parts(m);
      const mo = /^\d+$/.test(mos) ? Number(mos) : MONTHS.indexOf(mos.slice(0, 3).toLowerCase()) + 1, d = Number(ds);
      if (mo < 1) continue;
      const y = Number(ys.length === 2 ? `20${ys}` : ys), iso = y >= 2020 && y <= 2099 && isoOf(y, mo, d);
      if (iso && believable(iso)) found.push([m.index, iso]);
      else if (isoOf(2024, mo, d)) doubtful.push([m.index, ys, mo, d]); // 2024: a leap year, so 29 Feb counts
    }
  }
  if (found.length) return found.sort((a, b) => a[0] - b[0])[0][1];
  if (!hasNear) return null;
  // The year read wrong: change one digit (then two) for a lookalike; the believable date closest to the day she chose.
  for (const [, ys, mo, d] of doubtful.sort((a, b) => a[0] - b[0])) {
    let tries = [ys];
    for (let changes = 1; changes <= 2; changes += 1) {
      tries = tries.flatMap((x) => [...x].flatMap((c, i) => [...(LOOKALIKE[c] ?? '')].map((l) => x.slice(0, i) + l + x.slice(i + 1))));
      const ok = [...new Set(tries)].map((x) => isoOf(Number(x.length === 2 ? `20${x}` : x), mo, d)).filter((iso) => iso && believable(iso));
      if (ok.length) return ok.sort((a, b) => Math.abs(Date.parse(a) - Date.parse(near)) - Math.abs(Date.parse(b) - Date.parse(near)))[0];
    }
  }
  for (const [re, parts] of NO_YEAR) {
    for (const m of t.matchAll(re)) {
      const [mon, d] = parts(m), mo = MONTHS.indexOf(mon.slice(0, 3).toLowerCase()) + 1;
      if (!mo) continue;
      for (const y of [Number(near.slice(0, 4)), Number(near.slice(0, 4)) - 1]) {
        const iso = isoOf(y, mo, Number(d));
        if (iso && iso <= near) { found.push([m.index, iso]); break; }
      }
    }
  }
  return found.sort((a, b) => a[0] - b[0])[0]?.[1] ?? null;
}

// ---- payment app screenshots ----------------------------------------------------------------------------------------
// A UPI payment screenshot (PhonePe, Google Pay, Paytm, BHIM, or a bank's "payment completed") is a travel bill only when
// it is a payment to BMTC or Metro (Namma Metro, BMRCL). Cab and auto apps (Uber, Rapido, Ola, Namma Yatri) can mention UPI
// as how the ride was paid: those are not payment screenshots. Spelling is loose: OCR reads "B.M.T.C", "M3tro".
const PAY_APP = /phone\s*pe|google\s*pay|\bg\s*pay\b|paytm|\bbhim\b|cred\s*pay|amazon\s*pay/i;
const PAY_WORDS = /\bupi\b|transaction\s*id|upi\s*ref|paid\s*to\b|payment\s*(of|completed|successful)|money\s*sent|receiver'?s?\s*bank|transferred\s*to|debited\s*from|sent\s*to\b/i;
const RIDE_APP = /\buber\b|rapido|\bola\b|namma\s*yatri|ride\s*(id|details|fare)|\btrip\b|driver/i;
const TRANSIT = /b\.?\s?m[a-z]?\.?\s?t\.?\s?c|m[e3]tr[o0]|bmrc|namma\s*m/i; // "BMmTC": a stray letter read inside
// A printed bus or metro ticket says how it was paid ("Total: ₹10.00 (UPI)") but is a ticket, not a screenshot: ticket
// number, depot, fare class, a bus number plate (KA 57 F 4686, often misread "KALB7F4686").
const TICKET = /\bt+\.?\s?no\b|ticket|depot|ordinary|express|vajra|conductor|\bwaybill|\bka\s?[0-9a-z]{2}\s?[a-z]{1,2}\s?\d{3,4}\b/i;
const isPaymentShot = (text) => PAY_APP.test(text) || (PAY_WORDS.test(text) && !RIDE_APP.test(text) && !TICKET.test(text));
// true: not a payment screenshot, or one for BMTC / Metro.
export const paymentOk = (text) => !isPaymentShot(text) || TRANSIT.test(text);

// ---- OCR -------------------------------------------------------------------------------------------------------------
// The English language file (about 5 MB) is downloaded once into nurse-server/ocr, then read from there.
let worker;
const OCR_DIR = fileURLToPath(new URL('./ocr', import.meta.url));
const getWorker = () => (worker ??= createWorker('eng', 1, { cachePath: OCR_DIR }).catch((e) => { worker = null; throw e; }));

// Reads one bill photo three ways and lets them vote: the amount with the highest total score, the date most passes read.
// All passes: grey, a dark-mode screenshot turned to dark text on white, a small image enlarged (Tesseract misses small
// text), contrast stretched. Then: sharpened as a page; black and white (faded thermal bus tickets), from the red channel
// so the pink BMTC marks and red seal printed over the text turn white; sharpened, read as scattered text (app
// screenshots). near: the day she chose, for dates without a year.
// { amount, date, text (of the pass that agrees best), passes: [{ name, amount, date, text }] }.
export async function readBill(photo, near) {
  const meta = await sharp(photo).metadata();
  const prepare = async (img) => {
    if ((await img.clone().stats()).channels[0].mean < 110) img = img.negate({ alpha: false });
    if ((meta.width ?? 0) < 1500) img = img.resize({ width: Math.min(2000, (meta.width ?? 1000) * 2) });
    return img.normalise();
  };
  const base = await prepare(sharp(photo).rotate().greyscale());
  const red = await prepare(sharp(photo).rotate().extractChannel('red'));
  const w = await getWorker();
  const passes = [];
  for (const [name, img, psm] of [['page', base.clone().sharpen(), '3'], ['black and white', red.threshold(150), '6'], ['scattered', base.clone().sharpen(), '11']]) {
    const png = await img.png().toBuffer();
    let text;
    try {
      await w.setParameters({ tessedit_pageseg_mode: psm });
      text = (await w.recognize(png)).data.text ?? '';
    } catch (e) { // the worker may have crashed: the next read starts a new one
      await w.terminate().catch(() => {});
      worker = null;
      throw e;
    }
    passes.push({ name, text, scores: amountScores(text), amount: billAmount(text), date: billDate(text, near) });
  }
  const total = new Map();
  for (const p of passes) for (const [n, s] of p.scores) total.set(n, (total.get(n) ?? 0) + s);
  const amount = best(total);
  const votes = new Map();
  for (const p of passes) if (p.date) votes.set(p.date, (votes.get(p.date) ?? 0) + 1);
  const date = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const shown = passes.find((p) => p.amount === amount && p.date === date) ?? passes.find((p) => p.amount === amount) ?? passes[0];
  return { amount, date, text: shown.text, passes: passes.map(({ scores, ...p }) => p) };
}

// Ticket numbers, bus numbers and times printed on a bill (not its date or amount). Two photos of one bill share most of
// them; the to and back ticket of a day (same fare, same date) do not.
const marks = (text) => new Set(String(text ?? '').replace(/\d{1,4}[/.-]\d{1,2}[/.-]\d{2,4}/g, ' ').replace(/\d+\.\d{1,2}(?!\d)/g, ' ')
  .match(/\d{1,2}:\d{2}|\d{4,}/g) ?? []);
// The id of another bill already read (any nurse, last 8 weeks, not sent back) this one looks like: same amount, same date
// (or no date read), and at least half of the smaller bill's ticket numbers and times (2 or more). A copy cannot be
// submitted or approved. Every other bill counts, older or newer (a new photo for a bill sent back can be a copy of a later
// one). Bills are read one at a time and an unread bill has no amount, so the one read second is the copy; a bill already
// marked a copy of this one is skipped, so two bills never mark each other.
async function copyOf(b, amount, date, text) {
  const mine = marks(text);
  if (amount == null || mine.size < 2) return null;
  const [rows] = await db().query(`SELECT id, ocr_text FROM nurse_travel_bills WHERE id <> ? AND (copy_of IS NULL OR copy_of <> ?) AND ocr_amount = ?
    AND (ocr_date = ? OR ocr_date IS NULL OR ? IS NULL) AND status <> 'returned' AND date >= ? ORDER BY id`, [b.id, b.id, amount, date, date, addDays(b.date, -KEEP_DAYS)]);
  for (const r of rows) {
    const theirs = marks(r.ocr_text), shared = [...mine].filter((x) => theirs.has(x)).length;
    if (shared >= 2 && shared * 2 >= Math.min(mine.size, theirs.size)) return r.id;
  }
  return null;
}

// The time printed on a bill, in seconds after midnight, or null: "09:38:46" on a bus ticket, "9:38 pm" on a payment screenshot.
// Only times with a colon (an amount like 10.00 is not a time), and only with seconds (a ticket's print time) or am/pm
// (a payment's time). A bare "9:31" is the phone's clock at the top of a screenshot, not when she paid: no time then.
export function billTime(text) {
  const all = [...String(text ?? '').matchAll(/(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?(?![\d:])\s*([ap]\.?\s?m\b)?/gi)];
  const m = all.find((x) => x[3]) ?? all.find((x) => x[4]);
  if (!m) return null;
  let h = Number(m[1]);
  const half = m[4]?.[0]?.toLowerCase();
  if (half === 'p' && h < 12) h += 12;
  if (half === 'a' && h === 12) h = 0;
  return h * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}
const TIME_GAP = 120; // two of her bills on one day are at least 2 minutes apart; closer is the same trip twice
const hhmm = (sec) => `${String(Math.floor(sec / 3600)).padStart(2, '0')}:${String(Math.floor(sec / 60) % 60).padStart(2, '0')}`;

// The first bill is removed, sent back or has a new photo: its copies are bills of their own again.
const freeCopies = (id) => db().query('UPDATE nurse_travel_bills SET copy_of = NULL WHERE copy_of = ?', [id]);

// One bill read at a time: the single Tesseract worker's settings (page mode) are shared by every read.
// An upload waits for at most OCR_QUEUE_MAX reads before it; past that she is asked to try again, so a burst cannot
// hold every later upload past the proxy's timeout. (Each nurse has at most 2 uploads in flight: server.mjs.)
const OCR_QUEUE_MAX = Number(process.env.NURSE_OCR_QUEUE_MAX ?? 10);
let lane = Promise.resolve(), queued = 0;
const readQueued = (photo, near) => {
  queued += 1;
  const p = lane.then(() => readBill(photo, near)).finally(() => { queued -= 1; });
  lane = p.catch(() => {});
  return p;
};

// Photos are kept 90 days after a bill is paid or sent back: then the photo goes (the bill and its amounts stay).
// At most once a day.
const PHOTO_DAYS = 90;
let cleanedOn = '';
async function dropOldPhotos() {
  const today = new Date().toISOString().slice(0, 10);
  if (cleanedOn === today) return;
  cleanedOn = today;
  await db().query(`UPDATE nurse_travel_bills SET photo = NULL WHERE photo IS NOT NULL AND status IN ('paid','returned')
    AND ocr_state <> 'waiting' AND date < CURDATE() - INTERVAL ${PHOTO_DAYS} DAY`);
  await db().query(`DELETE x FROM nurse_travel_request_photos x JOIN nurse_travel_requests r ON r.id = x.request_id
    WHERE r.status IN ('paid','declined','rejected') AND r.date < CURDATE() - INTERVAL ${PHOTO_DAYS} DAY`);
}

let reading = false;
// Reads every bill still waiting (also those left by a restart), one at a time. Called after each upload, at start and
// once a minute; also lets old photos go, once a day.
export async function ocrPass() {
  await dropOldPhotos().catch((e) => console.log('Old bill photos could not be removed:', e.message));
  if (reading || process.env.NURSE_OCR === '0') return;
  reading = true;
  try {
    for (;;) {
      const [[b]] = await db().query("SELECT id, date, photo FROM nurse_travel_bills WHERE ocr_state = 'waiting' ORDER BY id LIMIT 1");
      if (!b) break;
      let state = 'done', text = '', amount = null, date = null, time = null;
      try { const r = await readQueued(b.photo, b.date); ({ text, amount, date } = r); time = billTime(r.passes.map((p) => p.text).join('\n')); } catch (e) { state = 'failed'; console.log(`Bill ${b.id}: could not read it: ${e.message}`); }
      const copy = await copyOf(b, amount, date, text);
      // Only if the photo was not replaced meanwhile (a new upload sets it waiting again with a new photo).
      await db().query("UPDATE nurse_travel_bills SET ocr_state = ?, ocr_text = ?, ocr_amount = ?, ocr_date = ?, ocr_time = ?, copy_of = ? WHERE id = ? AND ocr_state = 'waiting'",
        [state, text.slice(0, 2000), amount, date, time, copy, b.id]);
    }
  } finally { reading = false; }
}

// ---- the nurse ---------------------------------------------------------------------------------------------------------
const billOut = (r) => ({ id: r.id, date: r.date, status: r.status,
  // The amount admin approved; before that what OCR read (null: not read yet, or not found).
  // readDate: the date printed on the bill (null: not read yet, or none found); dateMatches: it is the day she chose.
  amount: money(r.amount), readAmount: money(r.ocr_amount), readDate: r.ocr_date ?? null,
  dateMatches: r.ocr_date ? r.ocr_date === r.date : null, reading: r.ocr_state === 'waiting', note: r.note ?? null,
  // copyOf: looks like a bill uploaded before (its id); overLimit: above the limit for one bill.
  copyOf: r.copy_of ?? null, overLimit: LIMITS.bill > 0 && Number(r.amount ?? r.ocr_amount ?? 0) > LIMITS.bill,
  uploadedAt: r.uploaded_at });
const COLS = 'id, nurse_id, date, status, amount, ocr_state, ocr_amount, ocr_date, copy_of, note, uploaded_at, decided_at, paid_at';

// { now, from (first day she can still upload for), bills: [...] } for her last 8 weeks.
export async function myBills(nurseId, t) {
  const [rows] = await db().query(`SELECT ${COLS} FROM nurse_travel_bills WHERE nurse_id = ? AND date >= ? ORDER BY date DESC, id`,
    [nurseId, weekOf(addDays(t.date, -KEEP_DAYS))]);
  const [reqs] = await db().query(`SELECT r.*, ${HAS_PHOTO} FROM nurse_travel_requests r WHERE nurse_id = ? AND date >= ? ORDER BY id DESC`, [nurseId, weekOf(addDays(t.date, -KEEP_DAYS))]);
  return { now: t, from: addDays(t.date, -(UPLOAD_DAYS - 1)), limits: LIMITS, bills: rows.map(billOut), requests: reqs.map(requestOut) };
}

// POST { date, file: { name, data (base64) }, replace?: id }: a JPG, PNG or WebP photo under 8 MB. A new bill for that
// day (at most 10 a day), or with replace a new photo for one of her bills not submitted yet or sent back (a
// submitted, approved or paid bill cannot be replaced). The photo is a draft until she submits the day.
// Read before it is kept (a few seconds): refused when no date is found on it, the date is another day, or it is a copy
// of a bill already uploaded. Reading broken: refused, try again (NURSE_OCR=0, development only: added unread).
export async function uploadBill(nurseId, body, t) {
  const date = String(body?.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > t.date) throw fail(400, 'Choose a day up to today.');
  if (date < addDays(t.date, -(UPLOAD_DAYS - 1))) throw fail(400, `Bills can be uploaded for the last ${UPLOAD_DAYS} days only.`);
  const f = decode(body?.file, ['jpg', 'png', 'webp'], 8, 'photo');
  // Turned upright (phone cameras store the turn separately) and kept sharp: at most 2048 px, about 400 KB a bill.
  let photo;
  try {
    photo = await sharp(f.data).rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  } catch { throw fail(400, 'This photo could not be opened. Please take it again.'); }
  const hash = createHash('sha256').update(photo).digest('hex');
  const [[same]] = await db().query('SELECT id, nurse_id, date FROM nurse_travel_bills WHERE photo_hash = ?', [hash]);
  const copied = (s) => fail(409, s && s.nurse_id === nurseId ? `You already uploaded this photo, for ${dayText(s.date)}.` : 'This photo was already uploaded by another nurse.');
  if (same && same.id !== Number(body?.replace)) throw copied(same);
  // Two uploads of one photo at the same moment: the unique key refuses the second.
  const once = (e) => { if (e.errno === 1062) throw copied(null); throw e; };
  const replace = body?.replace != null ? Number(body.replace) || 0 : null;
  // Checked before reading (which takes seconds); checked again when it is written.
  if (replace != null) {
    const [[old]] = await db().query('SELECT status FROM nurse_travel_bills WHERE id = ? AND nurse_id = ? AND date = ?', [replace, nurseId, date]);
    if (!old) throw fail(404, 'Bill not found.');
    if (!['draft', 'returned'].includes(old.status)) throw fail(409, old.status === 'pending' ? 'This bill is submitted. It cannot be changed now.' : 'This bill is already approved.');
  } else {
    const [[c]] = await db().query('SELECT COUNT(*) AS n FROM nurse_travel_bills WHERE nurse_id = ? AND date = ?', [nurseId, date]);
    if (c.n >= DAY_MAX) throw fail(400, `At most ${DAY_MAX} bills a day.`);
  }
  let ocr = { state: 'waiting', text: null, amount: null, date: null, copy: null };
  let ocrAll = ''; // the text every reading pass found: a word one pass misses another may read
  if (process.env.NURSE_OCR !== '0') {
    if (queued >= OCR_QUEUE_MAX) throw fail(503, 'Many bills are being read just now. Please try again in a minute.');
    try {
      const r = await readQueued(photo, date);
      ocr = { state: 'done', text: r.text.slice(0, 2000), amount: r.amount, date: r.date, copy: null };
      ocrAll = r.passes.map((p) => p.text).join('\n');
    } catch (e) {
      console.log(`A bill for ${date} could not be read: ${e.message}`);
      throw fail(503, 'The bill could not be read just now. Please try again in a minute.');
    }
    // What was read, in the server log, so a refused bill can be looked into.
    console.log(`Bill for ${date}: read date ${ocr.date ?? 'none'}, amount ${ocr.amount ?? 'none'}, payment app ${paymentOk(ocrAll) ? 'ok' : 'not BMTC/Metro'}. Text: ${ocrAll.replace(/\s+/g, ' ').slice(0, 300)}`);
    if (!paymentOk(ocrAll)) throw fail(422, 'This payment screenshot is not for BMTC or Metro. Only BMTC bus and Metro payments can be uploaded as payment screenshots.');
    // The date and the amount must both be read; a bill without either is not added (any ticket, BMTC included).
    if (!ocr.date) throw fail(422, 'No date could be read on this bill. Take a clear photo where the date is visible, or upload a bill that shows its date.');
    if (ocr.amount == null) throw fail(422, 'No amount could be read on this bill. Take a clear photo where the fare is visible.');
  }
  if (ocr.date && ocr.date !== date) {
    throw fail(422, `This bill is dated ${dayText(ocr.date)}, not ${dayText(date)}.`);
  }
  if (ocr.state === 'done') {
    ocr.copy = await copyOf({ id: replace ?? 2147483647, date }, ocr.amount, ocr.date, ocr.text);
    if (ocr.copy) {
      const [[c]] = await db().query('SELECT nurse_id, date FROM nurse_travel_bills WHERE id = ?', [ocr.copy]);
      throw fail(409, c.nurse_id === nurseId ? `This is the same bill as one you uploaded for ${dayText(c.date)}. A bill is paid once.`
        : 'This bill was already uploaded by another nurse.');
    }
  }
  // Another of her bills dated the same day, less than 2 minutes from this one: refused.
  const at = ocr.date ? billTime(ocrAll || ocr.text) : null;
  if (at != null) {
    const [mine] = await db().query(`SELECT id, ocr_time, ocr_text FROM nurse_travel_bills WHERE nurse_id = ? AND ocr_date = ? AND id <> ? AND status <> 'returned'`,
      [nurseId, ocr.date, replace ?? 0]);
    const near = mine.map((r) => r.ocr_time ?? billTime(r.ocr_text)).find((x) => x != null && Math.abs(x - at) < TIME_GAP);
    if (near != null) throw fail(409, `You already have a bill at ${hhmm(near)} on ${dayText(ocr.date)}. Bills must be at least 2 minutes apart.`);
  }
  const read = [ocr.state, ocr.text, ocr.amount, ocr.date, at];
  let id;
  if (replace != null) {
    id = replace;
    const [r] = await db().query(`UPDATE nurse_travel_bills SET photo = ?, photo_hash = ?, copy_of = NULL, uploaded_at = NOW(), status = 'draft', amount = NULL, note = NULL,
      decided_at = NULL, ocr_state = ?, ocr_text = ?, ocr_amount = ?, ocr_date = ?, ocr_time = ? WHERE id = ? AND status IN ('draft','returned')`, [photo, hash, ...read, id]).catch(once);
    if (!r.affectedRows) throw fail(409, 'This bill is submitted or approved. It cannot be changed now.');
    await freeCopies(id);
  } else {
    // Added only while the day has fewer than 10 (one statement, so two uploads at once cannot make 11).
    const [r] = await db().query(`INSERT INTO nurse_travel_bills (nurse_id, date, photo, photo_hash, status, uploaded_at, ocr_state, ocr_text, ocr_amount, ocr_date, ocr_time)
      SELECT ?, ?, ?, ?, 'draft', NOW(), ?, ?, ?, ?, ? FROM DUAL
      WHERE (SELECT COUNT(*) FROM nurse_travel_bills WHERE nurse_id = ? AND date = ?) < ?`, [nurseId, date, photo, hash, ...read, nurseId, date, DAY_MAX]).catch(once);
    if (!r.affectedRows) throw fail(400, `At most ${DAY_MAX} bills a day.`);
    id = r.insertId;
  }
  if (ocr.state === 'waiting') ocrPass().catch((e) => console.log('Bill reading failed:', e.message)); // read later, not awaited
  const [[row]] = await db().query(`SELECT ${COLS} FROM nurse_travel_bills WHERE id = ?`, [id]);
  return { bill: billOut(row) };
}

// POST { id }: she removes one of her bills that she has not submitted yet, or that was sent back.
export async function removeBill(nurseId, body) {
  const id = Number(body?.id) || 0;
  const [r] = await db().query("DELETE FROM nurse_travel_bills WHERE id = ? AND nurse_id = ? AND status IN ('draft','returned')", [id, nurseId]);
  if (!r.affectedRows) throw fail(409, 'Only a bill not submitted yet, or sent back, can be removed.');
  await freeCopies(id);
  return { ok: true };
}

// POST { date }: she submits that day's draft bills. A bill read well (its date is the day, an amount found, not a copy,
// within the limit for one bill) is approved at once with the amount read: it never waits in admin's approvals. The others
// (over the limit, or not read: NURSE_OCR=0) wait for admin. { submitted: n, approved: n }.
export async function submitDay(nurseId, body, t) {
  const date = String(body?.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > t.date) throw fail(400, 'Choose a day up to today.');
  if (date < addDays(t.date, -(UPLOAD_DAYS - 1))) throw fail(400, `Bills can be submitted for the last ${UPLOAD_DAYS} days only.`);
  const [[copy]] = await db().query(`SELECT c.date FROM nurse_travel_bills b JOIN nurse_travel_bills c ON c.id = b.copy_of
    WHERE b.nurse_id = ? AND b.date = ? AND b.status = 'draft' ORDER BY b.id LIMIT 1`, [nurseId, date]);
  if (copy) throw fail(409, `A bill of this day is the same as one already uploaded${copy.date === date ? ' for this day' : ` for ${dayText(copy.date)}`}. Remove it, then submit.`);
  const [ok] = await db().query(`UPDATE nurse_travel_bills SET status = 'approved', amount = ocr_amount, note = NULL, uploaded_at = NOW(), decided_at = NOW()
    WHERE nurse_id = ? AND date = ? AND status = 'draft' AND ocr_state = 'done' AND ocr_amount IS NOT NULL AND ocr_date = date
    AND copy_of IS NULL AND (? <= 0 OR ocr_amount <= ?)`, [nurseId, date, LIMITS.bill, LIMITS.bill]);
  const [r] = await db().query("UPDATE nurse_travel_bills SET status = 'pending', uploaded_at = NOW() WHERE nurse_id = ? AND date = ? AND status = 'draft'", [nurseId, date]);
  if (!ok.affectedRows && !r.affectedRows) throw fail(409, 'Upload a bill photo for this day first.');
  return { submitted: ok.affectedRows + r.affectedRows, approved: ok.affectedRows };
}

// A bill photo: hers only (nurseId), or any for admin (no nurseId).
export async function billPhoto(id, nurseId) {
  const [[r]] = await db().query('SELECT id, nurse_id, date, photo FROM nurse_travel_bills WHERE id = ?', [Number(id) || 0]);
  if (!r || (nurseId && r.nurse_id !== nurseId)) throw fail(404, 'Photo not found.');
  if (!r.photo) throw fail(404, 'Photo no longer kept.'); // let go 90 days after the bill was paid or sent back
  return { data: r.photo, type: 'image/jpeg', name: `bill-${r.date}-${r.id}.jpg` };
}
// The photo sent with a request: hers only (nurseId), or any for admin (no nurseId).
export async function requestPhoto(id, nurseId) {
  const [[r]] = await db().query(`SELECT r.id, r.nurse_id, r.date, x.photo FROM nurse_travel_requests r
    LEFT JOIN nurse_travel_request_photos x ON x.request_id = r.id WHERE r.id = ?`, [Number(id) || 0]);
  if (!r || (nurseId && r.nurse_id !== nurseId) || !r.photo) throw fail(404, 'Photo not found.');
  return { data: r.photo, type: 'image/jpeg', name: `request-${r.date}-${r.id}.jpg` };
}

// ---- Cradlewell admin --------------------------------------------------------------------------------------------------
// One week (Monday 'YYYY-MM-DD', this week when not given): { week, today, waiting (bills waiting in all weeks),
//   nurses: [{ nurseId, name, phone, bills: [...with readText], approved, paid, waiting, returned }] }.
export async function adminWeek(week, t) {
  const mon = /^\d{4}-\d{2}-\d{2}$/.test(String(week ?? '')) ? weekOf(week) : weekOf(t.date);
  const [rows] = await db().query(`SELECT b.${COLS.split(', ').join(', b.')}, b.ocr_text, p.name, p.phone, c.date AS copy_date, c.nurse_id AS copy_nurse, cp.name AS copy_name
    FROM nurse_travel_bills b LEFT JOIN professionals p ON p.id = b.nurse_id
    LEFT JOIN nurse_travel_bills c ON c.id = b.copy_of LEFT JOIN professionals cp ON cp.id = c.nurse_id
    WHERE b.date BETWEEN ? AND ? AND b.status <> 'draft' ORDER BY p.name, b.date, b.id`, [mon, addDays(mon, 6)]);
  const [[w]] = await db().query("SELECT COUNT(*) AS n FROM nurse_travel_bills WHERE status = 'pending'");
  // Requests: every one still open (any week), and the answered ones of this week.
  const [reqs] = await db().query(`SELECT r.*, ${HAS_PHOTO}, p.name, p.phone FROM nurse_travel_requests r LEFT JOIN professionals p ON p.id = r.nurse_id
    WHERE r.status = 'open' OR r.date BETWEEN ? AND ? ORDER BY r.status = 'open' DESC, r.created_at DESC`, [mon, addDays(mon, 6)]);
  const nurses = new Map();
  const nurseOf = (r) => nurses.get(r.nurse_id) ?? { nurseId: r.nurse_id, name: r.name ?? r.nurse_id, phone: r.phone ?? '', bills: [], approved: 0, paid: 0, waiting: 0, returned: 0, fromRequests: 0 };
  for (const r of rows) {
    const n = nurseOf(r);
    n.bills.push({ ...billOut(r), readText: r.ocr_text ?? '', readFailed: r.ocr_state === 'failed',
      copy: r.copy_of ? { id: r.copy_of, date: r.copy_date, nurse: r.copy_nurse === r.nurse_id ? 'her' : (r.copy_name ?? r.copy_nurse) } : null });
    if (r.status === 'approved') n.approved = paise(n.approved + Number(r.amount));
    if (r.status === 'paid') n.paid = paise(n.paid + Number(r.amount));
    if (r.status === 'pending') n.waiting += 1;
    if (r.status === 'returned') n.returned += 1;
    nurses.set(r.nurse_id, n);
  }
  // An accepted request with an amount is money for her week: paid with the bills.
  for (const r of reqs) {
    if (!r.amount || !['accepted', 'paid'].includes(r.status) || r.date < mon || r.date > addDays(mon, 6)) continue;
    const n = nurseOf(r);
    if (r.status === 'accepted') n.approved = paise(n.approved + Number(r.amount)); else n.paid = paise(n.paid + Number(r.amount));
    n.fromRequests = paise(n.fromRequests + Number(r.amount));
    nurses.set(r.nurse_id, n);
  }
  // A request asking for the same amount as a bill of hers that day (sent, not sent back): maybe the same bill twice.
  const ids = reqs.filter((r) => r.amount && r.status !== 'declined').map((r) => r.id);
  const [twins] = ids.length ? await db().query(`SELECT q.id, b.id AS bill, b.status FROM nurse_travel_requests q JOIN nurse_travel_bills b ON b.nurse_id = q.nurse_id
    AND b.date = q.date AND COALESCE(b.amount, b.ocr_amount) = q.amount AND b.status IN ('pending','approved','paid') WHERE q.id IN (?)`, [ids]) : [[]];
  const twinOf = new Map(twins.map((x) => [x.id, { bill: x.bill, status: x.status }]));
  return { week: mon, today: t.date, waiting: Number(w.n), limits: LIMITS, nurses: [...nurses.values()],
    requests: reqs.map((r) => ({ ...requestOut(r), nurseId: r.nurse_id, name: r.name ?? r.nurse_id, phone: r.phone ?? '', sameAsBill: twinOf.get(r.id) ?? null })),
    openRequests: reqs.filter((r) => r.status === 'open').length };
}

// { id, uploadedAt, decision: 'approve', amount } or { id, uploadedAt, decision: 'return', note }. Only a waiting bill,
// and only the photo admin saw (uploadedAt as the page got it: a new photo since changes it); she is told the answer.
export async function decideBill(body) {
  const id = Number(body?.id) || 0, decision = body?.decision, at = String(body?.uploadedAt ?? '');
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(at)) throw fail(400, 'uploadedAt is missing. Reload the page.');
  // Nothing changed: why (a new photo, a copy, or already answered).
  const why = async () => {
    const [[c]] = await db().query("SELECT copy_of, uploaded_at FROM nurse_travel_bills WHERE id = ? AND status = 'pending'", [id]);
    if (c && c.uploaded_at !== at) return fail(409, 'This bill has a new photo. Reload and check it again.');
    return fail(409, c?.copy_of && decision === 'approve' ? 'This bill is a copy of one already uploaded, so it cannot be approved. Send it back.' : 'This bill was already answered or uploaded again. Reload the page.');
  };
  if (decision === 'approve') {
    const amount = Number(body?.amount);
    if (!/^\d{1,5}(\.\d{1,2})?$/.test(String(body?.amount ?? '').trim()) || amount <= 0 || amount > MAX_AMOUNT) throw fail(400, `Type the amount in rupees, with paise if any (for example 41.04), up to ${MAX_AMOUNT}.`);
    const [r] = await db().query("UPDATE nurse_travel_bills SET status = 'approved', amount = ?, note = NULL, decided_at = NOW() WHERE id = ? AND status = 'pending' AND copy_of IS NULL AND uploaded_at = ?", [amount, id, at]);
    if (!r.affectedRows) throw await why();
    const [[b]] = await db().query('SELECT nurse_id, date FROM nurse_travel_bills WHERE id = ?', [id]);
    await tell(b.nurse_id, 'Travel bill approved', `Your travel bill for ${dayText(b.date)} is approved: ${rs(amount)}.`);
    return { ok: true };
  }
  if (decision !== 'return') throw fail(400, 'decision must be approve or return.');
  const note = String(body?.note ?? '').trim().slice(0, 200);
  if (note.length < 3) throw fail(400, 'Write why the bill is sent back, for example: too blurry to read.');
  const [r] = await db().query("UPDATE nurse_travel_bills SET status = 'returned', amount = NULL, note = ?, decided_at = NOW() WHERE id = ? AND status = 'pending' AND uploaded_at = ?", [note, id, at]);
  if (!r.affectedRows) throw await why();
  await freeCopies(id);
  const [[b]] = await db().query('SELECT nurse_id, date FROM nurse_travel_bills WHERE id = ?', [id]);
  await tell(b.nurse_id, 'Travel bill sent back', `Your travel bill for ${dayText(b.date)}: ${note} Please upload it again.`);
  return { ok: true };
}

// { nurseId, week }: her approved bills and accepted requests with an amount of that week are paid. Bills still waiting or
// sent back stay as they are.
export async function markPaid(body) {
  const week = String(body?.week ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week) || weekOf(week) !== week) throw fail(400, 'week must be a Monday (YYYY-MM-DD).');
  const nurseId = String(body?.nurseId ?? '');
  // The rows this click pays, chosen and locked first (FOR UPDATE), so the total told to her is exactly what it paid, and a
  // second click at the same moment waits, then finds nothing left to pay (she is told once).
  const c = await db().getConnection();
  let bills, reqs;
  try {
    await c.beginTransaction();
    [bills] = await c.query("SELECT id, amount FROM nurse_travel_bills WHERE nurse_id = ? AND date BETWEEN ? AND ? AND status = 'approved' FOR UPDATE", [nurseId, week, addDays(week, 6)]);
    [reqs] = await c.query("SELECT id, amount FROM nurse_travel_requests WHERE nurse_id = ? AND date BETWEEN ? AND ? AND status = 'accepted' AND amount > 0 FOR UPDATE", [nurseId, week, addDays(week, 6)]);
    if (!bills.length && !reqs.length) throw fail(409, 'Nothing approved to pay for this nurse and week.');
    if (bills.length) await c.query("UPDATE nurse_travel_bills SET status = 'paid', paid_at = NOW() WHERE id IN (?)", [bills.map((x) => x.id)]);
    if (reqs.length) await c.query("UPDATE nurse_travel_requests SET status = 'paid', paid_at = NOW() WHERE id IN (?)", [reqs.map((x) => x.id)]);
    await c.commit();
  } catch (e) { await c.rollback().catch(() => {}); throw e; } finally { c.release(); }
  const total = paise([...bills, ...reqs].reduce((t, x) => t + Math.round(Number(x.amount) * 100), 0) / 100);
  const what = [bills.length && `${bills.length} travel bill${bills.length === 1 ? '' : 's'}`, reqs.length && `${reqs.length} request${reqs.length === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
  await tell(nurseId, 'Travel allowance paid', `${rs(total)} for ${what} of the week from ${dayText(week)} is paid.`);
  return { ok: true, paid: bills.length, requests: reqs.length, total };
}

// ---- the evening reminder ----------------------------------------------------------------------------------------------
// From REMIND_AT, once a day: a nurse with bills uploaded and not submitted (in the days she can still submit) is told.
// Recorded in nurse_alerts first, so it is sent once; when sending fails it is tried again next minute. [nurseId] told.
export async function travelReminderPass(t) {
  if (t.time < REMIND_AT) return [];
  const from = addDays(t.date, -(UPLOAD_DAYS - 1));
  const [rows] = await db().query(`SELECT b.nurse_id, COUNT(*) AS n, MIN(b.date) AS first FROM nurse_travel_bills b
    LEFT JOIN nurse_alerts x ON x.booking_id = 'travel' AND x.date = ? AND x.nurse_id = b.nurse_id AND x.kind = 'travel'
    WHERE b.status = 'draft' AND b.date BETWEEN ? AND ? AND x.nurse_id IS NULL GROUP BY b.nurse_id`, [t.date, from, t.date]);
  const told = [];
  for (const x of rows) {
    const [r] = await db().query("INSERT IGNORE INTO nurse_alerts (booking_id, date, nurse_id, kind, sent_at) VALUES ('travel', ?, ?, 'travel', NOW())", [t.date, x.nurse_id]);
    if (r.affectedRows !== 1) continue;
    const n = Number(x.n), last = x.first === from ? ` The bills for ${dayText(from)} can be submitted only until tonight.` : '';
    const devices = await devicesOf([x.nurse_id]);
    try {
      if (devices.length) await push(devices.map((d) => ({ to: d.token, sound: 'default', channelId: 'default', priority: 'high', data: { kind: 'travel' },
        title: 'Travel bills not submitted', body: `You have ${n} travel bill${n === 1 ? '' : 's'} uploaded but not submitted. Open Travel allowance and tap Submit.${last}` })));
      told.push(x.nurse_id);
    } catch (e) {
      await db().query("DELETE FROM nurse_alerts WHERE booking_id = 'travel' AND date = ? AND nurse_id = ? AND kind = 'travel'", [t.date, x.nurse_id]);
      throw e;
    }
  }
  return told;
}

// ---- requests ----------------------------------------------------------------------------------------------------------
// What a request can be about (the app shows the same list; 'other' asks her what it is).
const REQUEST_TYPES = { date: 'Bill dated a different day', nobill: 'Travelled without a bill', amount: 'Amount read is wrong',
  unread: 'Bill could not be read', limit: 'Allow more than the limit', other: 'Other' };
const requestOut = (r) => ({ id: r.id, date: r.date, type: r.type, label: r.type === 'other' ? r.other : REQUEST_TYPES[r.type] ?? r.type,
  other: r.other ?? null, details: r.details, amount: money(r.amount), status: r.status, reply: r.reply ?? null,
  createdAt: r.created_at, decidedAt: r.decided_at ?? null, paidAt: r.paid_at ?? null, hasPhoto: !!r.has_photo });
// A photo of the bill is needed, except when there is no bill (travelled without one) or the request is something else.
const PHOTO_OPTIONAL = ['nobill', 'other'];

// POST { date, type, other (when type is 'other': what it is), details?, amount, file: { name, data } (the bill photo) }: a request about her travel on that day
// (today or the 8 weeks before). { request }.
export async function sendRequest(nurseId, body, t) {
  const date = String(body?.date ?? ''), type = String(body?.type ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > t.date) throw fail(400, 'Choose a day up to today.');
  if (date < addDays(t.date, -KEEP_DAYS)) throw fail(400, 'Requests can be sent for the last 8 weeks only.');
  if (!REQUEST_TYPES[type]) throw fail(400, 'Choose what the request is about.');
  const other = type === 'other' ? String(body?.other ?? '').trim().replace(/\s+/g, ' ') : null;
  if (type === 'other' && (other.length < 3 || other.length > 80)) throw fail(400, 'Write what the request is about (3 to 80 letters).');
  const details = String(body?.details ?? '').trim();
  if (details.length > 500) throw fail(400, 'The details can be at most 500 letters.');
  const raw = body?.amount == null ? '' : String(body.amount).trim();
  if (!raw) throw fail(400, 'Write the amount you are asking for, in rupees.');
  if ((!/^\d{1,5}(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0 || Number(raw) > MAX_AMOUNT)) throw fail(400, `The amount: rupees, with paise if any (for example 41.04), up to ${MAX_AMOUNT}.`);
  let photo = null;
  if (body?.file) {
    const f = decode(body.file, ['jpg', 'png', 'webp'], 8, 'photo');
    try {
      photo = await sharp(f.data).rotate().resize({ width: 2048, height: 2048, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    } catch { throw fail(400, 'This photo could not be opened. Please take it again.'); }
  }
  if (!photo && !PHOTO_OPTIONAL.includes(type)) throw fail(400, 'Add a photo of the bill.');
  // A photo already sent as a bill, or with a request not declined, is not taken again (bills and requests are paid once).
  const hash = photo ? createHash('sha256').update(photo).digest('hex') : null;
  if (hash) {
    const [[bill]] = await db().query('SELECT date FROM nurse_travel_bills WHERE photo_hash = ? LIMIT 1', [hash]);
    const [[req]] = bill ? [[]] : await db().query("SELECT date FROM nurse_travel_requests WHERE photo_hash = ? AND status <> 'declined' LIMIT 1", [hash]);
    if (bill || req) throw fail(409, `This photo was already sent ${bill ? 'as a bill' : 'with a request'}. Please send a photo of a different bill.`);
  }
  // Any number of requests, also the same kind again for one day: admin decides each one (a request with the same amount
  // as a bill of hers that day is flagged on the admin page).
  const [r] = await db().query('INSERT INTO nurse_travel_requests (nurse_id, date, type, other, details, amount, photo_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, NOW())',
    [nurseId, date, type, other, details, raw ? Number(raw) : null, hash]);
  if (photo) {
    try { await db().query('INSERT INTO nurse_travel_request_photos (request_id, photo) VALUES (?, ?)', [r.insertId, photo]); } catch (e) {
      await db().query('DELETE FROM nurse_travel_requests WHERE id = ?', [r.insertId]); // no request without its photo
      throw e;
    }
  }
  const [[row]] = await db().query(`SELECT r.*, ${HAS_PHOTO} FROM nurse_travel_requests r WHERE id = ?`, [r.insertId]);
  return { request: requestOut(row) };
}

// Admin: { id, decision: 'accept' | 'decline', reply, amount } (a reply is needed to decline). Only an open request; she is
// told. Accept: amount is what is added to her week (blank or 0: nothing to pay); it is paid with the week's bills.
export async function decideRequest(body) {
  const id = Number(body?.id) || 0, decision = body?.decision;
  if (!['accept', 'decline'].includes(decision)) throw fail(400, 'decision must be accept or decline.');
  const reply = String(body?.reply ?? '').trim().slice(0, 200);
  if (decision === 'decline' && reply.length < 3) throw fail(400, 'Write why the request is declined.');
  const raw = body?.amount == null ? '' : String(body.amount).trim();
  if (decision === 'accept' && raw && raw !== '0' && (!/^\d{1,5}(\.\d{1,2})?$/.test(raw) || Number(raw) < 0 || Number(raw) > MAX_AMOUNT)) {
    throw fail(400, `The amount to pay: rupees, with paise if any (for example 41.04), up to ${MAX_AMOUNT}. Leave it empty for nothing to pay.`);
  }
  const pay = decision === 'accept' && Number(raw) > 0 ? Number(raw) : null;
  const [r] = await db().query("UPDATE nurse_travel_requests SET status = ?, reply = ?, amount = ?, decided_at = NOW() WHERE id = ? AND status = 'open'",
    [decision === 'accept' ? 'accepted' : 'declined', reply || null, decision === 'accept' ? pay : null, id]);
  if (!r.affectedRows) throw fail(409, 'This request was already answered. Reload the page.');
  const [[q]] = await db().query('SELECT * FROM nurse_travel_requests WHERE id = ?', [id]);
  const label = requestOut(q).label;
  await tell(q.nurse_id, decision === 'accept' ? 'Travel request accepted' : 'Travel request declined',
    `Your request for ${dayText(q.date)} (${label})${decision === 'accept' ? ' is accepted' : ' is declined'}${pay ? `, ${rs(pay)} added to your travel allowance` : ''}${reply ? `: ${reply}` : '.'}`);
  return { ok: true };
}
