// Back (the phone's Back button on Android, and the ← arrow on the tabs):
// - goes to the screen she was on before, tab or screen, up to MAX_BACK presses in a row;
//   after that, or with nowhere left to go, straight to Home;
// - on Home: a small "Press back again to exit" message; a second press within EXIT_MS closes the app.
// Opening any screen or tab starts the count again. Sign-in and start-up screens keep the normal Back.
import { StackActions } from '@react-navigation/native';
import { router, useNavigationContainerRef, usePathname, useSegments } from 'expo-router';
import { useEffect, useRef } from 'react';
import { BackHandler, Platform } from 'react-native';
import Toast from 'react-native-toast-message';

const MAX_BACK = 5;
const EXIT_MS = 2000;
const APP = ['(tabs)', '(others)', '(settings)'];

let backs = 0;      // Back presses in a row
let byBack = false; // the next screen change comes from Back
let lastPress = 0;
let home = null;    // jumps to Home (set by useBackButton, which has the navigator)

// One step back. Returns false only on screens that keep the normal Back.
export function goBack(segments) {
    const group = segments[0];
    if (!APP.includes(group)) return false;
    const onHome = group === '(tabs)' && (segments[1] ?? 'index') === 'index';
    if (onHome) {
        if (Platform.OS === 'web') return true; // a browser tab cannot be closed
        const now = Date.now();
        if (now - lastPress < EXIT_MS) { BackHandler.exitApp(); return true; }
        lastPress = now;
        Toast.show({ type: 'info', text1: 'Press back again to exit', visibilityTime: EXIT_MS });
        return true;
    }
    backs += 1;
    byBack = true;
    if (backs > MAX_BACK || !router.canGoBack()) home?.();
    else router.back();
    return true;
}

export function useBackButton() {
    const segments = useSegments();
    const pathname = usePathname();
    const nav = useNavigationContainerRef();
    const segs = useRef(segments);

    useEffect(() => {
        segs.current = segments;
        home = () => {
            // Back to the tabs (closing any screens over them), on Home.
            if (segs.current[0] !== '(tabs)') nav.dispatch(StackActions.popTo('(tabs)', { screen: 'index' }));
            else router.navigate('/');
        };
    }, [segments, nav]);

    // A screen change she made herself (not Back) starts the count again; reaching Home does too.
    useEffect(() => {
        if (!byBack || pathname === '/') backs = 0;
        byBack = false;
    }, [pathname]);

    // Added again on every screen change so it is the newest Back listener: Android asks the newest first,
    // and the navigator adds its own after the app has started.
    useEffect(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => goBack(segs.current));
        return () => sub.remove();
    }, [pathname]);
}
