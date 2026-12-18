import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { createContext, useEffect, useRef } from "react";
import { Platform } from "react-native";

const NotificationContext = createContext(undefined);

// Where a tapped notification opens. Cradlewell: a family's message opens that chat; a new visit opens Slots; travel bill
// news opens Travel allowance; a check-in / check-out reminder opens Attendance (today's visits).
export function openNotification(response) {
    const data = response?.notification?.request?.content?.data;
    if (data?.type === 'chat' && data?.customerId) {
        router.navigate({ pathname: '/chat', params: { customer: data.customerId } });
    }
    else if (data?.type === "slotReminder" || data?.kind === 'new') {
        router.replace('/slots');
    }
    else if (data?.kind === 'travel') { // a travel bill approved, sent back or paid; bills not submitted
        router.navigate('/travel');
    }
    else {
        router.replace('/attendance');
    }
}

// A tap that opened the app while it was closed: the splash and access check come first, so this runs once the access
// check lets her in (app/access.jsx). Once per app start; the phone then forgets the tap.
let launchChecked = false;
export async function openLaunchNotification() {
    if (launchChecked || Platform.OS === 'web') return;
    launchChecked = true;
    const response = await Notifications.getLastNotificationResponseAsync().catch(() => null);
    if (!response) return;
    Notifications.clearLastNotificationResponse?.();
    openNotification(response);
}

export const NotificationProvider = ({ children }) => {
    const responseListener = useRef();

    useEffect(() => {
        responseListener.current = Notifications.addNotificationResponseReceivedListener(openNotification);
        return () => responseListener.current?.remove();
    }, []);

    return (
        <NotificationContext.Provider value={{}}>
            {children}
        </NotificationContext.Provider>
    )
}
