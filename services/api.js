import AsyncStorage from "@react-native-async-storage/async-storage";
import axios from "axios";
import { Platform } from "react-native";
import { router } from "expo-router";
import Toast from "react-native-toast-message";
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

        if (error.response?.status === 503) {
            Toast.show({ type: "error", text1: "Service Unavailable" });
        } else if (error.response?.status === 500) {
            Toast.show({ type: "error", text1: "Network error" });
        } else if (error.response?.status === 502) {
            Toast.show({ type: "error", text1: "Bad Gateway" });
        } else if (error.message === "Network Error") {
            Toast.show({ type: "error", text1: "Network Error" });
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