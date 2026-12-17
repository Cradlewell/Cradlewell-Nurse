// One Google map per app session. MapHost (in app/_layout.jsx) makes the map the first time a screen shows one and
// keeps it for as long as the app runs: closing the map screen only moves it off screen, and opening it again (for the
// same visit or another) brings back that same map, so it is never loaded twice.
// A screen shows it with <SharedMap {...VisitMap props} overlay={…} />: an empty space the map is laid over exactly,
// once the screen has slid in. overlay (e.g. the card at the bottom) is drawn over the map, in the same place.
import { useFocusEffect, useNavigation } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import VisitMap from './VisitMap';

const Host = createContext(null);
const SLIDE_MS = 320; // the screen's slide-in: the map appears when it is done, so it does not jump ahead of the screen

export function MapHost({ children }) {
    // null until a screen first asks for the map; then { props, overlay, frame, shown, opened } for the rest of the session.
    const [map, setMap] = useState(null);
    const box = useRef(null);
    // Stable functions, so screens that use them do not re-render when the map changes.
    const host = useMemo(() => ({
        update: (patch) => setMap((m) => ({ shown: false, opened: 0, frame: null, ...(m ?? {}), ...patch })),
        open: () => setMap((m) => ({ ...(m ?? {}), shown: true, opened: (m?.opened ?? 0) + 1 })),
        close: () => setMap((m) => (m ? { ...m, shown: false } : m)),
        // Where the host itself is on screen, so a slot's place can be given relative to it.
        measure: (cb) => box.current?.measureInWindow?.(cb),
    }), []);

    const f = map?.frame;
    const on = !!(map?.shown && f);
    return (
        <Host.Provider value={host}>
            <View ref={box} collapsable={false} style={{ flex: 1 }}>
                {children}
                {map && (
                    // Off screen (not removed) while no screen shows it.
                    <View pointerEvents={on ? 'box-none' : 'none'}
                        style={{ position: 'absolute', top: on ? f.y : 0, left: on ? f.x : -10000, width: f?.width || 360, height: f?.height || 640 }}>
                        <VisitMap {...(on ? map.props : {})} opened={map.opened} />
                        {on && map.overlay}
                    </View>
                )}
            </View>
        </Host.Provider>
    );
}

// The screen's side: where the map goes, what it shows, and what is drawn over it.
export function SharedMap({ overlay, ...props }) {
    const host = useContext(Host);
    const navigation = useNavigation();
    const slot = useRef(null);

    // Every render: the latest map props and overlay (host.update does not re-render this screen).
    useEffect(() => { host?.update({ props, overlay }); });

    const place = useCallback(() => {
        host?.measure((hx, hy) => slot.current?.measureInWindow?.((x, y, width, height) => {
            if (width && height) host.update({ frame: { x: x - hx, y: y - hy, width, height } });
        }));
    }, [host]);

    // Shown while this screen is in front; taken off as soon as it starts to close.
    useFocusEffect(useCallback(() => {
        const t = setTimeout(() => { place(); host?.open(); }, SLIDE_MS);
        return () => { clearTimeout(t); host?.close(); };
    }, [host, place]));
    useEffect(() => navigation.addListener('beforeRemove', () => host?.close()), [navigation, host]);

    return <View ref={slot} collapsable={false} style={{ flex: 1 }} onLayout={place} />;
}
