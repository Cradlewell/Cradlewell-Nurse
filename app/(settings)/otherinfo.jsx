import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import Toast from "react-native-toast-message";
import { WebView } from "react-native-webview";
import { BackHeader, M } from "../../components/ui";
import { AxiosServices } from "../../services/api";

const OtherInfo = () => {
    const { headerTxt } = useLocalSearchParams();
    const [policyData, setPolicyData] = useState({});
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        AxiosServices.request('/nurse/get-policies', 'GET')
            .then((res) => { if (res?.status === 200) setPolicyData(res?.data); },
                (err) => {
                    Toast.show({ type: 'error', text1: err?.response?.data?.message || "Network Error" });
                    console.log(err);
                })
            .finally(() => setIsLoading(false));
    }, []);


    const body = (headerTxt === 'Terms & Conditions' ? policyData?.termsAndConditions : policyData?.privacyPolicy)
        || '<p style="color:#526070">Nothing to show yet. Please try again later.</p>';
    const html = `<html><head><meta name="viewport" content="width=device-width, initial-scale=1.0"><base target="_blank">
        <style>body { font-size: 16px; color: ${M.onSurface}; background: ${M.surface}; line-height: 1.6; padding: 16px; margin: 0; font-family: Roboto, sans-serif; } a { color: ${M.primary}; }</style>
        </head><body>${body}</body></html>`;

    return (
        <>
            <Stack.Screen
                options={{
                    header: () => <BackHeader title={headerTxt} onBack={() => router.back()} />,
                    contentStyle: { backgroundColor: M.surface },
                }}
            />
            {isLoading ? (
                <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: M.surface }}>
                    <ActivityIndicator size={'large'} color={M.primary} />
                </View>
            ) : (
                Platform.OS === 'web'
                    // The browser has no WebView: the same page in a frame (no scripts run in it; links open in a new tab).
                    ? <iframe title={headerTxt} srcDoc={html} sandbox="allow-popups allow-popups-to-escape-sandbox"
                        style={{ flex: 1, width: '100%', height: '100%', border: 0, backgroundColor: M.surface }} />
                    : <WebView originWhitelist={["*"]} source={{ html }} style={{ flex: 1, backgroundColor: M.surface }} />
            )}
        </>
    );
};

export default OtherInfo;