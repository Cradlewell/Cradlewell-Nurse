// True while she is on the move (the baby on the map crawls), false once her position has stayed put for STILL_MS.
// The phone reports her position at most every 3 s and 5 m (visit-map.jsx), and in traffic or on foot often less
// often, so a gap of a few seconds still counts as moving. A change under MIN_METRES is GPS jitter, not a step.
import { useEffect, useRef, useState } from 'react';

const STILL_MS = 10000;
const MIN_METRES = 3;

// Metres between two { lat, lng } points (flat, fine for a few metres).
const apart = (a, b) => Math.hypot((b.lat - a.lat) * 110540, (b.lng - a.lng) * 111320 * Math.cos((a.lat * Math.PI) / 180));

export function useMoving(me) {
    const [moving, setMoving] = useState(false);
    const last = useRef(null); // the last position that counted as a step
    const timer = useRef(null);
    const lat = me?.lat, lng = me?.lng;
    useEffect(() => {
        if (lat == null || lng == null) return;
        const at = { lat, lng };
        if (!last.current) { last.current = at; return; } // where she is when the map opens is not a step
        if (apart(last.current, at) < MIN_METRES) return;
        last.current = at;
        setMoving(true);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setMoving(false), STILL_MS);
    }, [lat, lng]);
    useEffect(() => () => clearTimeout(timer.current), []);
    return moving;
}
