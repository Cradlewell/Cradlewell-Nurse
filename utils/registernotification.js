import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

Notifications.setNotificationHandler({
    handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true
    })
});

export async function registerForPushNotificationsAsync() {
    if (Platform.OS === 'android') {
        // Expo Go on Android rejects this (no push support since SDK 53); asking permission below still works.
        await Notifications.setNotificationChannelAsync("default", {
            name: 'default',
            importance: AndroidImportance.MAX,
            vibrationPattern: [0, 250, 250, 250],
            lightColor: "#FF231F7C"
        }).catch(() => {});
    }

    if (Device.isDevice) {
        const { status: existingStatus } = await Notifications.getPermissionsAsync();
        let finalStatus = existingStatus;

        if (existingStatus !== 'granted') {
            const { status } = await Notifications.requestPermissionsAsync();
            finalStatus = status;
        }

        if (finalStatus !== 'granted') throw new Error('Permissions not granted for push notifications');

        try {
            // The phone's FCM / APNs token, for the sign-in server's own notifications.
            return (await Notifications.getDevicePushTokenAsync()).data;
        } catch (err) {
            throw new Error(`${err}`);
        }
    } else throw new Error('Must be a physical device');
}

// The Expo push token, for notifications from the Cradlewell server (new visits, check-in / check-out reminders).
// Notification permission is asked on the sign-in screen (registerForPushNotificationsAsync).
export async function expoPushToken() {
    if (!Device.isDevice) throw new Error('Must be a physical device');
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') throw new Error('Notifications are not allowed');
    const projectId = Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
    if (!projectId) throw new Error('Project ID not found');
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}