// Profile changes the care team approved are saved to her profile on the sign-in server (EXPO_PUBLIC_URL) by her own
// app, since only her sign-in may change it. Runs when the app opens and comes back to the front (app/(tabs)/_layout.jsx)
// and when My Profile opens. Nothing happens unless the latest change is approved and not saved yet.
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import Toast from 'react-native-toast-message';
import { authHeader, AxiosServices } from './api';
import { changeDocuments, changeFileRequest, getProfileChange, profileChangeApplied } from './cradlewell';

export const PROFILE_FIELDS = ['fullName', 'email', 'gender', 'dob', 'qualification', 'specialization', 'experience', 'address'];

// A file for the upload form: a document she kept (on the sign-in server, file.path) or a photo or document she sent
// with the change (on the nurse server). Both need her sign-in. On the phone: copied to the phone; on the web: a File.
async function download(file, i) {
    const { url, headers } = file.path ? { url: file.url, headers: await authHeader() } : await changeFileRequest(file.url);
    const type = file.type || docType(file.name);
    if (Platform.OS === 'web') {
        const r = await fetch(url, { headers });
        if (!r.ok) throw new Error('Could not get the file you sent with your changes.');
        return new File([await r.blob()], file.name, { type });
    }
    const to = `${FileSystem.cacheDirectory}profile-change-${Date.now()}-${i}-${file.name.replace(/[^\w.-]/g, '_')}`;
    const r = await FileSystem.downloadAsync(url, to, { headers });
    if (r.status !== 200) throw new Error('Could not get the file you sent with your changes.');
    return { uri: r.uri, type, name: file.name };
}

async function run() {
    const { state, change } = await getProfileChange();
    if (state !== 'approved') return false;
    // What the change does not touch (Aadhaar, working hours, time slot, documents she kept) comes from her profile now.
    const cur = (await AxiosServices.request('/nurse/get-nurse', 'GET'))?.data?.profile ?? {};
    const form = new FormData();
    for (const k of PROFILE_FIELDS) form.append(k, change.after.fields[k] ?? '');
    form.append('aadhaarNumber', cur.aadhaarNumber ?? '');
    form.append('preferredWorkingHours', cur.preferredWorkingHours ?? '');
    form.append('time', cur.time ?? '');
    if (change.after.photo) form.append('image', await download(change.after.photo, 'photo'));
    // The documents her profile has once saved (kept and new), or, if the change left them alone, the ones she has now.
    const list = change.after.documents ?? (cur.document ?? []).map((p, i) => ({ path: p, url: `${process.env.EXPO_PUBLIC_URL}${p}`, name: p.split('/').pop() || `doc_${i}.pdf` }));
    const docs = await Promise.all(list.map((d, i) => download(d, i)));
    docs.forEach((d) => form.append('document', d));
    const res = await AxiosServices.request('/nurse/edit-nurse-profile', 'PUT', form);
    if (res?.status !== 200) throw new Error('Could not save your profile.');
    await profileChangeApplied(change.id);
    return true;
}

// true when an approved change was saved just now. One run at a time.
let running = null;
export function applyApprovedChange() {
    running ??= run().finally(() => { running = null; });
    return running;
}

// Documents: at most 10 on her profile (Create profile, Edit profile, My Documents), each PDF, JPG, PNG, DOC or DOCX
// under 10 MB. The nurse server checks the same.
export const MAX_DOCS = 10;
const DOC_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'];

