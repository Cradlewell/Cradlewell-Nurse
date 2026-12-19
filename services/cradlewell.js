// The Cradlewell server (EXPO_PUBLIC_CRADLEWELL_URL): this nurse's visits, check-in / check-out with the family's PIN,
// and phone notifications (new visits, reminders 30 minutes before a shift starts or ends).
// Sign-in stays on this app's own server (EXPO_PUBLIC_URL). Its sign-in ("token") is handed to POST /api/app/nurse/link,
// which answers a Cradlewell sign-in, kept here as "cw-token", when her mobile number and email match a Cradlewell nurse
// and her account is approved on this app's server. Until then she sees only AccessGate (see app/(tabs)/_layout.jsx).
import AsyncStorage from '@react-native-async-storage/async-storage';
import { expoPushToken } from '../utils/registernotification';
import { syncTracking } from './livelocation';
import { DOWN_MSG, OFFLINE_MSG } from '../utils/messages';

const BASE = (process.env.EXPO_PUBLIC_CRADLEWELL_URL ?? '').replace(/\/$/, '');
const KEY = 'cw-token';
const failure = (message, status = 0) => Object.assign(new Error(message), { status });

async function send(path, { method = 'GET', body, token, timeout = 15000 } = {}) {
    if (!BASE) throw failure('The Cradlewell server address is not set (EXPO_PUBLIC_CRADLEWELL_URL).');
    let r;
    // Gives up after 15 seconds (longer for uploads), so a server that cannot be reached shows a message instead of a spinner that never ends.
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeout);
    try {
        r = await fetch(`${BASE}/api${path}`, {
            method, signal: ctl.signal,
            headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
            ...(body && { body: JSON.stringify(body) }),
        });
    } catch {
        throw failure(OFFLINE_MSG);
    } finally {
        clearTimeout(timer);
    }
    const data = await r.json().catch(() => ({}));
    // An answer without our JSON (nginx's own error page while the server is down or restarting): she is told so plainly.
    if (!r.ok) throw failure(data.error || (r.status >= 500 ? DOWN_MSG : 'Something went wrong. Please try again.'), r.status);
    return data;
}

// The phone's Expo push token goes to Cradlewell, for notifications. Optional: visits work without it.
async function registerPhone(token) {
    try {
        await send('/app/nurse/device', { method: 'POST', token, body: { pushToken: await expoPushToken() } });
    } catch (e) {
        console.log('Cradlewell notifications not set up:', e.message);
    }
}

// The Cradlewell sign-in: the saved one, or a new one from this app's sign-in (fresh: the saved one has ended).
async function signIn(fresh = false) {
    if (!fresh) {
        const saved = await AsyncStorage.getItem(KEY);
        if (saved) return saved;
    }
    const own = await AsyncStorage.getItem('token');
    if (!own) throw failure('Please sign in again.', 401);
    const phone = await AsyncStorage.getItem('userPhoneNumber');
    const { nurse } = await send('/app/nurse/link', { method: 'POST', body: { token: own, phone } });
    await AsyncStorage.setItem(KEY, nurse.token);
    registerPhone(nurse.token);
    return nurse.token;
}

// A request with the Cradlewell sign-in. When that sign-in has ended (401), it is made again once.
async function withSignIn(path, init) {
    try {
        return await send(path, { ...init, token: await signIn() });
    } catch (e) {
        if (e.status !== 401) throw e;
        return send(path, { ...init, token: await signIn(true) });
    }
}

let phoneSaved = false;
// { nurse, now: { date, time }, done, visits: [{ bookingId, date, start, end, family, familyPhone, address, care,
//   coverFor, step: 'check-in' | 'check-out' | 'done', open, opensAt, checkedInAt, checkedOutAt }],
//   track: { live, start, visits }, chatUnread }. Starts or stops sharing her location to match track.
export async function getVisits() {
    const data = await withSignIn('/app/nurse/visits');
    if (data.track) syncTracking(data.track);
    if (!phoneSaved) { phoneSaved = true; registerPhone(await AsyncStorage.getItem(KEY)); } // once per app start
    return data;
}

