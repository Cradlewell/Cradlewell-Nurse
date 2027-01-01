// Apply for leave: type (personal, sick, emergency), first and last day, and the reason. Sent to the nurse server,
// where the care team approves or rejects it; the Leave tab shows the answer.
import dayjs from 'dayjs';
import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import DateTimePicker from 'react-native-ui-datepicker';
import Toast from 'react-native-toast-message';
import { Icon } from '../../components/Icon';
import { BackHeader, Button, Card, M, RADIUS, T } from '../../components/ui';
import { applyLeave, getLeaves, leaveDayCount, offSet } from '../../services/cradlewell';

const TYPES = [['personal', 'Personal', 'personal'], ['sick', 'Sick', 'sick'], ['emergency', 'Emergency', 'emergency']];
const iso = (d) => dayjs(d).format('YYYY-MM-DD');
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// The calendar in the Material colours.
const PICKER = {
    selected: { backgroundColor: M.primary, borderRadius: 999 },
    selected_label: { color: M.onPrimary, fontFamily: 'jakartaMedium' },
    today: { borderWidth: 1, borderColor: M.primary, borderRadius: 999 },
    today_label: { color: M.primary },
    day_label: { color: M.onSurface, fontFamily: 'jakarta' },
    disabled_label: { color: M.outlineVariant },
    weekday_label: { color: M.onSurfaceVariant, fontFamily: 'jakartaMedium' },
    month_selector_label: { color: M.onSurface, fontFamily: 'jakartaMedium', fontSize: 16 },
    year_selector_label: { color: M.onSurface, fontFamily: 'jakartaMedium', fontSize: 16 },
};

function Label({ children }) {
    return <Text style={[T.titleSmall, { marginBottom: 8 }]}>{children}</Text>;
}

function DateField({ label, value, open, onOpen }) {
    return (
        <View style={{ flex: 1 }}>
            <Label>{label}</Label>
            <View style={{ borderRadius: RADIUS.inner, overflow: 'hidden' }}>
                <Pressable onPress={onOpen} android_ripple={{ color: 'rgba(55,138,221,0.12)' }} accessibilityRole="button" accessibilityLabel={`${label}: ${value ? dayjs(value).format('D MMMM YYYY') : 'not chosen'}`}
                    style={{ minHeight: 56, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center', columnGap: 10, backgroundColor: M.surfaceLowest,
                        borderRadius: RADIUS.inner, borderWidth: open ? 2 : 1, borderColor: open ? M.primary : M.outline }}>
                    <Icon name="calendar" size={20} color={open ? M.primary : M.onSurfaceVariant} />
                    <Text style={[T.bodyLarge, T.number, { flex: 1, color: value ? M.onSurface : M.onSurfaceVariant }]} numberOfLines={1}>
                        {value ? dayjs(value).format('D MMM YYYY') : 'Choose'}
                    </Text>
                </Pressable>
            </View>
        </View>
    );
}

