import { Tabs, useSegments } from 'expo-router';
import React, { useEffect } from 'react';
import { AppState, View } from 'react-native';
import Toast from 'react-native-toast-message';
import CustomTabBar from '../../components/CustomTabBar';
import { pageCancel, pageDown, pageUp, unpin } from '../../components/tabBarHide';
import { applyApprovedChange } from '../../services/profilechange';

// Profile changes the care team approved are saved to her profile when the app opens or comes back to the front.
const saveApproved = () => applyApprovedChange().then(
    (saved) => saved && Toast.show({ type: 'success', text1: 'Your approved profile changes are saved' }),
    (e) => console.log('Approved profile change not saved yet:', e?.message),
);

// Reached through /access, which lets in only an approved nurse whose details match a Cradlewell nurse.
export default function TabsLayout() {
  useEffect(() => {
    saveApproved();
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') saveApproved(); });
    return () => sub.remove();
  }, []);
  // The tab open now ('index' = Home); a new tab brings the bar back.
  const tab = useSegments()[1] ?? 'index';
  useEffect(() => { unpin(); }, [tab]);
  // A tap on a tab other than Home hides the bar until she leaves the tab; scrolling does not (components/tabBarHide.js).
  // Pointer events: a mouse click in the browser. onTouchCancel: the list took over the touch to scroll it.
  const up = (e) => pageUp(e, tab === 'index');
  return (
    <View style={{ flex: 1 }} onTouchStart={pageDown} onTouchEnd={up} onTouchCancel={pageCancel}
      onPointerDown={pageDown} onPointerUp={up} onPointerCancel={pageCancel}>
    {/* history: Back goes to the tab she was on before, not straight to Home. */}
    <Tabs backBehavior='history' tabBar={(props) => <CustomTabBar {...props} />}>
      <Tabs.Screen name='index' options={{ headerShown: false }} />
      <Tabs.Screen name='slots' options={{ headerShown: false }} />
      <Tabs.Screen name='attendance' options={{ headerShown: false }} />
      <Tabs.Screen name='leave' options={{ headerShown: false }} />
      <Tabs.Screen name='settings' options={{ headerShown: false }} />
    </Tabs>
    </View>
  );
}
