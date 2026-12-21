import AsyncStorage from "@react-native-async-storage/async-storage";
import axios from "axios";
import { Platform } from "react-native";
import { router } from "expo-router";
import Toast from "react-native-toast-message";
import { DOWN_MSG, OFFLINE_MSG } from "../utils/messages";
import { stopTracking } from "./livelocation";

const BASE_URL = process.env.EXPO_PUBLIC_URL;
const api = axios.create({
    baseURL: `${BASE_URL}`,
    timeout: 30000,
});

// Her session on this phone ends (sign-out, or the server ended it): location sharing stops and what was kept for her goes.
export async function clearSession() {
    await stopTracking().catch(() => {});
    await AsyncStorage.multiRemove(["token", "cw-token", "userPhoneNumber", "non-verified-token", "visitRoutes", "visitMapSpot", "checkoutOtpExpiry"]);
}

// Her sign-in for this server, as a request header ({} when signed out).
export async function authHeader() {
    const token = (await AsyncStorage.getItem("token")) || (await AsyncStorage.getItem("non-verified-token"));
    return token ? { Authorization: `Bearer ${token}` } : {};
}

// Response Interceptor
api.interceptors.response.use(
    (response) => response,
    async (error) => {

        // No pop-up here (many of these calls run in the background): the screen that asked shows the message.
        // Unreachable, or the server's own error page while it is down: the plain words in place of the technical ones.
        const status = error.response?.status;
        if (!error.response) error.message = OFFLINE_MSG;
        else if (status >= 502 || (status === 500 && !error.response.data?.message)) {
            error.message = DOWN_MSG;
            error.response.data = { message: DOWN_MSG };
        }

        return Promise.reject(error);
    }
);

export const AxiosServices = {
    async request(url, method = "POST", data = {}, headers = {}) {
        try {
            const isFormData = data instanceof FormData;
            const response = await api({
                url,
                method,
                ...(method.toUpperCase() !== "GET" && { data }),
                headers: {
                    ...headers,
                    ...(await authHeader()),
                    // A browser adds the multipart boundary itself; setting the type by hand there drops it.
                    ...(isFormData && Platform.OS !== "web" ? { "Content-Type": "multipart/form-data" } : {}),
                },
            });
            return response;
        } catch (error) {
            console.log("api error", method, url.split("?")[0], error?.response?.status ?? error?.message);
            // The nurse stays signed in until this server ends her session; then she logs in again (phone number + OTP).
            const status = error?.response?.status;
            const message = error?.response?.data?.message;
            const expired = (status === 403 && message === "Invalid session token") || (status === 402 && message === "Token expired");
            if (message === 'Nurse not found' || expired) {
                await clearSession();
                if (expired) Toast.show({ type: "info", text1: "Session Expired", text2: "Please login again to continue." });
                router.replace('/(auth)');
            }

            throw error;
        }
    },
};

// Has this nurse filled in her profile? No profile yet (a new nurse): false. When it cannot be told: true, so a
// nurse who has one is never sent to fill it in again.
export async function hasProfile() {
    try {
        const res = await AxiosServices.request('/nurse/get-nurse', 'GET');
        return !!res?.data?.profile?.fullName;
    } catch (err) {
        return err?.response?.status !== 404;
    }
}
