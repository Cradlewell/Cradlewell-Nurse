# Nurse server

The nurse app's own server, separate from the Cradlewell app. It gives the nurse app:

- her visits (today, upcoming, and a backup nurse's covered visits)
- one month of visits and leaves (Schedule, Attendance)
- check-in and check-out with the family's PIN
- phone notifications: new visit, check-in reminder, check-out reminder

It reads the Cradlewell MySQL database. Visits come from `nurse_shifts`, which the Cradlewell app writes, so a booking,
a backup nurse or a date change made in the Cradlewell dashboard shows in the nurse app within 15 seconds. It writes only
check-in / check-out times (`shift_checks`) and its own tables (`nurse_devices`, `nurse_app_links`, `nurse_alerts`,
`nurse_app_unmatched`). No Cradlewell app code is changed.

## Run

```
cd nurse-server
npm install
npm start          # http://localhost:5180
```

The nurse app finds it through `EXPO_PUBLIC_CRADLEWELL_URL` in the app's `.env` (for example `http://<this computer's IP>:5180`).

## Settings: `nurse-server/.env.local` (never committed)

| Setting | What |
|---|---|
| `PORT` | default 5180 |
| `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` | the Cradlewell database (defaults: 127.0.0.1, 3307, root, no password, cradlewell) |
| `VISIT_CODE_SECRET` | **must be the same value as in the Cradlewell app**, or the family's PINs will not work |
| `NURSE_TOKEN_SECRET` | made on first start |
| `NURSE_BACKEND_URL` | the nurse app's sign-in server, default https://prod.cradlewell.com |
| `NURSE_APPROVAL_FIELD` | which profile field there means "approved" (optional) |
| `PIN_OPENS_BEFORE_MIN` | default 60, keep equal to the Cradlewell app's setting |
| `NURSE_REMIND_BEFORE_MIN` | default 30 |
| `NURSE_ADMIN_EMAIL`, `NURSE_ADMIN_PASSWORD` | sign-in for the care team's page `/admin/login`, then `/admin` (leave and profile edit requests). Password 8 characters or more. A sign-in lasts 12 hours. |
| `NURSE_LINK_TRUST_APP` | `1` for tests only: skips approval and may match by the mobile number the phone sends. **Never set it on the live server.** |
| `NURSE_SSO_SECRET` | one sign-in with the main Cradlewell admin, which shows the nurse admin pages in its sidebar. **Same value as in the main app's `.env.local`.** |
| `MAIN_ADMIN_ORIGIN` | the main admin's address, the only other site allowed to show these pages inside its own (default `http://localhost:5173`) |
| `PUBLIC_URL` | this server's address on the live server (`https://…`): the admin cookie is then sent over HTTPS only |
| `TRUST_PROXY` | `1` behind nginx: sign-in limits count each visitor's real address (from `X-Forwarded-For`), not nginx's |
| `HOST` | `127.0.0.1` on the live server, so only nginx can reach it. Unset: the whole network (phones testing at home) |

Going live on the prod.cradlewell.com server: [../deploy/DEPLOY.md](../deploy/DEPLOY.md).

## Test

Against a test copy of the database only:

```
MYSQL_DATABASE=cradlewell_test npm test
```
