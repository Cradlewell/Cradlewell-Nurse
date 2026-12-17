// Material 3 dialog: title, optional supporting text, a cancel and a confirm button. Tapping outside closes it.
// The backdrop is a sibling behind the dialog, not a wrapper: buttons inside a button break on web.
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { Button, M, T } from '../ui';

const DANGER = ['Delete', 'Log out', 'Logout', 'Call now'];

const ModableModal = ({ visible, setModalVisible = undefined, onSubmit, title, description = '', btnOneTitle = '', btnTwoTitle = '' }) => {
    const close = () => setModalVisible?.(false);
    return (
        <Modal transparent animationType="fade" visible={visible} onRequestClose={close} statusBarTranslucent>
            <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 24 }}>
                <Pressable onPress={close} style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(14,58,102,0.24)' }]}
                    accessibilityLabel="Close" accessibilityRole="button" />
                <View style={{ backgroundColor: M.surfaceHigh, borderRadius: 28, padding: 24, rowGap: 16, width: '100%', maxWidth: 420, alignSelf: 'center' }}>
                    <Text style={T.headlineSmall} accessibilityRole="header">{title}</Text>
                    {description.length > 0 && <Text style={[T.bodyMedium, { fontSize: 15, lineHeight: 22 }]}>{description}</Text>}
                    <View style={{ flexDirection: 'row', columnGap: 12, marginTop: 8 }}>
                        {!!btnTwoTitle && <Button title={btnTwoTitle} kind="outline" onPress={close} style={{ flex: 1 }} />}
                        {!!btnOneTitle && (
                            <Button title={btnOneTitle} kind={DANGER.includes(btnOneTitle) ? 'dangerFilled' : 'primary'} onPress={onSubmit} style={{ flex: 1 }} />
                        )}
                    </View>
                </View>
            </View>
        </Modal>
    );
};

export default ModableModal;
