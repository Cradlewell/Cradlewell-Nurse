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
| `MSG91_AUTH_KEY`, `NURSE_MSG91_TEMPLATE_ID` | SMS sign-in codes (4 digits) through MSG91. Without `NURSE_MSG91_TEMPLATE_ID` the family app's `MSG91_TEMPLATE_ID` is used. Before MSG91 is set up, `NURSE_SMS_CONSOLE=1` prints codes in this server's window (testing on this computer only) |
| `NURSE_SMS_HOURLY_MAX`, `NURSE_SMS_DAILY_MAX` | most sign-in codes sent in all (defaults 100 and 500), so the MSG91 bill cannot be run up |
| `NURSE_DATA_KEY` | encrypts the Aadhaar numbers this server keeps. Made on first start. **Back it up with the database:** without it the saved Aadhaar numbers cannot be read |
| `NURSE_FILES_DIR` | where nurses' photos and documents are kept (default `uploads/nurse-files`). Back it up with the database |
| `NURSE_SUPPORT_PHONE`, `NURSE_SUPPORT_EMAIL` | Help & Support in the app |

## Sign-in, profile and documents (moving off prod.cradlewell.com)

This server also answers the old sign-in server's addresses (`/nurse/login`, `/nurse/verify-otp`, `/nurse/get-nurse`,
`/nurse/create-nurse-profile`, ... see `signin.mjs`), with nurses' details, photos and documents in MySQL. Pointing the
app's `EXPO_PUBLIC_URL` at this server is the only change the app needs. Until then nothing uses these addresses, and
`/api/app/nurse/link` keeps taking sign-ins from the old server as well.

- A mobile number that is a nurse's in the Cradlewell dashboard signs in as that nurse.
- Any other number is a new nurse: she fills in her profile, and the care team approves it on `/admin` (Nurses, New
  nurses to approve). She is then added to the Cradlewell nurses.
- A nurse deleted in the Cradlewell dashboard (Nurses, Delete) loses everything this server keeps about her within a
  minute: her account with her profile, Aadhaar number, photo and documents, her sign-ins, profile changes, leave and
  travel requests, travel bills, attendance, notifications, chats and last location (`removed-nurses.mjs`). Families'
  bookings and visits stay.

Going live on the prod.cradlewell.com server: [../deploy/DEPLOY.md](../deploy/DEPLOY.md).

## Test

Against a test copy of the database only:

```
MYSQL_DATABASE=cradlewell_test npm test
```

Sign-in, profile and documents: `MYSQL_DATABASE=cradlewell_test npm run test:signin`

Deleted nurses lose their nurse app data: `MYSQL_DATABASE=cradlewell_test npm run test:removed`
