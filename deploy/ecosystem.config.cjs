// pm2 on the prod.cradlewell.com server: keeps both servers running and starts them again after a crash or reboot.
//   pm2 start deploy/ecosystem.config.cjs && pm2 save && pm2 startup
// Paths: where the two repos are cloned (see DEPLOY.md). Secrets stay in each app's .env.local, never here.
module.exports = {
  apps: [
    {
      name: 'cradlewell',                       // main app + admin dashboard, behind admin.cradlewell.com
      cwd: '/srv/cradlewell',
      script: 'server.mjs',
      env: { NODE_ENV: 'production', PORT: '5173' },
      max_memory_restart: '400M',
    },
    {
      name: 'cradlewell-nurse',                 // nurse server, behind nurse.cradlewell.com
      cwd: '/srv/carecradle-nurse/nurse-server',
      script: 'server.mjs',
      env: { NODE_ENV: 'production', PORT: '5180', HOST: '127.0.0.1' },
      max_memory_restart: '400M',
    },
  ],
};
