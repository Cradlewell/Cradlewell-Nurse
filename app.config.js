// Google Maps keys come from EAS environment variables (GOOGLE_MAPS_API_KEY_ANDROID / _IOS) at build time.
// Without them the keys already in app.json are used.
module.exports = ({ config }) => ({
  ...config,
  plugins: config.plugins.map((p) =>
    Array.isArray(p) && p[0] === 'react-native-maps'
      ? ['react-native-maps', {
          iosGoogleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY_IOS || p[1].iosGoogleMapsApiKey,
          androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_API_KEY_ANDROID || p[1].androidGoogleMapsApiKey,
        }]
      : p),
});
