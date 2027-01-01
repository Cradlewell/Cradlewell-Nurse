// A nurse deleted in the Cradlewell dashboard (no longer in professionals): everything this server keeps about her goes
// too, so no profile, Aadhaar number, photo, document or request of hers stays behind. Her account and its files, her
// profile changes, leave and travel requests, travel bills, attendance, notifications, chats and last location.
// Families' bookings and visits (nurse_shifts, shift_checks, nurse_arrivals) are the Cradlewell app's and stay.
// Runs at start and once a minute (server.mjs).
import { db } from './lib.mjs';
import { dropRemovedAccounts } from './signin.mjs';
import { dropRemovedChanges } from './profile-edit.mjs';

const GONE = (t) => `${t}.nurse_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM professionals p WHERE p.id = ${t}.nurse_id)`;
// Rows that hang off another row: [table, its key, the table it belongs to]. Removed before that row.
const CHILDREN = [
  ['nurse_leave_links', 'request_id', 'nurse_leave_requests'],
  ['nurse_travel_request_photos', 'request_id', 'nurse_travel_requests'],
  ['chat_files', 'message_id', 'chat_messages'],
];
const TABLES = ['nurse_leave_requests', 'nurse_travel_requests', 'nurse_travel_bills', 'nurse_edit_requests', 'chat_messages',
  'nurse_signin_users', 'nurse_app_links', 'nurse_inbox', 'nurse_alerts', 'nurse_attendance', 'nurse_attendance_start',
  'nurse_app_errors', 'nurse_locations', 'nurse_delete_requests'];

// Answers the ids of the nurses whose data went (empty when there was none).
export async function removedNursesPass() {
  // An empty professionals table is a new or broken database, never "every nurse was deleted" (experts stay): skip.
  const [[any]] = await db().query('SELECT EXISTS(SELECT 1 FROM professionals) AS n');
  if (!any.n) return [];
  const ids = new Set([...await dropRemovedAccounts(), ...await dropRemovedChanges()]);
  const run = async (sql) => {
    try { return (await db().query(sql))[0]; } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; return null; }
  };
  for (const [child, key, parent] of CHILDREN) await run(`DELETE c FROM ${child} c JOIN ${parent} x ON x.id = c.${key} WHERE ${GONE('x')}`);
  for (const t of TABLES) {
    const rows = await run(`SELECT DISTINCT nurse_id FROM ${t} WHERE ${GONE(t)}`);
    if (!rows?.length) continue;
    for (const r of rows) ids.add(r.nurse_id);
    await run(`DELETE FROM ${t} WHERE ${GONE(t)}`);
  }
  if (ids.size) console.log(`Removed nurses: deleted the nurse app data of ${[...ids].join(', ')} (no longer Cradlewell nurses).`);
  return [...ids];
}
