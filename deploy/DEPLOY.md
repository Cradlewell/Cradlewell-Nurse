# Putting Cradlewell live on prod.cradlewell.com

The server behind `prod.cradlewell.com` (Ubuntu, nginx 1.24) already runs the nurse sign-in backend. These steps add the
two new servers next to it, on the same machine. The existing site is not changed.

| Address | What | Port on the server |
|---|---|---|
| `https://admin.cradlewell.com` | main Cradlewell app and its admin dashboard (repo `Cradlewell/Cradlewell-app`) | 5173 |
| `https://nurse.cradlewell.com` | nurse server: the nurse app's API and the nurse admin pages (repo `Cradlewell/Cradlewell-Nurse`, folder `nurse-server`) | 5180 |

Both addresses must be under `cradlewell.com`: the main admin shows the nurse admin inside its page with one sign-in, and
browsers allow that only between addresses of the same site. Other names are fine (for example `app.` and `nurse-api.`);
change them in `nginx-cradlewell.conf` and in the settings below.

## 1. DNS

At the company that manages `cradlewell.com`, add two **A** records pointing at the same IP address as `prod.cradlewell.com`:
`admin` and `nurse`. Check with `nslookup admin.cradlewell.com` before step 7.

## 2. Software (once)

```bash
sudo apt update
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs mysql-server
sudo npm install -g pm2
node -v        # 22 or newer
```

Skip `mysql-server` if MySQL is already installed on the server.

## 3. Database

```bash
sudo mysql
CREATE USER 'cradlewell'@'localhost' IDENTIFIED BY '<a long random password>';
CREATE DATABASE cradlewell CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
GRANT ALL ON cradlewell.* TO 'cradlewell'@'localhost';
```

**Your data:** on first start, the main app fills an empty database with demo nurses and families. To start with the
data you have on your PC instead, copy it before step 6:

```bash
# on the PC (MySQL on port 3307)
mysqldump -h 127.0.0.1 -P 3307 -u root cradlewell > cradlewell.sql
# on the server
mysql -u cradlewell -p cradlewell < cradlewell.sql
```

## 4. Code

```bash
sudo mkdir -p /srv && sudo chown $USER /srv && cd /srv
git clone https://github.com/Cradlewell/Cradlewell-app.git cradlewell
git clone https://github.com/Cradlewell/Cradlewell-Nurse.git cradlewell-nurse
cd /srv/cradlewell && npm ci --omit=dev
cd /srv/cradlewell-nurse/nurse-server && npm ci --omit=dev
```

## 5. Settings

Each server reads its own `.env.local`. Create them on the server only; never commit them. Make new secrets for live
(`openssl rand -base64 32`); do not copy the ones from the PC, except where a row says "same as".

`/srv/cradlewell/.env.local`

```
PUBLIC_URL=https://admin.cradlewell.com
TRUST_PROXY=1
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=cradlewell
MYSQL_PASSWORD=<from step 3>
MYSQL_DATABASE=cradlewell
ADMIN_EMAIL=<the care team's admin email>
ADMIN_PASSWORD=<a strong password>
VISIT_CODE_SECRET=<new secret A>
NURSE_SSO_SECRET=<new secret B>
NURSE_ADMIN_URL=https://nurse.cradlewell.com
```

Plus the app's other settings you use on the PC (payments, Cal.com, mail, Google). Do **not** set
`NURSE_LINK_TRUST_APP` on the live server.

`/srv/cradlewell-nurse/nurse-server/.env.local`

```
PUBLIC_URL=https://nurse.cradlewell.com
TRUST_PROXY=1
HOST=127.0.0.1
MYSQL_HOST=127.0.0.1
MYSQL_PORT=3306
MYSQL_USER=cradlewell
MYSQL_PASSWORD=<from step 3>
MYSQL_DATABASE=cradlewell
VISIT_CODE_SECRET=<same as secret A>
NURSE_SSO_SECRET=<same as secret B>
MAIN_ADMIN_ORIGIN=https://admin.cradlewell.com
NURSE_ADMIN_EMAIL=<email for the nurse admin's own sign-in page>
NURSE_ADMIN_PASSWORD=<a strong password, 8 characters or more>
```

