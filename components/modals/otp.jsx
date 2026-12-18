import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import OtpInputBox from '../OtpInputBox';
import { Button, M, T } from '../ui';

const OtpModal = ({ visible, setModalVisible, onSubmit, title, loading, error, setError }) => {
    const [otp, setOtp] = useState('');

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
                        />

                        {error && (
                            <Text style={[T.bodyMedium, { color: M.error, textAlign: 'center' }]}>{error}</Text>
                        )}
                    </View>

                    <Button title="Confirm" onPress={() => onSubmit(otp)} disabled={loading} loading={loading} />
                </View>
            </View>
        </Modal>
    );
};

export default OtpModal;