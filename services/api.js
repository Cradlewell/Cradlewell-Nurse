import AsyncStorage from "@react-native-async-storage/async-storage";
import axios from "axios";
import { Platform } from "react-native";
import { router } from "expo-router";
import Toast from "react-native-toast-message";
import { forgetCradlewell } from "./cradlewell";

const BASE_URL = process.env.EXPO_PUBLIC_URL;
const api = axios.create({
    baseURL: `${BASE_URL}`,
    timeout: 30000,
});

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
            const token = await AsyncStorage.getItem("token");
            const non_verified_token = await AsyncStorage.getItem("non-verified-token");
            const finalToken = token || non_verified_token;
            const isFormData = data instanceof FormData;
            const response = await api({
                url,
                method,
                ...(method.toUpperCase() !== "GET" && { data }),
                headers: {
                    ...headers,
                    ...(finalToken && { Authorization: `Bearer ${finalToken}` }),
                    // A browser adds the multipart boundary itself; setting the type by hand there drops it.
                    ...(isFormData && Platform.OS !== "web" ? { "Content-Type": "multipart/form-data" } : {}),
                },
            });
            return response;
        } catch (error) {
            console.log("api error", method, url, error?.response?.status ?? error?.message, JSON.stringify(error?.response?.data ?? null)?.slice(0, 300))
            // The nurse stays signed in until this server ends her session; then she logs in again (phone number + OTP).
            if (error?.response?.data?.message === 'Nurse not found') {
                await AsyncStorage.removeItem("token");
                await forgetCradlewell();
                router.replace('/(auth)');
            }
            if (
                (error.response?.status === 403 &&
                    error.response?.data?.message === "Invalid session token") ||
                (error.response?.status === 402 &&
                    error.response?.data?.message === "Token expired")
            ) {
                await AsyncStorage.removeItem("token");
                await forgetCradlewell();
                Toast.show({
                    type: "info",
                    text1: "Session Expired",
                    text2: "Please login again to continue.",
                });
                router.replace('/(auth)');


            }

            throw error;
        }
    },
};