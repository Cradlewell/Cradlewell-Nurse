// The visit map in a browser (expo start --web): Google's JavaScript map (EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY), with the
// same look and props as on the phone (VisitMap.jsx), like the family app: her crawling baby with her name and the blue
// "8 mins away" bubble, the family's home with its address, the route as a blue line (dashed and faded while she is
// off it), and a round button
// that fits her, the home and the route on screen again.
// Like on the phone, MapHost keeps this component for the whole session, so Google's map is made once (each map made
// in a browser is a paid Google load) and reused each time the map screen opens.
import { Asset } from 'expo-asset';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Icon } from './Icon';
import { M, T } from './ui';

const KEY = process.env.EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY ?? '';
const INK = '#292D40'; // her name
const BLUE = '#1F7AEC'; // the route, the bubbles and the home pin (as in the family app)
const BABY = require('../assets/images/baby-crawl.png');
const BABY_SRC = Asset.fromModule(BABY).uri; // the picture's web address, whatever form require gives it in
const GREEN = '#2F9E5B';
const MAX_ZOOM = 17;
const FONT = 'Roboto, system-ui, -apple-system, "Segoe UI", sans-serif';
const HOUSE = 'M224 120v96a8 8 0 0 1-8 8h-56a8 8 0 0 1-8-8v-52a4 4 0 0 0-4-4h-40a4 4 0 0 0-4 4v52a8 8 0 0 1-8 8H40a8 8 0 0 1-8-8v-96a16 16 0 0 1 4.69-11.31l80-80a16 16 0 0 1 22.62 0l80 80A16 16 0 0 1 224 120';
// The same soft map as on the phone: grey roads on a light ground, no places.
const STYLE = [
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

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const svg = (d, size, color) => `<svg width="${size}" height="${size}" viewBox="0 0 256 256" fill="${color}" style="display:block"><path d="${d}"/></svg>`;
const SHADOW = 'box-shadow:0 2px 6px rgba(0,0,0,.2)';
const tag = (inner, maxWidth = 260) => `<div style="display:flex;flex-direction:column;align-items:center">
  <div style="background:${BLUE};color:#fff;border-radius:8px;padding:6px 10px;font:600 12px/16px ${FONT};white-space:nowrap;max-width:${maxWidth}px;overflow:hidden;display:flex;align-items:center;${SHADOW}">${inner}</div>
  <div style="width:0;height:0;border-left:6px solid transparent;border-right:6px solid transparent;border-top:6px solid ${BLUE}"></div></div>`;
const homeHtml = (address) => `<div style="display:flex;flex-direction:column;align-items:center;padding:6px">
  ${tag(`<b>Home</b>${address ? `<span style="width:1px;height:12px;background:rgba(255,255,255,.4);margin:0 8px;flex:none"></span><span style="font-weight:400;overflow:hidden;text-overflow:ellipsis">${esc(address)}</span>` : ''}`, 230)}
  <div style="margin-top:4px;width:36px;height:36px;border-radius:50%;background:${BLUE};border:2px solid #fff;box-sizing:border-box;display:flex;align-items:center;justify-content:center;${SHADOW}">${svg(HOUSE, 18, '#fff')}</div>
  <div style="width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-top:6px solid ${BLUE}"></div></div>`;
// Bubble above and name below take the same height, so the baby's middle sits on her position (like on the phone).
// The picture faces right; going west it is turned round.
const meHtml = (name, label, west) => `<div style="display:flex;flex-direction:column;align-items:center;padding:0 6px">
  <div style="height:40px">${label ? tag(esc(label)) : ''}</div>
  <img src="${BABY_SRC}" width="60" height="48" alt="" draggable="false" style="display:block;object-fit:contain;filter:drop-shadow(0 3px 4px rgba(41,45,64,.4));transform:scaleX(${west ? -1 : 1})" />
  <div style="height:40px;padding-top:4px">${name ? `<div style="background:#fff;border-radius:10px;padding:2px 8px;font:700 12px/16px ${FONT};color:${INK};white-space:nowrap;max-width:160px;overflow:hidden;text-overflow:ellipsis;${SHADOW}">${esc(name)}</div>` : ''}</div></div>`;

// Loads Google's map script once for the whole app.
let loading = null;
function loadGoogle() {
    if (window.google?.maps?.Map) return Promise.resolve(window.google);
    loading ??= new Promise((resolve, reject) => {
        window.__cwMapReady = () => resolve(window.google);
        const s = document.createElement('script');
        s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(KEY)}&loading=async&callback=__cwMapReady`;
        s.async = true;
        s.onerror = () => { loading = null; reject(new Error('Google Maps did not load.')); };
        document.head.appendChild(s);
    });
    return loading;
}

// An HTML marker placed on a spot; ay: '-100%' puts its bottom middle there, '-50%' its middle.
function markerClass(g) {
    return class extends g.maps.OverlayView {
        constructor(ay) { super(); this.div = document.createElement('div'); this.div.style.cssText = `position:absolute;transform:translate(-50%,${ay});`; this.pos = null; }
        onAdd() { this.getPanes().overlayMouseTarget.appendChild(this.div); }
        draw() { const p = this.pos && this.getProjection()?.fromLatLngToDivPixel(this.pos); if (p) { this.div.style.left = `${p.x}px`; this.div.style.top = `${p.y}px`; } }
        onRemove() { this.div.remove(); }
        show(spot, html) { this.pos = new g.maps.LatLng(spot.lat, spot.lng); if (this.div.innerHTML !== html) this.div.innerHTML = html; this.draw(); }
    };
}

export default function VisitMap({ me, heading = 0, name, home, address, path, oldPath, label, off, bottom = 0, opened = 0 }) {
    const box = useRef(null);
    const g = useRef(null); // { google, map, line, oldLine, homeMark, meMark }
    const follow = useRef(true); // fit her, the home and the route on every update, until she moves the map by hand
    const [failed, setFailed] = useState(KEY ? '' : 'Set EXPO_PUBLIC_GOOGLE_MAPS_BROWSER_KEY in .env to see the map here.');
    const [ready, setReady] = useState(false);

    // Google's map: made once, for as long as this component lives (MapHost keeps it for the session).
    useEffect(() => {
        if (!KEY) return undefined;
        let gone = false;
        loadGoogle().then((google) => {
            if (gone || !box.current) return;
            const map = new google.maps.Map(box.current, { center: { lat: 12.9716, lng: 77.5946 }, zoom: 12, disableDefaultUI: true, clickableIcons: false,
                gestureHandling: 'greedy', styles: STYLE, maxZoom: 20 });
            map.addListener('dragstart', () => { follow.current = false; });
            const Mark = markerClass(google);
            g.current = {
                google, map, homeMark: new Mark('-100%'), meMark: new Mark('-50%'),
                line: new google.maps.Polyline({ map, strokeColor: BLUE, strokeWeight: 6, strokeOpacity: 0.9 }),
                oldLine: new google.maps.Polyline({ map, strokeOpacity: 0, icons: [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 1, strokeColor: '#9AA2C4', scale: 3 }, offset: '0', repeat: '14px' }] }),
            };
            setReady(true);
        }).catch((e) => { if (!gone) setFailed(e.message); });
        return () => { gone = true; };
    }, []);

    const fit = () => {
        const m = g.current;
        if (!m) return;
        const pts = [me, home].filter(Boolean);
        if (path?.length) { const step = Math.max(1, Math.ceil(path.length / 40)); for (let i = 0; i < path.length; i += step) pts.push({ lat: path[i].latitude, lng: path[i].longitude }); }
        if (!pts.length) return;
        const lats = pts.map((x) => x.lat), lngs = pts.map((x) => x.lng);
        if (Math.max(...lats) - Math.min(...lats) < 0.0014 && Math.max(...lngs) - Math.min(...lngs) < 0.0014) {
            m.map.setCenter({ lat: (Math.max(...lats) + Math.min(...lats)) / 2, lng: (Math.max(...lngs) + Math.min(...lngs)) / 2 });
            m.map.setZoom(MAX_ZOOM);
        } else {
            const b = new m.google.maps.LatLngBounds();
            pts.forEach((x) => b.extend(x));
            m.map.fitBounds(b, { top: 100, right: 60, bottom: bottom + 60, left: 60 });
        }
    };

    // Markers and lines follow the props; the map follows her until she drags it.
    useEffect(() => {
        const m = g.current;
        if (!ready || !m) return;
        const toLL = (line) => (line ?? []).map((x) => ({ lat: x.latitude, lng: x.longitude }));
        m.line.setPath(off ? [] : toLL(path));
        m.oldLine.setPath(off ? toLL(oldPath) : []);
        if (home) { if (!m.homeMark.getMap()) m.homeMark.setMap(m.map); m.homeMark.show(home, homeHtml(address)); } else m.homeMark.setMap(null);
        if (me) { if (!m.meMark.getMap()) m.meMark.setMap(m.map); m.meMark.show(me, meHtml(name, label, Math.sin((heading * Math.PI) / 180) < -0.2)); } else m.meMark.setMap(null);
        if (follow.current) fit();
    }, [ready, me, home, path, oldPath, off, address, name, label, heading, bottom]); // eslint-disable-line react-hooks/exhaustive-deps

    // The same map opened again: follow her again and fit this visit.
    useEffect(() => { follow.current = true; if (ready) fit(); }, [opened, ready]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <View style={{ flex: 1, backgroundColor: M.surfaceContainer }}>
            <div ref={box} style={{ position: 'absolute', inset: 0 }} />
            {!!failed && (
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', rowGap: 8, padding: 24, paddingBottom: bottom + 24 }}>
                    <Icon name="map" size={40} color={M.onSurfaceVariant} />
                    <Text style={[T.bodyMedium, { color: M.onSurfaceVariant, textAlign: 'center' }]}>{failed}</Text>
                </View>
            )}
            {!failed && (
                <Pressable onPress={() => { follow.current = true; fit(); }} accessibilityRole="button" accessibilityLabel="Show you, the home and the route again"
                    style={{ position: 'absolute', right: 16, bottom: bottom + 16, width: 44, height: 44, borderRadius: 22, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 6px rgba(0,0,0,0.2)' }}>
                    <Icon name="crosshair" size={22} color={GREEN} />
                </Pressable>
            )}
        </View>
    );
}
