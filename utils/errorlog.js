// Errors in the live app (a release build), sent to the nurse server (POST /api/app/nurse/error), where the care team
// sees them on /admin (App errors). Each one is kept on the phone first (at most 10), so a crash that closes the app is
// sent at its next start, and one that happens offline is sent once it is back online. Not in development builds.
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

const KEY = 'error-log', MAX = 10;
const BASE = process.env.EXPO_PUBLIC_CRADLEWELL_URL;
let screen = '', sending = false;

// The screen she is on (the root layout keeps it up to date), sent with each error.
export const setErrorScreen = (path) => { screen = path; };

// kind: 'crash' (the app closes), 'error' (nothing caught it) or 'screen' (a screen failed to draw).
export async function reportError(error, kind = 'error') {
    if (__DEV__) return;
    try {
        const e = {
            kind, message: String(error?.message ?? error).slice(0, 500), stack: String(error?.stack ?? '').slice(0, 3000), screen,
            at: new Date().toISOString(), version: Constants.expoConfig?.version ?? '', device: `${Platform.OS} ${Platform.Version}`,
        };
        const list = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
        if (list.some((x) => x.message === e.message && x.screen === e.screen)) return; // the same one is already waiting
        await AsyncStorage.setItem(KEY, JSON.stringify([...list, e].slice(-MAX)));
    } catch { return; }
    sendErrors();
}

// Sends what is waiting; on success those are removed (errors added meanwhile stay for next time).
export async function sendErrors() {
    if (__DEV__ || sending || !BASE) return;
    sending = true;
    try {
        const list = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
        if (!list.length) return;
        const token = await AsyncStorage.getItem('cw-token');
        const r = await fetch(`${BASE}/api/app/nurse/error`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
            body: JSON.stringify({ errors: list }),
        });
        if (!r.ok) return;
        const now = JSON.parse((await AsyncStorage.getItem(KEY)) ?? '[]');
        const sent = new Set(list.map((x) => x.at + x.message));
        await AsyncStorage.setItem(KEY, JSON.stringify(now.filter((x) => !sent.has(x.at + x.message))));
    } catch {
        // offline or the server is down: tried again at the next start or error
    } finally {
        sending = false;
    }
}

// Errors nothing caught: kept and sent, then the usual handling (a fatal one closes the app; it waits up to a second for
// the error to be saved first).
export function catchUncaughtErrors() {
    const before = globalThis.ErrorUtils?.getGlobalHandler?.();
    if (!before) return; // the browser build has none
    globalThis.ErrorUtils.setGlobalHandler((error, isFatal) => {
        const saved = reportError(error, isFatal ? 'crash' : 'error');
        if (!isFatal) return before(error, isFatal);
        Promise.race([saved, new Promise((r) => setTimeout(r, 1000))]).finally(() => before(error, isFatal));
    });
}
