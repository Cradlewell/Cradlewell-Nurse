import AsyncStorage from '@react-native-async-storage/async-storage';
import { router, Stack } from 'expo-router';
import { useFormik } from 'formik';
import { useEffect, useState } from 'react';
import { AppState, KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import OtpInputBox from '../../components/OtpInputBox';
import { BackHeader, Button, IconTile, M, T } from '../../components/ui';
import { verificationValidationSchema } from '../../constants/validation';
import { useAuth } from '../../context/authcontext';
import { AxiosServices } from '../../services/api';

// 98••• ••123: enough of the number to recognise it.
const masked = (n = '') => (n.length === 10 ? `${n.slice(0, 2)}••• ••${n.slice(7)}` : n);
const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

// Has this nurse filled in her profile? No profile yet (a new nurse): false. When it cannot be told: true, so a
// nurse who has one is never sent to fill it in again.
async function hasProfile() {
    try {
        const res = await AxiosServices.request('/nurse/get-nurse', 'GET');
        return !!res?.data?.profile?.fullName;
    } catch (err) {
        return err?.response?.status !== 404;
    }
}

// Seconds left on the resend timer saved on this phone (it survives leaving the app); null when none is saved.
async function otpSecondsLeft() {
    try {
        const expiry = await AsyncStorage.getItem("verificationOtpExpiry");
        if (!expiry) return null;
        const remaining = Math.floor((parseInt(expiry) - Date.now()) / 1000);
        if (remaining > 0) return remaining;
        await AsyncStorage.removeItem("verificationOtpExpiry");
        return 0;
    } catch (err) {
        console.log("Error loading timer:", err);
        return null;
    }
}

const Verification = () => {
    const insets = useSafeAreaInsets();
    const [timer, setTimer] = useState(0);
    const [isLoading, setIsLoading] = useState(false);
    const { nurseVerify, phoneNumber } = useAuth();
    const [invalidOtp, setInvalidOtp] = useState(null);


    const OTP_DURATION = 60; // seconds

    // Add a listener for app state changes
    useEffect(() => {
        const handleAppStateChange = (nextAppState) => {
            // Recalculate the timer whenever the app becomes active
            if (nextAppState === 'active') {
                otpSecondsLeft().then((left) => left !== null && setTimer(left));
            }
        };

        const subscription = AppState.addEventListener('change', handleAppStateChange);

        return () => {
            subscription.remove();
        };
    }, []);


    // Load timer from storage on initial mount
    useEffect(() => {
        otpSecondsLeft().then((left) => left !== null && setTimer(left));
    }, []);

    // Countdown effect (this logic remains the same)
    useEffect(() => {
        if (timer === 0) return;

        const interval = setInterval(() => {
            setTimer((prev) => {
                if (prev > 1) {
                    return prev - 1;
                } else {
                    AsyncStorage.removeItem("verificationOtpExpiry");
                    return 0;
                }
            });
        }, 1000);

        return () => clearInterval(interval);
    }, [timer]);

    const { values, errors, touched, handleSubmit, setFieldValue } = useFormik({
        initialValues: { otp: '' },
        validationSchema: verificationValidationSchema,
        onSubmit: async () => {
            try {
                setIsLoading(true);
                const formdata = new FormData();
                formdata.append("otp", values.otp);

                const res = await AxiosServices.request('/nurse/verify-otp', 'POST', formdata);
                if (res?.status === 200) {
                    const token = await AsyncStorage.getItem('non-verified-token');
                    if (token) await nurseVerify(token);
                    await AsyncStorage.removeItem("verificationOtpExpiry");
                    setTimer(0);
                    // A new nurse fills in her profile first; then the app waits for the care team's approval.
                    if (await hasProfile()) router.replace('/access');
                    else router.replace({ pathname: '/myprofile', params: { mode: 'create' } });
                }
            } catch (err) {
                setInvalidOtp(err?.response?.data?.message || err.message);
                console.log(err?.response?.data);
            } finally {
                setIsLoading(false);
            }
        }
    });

    // Resend OTP
    const handleResendOtp = async () => {
        try {
            const newExpiry = Date.now() + OTP_DURATION * 1000;
            await AsyncStorage.setItem("verificationOtpExpiry", newExpiry.toString());
            setTimer(OTP_DURATION);

            const res = await AxiosServices.request('/nurse/resend-otp', 'POST');
            if (res?.status === 200) Toast.show({ type: 'success', text1: 'A new code has been sent' });
        } catch (err) {
            Toast.show({ type: 'error', text1: err?.response?.data?.message || err.message });
            console.log(err);
        }
    };


    return (
        <>
            <Stack.Screen options={{
                header: () => <BackHeader title="" onBack={() => router.back()} />,
                contentStyle: { backgroundColor: M.surface },
            }} />

            <KeyboardAvoidingView
                keyboardVerticalOffset={insets.top}
                behavior={Platform.OS === "ios" ? "padding" : "height"}
                style={{ flex: 1, backgroundColor: M.surface, paddingHorizontal: 24 }}
            >
                <ScrollView
                    contentContainerStyle={{ paddingBottom: 70, rowGap: 24, alignItems: "center" }}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    <View style={{ rowGap: 8, alignSelf: 'stretch', marginTop: 16 }}>
                        <IconTile name="shield" tone="primary" size={56} square />
                        <Text style={[T.headlineMedium, { fontFamily: 'jakartaBold', marginTop: 16 }]} accessibilityRole="header">Verify your number</Text>
                        <Text style={[T.bodyLarge, { color: M.onSurfaceVariant }]}>
                            Enter the 4-digit code sent to <Text style={[T.number, { color: M.onSurface }]}>+91 {masked(phoneNumber)}</Text>.
                        </Text>
                    </View>

                    <View style={{ alignItems: 'flex-start', alignSelf: 'stretch', rowGap: 8, marginTop: 8 }}>
                        <OtpInputBox
                            digits={4}
                            value={values.otp}
                            onChange={(text) => {
                                setInvalidOtp(null); // Clear server error on new input
                                setFieldValue("otp", text);
                            }}
                            error={!!(errors.otp && touched.otp || invalidOtp)} // Combine errors
                            autoFocus
                        />
                        {errors.otp && touched.otp && (
                            <Text style={[T.bodyMedium, { color: M.error }]}>{errors.otp}</Text>
                        )}
                        {invalidOtp && (
                            <Text style={[T.bodyMedium, { color: M.error }]}>{invalidOtp}</Text>
                        )}
                    </View>

                    <Button title="Verify & continue" onPress={handleSubmit} loading={isLoading} style={{ width: '100%', marginTop: 8 }} />

                    <View style={{ alignItems: 'center' }}>
                        {timer > 0 ? (
                            <View style={{ minHeight: 48, justifyContent: 'center' }} accessibilityLiveRegion="polite">
                                <Text style={[T.bodyMedium, { color: M.onSurfaceVariant }]}>Resend code in <Text style={T.number}>{mmss(timer)}</Text></Text>
                            </View>
                        ) : (
                            <Button title="Resend code" kind="text" icon="refresh" onPress={handleResendOtp} />
                        )}
                        <Button title="Change mobile number" kind="text" onPress={() => router.back()} />
                    </View>
                </ScrollView>
            </KeyboardAvoidingView>
        </>
    );
};

export default Verification;
