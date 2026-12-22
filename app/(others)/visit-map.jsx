// The way to a visit's home, inside the app (no Google Maps app): a Google map with her live position, the family's
// home and the road route, and a card with the time and distance left. Opened from Client location on Home.
// Once she has reached the home, the card offers Call (the family's phone) and Chat (the app's chat with that family).
// The map is the app's one map for the session (components/MapHost.jsx): opening this screen again reuses it.
// The route comes from the nurse server (route.mjs, Google Routes: each call costs money), so it is asked for once when
// the screen opens. Between calls her position is snapped onto that line: the line is trimmed to start there, and the
// metres left are measured on it (time left = Google's time scaled by the share of the line left). It is asked again
// only when she is more than 80 m off the line, at most once every 30 s, and at most ONE Google call per family home a
// day. No other Google service is called.
// Each route is kept on the phone for 30 days per family home, up to 3 starting points: a trip that starts within 80 m
// of a saved line uses it and makes no call. Once today's call for a home is used, the saved route stays on the map and
// off it the time left is a road estimate from the straight line. The time left comes from the saved route's traffic.
import AsyncStorage from '@react-native-async-storage/async-storage';
import dayjs from 'dayjs';
import * as Location from 'expo-location';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '../../components/Icon';
import { BackHeader, Button, M, RADIUS, T } from '../../components/ui';
import { SharedMap } from '../../components/MapHost';
import { getRoute } from '../../services/cradlewell';
import { decodePolyline } from '../../utils/polyline';

const OFF_METRES = 80, AGAIN_MS = 30e3, MOVED_METRES = 3;
const REACHED_METRES = 100, ARRIVING_METRES = 400, ARRIVING_SECONDS = 180;
const ROAD_FACTOR = 1.35; // roads are about 1.35 times the straight line
const SPOT_KEY = 'visitMapSpot', SPOT_MS = 15 * 60e3; // her last position, shown until the GPS answers
const KEEP_MS = 30 * 24 * 3600e3, KEEP_STARTS = 3, KEEP_HOMES = 40, STORE = 'visitRoutes';

