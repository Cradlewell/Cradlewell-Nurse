// The nurse must keep her location on to use the app. On every signed-in screen (Home, the tabs, settings, chats), when
// the phone's location is off or the app may not use it, the phone's own pop-up comes up at once:
//  - location switched off: Android's "Turn on location?" (No thanks / Turn on);
//  - not allowed: Android's "Allow Cradlewell Nurse to access this device's location?".
// Yes: the app goes on. No thanks / Don't allow: the app closes; opened again, the same pop-up comes up.
// Meanwhile the phone's pop-up keeps her from using the app. Only when the phone will not show its pop-up any more
// (she chose "Don't allow" twice) does our own message come up, with Open settings and Cancel.
// Checked every few seconds and each time the app comes back to the front.
import Constants from 'expo-constants';
import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, BackHandler, Linking, Modal, Platform, Text, View } from 'react-native';
import { Button, cardStyle, IconTile, M, RADIUS, T } from './ui';

const EVERY_MS = 3000;
const NO_POPUP_MS = 700; // a "no" this fast: Android could not show its pop-up (no Google services); she did not say no

// 'ok' | 'off' (the phone's location is switched off) | 'denied' (this app may not use it)
async function locationState() {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { state: 'denied', canAsk: perm.canAskAgain };
    if (!await Location.hasServicesEnabledAsync()) return { state: 'off' };
    return { state: 'ok' };
}

// The phone's own pop-up for this state. true: she said yes; false: she said no; null: the phone has no pop-up for it.
async function phonePopup(loc) {
    if (loc.state === 'denied' && loc.canAsk) return (await Location.requestForegroundPermissionsAsync()).status === 'granted';
    if (loc.state === 'off' && Platform.OS === 'android') {
        const t = Date.now();
        try {
            await Location.enableNetworkProviderAsync();
            return true;
        } catch {
            if (Date.now() - t > NO_POPUP_MS) return false;
            await Linking.sendIntent('android.settings.LOCATION_SOURCE_SETTINGS').catch(() => {}); // the phone's Location page
            return true;
        }
    }
    return null;
}

// Close the app. Android closes itself after a no; an iPhone cannot close an app, and a browser shows our message
// first (its Cancel leaves the page).
const canExit = Platform.OS === 'android';
// Expo Go (testing only): its own "already granted to another Expo experience" box does not work with this check, so the
// check is off there; the map asks for location when it opens. The installed app always checks.
const expoGo = Constants.executionEnvironment === 'storeClient';
const web = Platform.OS === 'web';
const exit = () => (web ? window.location.replace('about:blank') : BackHandler.exitApp());
const OK = { state: 'ok' };

export default function LocationGate({ active: on }) {
    const active = on && !expoGo;
    const [loc, setLoc] = useState(null); // null: not checked yet (nothing shown)
    const [noPopup, setNoPopup] = useState(false); // the phone has no pop-up for this: our message
    const [refused, setRefused] = useState(false); // browser: Turn on got a no without asking her
    const asking = useRef(false);

    const check = useCallback(async () => {
        const now = await locationState().catch(() => OK);
        setLoc(now);
        if (now.state === 'ok') { setNoPopup(false); setRefused(false); }
        if (now.state === 'ok' || asking.current || AppState.currentState !== 'active') return;
        // A browser asks only when she taps Turn on: asked on its own every few seconds, Chrome blocks the site.
        if (web) return setNoPopup(true);
        asking.current = true;
        try {
            const yes = await phonePopup(now).catch(() => null);
            if (yes === false && canExit) return exit();
            setNoPopup(yes !== true);
        } finally {
            asking.current = false;
        }
        setLoc(await locationState().catch(() => OK));
    }, []);

    useEffect(() => {
        if (!active) return;
        const first = setTimeout(check);
        let timer = setInterval(check, EVERY_MS);
        const sub = AppState.addEventListener('change', (s) => {
            clearInterval(timer);
            if (s === 'active') { check(); timer = setInterval(check, EVERY_MS); }
        });
        return () => { clearTimeout(first); clearInterval(timer); sub.remove(); };
    }, [active, check]);

    // Browser: the browser's own box (or, when the site is blocked, what to do); phone: the app's settings page.
    const turnOn = async () => {
        if (!web) return Linking.openSettings();
        const r = await Location.requestForegroundPermissionsAsync().catch(() => null);
        setRefused(r?.status !== 'granted');
        check();
    };

    // Only our own message: while the phone's pop-up (or Expo Go's) is up, a layer of ours on top would take its taps,
    // and that pop-up already keeps her from using the app.
    const show = active && !!loc && loc.state !== 'ok' && noPopup;
    return (
        <Modal animationType="fade" transparent visible={show} onRequestClose={canExit ? exit : () => {}} statusBarTranslucent>
            <View style={{ flex: 1, backgroundColor: 'rgba(14,58,102,0.45)', justifyContent: 'center', alignItems: 'center', paddingHorizontal: 24 }}>
                {noPopup && (
                    <View style={[cardStyle, { borderRadius: RADIUS.card * 1.75, backgroundColor: M.surfaceHigh, padding: 24, width: '100%', maxWidth: 420, alignItems: 'center', rowGap: 16 }]}
                        accessibilityViewIsModal>
                        <IconTile name="map-pin" tone="warning" size={56} />
                        <Text style={[T.headlineSmall, { textAlign: 'center' }]} accessibilityRole="header">Allow location</Text>
                        <Text style={[T.bodyMedium, { textAlign: 'center' }]} accessibilityLiveRegion="polite">
                            {web ? 'Cradlewell Nurse needs your location to work. Tap Turn on and allow it.'
                                : 'Cradlewell Nurse needs your location to work. Open settings, tap Permissions, then Location, and allow it.'}
                        </Text>
                        {refused && (
                            <Text style={[T.bodyMedium, { textAlign: 'center', color: M.error }]} accessibilityLiveRegion="assertive">
                                {!window.isSecureContext
                                    ? 'The browser gives location only to a secure page. Open the app at http://localhost:8081 or an https:// address.'
                                    : 'Your browser has blocked location for this site. Click the icon left of the web address, set Location to Allow, then tap Turn on again.'}
                            </Text>
                        )}
                        <View style={{ flexDirection: 'row', columnGap: 12, alignSelf: 'stretch', marginTop: 4 }}>
                            {(canExit || web) && <Button title="Cancel" kind="outline" onPress={exit} style={{ flex: 1 }} accessibilityLabel="Cancel and close the app" />}
                            <Button title={web ? 'Turn on' : 'Open settings'} icon={web ? 'navigate' : 'settings'} onPress={turnOn} style={{ flex: 1 }} />
                        </View>
                    </View>
                )}
            </View>
        </Modal>
    );
}
