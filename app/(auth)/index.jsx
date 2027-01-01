import AsyncStorage from '@react-native-async-storage/async-storage';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { useFormik } from 'formik';
import { useEffect, useState } from 'react';
import { Keyboard, KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, M, RADIUS, T } from '../../components/ui';
import { loginValidationSchema } from '../../constants/validation';
import { useAuth } from '../../context/authcontext';
import { AxiosServices } from '../../services/api';
import { registerForPushNotificationsAsync } from '../../utils/registernotification';

// The code can be sent again after a minute; the code screen counts down to it.
const startResendTimer = () => AsyncStorage.setItem('verificationOtpExpiry', String(Date.now() + 60 * 1000));

const Index = () => {
    const [isLoading, setIsLoading] = useState(false);
    const [focused, setFocused] = useState(false);
    const insets = useSafeAreaInsets();
    const { nurseLogin } = useAuth();
    const [fcmToken, setFcmToken] = useState(null);

    const [submitError, setSubmitError] = useState(null);


    useEffect(() => {
        const getFcmToken = async () => {
            try {
                setFcmToken(await registerForPushNotificationsAsync());
            } catch (e) {
                console.log('Notifications not set up:', e.message); // sign-in works without them
            }
        }
        getFcmToken();
    }, []);

    const { values, errors, touched, setFieldValue, handleSubmit } = useFormik({
        initialValues: {
            phoneNumber: ''
        },
        validationSchema: loginValidationSchema,
        onSubmit: async () => {
            try {
                setIsLoading(true);
                const formdata = new FormData();
                formdata.append("phoneNumber", values.phoneNumber);
                if (fcmToken) formdata.append("fcmToken", fcmToken); // none when notifications are off
                formdata.append("fcmTokenType", Platform.OS === 'ios' ? 'ios' : 'android');
                const res = await AxiosServices.request('/nurse/login', 'POST', formdata);
                if (res?.status === 200) {
                    await nurseLogin(res?.data?.token, values.phoneNumber);
                    await startResendTimer();
                    router.navigate('/verification');
                }
            } catch (err) {
                console.log(err)
                setSubmitError(err?.response?.data?.message || err.message);
            } finally {
                setIsLoading(false);
            }
        }
    });

    const hasError = !!(errors.phoneNumber && touched.phoneNumber) || !!submitError;
    const borderColor = hasError ? M.error : focused ? M.primary : M.outline;

    return (
        <View style={{ paddingTop: Platform.OS === 'android' ? insets.top + 30 : insets.top, flex: 1, backgroundColor: M.surface, paddingHorizontal: 24 }}>
            <KeyboardAvoidingView
                keyboardVerticalOffset={insets.top}
                behavior={Platform.OS === "ios" ? "padding" : "height"}
                style={{ flex: 1 }}
            >
                <ScrollView
                    contentContainerStyle={{ paddingBottom: 10 }}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}
                >
                    <View style={{ marginTop: 96, rowGap: 8 }}>
                        <View style={{ width: 64, height: 64, borderRadius: 18, backgroundColor: '#6488FF', alignItems: 'center', justifyContent: 'center' }}>
                            <Image source={require('../../assets/images/splash-logo.png')} contentFit="contain" style={{ width: 40, height: 40 }} accessibilityLabel="Cradlewell" />
                        </View>
                        <Text style={[T.headlineMedium, { fontFamily: 'jakartaBold', marginTop: 16 }]} accessibilityRole="header">Welcome back</Text>
                        <Text style={[T.bodyLarge, { color: M.onSurfaceVariant }]}>Sign in to your Cradlewell nurse account.</Text>
                        <View style={{ width: '100%', marginTop: 32, marginBottom: 24, rowGap: 8 }}>
                            <Text style={[T.labelLarge, { color: M.onSurface }]}>Mobile number</Text>
                            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: M.surfaceLowest, borderRadius: RADIUS.inner, borderWidth: focused || hasError ? 2 : 1, borderColor, height: 56 }}>
                                <View style={{ paddingHorizontal: 14, height: '100%', justifyContent: 'center', borderRightWidth: 1, borderRightColor: M.outlineVariant }}>
                                    <Text style={[T.bodyLarge, { color: M.onSurface }]}>+91</Text>
                                </View>
                                <TextInput
                                    underlineColorAndroid="transparent"
                                    maxLength={10}
                                    style={[T.bodyLarge, { flex: 1, height: '100%', paddingHorizontal: 16, color: M.onSurface }]}
                                    keyboardType="phone-pad"
                                    placeholder="Enter mobile number"
                                    placeholderTextColor={M.onSurfaceVariant}
                                    accessibilityLabel="Mobile number"
                                    value={values.phoneNumber}
                                    onFocus={() => { setSubmitError(null); setFocused(true); }}
                                    onBlur={() => setFocused(false)}
                                    onChangeText={(text) => {
                                        // Only digits.
                                        const sanitized = text.replace(/[^0-9]/g, '');
                                        setFieldValue('phoneNumber', sanitized);
                                        // Dismiss the keyboard once the number is complete.
                                        if (sanitized.length === 10) {
                                            Keyboard.dismiss();
                                        }
                                    }}
                                />
                            </View>
                            {errors.phoneNumber && touched.phoneNumber && (
                                <Text style={[T.bodyMedium, { color: M.error }]}>{errors.phoneNumber}</Text>
                            )}
                            {submitError && (
                                <Text style={[T.bodyMedium, { color: M.error }]}>{submitError}</Text>
                            )}
                        </View>
                        <Button title="Get OTP" onPress={handleSubmit} loading={isLoading} />
                        <Text style={[T.bodyMedium, { color: M.onSurfaceVariant, textAlign: 'center', marginTop: 16 }]}>
                            By continuing, you agree to the{' '}
                            <Text style={{ color: M.primary, fontFamily: 'jakartaMedium' }} accessibilityRole="link"
                                onPress={() => router.navigate({ pathname: '/otherinfo', params: { headerTxt: 'Terms & Conditions' } })}>Terms & Conditions</Text>.
                        </Text>
                    </View>
                </ScrollView>
            </KeyboardAvoidingView>
        </View>
    )
}

export default Index
