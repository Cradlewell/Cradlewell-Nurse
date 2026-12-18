// Back (the phone's Back button on Android, and the ← arrows):
// - first undoes what she changed on the screen, newest first (a filter, a month, a chosen day: useBackState);
// - then a screen opened from a tab goes one screen back; a tab (back at how it opened) goes to Home;
// - after MAX_BACK presses in a row, or with nowhere left to go, straight to Home;
// - on Home: a small "Press back again to exit" message; a second press within EXIT_MS closes the app.
// Opening any screen or tab starts the count again. Sign-in and start-up screens keep the normal Back.
import { StackActions } from '@react-navigation/native';
import { router, useNavigationContainerRef, usePathname, useSegments } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Platform } from 'react-native';
import Toast from 'react-native-toast-message';

const MAX_BACK = 5;
const EXIT_MS = 2000;
const APP = ['(tabs)', '(others)', '(settings)'];

let backs = 0;      // Back presses in a row
let byBack = false; // the next screen change comes from Back
let lastPress = 0;
let home = null;    // jumps to Home (set by useBackButton, which has the navigator)
let path = '/';     // the screen open now
const steps = [];   // changes she made on screens: { key: the screen's path, undo }

// Undoes the newest change on the screen open now. False when there is none.
export function undoStep() {
    const top = steps[steps.length - 1];
    if (!top || top.key !== path) return false;
    if (!top.keep) steps.pop(); // a useBackClose step stays until what it closes is closed
    top.undo();
    return true;
}

// While open is true, Back calls close instead of leaving the screen: cancel an edit, drop a chosen file,
// close a calendar, ask before throwing away a changed form.
export function useBackClose(open, close) {
    const fn = useRef(close);
    useEffect(() => { fn.current = close; });
    useEffect(() => {
        if (!open) return undefined;
        const step = { key: path, keep: true, undo: () => fn.current() };
        steps.push(step);
        return () => { const i = steps.indexOf(step); if (i >= 0) steps.splice(i, 1); };
    }, [open]);
}

// useState whose changes Back undoes one at a time. The third value sets without a Back step
// (the screen following its link, or putting things right after an error).
export function useBackState(initial) {
    const [value, setValue] = useState(initial);
    const now = useRef(value);
    useEffect(() => { now.current = value; }, [value]);
    const set = useCallback((next) => {
        const prev = now.current;
        const v = typeof next === 'function' ? next(prev) : next;
        if (Object.is(v, prev)) return;
        steps.push({ key: path, undo: () => { now.current = prev; setValue(prev); } });
        now.current = v;
        setValue(v);
    }, []);
    const quiet = useCallback((next) => {
        const v = typeof next === 'function' ? next(now.current) : next;
        now.current = v;
        setValue(v);
    }, []);
    return [value, set, quiet];
}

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
    if (backs <= MAX_BACK && undoStep()) return true; // one change undone, same screen
    byBack = true;
    if (backs > MAX_BACK || group === '(tabs)' || !router.canGoBack()) home?.();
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
    // Leaving a screen by Back, or going to another tab, forgets the changes on the screens left behind.
    useEffect(() => {
        path = pathname;
        if (!byBack || pathname === '/') backs = 0;
        if (byBack || segs.current[0] === '(tabs)') {
            for (let i = steps.length - 1; i >= 0; i--) if (steps[i].key !== pathname) steps.splice(i, 1);
        }
        byBack = false;
    }, [pathname]);

    // Added again on every screen change so it is the newest Back listener: Android asks the newest first,
    // and the navigator adds its own after the app has started.
    useEffect(() => {
        const sub = BackHandler.addEventListener('hardwareBackPress', () => goBack(segs.current));
        return () => sub.remove();
    }, [pathname]);
}