// Straight-line metres between two { lat, lng } points.
function metres(a, b) {
    const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
    return 6371e3 * 2 * Math.asin(Math.sqrt(h));
}
const pt = (c) => ({ lat: c.latitude, lng: c.longitude });
// Metres along a line of [{ latitude, longitude }].
const lineMetres = (line) => line.reduce((s, c, i) => (i ? s + metres(pt(line[i - 1]), pt(c)) : 0), 0);
// The nearest point of the line to her: { off: metres from it, i: the segment it is on, at: { latitude, longitude } }.
// Worked out on a flat plane around her (fine for a city trip).
function snap(line, me) {
    const kx = Math.cos((me.lat * Math.PI) / 180) * 111320, ky = 110540;
    let best = { off: Infinity, i: 0, t: 0 };
    for (let i = 0; i < line.length - 1; i += 1) {
        const ax = (line[i].longitude - me.lng) * kx, ay = (line[i].latitude - me.lat) * ky;
        const bx = (line[i + 1].longitude - me.lng) * kx, by = (line[i + 1].latitude - me.lat) * ky;
        const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
        const t = len ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0;
        const off = Math.hypot(ax + t * dx, ay + t * dy);
        if (off < best.off) best = { off, i, t };
    }
    const a = line[best.i], b = line[best.i + 1] ?? a;
    return { off: best.off, i: best.i, at: { latitude: a.latitude + best.t * (b.latitude - a.latitude), longitude: a.longitude + best.t * (b.longitude - a.longitude) } };
}
// Degrees from north, from one point to the next.
const headingOf = (a, b) => (Math.atan2((b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180), b.lat - a.lat) * 180) / Math.PI;
// The routes saved on the phone: { [home]: { routes: [{ polyline, distance, duration, home, at }] newest first,
// day: the day (YYYY-MM-DD) Google was last asked for this home } }.
const today = () => dayjs().format('YYYY-MM-DD');
async function readSaved() {
    try { return JSON.parse((await AsyncStorage.getItem(STORE)) ?? '{}') ?? {}; } catch { return {}; }
}
const homeOf = (all, dest) => { const h = all[dest]; return Array.isArray(h) ? { routes: h, day: '' } : { routes: h?.routes ?? [], day: h?.day ?? '' }; };
async function keepRoute(dest, r) {
    try {
        const all = await readSaved(), t = Date.now();
        const routes = [{ ...r, at: t }, ...homeOf(all, dest).routes.filter((x) => x.polyline !== r.polyline && t - x.at < KEEP_MS)].slice(0, KEEP_STARTS);
        const others = Object.keys(all).filter((k) => k !== dest).map((k) => [k, homeOf(all, k)])
            .sort((a, b) => (b[1].routes[0]?.at ?? 0) - (a[1].routes[0]?.at ?? 0)).slice(0, KEEP_HOMES - 1);
        await AsyncStorage.setItem(STORE, JSON.stringify(Object.fromEntries([[dest, { routes, day: today() }], ...others])));
    } catch { /* not saved: the next trip asks Google again */ }
}
function toRoute(r) {
    const path = decodePolyline(r.polyline);
    return { path, metres: lineMetres(path) || r.distance, distance: r.distance, duration: r.duration, home: r.home };
}
const fmtDistance = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
const fmtDuration = (s) => { const min = Math.max(1, Math.round(s / 60)); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`; };

export default function VisitMapScreen() {
    const p = useLocalSearchParams();
    const insets = useSafeAreaInsets();
    const spot = p.lat && p.lng ? { lat: Number(p.lat), lng: Number(p.lng) } : null; // the spot the family saved, if any
    const dest = spot ? `${spot.lat.toFixed(5)},${spot.lng.toFixed(5)}` : String(p.address || p.bookingId); // the family's home
    const [me, setMe] = useState(null);
    const [heading, setHeading] = useState(0);
    const [allowed, setAllowed] = useState(null); // null: asking; false: location is off
    const [route, setRoute] = useState(null); // { path, metres, duration, home }
    const [error, setError] = useState('');
    const [tick, setTick] = useState(0); // checks the route again when she is off it and has not moved
    const lastAsk = useRef(0);
    const [used, setUsed] = useState(false); // today's one Google call for this home is used: no more asks today
    const [live, setLive] = useState(false); // me is from the GPS now (not her stored spot): only then may Google be asked
    const spotSaved = useRef(0);
    const asking = useRef(false);
    const moved = useRef(null); // the last point she was more than 3 m from: her heading is worked out from it
    const home = route?.home ?? spot;

    // At once, before the GPS answers: this home's saved route and her stored last spot (from the last 15 minutes).
    useEffect(() => {
        let gone = false;
        (async () => {
            const saved = homeOf(await readSaved(), dest);
            const newest = saved.routes.find((x) => Date.now() - x.at < KEEP_MS && x.polyline);
            const spotNow = await AsyncStorage.getItem(SPOT_KEY).then((v) => JSON.parse(v ?? 'null')).catch(() => null);
            if (gone) return;
            if (newest) { setRoute((r) => r ?? toRoute(newest)); setUsed(saved.day === today()); }
            if (spotNow && Date.now() - spotNow.t < SPOT_MS) setMe((m) => m ?? { lat: spotNow.lat, lng: spotNow.lng });
        })();
        return () => { gone = true; };
    }, [dest]);
    // Keep her spot for the next opening, at most every 30 s.
    const keepSpot = (at) => {
        if (Date.now() - spotSaved.current < AGAIN_MS) return;
        spotSaved.current = Date.now();
        AsyncStorage.setItem(SPOT_KEY, JSON.stringify({ ...at, t: Date.now() })).catch(() => {});
    };

    // Her live position while this screen is open.
    // tries: Turn on location adds one, so location is asked again (the earlier watch is stopped first).
    const [tries, setTries] = useState(0);
    useEffect(() => {
        let sub = null, gone = false, gps = false;
        (async () => {
            try {
                let perm = await Location.getForegroundPermissionsAsync();
                if (perm.status !== 'granted' && perm.canAskAgain) perm = await Location.requestForegroundPermissionsAsync();
                if (gone) return;
                setAllowed(perm.status === 'granted');
                if (perm.status !== 'granted') return;
                // The phone's last fix, if it is recent and close: the route starts at once instead of after a new GPS fix.
                // Only a fresh (1 min) and tight (50 m) one, so a stale spot does not cost a wasted Google call.
                const last = await Location.getLastKnownPositionAsync({ maxAge: 60e3, requiredAccuracy: 50 }).catch(() => null);
                if (gone) return;
                if (last) { const at = { lat: last.coords.latitude, lng: last.coords.longitude }; moved.current = at; setMe(at); setLive(true); }
                // A quick rough fix (network, about a second) while the exact GPS one is still coming. Close enough
                // (100 m) counts as her live spot; rougher ones (a computer's browser can be off by km) only move her
                // baby, so they never start a Google call from the wrong place.
                else Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).then(({ coords }) => {
                    if (gone || !coords || gps) return; // the exact GPS fix came first: keep it
                    const at = { lat: coords.latitude, lng: coords.longitude };
                    if (coords.accuracy != null && coords.accuracy <= 100) { setMe(at); setLive(true); } // replaces a stored spot
                    else setMe((m) => m ?? at);
                }).catch(() => {});
                const s = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: 3000, distanceInterval: 5 }, ({ coords }) => {
                    gps = true;
                    const at = { lat: coords.latitude, lng: coords.longitude };
                    // Turn the scooter only when she really moved, so it does not spin while she stands still.
                    if (!moved.current) moved.current = at;
                    else if (metres(moved.current, at) > MOVED_METRES) { setHeading(headingOf(moved.current, at)); moved.current = at; }
                    setMe(at);
                    setLive(true);
                    keepSpot(at);
                });
                if (gone) s.remove(); else sub = s;
            } catch {
                if (!gone) setAllowed(false);
            }
        })();
        return () => { gone = true; sub?.remove(); };
    }, [tries]);

    const loadRoute = useCallback(async (at) => {
        if (asking.current) return;
        asking.current = true;
        lastAsk.current = Date.now();
        try {
            // A saved route of this home that she is on (within 80 m): no call.
            const t = Date.now(), saved = homeOf(await readSaved(), dest);
            const fresh = saved.routes.filter((x) => t - x.at < KEEP_MS && x.polyline);
            const hit = fresh.find((x) => snap(decodePolyline(x.polyline), at).off <= OFF_METRES);
            if (hit) { setRoute(toRoute(hit)); setError(''); setUsed(saved.day === today()); return; }
            // Today's one Google call for this home is used: keep the newest saved route, no call.
            if (saved.day === today() && fresh[0]) { setRoute(toRoute(fresh[0])); setError(''); setUsed(true); return; }
            const r = await getRoute(p.bookingId, p.date, at.lat, at.lng);
            setRoute(toRoute(r));
            setError('');
            setUsed(true);
            keepRoute(dest, { polyline: r.polyline, distance: r.distance, duration: r.duration, home: r.home });
        } catch (e) {
            setError(e.message || 'Could not get the route.');
        } finally {
            asking.current = false;
        }
    }, [p.bookingId, p.date, dest]);

    // Her place on the route: snapped onto it, with the line left from there.
    const onLine = route && me && route.path.length > 1 ? snap(route.path, me) : null;
    const off = !!onLine && onLine.off > OFF_METRES;
    const left = onLine && !off ? [onLine.at, ...route.path.slice(onLine.i + 1)] : null;
    const metresLeft = left ? lineMetres(left) : route && me && home ? metres(me, home) * ROAD_FACTOR : route ? route.metres : null;
    const seeking = off && !used; // off the route and a new one may still be asked for today
    const secondsLeft = route && metresLeft != null ? (route.duration * Math.min(metresLeft, route.metres)) / (route.metres || 1) : null;
    const reached = !!me && !!home && (metresLeft ?? metres(me, home)) <= REACHED_METRES;

    // Once when the screen opens; again only when she is off the route, at most every 30 s.
    useEffect(() => {
        if (!me || !live) return undefined; // a stored spot never costs a Google call
        if (!route && !lastAsk.current) { loadRoute(me); return undefined; }
        if (!seeking || reached) return undefined;
        const wait = AGAIN_MS - (Date.now() - lastAsk.current);
        if (wait <= 0) { loadRoute(me); return undefined; }
        const t = setTimeout(() => setTick((n) => n + 1), wait); // she may stand still: check again when the 30 s are up
        return () => clearTimeout(t);
    }, [me, live, seeking, reached, route, tick, loadRoute]);

    const label = !route || !me ? null : reached ? 'Reached' : seeking ? 'Finding a new route'
        : secondsLeft <= ARRIVING_SECONDS || metresLeft <= ARRIVING_METRES ? 'Arriving now' : `${Math.max(1, Math.round(secondsLeft / 60))} mins away`;
    // On the route: on the road. No position yet (the GPS or browser has not answered): at the saved route's start,
    // where her last trip began, so her baby is on the map at once; this spot is only drawn, never sent anywhere.
    const start = route?.path?.[0];
    const shown = onLine && !off ? { lat: onLine.at.latitude, lng: onLine.at.longitude } : me ?? (start ? { lat: start.latitude, lng: start.longitude } : null);

    // The card under the map (not over it): the whole map, Google's logo and the round button stay in view above it.
    const card = (
        <View style={{ backgroundColor: M.surfaceLowest, borderRadius: RADIUS.card, borderWidth: 1, borderColor: M.outlineVariant, padding: 16, rowGap: 12 }}>
            <View style={{ rowGap: 2 }}>
                <Text style={T.titleMedium} numberOfLines={1}>{p.family || 'Family'}</Text>
                {!!p.address && <Text style={[T.bodyMedium, { color: M.onSurfaceVariant }]} numberOfLines={4}>{String(p.address)}</Text>}
            </View>

            {allowed === false ? (
                <View style={{ rowGap: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
                        <Icon name="warning-circle" size={20} color={M.error} />
                        <Text style={[T.bodyMedium, { flex: 1, color: M.error }]}>Turn on location to see your way to the home.</Text>
                    </View>
                    <Button small kind="primary" icon="navigate" title="Turn on location"
                        onPress={async () => { const perm = await Location.getForegroundPermissionsAsync(); if (!perm.canAskAgain) Linking.openSettings(); else setTries((n) => n + 1); }} />
                </View>
            ) : reached ? (
                <View style={{ rowGap: 12 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
                        <Icon name="check-circle" size={24} color={M.success} filled />
                        <Text style={[T.titleMedium, { color: M.success }]}>You have reached the home</Text>
                    </View>
                    {(!!p.phone || !!p.customer) && (
                        <View style={{ flexDirection: 'row', columnGap: 10 }}>
                            {!!p.phone && <Button small kind="outline" icon="phone" title="Call" accessibilityLabel={`Call ${p.family || 'the family'}`}
                                onPress={() => Linking.openURL(`tel:${p.phone}`)} style={{ flex: 1 }} />}
                            {!!p.customer && <Button small kind="primary" icon="chat" title="Chat" accessibilityLabel={`Chat with ${p.family || 'the family'}`}
                                onPress={() => router.push({ pathname: '/chat', params: { customer: String(p.customer), family: p.family || 'Family' } })} style={{ flex: 1 }} />}
                        </View>
                    )}
                </View>
            ) : route && secondsLeft != null ? (
                <View style={{ rowGap: 2 }}>
                    <Text style={[T.headlineSmall, T.number, { color: seeking ? M.warning : M.success }]}>{seeking ? 'Finding a new route…' : fmtDuration(secondsLeft)}</Text>
                    {!seeking && (
                        <Text style={[T.bodyMedium, T.number, { color: M.onSurfaceVariant }]}>
                            {fmtDistance(metresLeft)} · reach by {dayjs().add(secondsLeft, 'second').format('h:mm A')}
                        </Text>
                    )}
                </View>
            ) : error ? (
                <View style={{ rowGap: 10 }}>
                    <Text style={[T.bodyMedium, { color: M.error }]}>{error}</Text>
                    {!!me && <Button small kind="soft" icon="refresh" title="Try again" onPress={() => loadRoute(me)} />}
                </View>
            ) : me ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 10 }}>
                    <ActivityIndicator color={M.primary} />
                    <Text style={[T.bodyMedium, { color: M.onSurfaceVariant }]}>Finding the route…</Text>
                </View>
            ) : null}
            {!!route && !!error && <Text style={[T.labelMedium, { color: M.onSurfaceVariant }]}>Could not update the route: showing the last one.</Text>}
        </View>
    );

    return (
        <>
            <Stack.Screen options={{ header: () => <BackHeader title={p.family ? `Way to ${p.family}` : 'Client location'} onBack={() => router.back()} /> }} />
            {/* The app's one map (components/MapHost.jsx), laid over the space above the card; the card sits below it. */}
            <View style={{ flex: 1, backgroundColor: M.surface }}>
                <SharedMap me={shown} heading={heading} home={home} address={p.address ? String(p.address) : ''}
                    path={left ?? route?.path} oldPath={route?.path} off={seeking} label={label} />
                <View style={{ paddingHorizontal: 12, paddingTop: 12, paddingBottom: insets.bottom + 12 }}>{card}</View>
            </View>
        </>
    );
}
