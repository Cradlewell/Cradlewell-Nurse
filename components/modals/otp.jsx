import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Icon } from '../Icon';
import OtpInputBox from '../OtpInputBox';
import { Button, M, T } from '../ui';

const OtpModal = ({ visible, setModalVisible, onSubmit, title, handleResend = undefined, loading, error, setError }) => {
    const [otp, setOtp] = useState('');
    const [timer, setTimer] = useState(0);

    const OTP_DURATION = 60;

    // Load expiry time from storage when modal opens
    useEffect(() => {
        if (!visible) return;

        const loadTimer = async () => {
            try {
                const expiry = await AsyncStorage.getItem('checkoutOtpExpiry');
                if (expiry) {
                    const remaining = Math.floor((parseInt(expiry) - Date.now()) / 1000);
                    if (remaining > 0) {
                        setTimer(remaining);
                    } else {
                        setTimer(0);
                        await AsyncStorage.removeItem('checkoutOtpExpiry');
                    }
                } else {
                    // start fresh countdown when modal opens first time
                    const newExpiry = Date.now() + OTP_DURATION * 1000;
                    await AsyncStorage.setItem('checkoutOtpExpiry', newExpiry.toString());
                    setTimer(OTP_DURATION);
                }
            } catch (err) {
                console.log("Error loading OTP timer:", err);
            }
        };

        loadTimer();
    }, [visible]);

    // Countdown effect
    useEffect(() => {
        if (timer === 0) return;

        const interval = setInterval(() => {
            setTimer((prev) => {
                if (prev > 1) {
                    return prev - 1;
                } else {
                    AsyncStorage.removeItem('checkoutOtpExpiry');
                    return 0;
                }
            });
        }, 1000);

        return () => clearInterval(interval);
    }, [timer]);

    // Resend OTP
    const handleResendClick = async () => {
        if (handleResend) {
            handleResend();
        }
        const newExpiry = Date.now() + OTP_DURATION * 1000;
        await AsyncStorage.setItem('checkoutOtpExpiry', newExpiry.toString());
        setTimer(OTP_DURATION);
    };

    return (
        <Modal transparent animationType="fade" visible={visible} onRequestClose={() => {
            setModalVisible(false);
            setOtp('');
            setError(null);
        }}>
            {/* Backdrop behind the dialog (a sibling, not a wrapper: buttons inside a button break on web) */}
            <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 24 }}>
                <Pressable
                    onPress={() => {
                        setModalVisible(false);
                        setOtp('');
                        setError(null);
                    }}
                    accessibilityLabel="Close"
                    style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(14,58,102,0.24)' }]}
                />
                <View
                    style={{ backgroundColor: M.surfaceHigh, borderRadius: 28, padding: 24, rowGap: 20, width: '100%', maxWidth: 420, alignSelf: 'center' }}>
                    <Text style={[T.headlineSmall, { textAlign: 'center' }]} accessibilityRole="header">{title}</Text>

                    <View style={{ rowGap: 8, alignItems: 'center' }}>
                        <OtpInputBox
                            autoFocus
                            digits={4}
                            value={otp}
                            error={!!error}
                            onChange={(text) => {
                                setError(null);
                                setOtp(text);
                            }}
                            onFilled={(code) => console.log("Filled OTP:", code)}
                        />

                        {error && (
                            <Text style={[T.bodyMedium, { color: M.error, textAlign: 'center' }]}>{error}</Text>
                        )}
                    </View>

                    <Button title="Confirm" onPress={() => onSubmit(otp)} disabled={loading} loading={loading} />

                    {title !== 'Enter OTP For Check-In.' && handleResend && (
                        timer > 0 ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', columnGap: 8, minHeight: 48 }}>
                                <Icon name="timer" size={18} color={M.onSurfaceVariant} />
                                <Text style={[T.bodyMedium, T.number]}>{`Resend OTP in ${timer}s`}</Text>
                            </View>
                        ) : (
                            <Button title="Resend OTP" kind="text" icon="refresh" onPress={handleResendClick} />
                        )
                    )}
                </View>
            </View>
        </Modal>
    );
};

export default OtpModal;