// One month (YYYY-MM) for Schedule and Attendance: { now, month, visits: [{ bookingId, date, start, end, family, care,
//   area, coverFor, checkedInAt, checkedOutAt, checkedOutOn }], leaves: [{ from, to, kind, reason }] }
export const getMonth = (month) => withSignIn(`/app/nurse/month?month=${month}`);

// The PIN the family gives the nurse. Answers { ok: true } (shift started / ended) or { ok: false, error } (wrong PIN).
export const checkPin = ({ bookingId, date, step, pin }) => withSignIn('/app/nurse/check', { method: 'POST', body: { bookingId, date, step, pin } });

// Daily attendance for one month (YYYY-MM): { now, month, window: { opens, closes }, today: { date, state, markedAt },
//   days: [{ date, status: present | absent | leave | off | pending | future | none, markedAt }], counts: { present, absent, leave, off } }
// today.state: open | before | marked | closed | off | leave.
export const getAttendance = (month) => withSignIn(`/app/nurse/attendance?month=${month}`);
// Marks today present (only between window.opens and window.closes). Answers { ok, already, markedAt }.
export const markAttendance = () => withSignIn('/app/nurse/attendance', { method: 'POST', body: {} });

// Leave requests: { leaves: [{ id, from, to, type: personal | sick | emergency, reason, status: pending | approved | rejected | cancelled, note }] }
export const getLeaves = () => withSignIn('/app/nurse/leaves');
// Her weekly off days (0 Sunday .. 6 Saturday) from getLeaves, Sunday when not known.
export const offSet = (weeklyOff) => new Set(Array.isArray(weeklyOff) ? weeklyOff : [0]);
// Leave days from..to ('YYYY-MM-DD'), leaving out her weekly off days (they are never leave).
export function leaveDayCount(from, to, off) {
    let n = 0;
    for (let d = new Date(`${from}T00:00:00Z`), end = new Date(`${to}T00:00:00Z`); d <= end; d.setUTCDate(d.getUTCDate() + 1)) if (!off.has(d.getUTCDay())) n += 1;
    return n;
}
export const applyLeave = ({ from, to, type, reason }) => withSignIn('/app/nurse/leaves', { method: 'POST', body: { from, to, type, reason } });

// Profile changes wait for the care team: { state: none | pending | approved | applied | rejected,
//   change: { id, status, note, before, after: { fields, photo, documents }, changed } }. Her profile changes only once
// they approve (services/profilechange.js then saves it).
export const getProfileChange = () => withSignIn('/app/nurse/profile-change');
export const sendProfileChange = (body) => withSignIn('/app/nurse/profile-change', { method: 'POST', body, timeout: 180000 });
// My Documents: { add?: [files as base64], remove?: [paths], cancel?: [waiting files], restore?: [paths], before? }.
export const changeDocuments = (body) => withSignIn('/app/nurse/profile-change/documents', { method: 'POST', body, timeout: 180000 });
export const profileChangeApplied = (id) => withSignIn('/app/nurse/profile-change/applied', { method: 'POST', body: { id } });
// The address and sign-in header for a file she sent with a change (url as the server gives it: /api/app/...).
export const changeFileRequest = async (url) => ({ url: BASE + url, headers: { Authorization: `Bearer ${await signIn()}` } });

// Live tracking (services/livelocation.js): her phone's position while a visit is tracked. Answers { live, start, visits }:
// keep sending while live or start.
export const sendLocation = ({ lat, lng, accuracy }) => withSignIn('/app/nurse/location', { method: 'POST', body: { lat, lng, accuracy } });
// The road route from where she is to one visit's home, for the map: { distance (m), duration (s), polyline, home: { lat, lng } }.
// Her notifications from the Cradlewell nurse server (attendance reminder, attendance missed), for the Notifications list:
// { notifications: [{ id, kind, title, body, createdAt, read }], unread }.
export const getInbox = () => withSignIn('/app/nurse/inbox');
export const readInbox = (id) => withSignIn('/app/nurse/inbox/read', { method: 'POST', body: { id } });
export const getRoute = (bookingId, date, lat, lng) => withSignIn(`/app/nurse/route?booking=${encodeURIComponent(bookingId)}&date=${date}&lat=${lat}&lng=${lng}`);

