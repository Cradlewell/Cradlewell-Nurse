// The road route from the nurse to a visit's home, for the map in the nurse app (Google Routes API).
// The key stays on this server: GOOGLE_ROUTES_KEY, else GOOGLE_GEOCODE_KEY, in .env.local (a server key with the Routes API on).
// Nurses ride scooters, so the route and time are for a two-wheeler.
import { fail } from './lib.mjs';
const okSpot = (lat, lng) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

// Google charges per route, so: one route per nurse, visit and day (the first one, from where she was then; the app
// also asks once a day), kept in memory and given again for later asks that day; at most ROUTE_NURSE_DAY_MAX calls a
// nurse a day (failed ones count too, so one nurse cannot use up the rest) and ROUTE_DAY_MAX in all.
const ROUTE_DAY_MAX = Number(process.env.ROUTE_DAY_MAX ?? 2000), ROUTE_NURSE_DAY_MAX = Number(process.env.ROUTE_NURSE_DAY_MAX ?? 30);
const routes = new Map(); // 'nurse|booking|date' -> the route (a promise, so asks at the same moment share one call)
const nurseCalls = new Map(); // nurse -> Google calls today
let routeDay = '', routeCalls = 0;

// v: one of her visits (nurseVisits); lat, lng: where her phone is now; nurseId and today (India date) for the cache.
// Answers { distance (metres), duration (seconds, with traffic), polyline (Google's encoded line), home: { lat, lng } }.
export async function visitRoute(v, lat, lng, nurseId, today) {
  const key = process.env.GOOGLE_ROUTES_KEY || process.env.GOOGLE_GEOCODE_KEY || '';
  if (!key) throw fail(503, 'The route is not set up on the server yet.');
  if (!okSpot(lat, lng)) throw fail(400, 'lat and lng must be your position.');
  if (routeDay !== today) { routes.clear(); nurseCalls.clear(); routeDay = today; routeCalls = 0; }
  const k = `${nurseId}|${v.bookingId}|${v.date}`;
  if (routes.has(k)) return routes.get(k);
  const destination = destinationOf(v);
  if (!destination) throw fail(404, 'This family has not saved their home address yet.');
  const mine = nurseCalls.get(nurseId) ?? 0;
  if (routeCalls >= ROUTE_DAY_MAX || mine >= ROUTE_NURSE_DAY_MAX) throw fail(429, 'The map route is not available right now. Please try again tomorrow.');
  routeCalls += 1;
  nurseCalls.set(nurseId, mine + 1);
  if (routes.size >= 5000) routes.clear();
  const p = googleRoute(v, destination, lat, lng, key);
  routes.set(k, p);
  p.catch(() => { if (routes.get(k) === p) routes.delete(k); }); // a failed route is not kept: the next ask tries again
  return p;
}

// The exact spot when the family saved it in the Cradlewell app, otherwise their address; null when neither.
const destinationOf = (v) => v.lat != null ? { location: { latLng: { latitude: v.lat, longitude: v.lng } } } : v.address ? { address: v.address } : null;

async function googleRoute(v, destination, lat, lng, key) {
  let res;
  try {
    res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.legs.endLocation' },
      body: JSON.stringify({ origin: { location: { latLng: { latitude: lat, longitude: lng } } }, destination,
        travelMode: 'TWO_WHEELER', routingPreference: 'TRAFFIC_AWARE', languageCode: 'en-IN', units: 'METRIC' }),
    });
  } catch (e) {
    console.log('Route not fetched:', e.message);
    throw fail(502, 'Could not get the route. Check your internet and try again.');
  }
  if (!res.ok) {
    console.log('Route refused by Google:', res.status, (await res.text()).slice(0, 300));
    throw fail(502, 'Could not get the route. Please try again.');
  }
  const r = (await res.json()).routes?.[0];
  if (!r) throw fail(404, 'No road route found to this home.');
  const end = r.legs?.[0]?.endLocation?.latLng;
  return {
    distance: r.distanceMeters ?? 0,
    duration: Number(String(r.duration ?? '0s').replace(/s$/, '')) || 0,
    polyline: r.polyline?.encodedPolyline ?? '',
    home: v.lat != null ? { lat: v.lat, lng: v.lng } : end ? { lat: end.latitude, lng: end.longitude } : null,
  };
}