export default function LeaveRequest() {
    const today = iso(new Date());
    const [type, setType] = useState(null);
    const [from, setFrom] = useState(null);
    const [to, setTo] = useState(null);
    const [picker, setPicker] = useState(null); // 'from' | 'to'
    const [reason, setReason] = useState('');
    const [focused, setFocused] = useState(false);
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);
    // Her weekly off days: greyed out in the calendar and never counted as leave. Sunday until the server says.
    const [off, setOff] = useState(() => offSet());
    // Days already on leave (waiting, approved, or set by the care team): not offered again.
    const [taken, setTaken] = useState([]);
    useEffect(() => {
        getLeaves().then((r) => { setOff(offSet(r.weeklyOff)); setTaken(r.taken ?? []); }).catch(() => {});
    }, []);
    const isTaken = (d) => taken.some((x) => d >= x.from && d <= x.to);
    // The last day can go up to the day before the next leave already there.
    const nextTaken = from ? taken.filter((x) => x.from > from).map((x) => x.from).sort()[0] : null;
    const offNames = [...off].sort().map((d) => `${DAY_NAMES[d]}s`).join(' and ');

    const pickFrom = (d) => {
        setFrom(d);
        const next = taken.filter((x) => x.from > d).map((x) => x.from).sort()[0];
        if (!to || to < d || (next && to >= next)) setTo(d);
        setPicker(null); setError(null);
    };
    const pickTo = (d) => { setTo(d); setPicker(null); setError(null); };
    const days = from && to ? leaveDayCount(from, to, off) : 0;
    const skipped = from && to ? dayjs(to).diff(dayjs(from), 'day') + 1 - days : 0;

    const submit = async () => {
        if (!type) return setError('Choose the type of leave.');
        if (!from || !to) return setError('Choose the first and last day of your leave.');
        if (reason.trim().length < 3) return setError('Please write the reason for your leave.');
        setBusy(true);
        setError(null);
        try {
            await applyLeave({ from, to, type, reason: reason.trim() });
            Toast.show({ type: 'success', text1: 'Leave request sent', text2: 'You will be notified when Cradlewell admin answers.' });
            router.back();
        } catch (e) {
            setError(e.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <Stack.Screen options={{ header: () => <BackHeader title="Apply for leave" onBack={() => router.back()} /> }} />
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: M.surface }}>
                <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 60, rowGap: 24 }} keyboardShouldPersistTaps="handled">
                    <View>
                        <Label>Type of leave</Label>
                        <View style={{ flexDirection: 'row', columnGap: 8 }}>
                            {TYPES.map(([k, label, icon]) => {
                                const on = type === k;
                                return (
                                    <View key={k} style={{ flex: 1, borderRadius: RADIUS.inner, overflow: 'hidden' }}>
                                        <Pressable onPress={() => { setType(k); setError(null); }} android_ripple={{ color: 'rgba(55,138,221,0.12)' }}
                                            accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={`${label} leave`}
                                            style={{ minHeight: 84, alignItems: 'center', justifyContent: 'center', rowGap: 6, borderRadius: RADIUS.inner,
                                                backgroundColor: on ? M.secondaryContainer : M.surfaceLowest, borderWidth: on ? 2 : 1, borderColor: on ? M.primary : M.outlineVariant }}>
                                            <Icon name={icon} size={26} color={on ? M.onSecondaryContainer : M.onSurfaceVariant} filled={on} />
                                            <Text style={[T.labelLarge, { color: on ? M.onSecondaryContainer : M.onSurface }]}>{label}</Text>
                                        </Pressable>
                                    </View>
                                );
                            })}
                        </View>
                    </View>

                    <View style={{ rowGap: 12 }}>
                        <View style={{ flexDirection: 'row', columnGap: 12 }}>
                            <DateField label="From" value={from} open={picker === 'from'} onOpen={() => setPicker(picker === 'from' ? null : 'from')} />
                            <DateField label="To" value={to} open={picker === 'to'} onOpen={() => setPicker(picker === 'to' ? null : 'to')} />
                        </View>
                        {!!picker && (
                            <Card pad={8}>
                                <DateTimePicker key={picker} mode="single" date={(picker === 'from' ? from : to) ? dayjs(picker === 'from' ? from : to) : undefined}
                                    minDate={dayjs(picker === 'from' ? today : (from ?? today))} styles={PICKER}
                                    maxDate={picker === 'to' && nextTaken ? dayjs(nextTaken).subtract(1, 'day') : undefined}
                                    disabledDates={(d) => off.has(dayjs(d).day()) || isTaken(iso(d))}
                                    components={{
                                        IconPrev: <Icon name="chevron-left" size={22} color={M.onSurfaceVariant} />,
                                        IconNext: <Icon name="chevron-right" size={22} color={M.onSurfaceVariant} />,
                                    }}
                                    onChange={({ date }) => date && (picker === 'from' ? pickFrom : pickTo)(iso(date))} />
                            </Card>
                        )}
                        {days > 0 && (
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 8 }}>
                                <Icon name="timer" size={18} color={M.primary} />
                                <Text style={[T.labelLarge, { color: M.primary }]}>{days} {days === 1 ? 'day' : 'days'} of leave</Text>
                                {skipped > 0 && <Text style={T.bodyMedium}>({offNames} are weekly off, not counted)</Text>}
                            </View>
                        )}
                    </View>

                    <View>
                        <Label>Reason</Label>
                        <TextInput underlineColorAndroid="transparent" value={reason} onChangeText={(t) => { setReason(t); setError(null); }} multiline maxLength={300}
                            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} accessibilityLabel="Reason"
                            placeholder="For example: family function, fever, hospital visit" placeholderTextColor={M.onSurfaceVariant}
                            style={[T.bodyLarge, { backgroundColor: M.surfaceLowest, borderRadius: RADIUS.inner, borderWidth: focused ? 2 : 1, borderColor: focused ? M.primary : M.outline,
                                padding: 16, minHeight: 128, textAlignVertical: 'top' }]} />
                        <Text style={[T.bodyMedium, T.number, { textAlign: 'right', marginTop: 4 }]}>{reason.length}/300</Text>
                    </View>

                    {!!error && (
                        <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8, backgroundColor: M.errorContainer, borderRadius: RADIUS.inner, padding: 12 }}>
                            <Icon name="warning-circle" size={20} color={M.onErrorContainer} />
                            <Text style={[T.bodyMedium, { flex: 1, color: M.onErrorContainer }]}>{error}</Text>
                        </View>
                    )}
                    <View style={{ rowGap: 12 }}>
                        <Button title="Send request" icon="check-circle" onPress={submit} loading={busy} />
                        <Text style={[T.bodyMedium, { textAlign: 'center' }]}>Until it is approved, attendance is still required on these days.</Text>
                    </View>
                </ScrollView>
            </KeyboardAvoidingView>
        </>
    );
}
