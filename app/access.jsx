// Before the app opens: is she an approved nurse whose mobile number and email match a Cradlewell nurse? Yes: the tabs
// open. No: the right screen (waiting for approval, not set up, sign in again, no connection), checked again from its
// button and each time the app comes back to the front. Its own page, so the tabs never have to be swapped out for it.
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import AccessGate from '../components/AccessGate';
import { openLaunchNotification } from '../context/notificationcontext';
import { checkAccess } from '../services/cradlewell';

export default function Access() {
    const [access, setAccess] = useState(null); // null: checking (spinner)
    const check = useCallback(() => {
        setAccess(null);
        checkAccess().then(setAccess);
    }, []);

    useEffect(() => { checkAccess().then(setAccess); }, []);
    useEffect(() => {
        if (!access?.ok) return;
        router.replace('/(tabs)');
        openLaunchNotification(); // a notification tap that opened the app goes where it points, after the tabs
    }, [access]);
    useEffect(() => {
        if (!access || access.ok) return;
        const sub = AppState.addEventListener('change', (s) => { if (s === 'active') check(); });
        return () => sub.remove();
    }, [access, check]);

    return <AccessGate access={access?.ok ? null : access} onRetry={check} />;
}