// Opens the file picker and answers the files she chose that are allowed, at most `room` of them ([] if none).
export async function pickDocuments(room) {
    if (room <= 0) { Toast.show({ type: 'info', text1: `You can add up to ${MAX_DOCS} documents`, text2: 'Remove one to add another.' }); return []; }
    const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true, type: DOC_TYPES });
    if (result.canceled) return [];
    const files = [];
    for (const [i, file] of result.assets.entries()) {
        const size = file.size || (await FileSystem.getInfoAsync(file.uri)).size;
        if (!DOC_TYPES.includes(file.mimeType)) { Toast.show({ type: 'error', text1: 'Document must be PDF, PNG, JPG, DOC or DOCX' }); continue; }
        if (size > 10 * 1024 * 1024) { Toast.show({ type: 'error', text1: `${file.name || 'A document'} is over 10 MB` }); continue; }
        files.push({ uri: file.uri, type: file.mimeType, name: file.name || `doc_${Date.now()}_${i}.pdf`, size });
    }
    if (files.length > room) Toast.show({ type: 'info', text1: `Only ${room} more document${room > 1 ? 's' : ''} added`, text2: `You can have up to ${MAX_DOCS}.` });
    return files.slice(0, room);
}

// A file she picked, as a FormData part: on a phone React Native reads { uri, type, name }; a browser needs a real File.
// The name always ends in the file's real extension (a web pick has no name, only a data: address).
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf',
    'application/msword': 'doc', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx' };
export const fileName = (name, type, base = 'file') => {
    const ext = EXT[type];
    const clean = String(name ?? '').startsWith('data:') ? '' : String(name ?? '').split(/[\\/]/).pop();
    if (clean && (!ext || clean.toLowerCase().endsWith(`.${ext}`) || (ext === 'jpg' && /\.jpe?g$/i.test(clean)))) return clean;
    return `${base}_${Date.now()}.${ext ?? 'bin'}`;
};
export async function formFile(f) {
    if (Platform.OS !== 'web') return { uri: f.uri, type: f.type, name: fileName(f.name, f.type) };
    const blob = await (await fetch(f.uri)).blob();
    const type = f.type || blob.type;
    return new File([blob], fileName(f.name, type), { type });
}

// A file she picked, as base64 for the nurse server (on the web the picker gives a blob: or data: address).
export async function base64Of(doc) {
    if (Platform.OS === 'web') {
        const blob = await (await fetch(doc.uri)).blob();
        const data = await new Promise((done, failed) => { const r = new FileReader(); r.onload = () => done(String(r.result).split(',')[1] ?? ''); r.onerror = failed; r.readAsDataURL(blob); });
        return { name: doc.name, type: doc.type, data };
    }
    return { name: doc.name, type: doc.type, data: await FileSystem.readAsStringAsync(doc.uri, { encoding: FileSystem.EncodingType.Base64 }) };
}

const docType = (name) => (/\.png$/i.test(name) ? 'image/png' : /\.jpe?g$/i.test(name) ? 'image/jpeg' : /\.docx$/i.test(name)
    ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : /\.doc$/i.test(name) ? 'application/msword' : 'application/pdf');

// My Documents: adding, deleting or taking back a document goes to Cradlewell admin first; her profile changes only
// once admin approves (then the app saves it, applyApprovedChange). While a change waits, this joins it; otherwise the
// server starts one from what her profile shows now (before).
async function documentsRequest(body) {
    const { state } = await getProfileChange();
    if (state === 'approved') throw new Error('Your approved changes are still being saved. Please try again in a minute.');
    if (state !== 'pending') {
        const cur = (await AxiosServices.request('/nurse/get-nurse', 'GET'))?.data?.profile ?? {};
        body = { ...body, before: { fields: Object.fromEntries(PROFILE_FIELDS.map((k) => [k, String(cur[k] ?? '')])), photo: cur.image ?? null, documents: cur.document ?? [] } };
    }
    return changeDocuments(body);
}
// One document per request, so no request is too big for the server (after the first, each joins the waiting change).
export async function sendNewDocuments(files) {
    let sent;
    for (const f of files) sent = await documentsRequest({ add: [await base64Of(f)] });
    return sent;
}
export const sendDocumentDelete = (path) => documentsRequest({ remove: [path] });
// Takes back something still waiting: a new file ({ file }) or a delete ({ path }).
export const takeBackDocument = (d) => documentsRequest(d.file ? { cancel: [d.file] } : { restore: [d.path] });
