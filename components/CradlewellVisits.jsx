// This nurse's Cradlewell visits (from the Cradlewell server).
// Loads when the screen opens, every 15 seconds while it is open, and when the app comes back to the front.
import { useCallback, useState } from 'react';
import { getVisits } from '../services/cradlewell';
import { useLiveRefresh } from './ui';

// { data, error, load }: data is what getVisits() answers; load() fetches again (after a check-in or check-out).
export function useCradlewellVisits() {
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);

    const load = useCallback(() => getVisits().then((d) => {
        setData(d);
        setError(null);
    }, (e) => setError(e.message)), []);

    useLiveRefresh(load);
    return { data, error, load };
}
