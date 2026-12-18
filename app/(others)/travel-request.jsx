// A request to Cradlewell admin about a day's travel (opened from Travel allowance with ?date=YYYY-MM-DD).
// She answers "What is your request about?" (Other: she writes what it is), the amount she asks for, and a photo of the
// bill (needed except for "Travelled without a bill" and Other: the same rule as the server).
// Then she checks the whole request on a review step before it is sent. Admin answers on the Travel bills page of the
// admin dashboard; she gets a notification and sees the answer on Travel allowance.
import dayjs from 'dayjs';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { Icon } from '../../components/Icon';
import { BackHeader, Button, Card, M, RADIUS, T } from '../../components/ui';
import { useBackState } from '../../components/BackButton';
import { sendTravelRequest } from '../../services/cradlewell';
import { base64Of } from '../../services/profilechange';
import { rs } from '../../utils/money';
import { takeBill } from '../../utils/billHandoff';

// The same list as the nurse server (travel.mjs REQUEST_TYPES): [key, label, icon].
const TYPES = [
    ['date', 'Bill dated a different day', 'calendar-x'],
    ['nobill', 'Travelled without a bill', 'blocked'],
    ['amount', 'Amount read is wrong', 'edit'],
    ['unread', 'Bill could not be read', 'image'],
    ['limit', 'Allow more than the limit', 'warning'],
    ['other', 'Other', 'help'],
];
const PHOTO_OPTIONAL = ['nobill', 'other'];

function Label({ children, hint }) {
    return (
        <View style={{ marginBottom: 8 }}>
            <Text style={T.titleSmall}>{children}</Text>
            {!!hint && <Text style={T.bodyMedium}>{hint}</Text>}
        </View>
    );
}

// A text box in the app's style; its border turns blue while typing.
function Field({ value, onChange, placeholder, label, multiline, max, keyboardType }) {
    const [focused, setFocused] = useState(false);
    return (
        <TextInput value={value} onChangeText={onChange} multiline={multiline} maxLength={max} keyboardType={keyboardType}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} accessibilityLabel={label}
            placeholder={placeholder} placeholderTextColor={M.onSurfaceVariant}
            style={[T.bodyLarge, { backgroundColor: M.surfaceLowest, borderRadius: RADIUS.inner, borderWidth: focused ? 2 : 1, borderColor: focused ? M.primary : M.outline,
                paddingHorizontal: 16, paddingVertical: 14, minHeight: multiline ? 120 : 52, textAlignVertical: multiline ? 'top' : 'center' }]} />
    );
}

// One line of the review: what she answered.
function Row({ label, value }) {
    return (
        <View style={{ rowGap: 2 }}>
            <Text style={[T.labelMedium, { color: M.onSurfaceVariant }]}>{label}</Text>
            <Text style={T.bodyLarge}>{value}</Text>
        </View>
    );
}

