// The Google map inside the app for a visit, styled like the family's "Track nurse" map in the Cradlewell app (a
// ride-hailing look): her marker, the family app's 3D crawling baby in pieces (BabyParts.js) that crawls while she moves,
// sliding to each new position, a blue bubble over it ("8 mins away"), the family's home with its address, the road route
// as a blue line, and a round
// button that fits her, the home and the route left on screen again.
// The MapView is mounted once for the whole app session (components/MapHost.jsx keeps it while the screen is closed);
// updates move the markers and lines only. Nothing here asks Google for
// anything (native Google map loads are free); the route comes in from the screen (visit-map.jsx).
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Pressable, Text, View } from 'react-native';
import MapView, { AnimatedRegion, Marker, MarkerAnimated, Polyline, PROVIDER_GOOGLE } from 'react-native-maps';
import { Icon } from './Icon';
import { M } from './ui';
import { useMoving } from '../utils/moving';
import { BABY_H, BABY_W, BOB, BODY, CRAWL_MS, GAIT, LIMBS } from './BabyParts';

const BLUE = '#1F7AEC'; // the route, the bubbles and the home pin (as in the family app)
const GREEN = '#2F9E5B';
const MAX_ZOOM = 17;
const shadow = { elevation: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } };
const BUBBLE_H = 40; // the bubble's height with its point and gap, so her icon can sit in the middle of the marker

