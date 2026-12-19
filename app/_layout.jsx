import { useFonts } from 'expo-font';
import { useEffect } from 'react';
import Toast from 'react-native-toast-message';

import { router, Stack, usePathname, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { ActivityIndicator, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AuthProvider } from '../context/authcontext';
import { NetworkProvider } from '../context/networkcontext';
import { NotificationProvider } from '../context/notificationcontext';

import { useBackButton } from '../components/BackButton';
import { Icon } from '../components/Icon';
import LocationGate from '../components/LocationGate';
import { MapHost } from '../components/MapHost';
import { APP_MAX, M } from '../components/ui';
import NetworkModal from './../components/modals/network';
import { catchUncaughtErrors, reportError, sendErrors, setErrorScreen } from '../utils/errorlog';

import 'react-native-reanimated';
import '../services/livelocation'; // its background task must be defined as the app's code loads

// Toasts: a light card with a coloured icon and edge for the kind, above the navigation bar.
function Snack({ text1, text2, kind }) {
  const icon = { success: ['check-circle', M.success], error: ['warning-circle', M.error], info: ['info', M.primary] }[kind];
  return (
    <View style={{ width: '92%', minHeight: 52, borderRadius: 12, backgroundColor: M.surfaceLowest, borderWidth: 1, borderColor: M.outlineVariant, borderLeftWidth: 4, borderLeftColor: icon[1], paddingHorizontal: 16, paddingVertical: 12,
      flexDirection: 'row', alignItems: 'center', columnGap: 12, elevation: 4, shadowColor: '#0E3A66', shadowOpacity: 0.1, shadowRadius: 10, shadowOffset: { width: 0, height: 3 } }} accessibilityLiveRegion="polite">
      <Icon name={icon[0]} size={22} color={icon[1]} filled />
      <View style={{ flex: 1 }}>
        <Text style={{ color: M.onSurface, fontFamily: 'jakartaMedium', fontSize: 14, lineHeight: 20 }}>{text1}</Text>
        {!!text2 && <Text style={{ color: M.onSurfaceVariant, fontFamily: 'jakarta', fontSize: 13, lineHeight: 18 }}>{text2}</Text>}
      </View>
    </View>
  );
}
const TOASTS = {
  success: (p) => <Snack {...p} kind="success" />,
  error: (p) => <Snack {...p} kind="error" />,
  info: (p) => <Snack {...p} kind="info" />,
};

// Live-app errors go to the nurse server (utils/errorlog.js): set up once as the app loads, and what is waiting from
// last time (a crash, or an error while offline) is sent now.
catchUncaughtErrors();
sendErrors();

// A screen that failed to draw: a plain message and Try again, in place of a blank or red screen. Expo Router shows it
// for every screen under this layout.
export function ErrorBoundary({ error, retry }) {
  useEffect(() => { reportError(error, 'screen'); }, [error]);
  return (
    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32, rowGap: 12, backgroundColor: M.surface }}>
      <Icon name="warning-circle" size={40} color={M.error} />
      <Text style={{ color: M.onSurface, fontFamily: 'jakartaBold', fontSize: 18, textAlign: 'center' }}>Something went wrong</Text>
      <Text style={{ color: M.onSurfaceVariant, fontFamily: 'jakarta', fontSize: 14, lineHeight: 20, textAlign: 'center' }}>
        {"This screen didn't load. We've been told about it. Please try again."}
      </Text>
      <Pressable onPress={retry} accessibilityRole="button" style={({ pressed }) => ({ marginTop: 8, minHeight: 48, paddingHorizontal: 24,
        borderRadius: 24, justifyContent: 'center', backgroundColor: M.primary, opacity: pressed ? 0.85 : 1 })}>
        <Text style={{ color: '#fff', fontFamily: 'jakartaMedium', fontSize: 15 }}>Try again</Text>
      </Pressable>
    </View>
  );
}

const SIGNED_IN = ['(tabs)', '(settings)', '(others)'];

export default function RootLayout() {
  const [loaded] = useFonts({
    // Roboto (Material 3), under the font names the screens use (components/ui.jsx).
    jakarta: require('@expo-google-fonts/roboto/400Regular/Roboto_400Regular.ttf'),
    jakartaMedium: require('@expo-google-fonts/roboto/500Medium/Roboto_500Medium.ttf'),
    jakartaBold: require('@expo-google-fonts/roboto/700Bold/Roboto_700Bold.ttf'),
  })
  const insets = useSafeAreaInsets();
  const wide = useWindowDimensions().width > APP_MAX; // tablet, phone on its side, browser
  useBackButton(); // Android Back: screens, then Home, then "press again to exit" (components/BackButton.js)
  const path = usePathname();
  useEffect(() => { setErrorScreen(path); }, [path]); // sent with an error, so we know where it happened
  const signedIn = SIGNED_IN.includes(useSegments()[0]); // past sign-in and the access check

  // Every start shows the splash screen; it then opens Login, or the app when the nurse is signed in.
  useEffect(() => {
    router.replace('/(onboarding)/screens');
  }, []);

  // While the app starts: a plain spinner, no logo or coloured background.
  if (!loaded) {
    return (
      <View style={{ flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: M.surface }}>
        <ActivityIndicator size="large" color={M.primary} />
      </View>
    )
  };

  return (
    <>
        <NetworkProvider>
          {/* The app column: full width on a phone; on a wider screen centred at APP_MAX on a soft blue-grey ground. */}
          <View style={{ flex: 1, backgroundColor: wide ? M.surfaceDim : M.surface, alignItems: 'center' }}>
          <View style={[{ flex: 1, width: '100%', maxWidth: APP_MAX, overflow: 'hidden', backgroundColor: M.surface },
            wide && { borderLeftWidth: 1, borderRightWidth: 1, borderColor: M.outlineVariant }]}>
          <AuthProvider>
            <NotificationProvider>
              {/* One Google map for the whole session, laid over the screen that shows it (components/MapHost.jsx). */}
              <MapHost>
              <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: M.surface } }}>
                <Stack.Screen name='(onboarding)' />
                <Stack.Screen name='(auth)' />
                <Stack.Screen name="access" />
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name='(settings)' />
                <Stack.Screen name='(others)' />
              </Stack>
              </MapHost>
              <LocationGate active={signedIn} />
              <NetworkModal />
              <StatusBar style="dark" />
            </NotificationProvider>
          </AuthProvider>
          <Toast position="bottom" config={TOASTS} bottomOffset={Math.max(insets.bottom, 12) + 96} />
          </View>
          </View>
        </NetworkProvider>
    </>
  );
}
