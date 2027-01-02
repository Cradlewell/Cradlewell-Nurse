// Google Maps keys come from EAS environment variables (GOOGLE_MAPS_API_KEY_ANDROID / _IOS) at build time.
// Without them the keys already in app.json are used.
const fs = require('fs');
const path = require('path');
const { withDangerousMod } = require('expo/config-plugins');

// The release build's shrinker (R8) removed the constructor of WorkManager's database (androidx.work.impl.WorkDatabase_Impl),
// which Room creates by name, so the app closed on every start ("Failed to create an instance of ... WorkDatabase").
// Keep the constructor of every Room database.
const KEEP_ROOM = '-keep class * extends androidx.room.RoomDatabase { <init>(); }';
const withKeepRoom = (config) => withDangerousMod(config, ['android', async (c) => {
  const file = path.join(c.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
  const now = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  if (!now.includes(KEEP_ROOM)) fs.writeFileSync(file, `${now}\n# Room databases are created by name (app.config.js)\n${KEEP_ROOM}\n`);
  return c;
}]);

module.exports = ({ config }) => withKeepRoom({
  ...config,
  plugins: config.plugins.map((p) =>
    Array.isArray(p) && p[0] === 'react-native-maps'
      ? ['react-native-maps', {
          iosGoogleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY_IOS || p[1].iosGoogleMapsApiKey,
          androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY_ANDROID || p[1].androidGoogleMapsApiKey,
        }]
      : p),
});