// Soft grey roads on a light ground, no places: the route and the markers stand out.
const MAP_STYLE = [
    { elementType: 'geometry', stylers: [{ color: '#F4F5F8' }] },
    { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
    { elementType: 'labels.text.fill', stylers: [{ color: '#737887' }] },
    { elementType: 'labels.text.stroke', stylers: [{ color: '#FFFFFF' }] },
    { featureType: 'poi', stylers: [{ visibility: 'off' }] },
    { featureType: 'transit', stylers: [{ visibility: 'off' }] },
    { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
    { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
    { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ color: '#E1E4EA' }] },
    { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#FAFAFC' }] },
    { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#E6E8EE' }] },
    { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#D6D9E1' }] },
    { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#D8E3EE' }] },
    { featureType: 'landscape.natural', elementType: 'geometry', stylers: [{ color: '#EEF1EC' }] },
];

// True for a moment after key changes: Android draws a custom marker as a picture, so it is redrawn only then.
function useRedraw(key) {
    const [seen, setSeen] = useState(key);
    const [on, setOn] = useState(true);
    if (seen !== key) { setSeen(key); setOn(true); }
    useEffect(() => {
        if (!on) return undefined;
        const t = setTimeout(() => setOn(false), 400);
        return () => clearTimeout(t);
    }, [on, key]);
    return on;
}

// Her marker: the crawling baby, 60 x 48. The picture faces left; going east it is turned round.
// While she moves its hands and legs crawl (BabyParts.js) and the body bobs; standing still it lies still.
// No fade-in, and onLoad (once every piece has loaded) tells the marker to redraw: Android draws a marker as a picture,
// so a piece still loading when that picture is taken would never show.
const K = 60 / BABY_W; // picture pixels to screen
function Baby({ east, moving, onLoad }) {
    const [step] = useState(() => new Animated.Value(0));
    const loads = useRef(0);
    useEffect(() => {
        if (!moving) { step.stopAnimation(); step.setValue(0); return undefined; }
        const loop = Animated.loop(Animated.timing(step, { toValue: 1, duration: CRAWL_MS, easing: Easing.linear, useNativeDriver: true }));
        loop.start();
        return () => loop.stop();
    }, [moving, step]);
    const loaded = () => { loads.current += 1; if (loads.current === LIMBS.length + 1) onLoad(); };
    const bob = step.interpolate({ inputRange: [0, 0.25, 0.5, 0.75, 1], outputRange: [0, -BOB * K, 0, -BOB * K, 0] });
    const piece = (key, src, l, t, w, h, extra) => (
        <Animated.Image key={key} source={src} fadeDuration={0} onLoad={loaded}
            style={{ position: 'absolute', left: l * K, top: t * K, width: w * K, height: h * K, ...extra }} />
    );
    return (
        <Animated.View style={{ width: BABY_W * K, height: BABY_H * K, transform: [{ translateY: bob }, { scaleX: east ? -1 : 1 }] }}>
            {piece('body', BODY, 0, 0, BABY_W, BABY_H)}
            {LIMBS.map((p) => {
                const g = GAIT[p.gait], at = g.map((x) => x[0]);
                const rotate = step.interpolate({ inputRange: at, outputRange: g.map((x) => `${x[1]}deg`) });
                const lift = step.interpolate({ inputRange: at, outputRange: g.map((x) => x[2] * K) });
                return piece(p.key, p.src, p.left, p.top, p.width, p.height,
                    { transformOrigin: [p.pivot[0] * K, p.pivot[1] * K, 0], transform: [{ translateY: lift }, { rotate }] });
            })}
        </Animated.View>
    );
}

// A dark tag with a small point under it.
function Tag({ children, maxWidth = 260 }) {
    return (
        <View style={{ alignItems: 'center' }}>
            <View style={[{ backgroundColor: BLUE, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', maxWidth }, shadow]}>
                {children}
            </View>
            <View style={{ width: 0, height: 0, borderLeftWidth: 6, borderRightWidth: 6, borderTopWidth: 6, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: BLUE }} />
        </View>
    );
}
const tagText = { color: '#FFFFFF', fontSize: 12, fontWeight: '600', lineHeight: 16 };

// Her person icon with the bubble over it. Mounted once she has a position; it then slides to each
// new one (about a second). A space as tall as the bubble goes under it, so the icon stays in the marker's
// middle and anchor 0.5 / 0.5 puts it exactly on her position.
function Rider({ me, label, heading = 0 }) {
    const east = Math.sin((heading * Math.PI) / 180) > 0.2; // going east: turned round to face her way
    const [pos] = useState(() => new AnimatedRegion({ latitude: me.lat, longitude: me.lng, latitudeDelta: 0, longitudeDelta: 0 }));
    useEffect(() => {
        pos.stopAnimation();
        pos.timing({ latitude: me.lat, longitude: me.lng, latitudeDelta: 0, longitudeDelta: 0, duration: 1000, useNativeDriver: false }).start();
    }, [pos, me.lat, me.lng]);
    const [loaded, setLoaded] = useState(false); // the baby pictures have loaded: draw the marker again with them
    const redraw = useRedraw(`${label}|${east}|${loaded}`);
    const moving = useMoving(me); // crawling: the marker is redrawn every frame only while she moves
    return (
        <MarkerAnimated coordinate={pos} anchor={{ x: 0.5, y: 0.5 }} tracksViewChanges={redraw || moving}>
            <View style={{ alignItems: 'center', paddingHorizontal: 6 }}>
                <View style={{ height: BUBBLE_H, justifyContent: 'flex-start' }}>
                    {!!label && <Tag><Text style={tagText} numberOfLines={1}>{label}</Text></Tag>}
                </View>
                <Baby east={east} moving={moving} onLoad={() => setLoaded(true)} />
                <View style={{ height: BUBBLE_H }} />{/* as tall as the bubble, so the icon stays in the marker's middle */}
            </View>
        </MarkerAnimated>
    );
}

// me: { lat, lng } (where her marker is drawn); home: { lat, lng }; address: one short line;
// path: the route left, [{ latitude, longitude }]; oldPath: the last route, drawn faded while she is off it;
// label: the bubble's text; off: she is off the route; bottom: how much of the map the card covers (pixels);
// opened: goes up each time the map screen opens (MapHost), so the map follows her and fits the visit again.
export default function VisitMap({ me, heading, home, address, path, oldPath, label, off, bottom = 0, opened = 0 }) {
    const map = useRef(null);
    const follow = useRef(true); // fit her, the home and the route on every update, until she moves the map by hand
    const fit = () => {
        const pts = [me && { latitude: me.lat, longitude: me.lng }, home && { latitude: home.lat, longitude: home.lng }].filter(Boolean);
        if (path?.length) { const step = Math.max(1, Math.ceil(path.length / 40)); for (let i = 0; i < path.length; i += step) pts.push(path[i]); }
        if (!pts.length || !map.current) return;
        const lats = pts.map((x) => x.latitude), lngs = pts.map((x) => x.longitude);
        // Everything within about 150 m: centre on it at the closest zoom allowed, rather than zooming in further.
        if (Math.max(...lats) - Math.min(...lats) < 0.0014 && Math.max(...lngs) - Math.min(...lngs) < 0.0014) {
            const center = { latitude: (Math.max(...lats) + Math.min(...lats)) / 2, longitude: (Math.max(...lngs) + Math.min(...lngs)) / 2 };
            map.current.animateCamera({ center, zoom: MAX_ZOOM }, { duration: 600 });
        } else {
            map.current.fitToCoordinates(pts, { edgePadding: { top: 100, right: 60, bottom: bottom + 60, left: 60 }, animated: true });
        }
    };
    // Follow her on each update until she pans or zooms by hand.
    useEffect(() => { if (follow.current) fit(); }, [me?.lat, me?.lng, home?.lat, home?.lng, path?.length, bottom]); // eslint-disable-line react-hooks/exhaustive-deps
    // The same map opened again: follow her again and fit this visit.
    useEffect(() => { follow.current = true; fit(); }, [opened]); // eslint-disable-line react-hooks/exhaustive-deps
    const stopFollowing = () => { follow.current = false; };
    const recenter = () => { follow.current = true; fit(); };

    const homeRedraw = useRedraw(`${home?.lat}|${home?.lng}|${address}`);
    const start = home ?? me;

    return (
        <View style={{ flex: 1, backgroundColor: M.surfaceContainer }}>
            <MapView ref={map} provider={PROVIDER_GOOGLE} style={{ flex: 1 }} customMapStyle={MAP_STYLE}
                showsUserLocation={false} showsMyLocationButton={false} showsPointsOfInterest={false} showsBuildings={false} showsTraffic={false}
                showsCompass={false} toolbarEnabled={false} rotateEnabled={false} pitchEnabled={false}
                onPanDrag={stopFollowing} onTouchStart={stopFollowing}
                initialRegion={start ? { latitude: start.lat, longitude: start.lng, latitudeDelta: 0.03, longitudeDelta: 0.03 }
                    : { latitude: 12.9716, longitude: 77.5946, latitudeDelta: 0.3, longitudeDelta: 0.3 }}>
                {off && oldPath?.length > 1 && (
                    <Polyline coordinates={oldPath} strokeColor="#9AA2C4" strokeWidth={5} lineDashPattern={[8, 8]} lineCap="round" lineJoin="round" />
                )}
                {!off && path?.length > 1 && <Polyline coordinates={path} strokeColor={BLUE} strokeWidth={6} lineCap="round" lineJoin="round" />}

                {home && (
                    <Marker coordinate={{ latitude: home.lat, longitude: home.lng }} anchor={{ x: 0.5, y: 1 }} tracksViewChanges={homeRedraw}>
                        <View style={{ alignItems: 'center', padding: 6 }}>
                            <Tag maxWidth={230}>
                                <Text style={[tagText, { fontWeight: '700' }]}>Home</Text>
                                {!!address && <View style={{ width: 1, height: 12, backgroundColor: 'rgba(255,255,255,0.4)', marginHorizontal: 8 }} />}
                                {!!address && <Text style={[tagText, { fontWeight: '400', flexShrink: 1 }]} numberOfLines={1}>{address}</Text>}
                            </Tag>
                            <View style={[{ marginTop: 4, width: 36, height: 36, borderRadius: 18, backgroundColor: BLUE, borderWidth: 2, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }, shadow]}>
                                <Icon name="home" size={18} color="#FFFFFF" filled />
                            </View>
                            <View style={{ width: 0, height: 0, borderLeftWidth: 5, borderRightWidth: 5, borderTopWidth: 6, borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: BLUE }} />
                        </View>
                    </Marker>
                )}

                {me && <Rider me={me} label={label} heading={heading} />}
            </MapView>

            <Pressable onPress={recenter} accessibilityRole="button" accessibilityLabel="Show you, the home and the route again"
                style={[{ position: 'absolute', right: 16, bottom: bottom + 16, width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' }, shadow]}>
                <Icon name="crosshair" size={22} color={GREEN} />
            </Pressable>
        </View>
    );
}
