// Profile changes need the care team's approval before they count:
//   1. In the app she edits her details and taps "Send for approval". Nothing on her profile changes yet: this server
//      keeps the change (her details before and after, and any new photo or documents) as a pending request.
//   2. The care team compares Previous and New on the dashboard (/admin, Profile edits) and approves or rejects it.
//   3. Approved: her app saves the change to her profile on the sign-in server (only her own sign-in can do that) the
//      next time it is open, then reports it here (applied). Rejected: nothing changes; she sees the note.
// status: pending | approved | applied | rejected | replaced (she sent newer changes before an answer).
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cradlewellDir, db, fail, stamp } from './lib.mjs';
import { tellNurse } from './visits.mjs';

const NURSE_BACKEND = (process.env.NURSE_BACKEND_URL || 'https://prod.cradlewell.com').replace(/\/$/, '');
const DIR = process.env.NURSE_UPLOADS_DIR || fileURLToPath(new URL('./uploads/profile-changes', import.meta.url));

// The details she can change, with the dashboard's names for them. Mobile and Aadhaar cannot be changed in the app.
const FIELDS = { fullName: 'Full name', email: 'Email', gender: 'Gender', dob: 'Date of birth', qualification: 'Qualification',
  specialization: 'Specialization', experience: 'Experience (years)', address: 'Address' };
const MAX = { fullName: 80, email: 120, gender: 10, dob: 10, qualification: 80, specialization: 80, experience: 2, address: 300 };
const clean = (v, n) => String(v ?? '').trim().replace(/[ \t]+/g, ' ').slice(0, n);
// A photo or document path on the sign-in server ("/uploads/..." or a full link there), else '': the admin's browser opens
// these, so a link to any other site must never get in.
const onBackend = (p) => (/^\/(?!\/)/.test(p) || p.startsWith(`${NURSE_BACKEND}/`) ? p : '');
const prevPath = (v) => onBackend(clean(v, 300));
function fields(x) {
  const out = {};
  for (const k of Object.keys(FIELDS)) out[k] = clean(x?.[k], MAX[k]);
  return out;
}
// Previous values this server knows itself, from her Cradlewell record (name, email, qualification, experience), so
// the phone cannot hide a change from the care team. A field the record leaves empty keeps what the phone sent.
async function known(nurseId, f) {
  const [[p]] = await db().query('SELECT name, email, qualification, experience FROM professionals WHERE id = ?', [nurseId]);
  if (!p) return f;
  const pick = (rec, mine, same = rec === mine) => (rec === '' || same ? mine : rec);
  const email = clean(p.email, MAX.email);
  return { ...f, fullName: pick(clean(p.name, MAX.fullName), f.fullName), email: pick(email, f.email, email.toLowerCase() === f.email.toLowerCase()),
    qualification: pick(clean(p.qualification, MAX.qualification), f.qualification), experience: pick(p.experience ? String(p.experience) : '', f.experience) };
}
function checkFields(f) {
  if (!f.fullName) throw fail(400, 'Full name is required.');
  if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) throw fail(400, 'Enter a valid email.');
  if (f.gender && !['Male', 'Female', 'Other'].includes(f.gender)) throw fail(400, 'Choose a gender from the list.');
  if (f.dob && !/^\d{4}-\d{2}-\d{2}$/.test(f.dob)) throw fail(400, 'Date of birth must be a date.');
  if (f.experience && !/^\d{1,2}$/.test(f.experience)) throw fail(400, 'Experience must be a number of years.');
}

