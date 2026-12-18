// Terms & Conditions or the Privacy Policy (headerTxt says which), from constants/policies.js: written for this app, so
// they are always there and always match what the app does (not downloaded from the sign-in server).
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Platform } from "react-native";
import { WebView } from "react-native-webview";
import { BackHeader, M } from "../../components/ui";
import { PRIVACY_POLICY, TERMS } from "../../constants/policies";

const OtherInfo = () => {
    const { headerTxt } = useLocalSearchParams();
    const body = headerTxt === 'Terms & Conditions' ? TERMS : PRIVACY_POLICY;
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
            {Platform.OS === 'web'
                // The browser has no WebView: the same page in a frame (no scripts run in it; links open in a new tab).
                ? <iframe title={headerTxt} srcDoc={html} sandbox="allow-popups allow-popups-to-escape-sandbox"
                    style={{ flex: 1, width: '100%', height: '100%', border: 0, backgroundColor: M.surface }} />
                : <WebView originWhitelist={["*"]} source={{ html }} style={{ flex: 1, backgroundColor: M.surface }} />}
        </>
    );
};

export default OtherInfo;
