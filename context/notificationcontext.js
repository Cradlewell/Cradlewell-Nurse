import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { createContext, useEffect, useRef } from "react";
import { Platform } from "react-native";

const NotificationContext = createContext(undefined);

export const NotificationProvider = ({ children }) => {
    const notificationListener = useRef();
    const responseListener = useRef();

    useEffect(() => {
        notificationListener.current = Notifications.addNotificationReceivedListener((notification) => {
            console.log("🔔 Notification Received: ", notification);
            console.log("badge for testing", notification.request.content.badge);
        });
        responseListener.current = Notifications.addNotificationResponseReceivedListener((response) => {
            console.log(
                "🔔 Notification Response: ",
                JSON.stringify(response, null, 2),
                JSON.stringify(response.notification.request.content.data, null, 2)
            );

            if (Platform.OS === 'android') {
                const data = response?.notification?.request?.content?.data;
                // Cradlewell: a family's message opens that chat; a new visit opens Slots; travel bill news opens Travel allowance; a check-in / check-out reminder opens Attendance (today's visits).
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
        });

        return () => {
            notificationListener.current?.remove();
            responseListener.current?.remove();
        };
    }, []);

    return (
        <NotificationContext.Provider value={{}}>
            {children}
        </NotificationContext.Provider>
    )
}