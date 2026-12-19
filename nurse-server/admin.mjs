// The care team's page on this server: http://<server>/admin. Signed in on its own page /admin/login with the email
// NURSE_ADMIN_EMAIL and password NURSE_ADMIN_PASSWORD (both in .env.local). Signing in sets a session cookie for 12 hours.
// Shows today's attendance and visits and the nurse list, and the leave and profile edit requests to approve or reject.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { clientIp, fail } from './lib.mjs';

// Compares digests, so the time and the result never depend on the length or the bytes of a wrong guess.
const digest = (s) => createHash('sha256').update(s).digest();
const same = (a, b) => timingSafeEqual(digest(a), digest(b));
const SESSION_HOURS = 12;
const COOKIE = 'nurse_admin';

function settings() {
  const password = process.env.NURSE_ADMIN_PASSWORD ?? '';
  if (password.length < 8) throw fail(503, 'Set NURSE_ADMIN_PASSWORD (8 characters or more) in nurse-server/.env.local to use the admin page.');
  return { password, email: (process.env.NURSE_ADMIN_EMAIL ?? '').trim().toLowerCase() };
}
// Email and password, both checked every time.
export function rightLogin(email, password) {
  const want = settings();
  return Boolean(same(String(password ?? ''), want.password) & (!want.email || same(String(email ?? '').trim().toLowerCase(), want.email)));
}
// Session: expiry + signature. Changing the admin email or password ends every session.
const sign = (exp) => {
  const { email, password } = settings();
  return createHmac('sha256', process.env.NURSE_TOKEN_SECRET).update(`admin|${exp}|${email}|${password}`).digest('base64url');
};
export function sessionCookie() {
  const exp = Date.now() + SESSION_HOURS * 3600e3;
  return `${COOKIE}=${exp}.${sign(exp)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_HOURS * 3600}${secure()}`;
}
// On HTTPS (PUBLIC_URL https://…, the live server) the browser never sends the admin cookie over plain HTTP.
const secure = () => (/^https:/i.test(process.env.PUBLIC_URL ?? '') ? '; Secure' : '');
export const signOutCookie = `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
function sessionOk(req) {
  const v = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1) ?? '';
  const m = /^(\d+)\.([\w-]+)$/.exec(v);
  return Boolean(m && Number(m[1]) > Date.now() && same(m[2], sign(m[1])));
}
// Basic auth (email:password) is still accepted for scripts and tests; the browser never shows its pop-up.
// After 20 wrong Basic sign-ins in 15 minutes from one address, Basic is refused to that address for the rest of that
// time (the password cannot be guessed through it, and others cannot lock the care team out; the sign-in page has its own limit).
const basicMisses = new Map(); // address -> times of wrong tries
function basicOk(req) {
  const m = /^Basic (\S+)$/.exec(req.headers.authorization ?? '');
  if (!m) return false;
  const t = Date.now(), ip = clientIp(req);
  const misses = (basicMisses.get(ip) ?? []).filter((x) => x > t - 15 * 60e3);
  if (misses.length >= 20) return false;
  const pair = Buffer.from(m[1], 'base64').toString('utf8');
  const ok = pair.includes(':') && rightLogin(pair.slice(0, pair.indexOf(':')), pair.slice(pair.indexOf(':') + 1));
  if (!ok) basicMisses.set(ip, [...misses, t]);
  if (basicMisses.size > 5000) for (const [k, v] of basicMisses) if (!v.some((x) => x > t - 15 * 60e3)) basicMisses.delete(k);
  return ok;
}
export const signedIn = (req) => { settings(); return sessionOk(req) || basicOk(req); };

// One sign-in with the main Cradlewell admin dashboard, which shows this one inside its page. Its server, for an admin
// signed in there, makes a pass signed with NURSE_SSO_SECRET (the same in both .env.local files): "<expiry s>.<nonce>.<sig>",
// good for 60 seconds and once. GET /admin/sso?t=<pass> turns a right pass into this server's session cookie.
const usedPasses = new Map(); // pass -> expiry (s)
export function passOk(pass) {
  const secret = process.env.NURSE_SSO_SECRET ?? '';
  const m = /^(\d+)\.([\w-]+)\.([\w-]+)$/.exec(pass ?? '');
  const t = Math.floor(Date.now() / 1000);
  if (secret.length < 16 || !m || Number(m[1]) < t || Number(m[1]) > t + 60 || usedPasses.has(pass)) return false;
  if (!same(m[3], createHmac('sha256', secret).update(`nurse-admin.${m[1]}.${m[2]}`).digest('base64url'))) return false;
  for (const [k, exp] of usedPasses) if (exp < t) usedPasses.delete(k);
  usedPasses.set(pass, Number(m[1]));
  return true;
}
// Who may show the admin pages inside their own page: this server and the main admin (MAIN_ADMIN_ORIGIN).
export const frameAncestors = () => `'self' ${process.env.MAIN_ADMIN_ORIGIN || 'http://localhost:5173'}`;

// POSTs must also carry X-Admin: 1, which another website cannot add (no CORS for it), so a page elsewhere cannot use
// the admin's session to approve anything.
export function adminOnly(req, write = false) {
  if (!signedIn(req)) throw fail(401, 'Please sign in again.');
  if (write && req.headers['x-admin'] !== '1') throw fail(403, 'Not allowed.');
}

export const LOGIN_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Nurse admin portal · Sign in</title>
<link rel="icon" type="image/png" href="/favicon.png">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    font: 15px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #252332;
    background: linear-gradient(160deg, #E8ECF7 0%, #F4F5F8 55%); }
  main { width: 100%; max-width: 400px; background: #fff; border: 1px solid #E3E5ED; border-radius: 20px; padding: 32px 28px;
    box-shadow: 0 12px 32px rgba(61,87,176,.10); }
  .logo { display: flex; align-items: center; gap: 8px; margin-bottom: 26px; }
  .logo img { width: 28px; height: 28px; }
  .logo b { font-size: 19px; font-weight: 400; color: #6474EE; letter-spacing: -.02em; } .logo b strong { font-weight: 700; }
  .logo span { font-size: 12px; color: #6A6E78; font-weight: 500; }
  h1 { font-size: 22px; margin: 0 0 4px; } p.sub { margin: 0 0 24px; color: #6A6E78; }
  label { display: block; font-weight: 600; font-size: 14px; margin: 0 0 6px; }
  .field { position: relative; margin-bottom: 16px; }
  input { width: 100%; height: 48px; padding: 0 14px; font: inherit; color: inherit; border: 1px solid #8E93A0; border-radius: 12px; background: #fff; }
  input:focus { outline: none; border: 2px solid #5878DF; padding: 0 13px; }
  .show { position: absolute; right: 6px; bottom: 6px; height: 36px; padding: 0 10px; border: 0; background: none; color: #3D57B0; font: inherit; font-weight: 600; cursor: pointer; border-radius: 8px; }
  .show:hover { background: #E8ECF7; }
  button.go { width: 100%; height: 50px; margin-top: 8px; border: 0; border-radius: 999px; background: #5878DF; color: #fff; font: inherit; font-weight: 700; cursor: pointer; }
  button.go:hover { background: #3D57B0; } button.go:disabled { opacity: .6; cursor: default; }
  #err { min-height: 20px; margin: 0 0 8px; color: #C62828; font-size: 14px; }
  .foot { margin: 20px 0 0; text-align: center; color: #6A6E78; font-size: 13px; }
</style></head>
<body><main>
  <div class="logo"><img src="/favicon.png" alt="" width="28" height="28"><b><strong>Cradle</strong>well</b><span>Admin</span></div>
  <h1>Admin sign in</h1>
  <p class="sub">Attendance, visits, leave and profile edits for your nurses.</p>
  <form id="f" novalidate>
    <div class="field"><label for="email">Email</label><input id="email" type="email" autocomplete="username" required autofocus></div>
    <div class="field"><label for="password">Password</label><input id="password" type="password" autocomplete="current-password" required>
      <button type="button" class="show" id="show" aria-label="Show password">Show</button></div>
    <p id="err" role="alert"></p>
    <button class="go" id="go" type="submit">Sign in</button>
  </form>
  <p class="foot">For the Cradlewell care team only.</p>
</main>
<script>
const $ = (id) => document.getElementById(id);
$('show').onclick = () => { const p = $('password'); const hide = p.type === 'text'; p.type = hide ? 'password' : 'text'; $('show').textContent = hide ? 'Show' : 'Hide'; $('show').setAttribute('aria-label', hide ? 'Show password' : 'Hide password'); };
$('f').onsubmit = async (e) => {
  e.preventDefault();
  const email = $('email').value.trim(), password = $('password').value;
  if (!email || !password) { $('err').textContent = 'Enter your email and password.'; return; }
  $('go').disabled = true; $('go').textContent = 'Signing in…'; $('err').textContent = '';
  try {
    const r = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin': '1' }, body: JSON.stringify({ email, password }) });
    const data = await r.json().catch(() => ({}));
    if (r.ok) { location.replace('/admin'); return; }
    $('err').textContent = data.error || 'Could not sign in. Please try again.';
  } catch { $('err').textContent = 'Could not reach the server. Please try again.'; }
  $('go').disabled = false; $('go').textContent = 'Sign in';
};
</script></body></html>`;

// The dashboard itself: admin-page.html (Overview, Nurses, Schedules, Attendance, Leave requests, Profile edits).
export const ADMIN_PAGE = readFileSync(new URL('./admin-page.html', import.meta.url), 'utf8');
