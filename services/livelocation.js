// Live tracking: the family sees where their nurse is on a map in the Cradlewell app, from 1 hour before a visit until
// she checks in (the server decides: GET /visits answers track { live, start }). While wanted, her phone's GPS position
// is sent every ~3 seconds once she has moved 5 m:
//  - in the background too (phone locked, other app open) when she allows "Allow all the time" and the app is an
//    installed build: Android shows a "Sharing your location" notification meanwhile;
//  - otherwise only while the app is open (Expo Go, the web, or background access refused).
// It stops by itself when the server says it is no longer wanted, and on sign-out.
import Constants from 'expo-constants';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';
import { sendLocation } from './cradlewell';

const TASK = 'cradlewell-live-location';
const EVERY_MS = 3000, EVERY_M = 5;
const native = Platform.OS !== 'web';
const expoGo = Constants.executionEnvironment === 'storeClient'; // Expo Go cannot share location in the background

// 'off' | 'sharing' (in the background too) | 'open' (only while the app is open) | 'denied' (location not allowed;
// components/LocationGate.jsx then keeps the app closed until she turns it on)
let state = 'off';
const setState = (s) => { state = s; };

async function send(coords) {
    try {
        const r = await sendLocation({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy });
        if (!r.live && !r.start) await stopTracking(); // checked in, or the visit's time is over
    } catch (e) {
        console.log('Location not sent:', e.message); // offline for a moment: the next one goes
    }
}

// Background updates arrive here, also when the app is not on screen. Must be defined when the app's code loads.
if (native) {
    TaskManager.defineTask(TASK, async ({ data, error }) => {
        const last = data?.locations?.[data.locations.length - 1];
        if (!error && last) await send(last.coords);
    });
}

let watcher = null; // while the app is open (no background access)
let busy = false;

// Called with GET /visits' track each time visits load (every 15 seconds while a screen is open).
export async function syncTracking(track) {
    if (busy) return;
    busy = true;
    try {
        if (track?.live || track?.start) await startTracking();
        else await stopTracking();
    } catch (e) {
        console.log('Live location:', e.message);
    } finally {
        busy = false;
    }
}

async function startTracking() {
    if (state === 'sharing' || (state === 'open' && watcher)) return;
    if (!await foregroundAllowed()) return setState('denied');
    // One position at once (her starting point may be wanted now), then every ~3 seconds.
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).then((p) => send(p.coords), () => {});
    if (native && !expoGo && await backgroundAllowed()) {
        try {
            await Location.startLocationUpdatesAsync(TASK, {
                accuracy: Location.Accuracy.High, timeInterval: EVERY_MS, distanceInterval: EVERY_M,
                pausesUpdatesAutomatically: false, showsBackgroundLocationIndicator: true, activityType: Location.ActivityType.AutomotiveNavigation,
                foregroundService: { notificationTitle: 'Sharing your location', notificationBody: 'The family can see you on the way to their home.', notificationColor: '#378ADD' },
            });
            return setState('sharing');
        } catch (e) {
            console.log('Background location not started:', e.message);
        }
    }
    watcher ??= await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: EVERY_MS, distanceInterval: EVERY_M }, (p) => send(p.coords));
    setState('open');
}

// Location while the app is open: LocationGate asks for it, and keeps the app closed without it.
async function foregroundAllowed() {
    return (await Location.getForegroundPermissionsAsync()).status === 'granted';
}

// "Allow all the time". Android opens the app's settings page for it; asked once (her answer is then kept).
let askedBackground = false;
async function backgroundAllowed() {
    const now = await Location.getBackgroundPermissionsAsync();
    if (now.status === 'granted') return true;
    if (askedBackground || !now.canAskAgain) return false;
    askedBackground = true;
    return (await Location.requestBackgroundPermissionsAsync()).status === 'granted';
}

export async function stopTracking() {
    watcher?.remove();
    watcher = null;
    if (native && await TaskManager.isTaskRegisteredAsync(TASK).catch(() => false)) {
        await Location.stopLocationUpdatesAsync(TASK).catch(() => {});
    }
    setState('off');
}