export default function TravelRequest() {
    const { date, type: start } = useLocalSearchParams(); // type: chosen already when opened from "Bill not added"
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? String(date) : dayjs().format('YYYY-MM-DD');
    const [type, setType] = useState(() => (TYPES.some(([k]) => k === start) ? String(start) : null));
    const [other, setOther] = useState('');
    const [amount, setAmount] = useState('');
    // { uri, file: { name, data } }; opened from a refused bill: that photo is the bill, she does not add it again.
    const [photo, setPhoto] = useState(() => takeBill(day));
    const [step, setStep, setStepQuiet] = useBackState('form'); // 'form' | 'review'; Back from the review: the form
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);
    const chosen = TYPES.find(([k]) => k === type);
    const about = type === 'other' ? other.trim().replace(/\s+/g, ' ') : chosen?.[1];

    const needsPhoto = !!type && !PHOTO_OPTIONAL.includes(type);
    const pickPhoto = async (camera) => {
        try {
            if (camera) {
                const perm = await ImagePicker.requestCameraPermissionsAsync();
                if (!perm.granted) return Toast.show({ type: 'error', text1: 'Camera not allowed', text2: 'Allow the camera for this app in your phone settings, or choose from the gallery.' });
            }
            const r = await (camera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync)({ mediaTypes: ['images'], quality: 0.6, base64: true });
            if (r.canceled || !r.assets?.[0]) return;
            const a = r.assets[0];
            const name = a.fileName || `request_${day}.jpg`;
            setPhoto({ uri: a.uri, file: { name, data: a.base64 || (await base64Of({ uri: a.uri, name, type: a.mimeType || 'image/jpeg' })).data } });
            setError(null);
        } catch (e) {
            Toast.show({ type: 'error', text1: 'Could not add the photo', text2: e.message });
        }
    };

    // The same checks as the server, so she sees them before the review.
    const review = () => {
        if (!type) return setError('Choose what your request is about.');
        if (type === 'other' && about.length < 3) return setError('Write what your request is about.');
        const a = amount.trim();
        if (!a) return setError('Write the amount you are asking for.');
        if (needsPhoto && !photo) return setError('Add a photo of the bill.');
        if ((!/^\d{1,5}(\.\d{1,2})?$/.test(a) || Number(a) <= 0 || Number(a) > 20000)) return setError('Write the amount in rupees, with paise if any, for example 60 or 41.04.');
        setError(null);
        setStep('review');
    };
    const send = async () => {
        setBusy(true);
        setError(null);
        try {
            await sendTravelRequest({ date: day, type, other: type === 'other' ? about : undefined, amount: amount.trim(), file: photo?.file });
            Toast.show({ type: 'success', text1: 'Request sent', text2: 'You will be notified when it is answered.' });
            router.back();
        } catch (e) {
            setError(e.message);
            setStepQuiet('form');
        } finally {
            setBusy(false);
        }
    };

    const errorBox = !!error && (
        <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8, backgroundColor: M.errorContainer, borderRadius: RADIUS.inner, padding: 12 }}>
            <Icon name="warning-circle" size={20} color={M.onErrorContainer} />
            <Text style={[T.bodyMedium, { flex: 1, color: M.onErrorContainer }]}>{error}</Text>
        </View>
    );

    return (
        <>
            <Stack.Screen options={{ header: () => <BackHeader title={step === 'review' ? 'Check your request' : 'Travel request'} onBack={() => (step === 'review' ? setStep('form') : router.back())} /> }} />
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: M.surface }}>
                <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60, rowGap: 24 }} keyboardShouldPersistTaps="handled">
                    <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 10 }}>
                        <Icon name="calendar" size={20} color={M.primary} />
                        <Text style={[T.titleMedium, { color: M.primary }]}>Travel on {dayjs(day).format('dddd, D MMMM YYYY')}</Text>
                    </View>

                    {step === 'form' ? (
                        <>
                            <View>
                                <Label>What is your request about?</Label>
                                <View style={{ rowGap: 8 }} accessibilityRole="radiogroup">
                                    {TYPES.map(([k, label, icon]) => {
                                        const on = type === k;
                                        return (
                                            <View key={k} style={{ borderRadius: RADIUS.inner, overflow: 'hidden' }}>
                                                <Pressable onPress={() => { setType(k); setError(null); }} android_ripple={{ color: 'rgba(55,138,221,0.12)' }}
                                                    accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={label}
                                                    style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', columnGap: 12, paddingHorizontal: 14, paddingVertical: 10,
                                                        borderRadius: RADIUS.inner, backgroundColor: on ? M.secondaryContainer : M.surfaceLowest,
                                                        borderWidth: on ? 2 : 1, borderColor: on ? M.primary : M.outlineVariant }}>
                                                    <Icon name={icon} size={24} color={on ? M.primary : M.onSurfaceVariant} filled={on} />
                                                    <Text style={[T.titleSmall, { flex: 1, color: on ? M.onSecondaryContainer : M.onSurface }]}>{label}</Text>
                                                    <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? M.primary : M.outline,
                                                        alignItems: 'center', justifyContent: 'center' }}>
                                                        {on && <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: M.primary }} />}
                                                    </View>
                                                </Pressable>
                                            </View>
                                        );
                                    })}
                                </View>
                            </View>

                            {type === 'other' && (
                                <View>
                                    <Label>What is it?</Label>
                                    <Field value={other} onChange={(t) => { setOther(t); setError(null); }} max={80} label="What is your request about"
                                        placeholder="For example: parking fee, toll, train ticket" />
                                </View>
                            )}

                            <View>
                                <Label hint="The amount you are asking to be paid">Amount</Label>
                                <Field value={amount} onChange={(t) => { setAmount(t.replace(/[^\d.]/g, '')); setError(null); }} max={8} keyboardType="decimal-pad"
                                    label="Amount in rupees" placeholder="₹ 0.00" />
                            </View>

                            <View>
                                <Label hint={photo ? 'The bill you uploaded. Admin sees it with your request' : needsPhoto ? 'Admin sees it with your request' : 'If you have one (optional)'}>Photo of the bill</Label>
                                {photo && (
                                    <View style={{ marginBottom: 10 }}>
                                        <Image source={{ uri: photo.uri }} contentFit="contain" accessibilityLabel="The bill photo you added"
                                            style={{ width: '100%', height: 220, borderRadius: RADIUS.inner, backgroundColor: M.surfaceLow }} />
                                    </View>
                                )}
                                <View style={{ flexDirection: 'row', columnGap: 10 }}>
                                    <Button kind="outline" small icon="camera-alt" title={photo ? 'Take again' : 'Take photo'} onPress={() => pickPhoto(true)} style={{ flex: 1 }} />
                                    <Button kind="outline" small icon="image" title="From gallery" onPress={() => pickPhoto(false)} style={{ flex: 1 }} />
                                </View>
                                {photo && <Button kind="text" small icon="close" title="Remove photo" onPress={() => setPhoto(null)} style={{ alignSelf: 'flex-start', marginTop: 4 }} />}
                            </View>

                            {errorBox}
                            <Button title="Review request" icon="arrow-right" onPress={review} />
                        </>
                    ) : (
                        <>
                            <Card gap={16}>
                                <Row label="Request about" value={about} />
                                <Row label="Amount" value={rs(amount.trim())} />
                                {photo ? (
                                    <Image source={{ uri: photo.uri }} contentFit="contain" accessibilityLabel="The bill photo you added"
                                        style={{ width: '100%', height: 180, borderRadius: RADIUS.inner, backgroundColor: M.surfaceLow }} />
                                ) : <Row label="Photo" value="No photo" />}
                            </Card>
                            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
                                <Icon name="info" size={18} color={M.onSurfaceVariant} />
                                <Text style={[T.bodyMedium, { flex: 1 }]}>Check everything is right. Once sent, it cannot be changed.</Text>
                            </View>
                            {errorBox}
                            <View style={{ rowGap: 10 }}>
                                <Button title="Send request" icon="send" onPress={send} loading={busy} />
                                <Button kind="outline" title="Edit" icon="edit" onPress={() => setStep('form')} disabled={busy} />
                            </View>
                        </>
                    )}
                </ScrollView>
            </KeyboardAvoidingView>
        </>
    );
}