`NURSE_TOKEN_SECRET` is made on first start. `NURSE_BACKEND_URL` stays at its default, `https://prod.cradlewell.com`. Nurse photos (an approved new nurse's photo, approved photo changes) go into `/srv/cradlewell/assets/uploads`: the main app's folder next to this one is found by itself; set `CRADLEWELL_DIR` only when it is somewhere else.

```bash
chmod 600 /srv/cradlewell/.env.local /srv/cradlewell-nurse/nurse-server/.env.local
```

## 6. Start both servers

```bash
cd /srv/cradlewell-nurse
pm2 start deploy/ecosystem.config.cjs
pm2 save
pm2 startup          # prints one command: run it, so both start again after a reboot
pm2 logs --lines 30  # both should say they are running, without errors
```

## 7. nginx and HTTPS

```bash
sudo cp /srv/cradlewell-nurse/deploy/nginx-cradlewell.conf /etc/nginx/sites-available/cradlewell-apps
sudo ln -s /etc/nginx/sites-available/cradlewell-apps /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo apt install -y certbot python3-certbot-nginx     # skip if prod.cradlewell.com already uses certbot
sudo certbot --nginx -d admin.cradlewell.com -d nurse.cradlewell.com
```

## 8. Firewall

Only nginx should be reachable from outside; ports 5173, 5180 and 3306 stay closed.

```bash
sudo ufw status      # if active, it should allow only OpenSSH and 'Nginx Full'
```

## 9. Check

- `https://nurse.cradlewell.com/server` shows "Cradlewell Nurse server · Running".
- `https://admin.cradlewell.com/admin`: sign in, open **Nurse app → Attendance** in the sidebar. The nurse pages show
  without a second sign-in.

## 10. The nurse app on phones

The app takes its settings from EAS environment variables (production): `EXPO_PUBLIC_CRADLEWELL_URL=https://nurse.cradlewell.com`,
`EXPO_PUBLIC_URL=https://nurse.cradlewell.com` and the Google Maps keys. Build with `npx eas-cli build -p android --profile production`
and publish it on Google Play as `com.cradlewell.nurse`.

Both addresses are the nurse server: sign-in, profile and documents moved there from the old sign-in server
(prod.cradlewell.com). Update the nurse server on the live machine before building with this setting, or nurses cannot
sign in. After installing the new version, each nurse signs in once more.

## 11. The nurse app in a browser

`https://nurse.cradlewell.com` opens the nurse app itself (like `admin.cradlewell.com` opens the Cradlewell app) once
its web build is in `/srv/cradlewell-nurse/dist`. Without it, the address shows the "Running" page. That page is always
at `/server`; `/admin`, `/api/...`, `/privacy` and `/terms` stay as they are.

```bash
cd /srv/cradlewell-nurse && npm ci
EXPO_PUBLIC_URL=https://nurse.cradlewell.com EXPO_PUBLIC_CRADLEWELL_URL=https://nurse.cradlewell.com \
EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY=<the browser Maps key, as on the PC> npx expo export -p web
pm2 restart cradlewell-nurse
```

Check: `https://nurse.cradlewell.com` shows "Welcome back · Sign in to your Cradlewell nurse account".
The browser asks for location there (https), as the app needs it.

## Updating later

```bash
cd /srv/cradlewell-nurse && git pull && bash deploy/update.sh
cd /srv/cradlewell && git pull && npm ci --omit=dev && pm2 restart cradlewell
```

`deploy/update.sh` updates the nurse server and builds the nurse app's website again (step 11): without that build,
nurse.cradlewell.com keeps showing the old app. It reads the browser Maps key from `nurse-server/.env.local`
(`GOOGLE_MAPS_BROWSER_KEY=...`; add it there once). The build needs Node 22 or newer, and ends with `Website build: entry-<old> -> entry-<new>`.
If the build fails, the old website stays and the reason is printed.
