// Errors from the live nurse app (utils/errorlog.js in the app): crashes, errors nothing caught, screens that failed to
// draw. Shown to the care team on /admin (App errors). Kept 30 days; at most DAY_MAX a day, so a flood cannot fill the
// database.
import { db, fail } from './lib.mjs';

const DAY_MAX = 5000, KINDS = ['crash', 'error', 'screen'];
const cut = (v, n) => String(v ?? '').slice(0, n);

// body: { errors: [{ kind, message, stack, screen, at, version, device }] }, at most 10 a time. nurseId: null when the
// app was not signed in.
export async function saveAppErrors(nurseId, body) {
  const list = Array.isArray(body?.errors) ? body.errors.slice(0, 10) : [];
  if (!list.length) throw fail(400, 'errors is required.');
  const [[c]] = await db().query('SELECT COUNT(*) AS n FROM nurse_app_errors WHERE at > NOW() - INTERVAL 1 DAY');
  if (c.n >= DAY_MAX) return { ok: true }; // the first ones of the day are enough to see what is wrong
  const rows = list.map((e) => [nurseId, KINDS.includes(e?.kind) ? e.kind : 'error', cut(e?.message, 500) || 'Unknown error',
    cut(e?.stack, 3000) || null, cut(e?.screen, 120) || null, cut(e?.at, 30) || null, cut(e?.version, 30) || null, cut(e?.device, 80) || null]);
  await db().query('INSERT INTO nurse_app_errors (nurse_id, kind, message, stack, screen, phone_at, app_version, device) VALUES ?', [rows]);
  await db().query('DELETE FROM nurse_app_errors WHERE at < NOW() - INTERVAL 30 DAY');
  return { ok: true };
}

// The latest 300, newest first, with the nurse's name.
export async function listAppErrors() {
  const [rows] = await db().query(`SELECT e.*, p.name FROM nurse_app_errors e LEFT JOIN professionals p ON p.id = e.nurse_id
    ORDER BY e.id DESC LIMIT 300`);
  return {
    errors: rows.map((r) => ({ id: r.id, at: r.at, phoneAt: r.phone_at, nurseId: r.nurse_id, name: r.name ?? null, kind: r.kind,
      message: r.message, stack: r.stack ?? '', screen: r.screen ?? '', version: r.app_version ?? '', device: r.device ?? '' })),
  };
}