// Chat with the families she visits. getChats: { chats: [{ customerId, family, unread, last: { text, from, atMs } | null }] }.
// getChat: { family, phone, messages: [{ id, from: 'family' | 'nurse', text, atMs, read }] } (marks the family's read).
export const getChats = () => withSignIn('/app/nurse/chats');
export const getChat = (customer) => withSignIn(`/app/nurse/chat?customer=${encodeURIComponent(customer)}`);
export const sendChat = (customer, text) => withSignIn('/app/nurse/chat', { method: 'POST', body: { customer, text } });
// file: { name, data (base64) }. Answers { message } with message.file: { name, type, size, url }.
export const sendChatFile = (customer, file) => withSignIn('/app/nurse/chat/file', { method: 'POST', body: { customer, file }, timeout: 120000 });
export const editChat = (id, text) => withSignIn('/app/nurse/chat/edit', { method: 'POST', body: { id, text } });
export const deleteChat = (id) => withSignIn('/app/nurse/chat/delete', { method: 'POST', body: { id } });
export const pinChat = (id, pinned) => withSignIn('/app/nurse/chat/pin', { method: 'POST', body: { id, pinned } });
// Travel allowance: up to 10 bill photos a day; Tesseract on the server reads the amount and the date on each.
// getTravel: { now, from (first day she can still upload for), bills: [{ id, date, status: draft | pending | approved | returned | paid,
//   amount (approved), readAmount, readDate, dateMatches, reading, note (why it was sent back) }] }, her last 8 weeks.
export const getTravel = () => withSignIn('/app/nurse/travel');
// file: { name, data (base64) }: a JPG, PNG or WebP photo; replace: the id of her bill it replaces. Answers { bill }.
export const uploadTravelBill = (date, file, replace) => withSignIn('/app/nurse/travel', { method: 'POST', body: { date, file, replace }, timeout: 120000 });
export const removeTravelBill = (id) => withSignIn('/app/nurse/travel/delete', { method: 'POST', body: { id } });
// She sends that day's uploaded bills to Cradlewell admin.
export const submitTravelDay = (date) => withSignIn('/app/nurse/travel/submit', { method: 'POST', body: { date } });
// A request to admin about a day's travel: { date, type, other (type 'other'), details, amount? }. Answers { request }.
export const sendTravelRequest = (body) => withSignIn('/app/nurse/travel/request', { method: 'POST', body });
// The address and sign-in header for one of her bill photos.
export const travelPhotoRequest = async (id) => ({ uri: `${BASE}/api/app/nurse/travel/photo?id=${id}`, headers: { Authorization: `Bearer ${await signIn()}` } });
// A chat file's signed link (from message.file.url) as a full address to open.
export const chatFileUrl = (url) => `${BASE}${url}`;

// On sign-out or a new sign-in: the next request links again.
export const forgetCradlewell = () => AsyncStorage.removeItem(KEY);

// On sign-out: this phone stops getting her notifications. Best effort (offline: her next sign-in on another phone, or
// another nurse signing in here, moves the token anyway).
export async function forgetPhone() {
    try {
        const token = await AsyncStorage.getItem(KEY);
        if (token) await send('/app/nurse/device/forget', { method: 'POST', token, body: { pushToken: await expoPushToken() } });
    } catch (e) {
        console.log('Phone not removed from notifications:', e.message);
    }
}

// When the app opens: signs in to Cradlewell again, so approval and the mobile number + email match are checked each time.
// Answers { ok: true } or { ok: false, kind, message }: kind 'pending' (waiting for approval), 'unmatched' (no Cradlewell
// nurse with her mobile number and email), 'signin' (this app's sign-in has ended) or 'offline'. Offline with an earlier
// approved sign-in still opens the app.
export async function checkAccess() {
    try {
        await signIn(true);
        return { ok: true };
    } catch (e) {
        if (e.status === 403 || e.status === 404) {
            await forgetCradlewell();
            return { ok: false, kind: e.status === 403 ? 'pending' : 'unmatched', message: e.message };
        }
        if (e.status === 401) {
            await forgetCradlewell(); // her sign-in has ended: the old Cradlewell token is not kept
            return { ok: false, kind: 'signin', message: e.message };
        }
        if (await AsyncStorage.getItem(KEY)) return { ok: true };
        return { ok: false, kind: 'offline', message: e.message };
    }
}
