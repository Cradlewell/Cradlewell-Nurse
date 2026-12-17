// Google's encoded polyline (the route line the server sends) into map points [{ latitude, longitude }].
export function decodePolyline(str = '') {
    const points = [];
    let i = 0, lat = 0, lng = 0;
    while (i < str.length) {
        for (const axis of [0, 1]) {
            let shift = 0, result = 0, b;
            do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && i < str.length);
            const d = result & 1 ? ~(result >> 1) : result >> 1;
            if (axis === 0) lat += d; else lng += d;
        }
        points.push({ latitude: lat / 1e5, longitude: lng / 1e5 });
    }
    return points;
}