// Files she sends (base64): the photo (JPG, PNG or WebP, up to 5 MB) and documents (PDF, JPG, PNG, DOC, DOCX, up to
// 10 MB each, 10 at most). The content is checked, not only the name.
const KINDS = [
  ['jpg', 'image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['png', 'image/png', (b) => b.subarray(0, 4).toString('hex') === '89504e47'],
  ['webp', 'image/webp', (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP'],
  ['pdf', 'application/pdf', (b) => b.subarray(0, 5).toString() === '%PDF-'],
  ['docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', (b) => b.subarray(0, 4).toString('hex') === '504b0304'],
  ['doc', 'application/msword', (b) => b.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1'],
];
export function decode(file, allowed, maxMb, what) {
  // base64 from the app's JSON, or the bytes of a form upload (signin.mjs)
  const data = Buffer.isBuffer(file?.data) ? file.data : Buffer.from(String(file?.data ?? ''), 'base64');
  if (!data.length) throw fail(400, `The ${what} is empty.`);
  if (data.length > maxMb * 1024 * 1024) throw fail(413, `The ${what} must be under ${maxMb} MB.`);
  const kind = KINDS.find(([ext, , is]) => allowed.includes(ext) && is(data));
  if (!kind) throw fail(400, `The ${what} must be ${allowed.map((x) => x.toUpperCase()).join(', ')}.`);
  const name = clean(file?.name, 120).replace(/[^\w .()-]/g, '_') || `${what}.${kind[0]}`;
  return { data, ext: kind[0], type: kind[1], name };
}

const parse = (s, d) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
// Older rows too: only a "/..." path or a link on the sign-in server, anything else dropped. Her photo and documents
// kept by this server (signin.mjs, "/nurse-files/...") open from this server itself.
const backend = (p) => (!onBackend(String(p ?? '')) ? null : /^https?:\/\//.test(p) ? p : p.startsWith('/nurse-files/') ? p : NURSE_BACKEND + p);
function out(r, fileUrl) {
  const before = parse(r.before_json, {}), after = parse(r.after_json, {});
  const photo = parse(r.photo, null), documents = parse(r.documents, null);
  const changed = Object.keys(FIELDS).filter((k) => (before.fields?.[k] ?? '') !== (after.fields?.[k] ?? ''));
  return {
    id: r.id, status: r.status, note: r.note ?? null, createdAt: r.created_at, decidedAt: r.decided_at ?? null, appliedAt: r.applied_at ?? null,
    before: { fields: before.fields ?? {}, photo: before.photo ? backend(before.photo) : null,
      documents: (before.documents ?? []).map((p) => ({ name: String(p).split('/').pop(), path: p, url: backend(p) })) },
    // documents: what her profile has once saved (kept ones first, with path; new ones with url), or null if unchanged.
    after: { fields: after.fields ?? {},
      photo: photo && { name: photo.name, type: photo.type, url: fileUrl(r.id, photo.file) },
      documents: documents && [...(after.keep ?? []).map((p) => ({ name: String(p).split('/').pop(), path: p, url: backend(p), kept: true })),
        ...documents.map((d) => ({ name: d.name, type: d.type, file: d.file, url: fileUrl(r.id, d.file) }))] },
    changed: [...changed, ...(photo ? ['photo'] : []), ...(documents ? ['documents'] : [])],
  };
}
const appFile = (id, f) => `/api/app/nurse/profile-change/file?id=${id}&f=${encodeURIComponent(f)}`;
const adminFile = (id, f) => `/api/admin/profile-changes/file?id=${id}&f=${encodeURIComponent(f)}`;

async function latest(nurseId) {
  const [[r]] = await db().query("SELECT * FROM nurse_profile_changes WHERE nurse_id = ? AND status <> 'replaced' ORDER BY id DESC LIMIT 1", [nurseId]);
  return r;
}

// GET /api/app/nurse/profile-change: { state: none | pending | approved | applied | rejected, change }
export async function myChange(nurseId) {
  const r = await latest(nurseId);
  return r ? { state: r.status, change: out(r, appFile) } : { state: 'none', change: null };
}

// POST /api/app/nurse/profile-change { before: { fields, photo, documents }, after: { fields, keep? }, photo?, documents? }
// before is what her profile shows now (from the sign-in server), kept so the care team sees Previous and New.
// Documents: after.keep lists the ones on her profile she keeps (paths from before.documents) and documents the new
// files; together 1 to 10. Without keep she keeps all of hers (new files are only ever added, never swapped in).
// Deleting one is a change with keep only.
export async function sendChange(nurseId, body, now) {
  const after = fields(body?.after?.fields), before = await known(nurseId, fields(body?.before?.fields));
  checkFields(after);
  const prevPhoto = prevPath(body?.before?.photo) || null;
  const prevDocs = (Array.isArray(body?.before?.documents) ? body.before.documents : []).slice(0, 10).map(prevPath).filter(Boolean);
  const photo = body?.photo ? decode(body.photo, ['jpg', 'png', 'webp'], 5, 'photo') : null;
  const docsIn = Array.isArray(body?.documents) && body.documents.length ? body.documents : null;
  const keep = Array.isArray(body?.after?.keep) ? [...new Set(body.after.keep.map((p) => clean(p, 300)))].filter((p) => prevDocs.includes(p)) : prevDocs;
  const total = keep.length + (docsIn?.length ?? 0);
  const docsChanged = !!docsIn || keep.length !== prevDocs.length;
  if (docsChanged && (total < 1 || total > 10)) throw fail(400, total < 1 ? 'Keep at least one document.' : 'You can have up to 10 documents.');
  const docs = docsIn && docsIn.map((d) => decode(d, ['pdf', 'jpg', 'png', 'doc', 'docx'], 10, 'document'));
  if (!photo && !docsChanged && Object.keys(FIELDS).every((k) => before[k] === after[k])) throw fail(400, 'You have not changed anything.');

  if (after.email && after.email.toLowerCase() !== before.email.toLowerCase()) {
    const [[taken]] = await db().query("SELECT id FROM professionals WHERE LOWER(email) = ? AND id <> ? AND kind = 'nurse' AND active = 1 LIMIT 1", [after.email.toLowerCase(), nurseId]);
    if (taken) throw fail(409, 'This email is already used by another nurse. Please use your own email.');
  }
  const cur = await latest(nurseId);
  if (cur?.status === 'approved') throw fail(409, 'Your approved changes are still being saved. Open your profile again in a moment.');
  let files = null;
  if (photo || docs) {
    files = randomBytes(6).toString('hex'); // a new folder for each request
    await mkdir(join(DIR, files), { recursive: true });
  }
  const saved = async (f, base) => { const file = `${files}/${base}.${f.ext}`; await writeFile(join(DIR, file), f.data); return { file, name: f.name, type: f.type }; };
  const photoRow = photo ? await saved(photo, 'photo') : null;
  const docRows = docs ? await Promise.all(docs.map((d, i) => saved(d, `doc-${i + 1}`))) : null;
  // Newer changes replace a request still waiting, so the care team only ever answers her latest.
  if (cur?.status === 'pending') {
    const [u] = await db().query("UPDATE nurse_profile_changes SET status = 'replaced' WHERE id = ? AND status = 'pending'", [cur.id]);
    if (u.affectedRows !== 1) {
      if (files) await rm(join(DIR, files), { recursive: true, force: true }).catch(() => {});
      throw fail(409, 'Your earlier changes were just answered. Please reload.');
    }
    await dropFiles(cur);
  }
  await db().query(`INSERT INTO nurse_profile_changes (nurse_id, before_json, after_json, photo, documents, created_at) VALUES (?,?,?,?,?,?)`,
    [nurseId, JSON.stringify({ fields: before, photo: prevPhoto, documents: prevDocs }), JSON.stringify({ fields: after, ...(docsChanged ? { keep } : {}) }),
      photoRow && JSON.stringify(photoRow), docsChanged ? JSON.stringify(docRows ?? []) : null, stamp(now)]);
  return { ok: true, ...await myChange(nurseId) };
}
// POST /api/app/nurse/profile-change/documents (My Documents) { before: { fields, photo, documents }, add?, remove?,
// cancel?, restore? }: add new files, delete documents on her profile (remove: paths), take back a new file still waiting
// (cancel: its file) or a delete still waiting (restore: path). While a change waits for Cradlewell admin, this is added to
// it (her other edits stay as they are); otherwise it starts a new change. 1 to 10 documents in all. A waiting change that
// no longer changes anything is withdrawn.
export async function changeDocuments(nurseId, body, now) {
  const cur = await latest(nurseId);
  if (cur?.status === 'approved') throw fail(409, 'Your approved changes are still being saved. Open your profile again in a moment.');
  const pending = cur?.status === 'pending' ? cur : null;
  const list = (v, n) => (Array.isArray(v) ? v : []).slice(0, n).map((p) => clean(p, 300)).filter(Boolean);
  const before = pending ? parse(pending.before_json, {}) : { fields: fields(body?.before?.fields), photo: prevPath(body?.before?.photo) || null, documents: list(body?.before?.documents, 10).map(onBackend).filter(Boolean) };
  const after = pending ? parse(pending.after_json, {}) : { fields: before.fields };
  const had = before.documents ?? [];
  const rows = pending ? parse(pending.documents, null) : null;
  let keep = after.keep ?? (rows ? [] : had);
  const remove = list(body?.remove, 10), restore = list(body?.restore, 10), cancel = list(body?.cancel, 10);
  keep = had.filter((p) => (keep.includes(p) && !remove.includes(p)) || restore.includes(p));
  const stay = (rows ?? []).filter((x) => !cancel.includes(x.file)), gone = (rows ?? []).filter((x) => cancel.includes(x.file));
  const add = (Array.isArray(body?.add) ? body.add : []).slice(0, 11).map((d) => decode(d, ['pdf', 'jpg', 'png', 'doc', 'docx'], 10, 'document'));
  const total = keep.length + stay.length + add.length;
  if (total < 1) throw fail(400, 'Keep at least one document.');
  if (total > 10) throw fail(400, 'You can have up to 10 documents.');
  const folder = stay[0]?.file.split('/')[0] ?? randomBytes(6).toString('hex');
  if (add.length) await mkdir(join(DIR, folder), { recursive: true });
  const added = [];
  for (const d of add) {
    const file = `${folder}/doc-${randomBytes(4).toString('hex')}.${d.ext}`;
    await writeFile(join(DIR, file), d.data);
    added.push({ file, name: d.name, type: d.type });
  }
  const docs = [...stay, ...added];
  const docsChanged = docs.length > 0 || keep.length !== had.length;
  const otherChanges = pending && (pending.photo || Object.keys(FIELDS).some((k) => (before.fields?.[k] ?? '') !== (after.fields?.[k] ?? '')));
  const afterJson = JSON.stringify({ fields: after.fields, ...(docsChanged ? { keep } : {}) });
  if (pending) {
    if (!docsChanged && !otherChanges) { // nothing left to approve: withdrawn
      const [u] = await db().query("UPDATE nurse_profile_changes SET status = 'replaced' WHERE id = ? AND status = 'pending'", [pending.id]);
      if (u.affectedRows !== 1) throw fail(409, 'Your changes were just answered. Please reload and try again.');
      await dropFiles(pending);
    } else {
      const [u] = await db().query("UPDATE nurse_profile_changes SET after_json = ?, documents = ? WHERE id = ? AND status = 'pending'",
        [afterJson, docsChanged ? JSON.stringify(docs) : null, pending.id]);
      if (u.affectedRows !== 1) throw fail(409, 'Your changes were just answered. Please reload and try again.');
      // Only now: had it been answered meanwhile, the answered change still needs these files.
      for (const x of gone) await rm(join(DIR, x.file), { force: true }).catch(() => {});
    }
  } else {
    if (!docsChanged) throw fail(400, 'You have not changed anything.');
    await db().query('INSERT INTO nurse_profile_changes (nurse_id, before_json, after_json, photo, documents, created_at) VALUES (?,?,?,?,?,?)',
      [nurseId, JSON.stringify({ fields: before.fields, photo: before.photo, documents: had }), afterJson, null, JSON.stringify(docs), stamp(now)]);
  }
  return { ok: true, ...await myChange(nurseId) };
}

async function dropFiles(r) {
  const dirs = new Set([parse(r.photo, null), ...(parse(r.documents, null) ?? [])].filter(Boolean).map((f) => f.file.split('/')[0]));
  for (const d of dirs) if (/^[0-9a-f]{12}$/.test(d)) await rm(join(DIR, d), { recursive: true, force: true }).catch(() => {});
}

// Every profile change of nurses removed in the Cradlewell dashboard (removed-nurses.mjs), with its photo and documents.
// Answers the nurse ids.
export async function dropRemovedChanges() {
  const [rows] = await db().query('SELECT c.id, c.nurse_id, c.photo, c.documents FROM nurse_profile_changes c WHERE NOT EXISTS (SELECT 1 FROM professionals p WHERE p.id = c.nurse_id)');
  if (!rows.length) return [];
  await db().query('DELETE FROM nurse_profile_changes WHERE id IN (?)', [rows.map((r) => r.id)]);
  for (const r of rows) await dropFiles(r);
  return rows.map((r) => r.nurse_id);
}

// POST /api/app/nurse/profile-change/applied { id }: her app saved the approved change to her profile. Now the Cradlewell
// dashboard's record of her (name, email, qualification, experience, photo) gets it too. Not earlier: her sign-in here
// matches that email with the sign-in server's, so both must change together.
export async function changeApplied(nurseId, body, now) {
  const id = Number(body?.id);
  const [[r]] = await db().query("SELECT * FROM nurse_profile_changes WHERE id = ? AND nurse_id = ? AND status = 'approved'", [id, nurseId]);
  if (!r) throw fail(409, 'There is no approved change to save.');
  // Her Cradlewell record first: if that fails the change stays approved, and her app tries again next time.
  await toCradlewell(r);
  const [u] = await db().query("UPDATE nurse_profile_changes SET status = 'applied', applied_at = ? WHERE id = ? AND status = 'approved'", [stamp(now), id]);
  if (u.affectedRows === 1) await dropFiles(r); // saved on the sign-in server (and the photo copied to Cradlewell)
  return { ok: true, ...await myChange(nurseId) };
}

// The changed details onto her professionals row (only what she changed, so edits made in the Cradlewell dashboard
// to other details stay). A new photo is copied into the Cradlewell app's uploads (CRADLEWELL_DIR).
async function toCradlewell(r) {
  const c = out(r, adminFile), f = c.after.fields, set = {};
  if (c.changed.includes('fullName') && f.fullName) set.name = f.fullName;
  if (c.changed.includes('email') && f.email) set.email = f.email.toLowerCase();
  if (c.changed.includes('qualification') && f.qualification) set.qualification = f.qualification;
  if (c.changed.includes('experience') && /^\d{1,2}$/.test(f.experience)) set.experience = Number(f.experience);
  const photo = parse(r.photo, null), dir = cradlewellDir();
  if (photo && dir) {
    try {
      const rel = `assets/uploads/pro-${randomBytes(6).toString('hex')}.${photo.file.split('.').pop()}`;
      await mkdir(join(dir, 'assets/uploads'), { recursive: true });
      await writeFile(join(dir, rel), await readFile(join(DIR, photo.file)));
      set.photo = rel;
    } catch (e) { console.log(`Profile change ${r.id}: photo not copied to Cradlewell: ${e.message}`); }
  } else if (photo) console.log('Profile change: set CRADLEWELL_DIR (the main Cradlewell app folder) to copy photos.');
  if (!Object.keys(set).length) return;
  await db().query('UPDATE professionals SET ? WHERE id = ?', [set, r.nurse_id]);
  await db().query("UPDATE meta SET v = v + 1 WHERE k = 'version'"); // the Cradlewell dashboard and app reload
  console.log(`Profile change ${r.id}: ${Object.keys(set).join(', ')} updated for ${r.nurse_id} in Cradlewell.`);
}

// Her latest change once approved, with its files read, for saving it to her profile on this server (signin.mjs):
// { id, fields, photo: { data, type, name } | null, keep: paths of documents she kept | null (documents unchanged),
// add: [{ data, type, name }] }. null when there is no approved change.
export async function approvedChange(nurseId) {
  const r = await latest(nurseId);
  if (r?.status !== 'approved') return null;
  const after = parse(r.after_json, {}), photo = parse(r.photo, null), docs = parse(r.documents, null);
  const read = async (x) => ({ data: await readFile(join(DIR, x.file)), type: x.type, name: x.name, ext: x.file.split('.').pop() });
  return { id: r.id, fields: after.fields ?? {}, photo: photo && await read(photo), keep: docs ? (after.keep ?? []) : null, add: docs ? await Promise.all(docs.map(read)) : [] };
}

// A file of a change: her own (app) or any (care team). Only names stored with the change are served.
export async function changeFile(id, f, nurseId) {
  const [[r]] = await db().query('SELECT * FROM nurse_profile_changes WHERE id = ?' + (nurseId ? ' AND nurse_id = ?' : ''), nurseId ? [Number(id), nurseId] : [Number(id)]);
  const file = r && [parse(r.photo, null), ...(parse(r.documents, null) ?? [])].find((x) => x?.file === f);
  if (!file) throw fail(404, 'File not found.');
  try { return { data: await readFile(join(DIR, file.file)), type: file.type, name: file.name }; }
  catch { throw fail(404, 'File not found.'); }
}

// --- the care team's side (page /admin) ---------------------------------------------------------------------------------
export async function allChanges() {
  const [rows] = await db().query(`SELECT c.*, p.name, p.phone FROM nurse_profile_changes c LEFT JOIN professionals p ON p.id = c.nurse_id
    WHERE c.status <> 'replaced' ORDER BY c.status = 'pending' DESC, c.created_at DESC LIMIT 200`);
  return rows.map((r) => ({ ...out(r, adminFile), nurseId: r.nurse_id, nurseName: r.name ?? r.nurse_id, nursePhone: r.phone ?? '' }));
}

// { id, decision: 'approve' | 'reject', note }. The nurse gets a notification.
export async function decideChange(body, now) {
  const id = Number(body?.id), decision = body?.decision, note = clean(body?.note, 200) || null;
  if (!Number.isInteger(id) || !['approve', 'reject'].includes(decision)) throw fail(400, "id and decision ('approve' or 'reject') are required.");
  const status = decision === 'approve' ? 'approved' : 'rejected';
  const [u] = await db().query("UPDATE nurse_profile_changes SET status = ?, note = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
    [status, note, stamp(now), id]);
  if (u.affectedRows !== 1) throw fail(409, 'This request was already answered or replaced by newer changes.');
  const [[r]] = await db().query('SELECT * FROM nurse_profile_changes WHERE id = ?', [id]);
  if (status === 'rejected') await dropFiles(r); // never saved, so its files are not needed
  // Kept in her Notifications list (the app shows no "not approved" card) and sent to her phone.
  // A change of documents only says which ones and opens My Documents (kind 'documents'); others open her profile.
  const c = out(r, adminFile);
  const docsOnly = c.changed.length > 0 && c.changed.every((k) => k === 'documents');
  const reason = note ? `Reason: ${note}` : '';
  let note_;
  if (docsOnly) {
    const keep = new Set((c.after.documents ?? []).filter((d) => d.kept).map((d) => d.path));
    const added = (c.after.documents ?? []).filter((d) => !d.kept).map((d) => d.name);
    const removed = c.before.documents.filter((d) => !keep.has(d.path)).map((d) => d.name);
    const which = [added.length ? `add ${added.join(', ')}` : '', removed.length ? `delete ${removed.join(', ')}` : ''].filter(Boolean).join('; ');
    note_ = {
      kind: 'documents',
      title: status === 'approved' ? 'Document changes approved' : 'Document changes not approved',
      body: status === 'approved' ? 'Open the app to finish.' : reason || (which ? `Not changed: ${which}.` : 'Please send again.'),
    };
  } else {
    note_ = {
      kind: 'profile-edit',
      title: status === 'approved' ? 'Profile changes approved' : 'Profile changes not approved',
      body: status === 'approved' ? 'Open the app to finish.' : reason || 'Please edit and send again.',
    };
  }
  await tellNurse(r.nurse_id, { ...note_, id });
  return { ok: true, change: out(r, adminFile) };
}
