// Travel allowance: every day she uploads her bill photos, at most 10 a day.
// She picks the day, uploads the photos, checks what the nurse server read from them (Tesseract: the amount and the
// date printed on the bill) and the day's total, then submits the day. A bill read well (its date matches, an amount was
// read, within the limit) is approved at once; Cradlewell admin checks the others, approves them or sends a bill back
// with a reason, and pays each week (Monday to Sunday). She can upload for today and the 6 days before.
// Request (next to Submit, until the day is submitted) opens travel-request: she asks admin about the day's travel; the answers show here.
import dayjs from 'dayjs';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { router, Stack, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { Icon } from '../../components/Icon';
import { BackHeader, Button, Card, Chip, EmptyState, M, RADIUS, SectionTitle, T, useDialog } from '../../components/ui';
import { useBackState } from '../../components/BackButton';
import { holdBill } from '../../utils/billHandoff';
import { getTravel, removeTravelBill, submitTravelDay, travelPhotoRequest, uploadTravelBill } from '../../services/cradlewell';
import { base64Of } from '../../services/profilechange';
import { rs } from '../../utils/money';

const DAY_MAX = 10; // bill photos a day (the nurse server checks it too)
// Adds amounts to the paisa (no floating-point leftovers like 41.040000001).
const sum = (list, f) => Math.round(list.reduce((s, b) => s + Math.round(f(b) * 100), 0)) / 100;
const short = (d) => dayjs(d).format('D MMM YYYY');
const weekOf = (d) => dayjs(d).subtract((dayjs(d).day() + 6) % 7, 'day').format('YYYY-MM-DD');
const dayName = (d, today) => (d === today ? 'Today' : d === dayjs(today).subtract(1, 'day').format('YYYY-MM-DD') ? 'Yesterday' : dayjs(d).format('ddd, D MMM YYYY'));
const settled = (b) => b.status === 'approved' || b.status === 'paid';
// The amount to count for a bill: what admin approved, else what was read from it.
const amountOf = (b) => (settled(b) ? b.amount : b.readAmount ?? 0);
const WEEK_BG = '#4B96E0', WEEK_SOFT = '#EEF5FD'; // the weekly card: the brand blue #378ADD, a little lighter; its labels

// What the bill shows under its photo: [text, colour].
function billLine(b) {
    if (!b) return ['Not uploaded yet', M.onSurfaceVariant];
    if (b.status === 'returned') return ['Sent back: upload again', M.error];
    if (b.status === 'approved') return [`${rs(b.amount)} · approved`, M.success];
    if (b.status === 'paid') return [`${rs(b.amount)} · paid`, M.success];
    if (b.reading) return ['Reading the bill…', M.onSurfaceVariant];
    if (b.status === 'draft') return ['Uploaded · not submitted', M.warning];
    return ['Submitted · being checked', M.onSurfaceVariant];
}
// Whether the date printed on the bill is the day she chose: [text, colour, icon].
function dateCheck(b) {
    if (b.reading) return ['Reading the date…', M.onSurfaceVariant, 'clock-outline'];
    if (b.dateMatches) return [`Bill date ${short(b.readDate)} matches`, M.success, 'check-circle'];
    if (b.readDate) return [`Bill dated ${short(b.readDate)}, not ${short(b.date)}`, M.error, 'warning-circle'];
    return ['No date found on the bill', M.warning, 'info'];
}

// The date check, short, under a bill's photo: [text, colour, icon].
function dateBadge(b) {
    if (b.reading) return ['Reading the date…', M.onSurfaceVariant, 'clock-outline'];
    if (b.dateMatches) return [`Date ${short(b.readDate)} ✓`, M.success, 'check-circle'];
    if (b.readDate) return [`Dated ${short(b.readDate)}`, M.error, 'warning-circle'];
    return ['No date on bill', M.warning, 'info'];
}

// Her bill photo from the nurse server (it needs her sign-in), or the one she just took.
// Keyed by the bill and its upload time, so a new photo starts afresh.
function BillPhoto({ id, local, height }) {
    const [src, setSrc] = useState(null);
    const [failed, setFailed] = useState(false);
    useEffect(() => {
        if (local || !id) return undefined;
        let live = true;
        travelPhotoRequest(id).then((r) => live && setSrc(r)).catch(() => live && setFailed(true));
        return () => { live = false; };
    }, [id, local]);
    const source = local ? { uri: local } : src;
    if (failed || !source) {
        return (
            <View style={{ height, borderRadius: RADIUS.inner - 4, backgroundColor: M.surfaceHigh, alignItems: 'center', justifyContent: 'center' }}>
                {failed ? <Icon name="receipt" size={30} color={M.onSurfaceVariant} /> : <ActivityIndicator color={M.primary} />}
            </View>
        );
    }
    return <Image source={source} contentFit="cover" onError={() => setFailed(true)} accessibilityLabel="Bill photo"
        style={{ height, borderRadius: RADIUS.inner - 4, backgroundColor: M.surfaceHigh }} />;
}

// One bill of the day: its photo and state. Until she submits it (or when admin sends it back): tap to take a new photo
// for it, × removes it. Submitted, approved or paid: locked.
function BillTile({ n, bill, local, open, busy, onPick, onRemove }) {
    const [line] = billLine(bill); // read aloud with the date check; not shown under the photo
    const [dText] = dateBadge(bill);
    const canPick = open && !busy && (bill.status === 'draft' || bill.status === 'returned');
    const canRemove = canPick;
    const body = (
        <View style={{ rowGap: 6 }}>
            {busy ? (
                <View style={{ height: 120, borderRadius: RADIUS.inner - 4, backgroundColor: M.surfaceHigh, alignItems: 'center', justifyContent: 'center', rowGap: 6 }}>
                    <ActivityIndicator color={M.primary} />
                    <Text style={T.bodyMedium}>Reading the bill…</Text>
                </View>
            ) : (
                <BillPhoto key={`${bill.id}|${bill.uploadedAt}|${local}`} id={bill.id} local={local} height={120} />
            )}
            <View>
                <Text style={T.titleSmall}>Bill {n}{bill.readAmount && !settled(bill) ? ` · ${rs(bill.readAmount)}` : ''}</Text>
                {bill.readDate && !bill.dateMatches && (
                    <Text style={[T.labelMedium, { color: M.error }]}>Date read: {short(bill.readDate)}</Text>
                )}
            </View>
        </View>
    );
    return (
        <View style={{ width: '48%', flexGrow: 1, borderRadius: RADIUS.inner, overflow: 'hidden', backgroundColor: M.surfaceLowest }}>
            {canPick ? (
                <Pressable onPress={onPick} accessibilityRole="button" accessibilityLabel={`Bill ${n}: ${dText}, ${line}. Tap to upload a new photo`}
                    android_ripple={{ color: 'rgba(55,138,221,0.12)' }} style={{ padding: 8 }}>{body}</Pressable>
            ) : <View style={{ padding: 8 }} accessibilityLabel={`Bill ${n}: ${dText}, ${line}`}>{body}</View>}
            {settled(bill) && (
                <View style={{ position: 'absolute', top: 14, right: 14, width: 26, height: 26, borderRadius: 13, backgroundColor: M.success, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="check" size={15} color="#FFFFFF" weight="bold" />
                </View>
            )}
            {canRemove && (
                <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove bill ${n}`} hitSlop={8}
                    style={{ position: 'absolute', top: 12, right: 12, width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="close" size={16} color="#FFFFFF" weight="bold" />
                </Pressable>
            )}
        </View>
    );
}

// The box to add one more bill photo.
const AddTile = ({ busy, onPick, left }) => (
    <Pressable onPress={onPick} disabled={busy} accessibilityRole="button" accessibilityLabel={`Add a bill photo, ${left} more allowed today`}
        style={{ width: '48%', flexGrow: 1, minHeight: 100, borderRadius: RADIUS.inner, borderWidth: 1.5, borderStyle: 'dashed', borderColor: M.primary,
            backgroundColor: M.surfaceLowest, alignItems: 'center', justifyContent: 'center', rowGap: 6, padding: 8 }}>
        {busy ? <ActivityIndicator color={M.primary} /> : <Icon name="camera-alt" size={24} color={M.primary} />}
        <Text style={[T.labelLarge, { color: M.primary }]}>{busy ? 'Reading the bill…' : 'Add bill'}</Text>
    </Pressable>
);

// A small heading inside the day card: "Choose the day".
const Step = ({ children }) => <Text style={[T.titleSmall, { color: M.onPrimaryContainer }]}>{children}</Text>;

export default function Travel() {
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);
    const [refreshing, setRefreshing] = useState(false);
    // The chosen day (today until she picks another) and whether this week's days (Monday to Sunday) are open.
    // Back shows the ones before.
    const [pick, setPick] = useBackState({ day: null, calendar: false });
    const { day, calendar } = pick;
    const setDay = (d) => setPick((p) => ({ ...p, day: d }));
    const pickDay = (d) => setPick({ day: d, calendar: false });
    const [busy, setBusy] = useState(null); // a bill id, or 'date|new', while it uploads
    const [sending, setSending] = useState(false);
    const [local, setLocal] = useState({}); // photos she took this time, shown until the server has them
    const scroll = useRef(null);
    const [dialog, ask] = useDialog();

    const load = useCallback(() => getTravel().then((d) => { setData(d); setError(null); }).catch((e) => setError(e.message)), []);
    useFocusEffect(useCallback(() => { load(); }, [load]));
    // While a bill is being read, ask again in a few seconds so its amount and date show.
    useEffect(() => {
        if (!data?.bills.some((b) => b.reading)) return undefined;
        const t = setTimeout(load, 4000);
        return () => clearTimeout(t);
    }, [data, load]);

    const today = data?.now.date ?? dayjs().format('YYYY-MM-DD');
    const shown = day ?? today;
    const bills = data?.bills ?? [];
    const canUpload = (d) => !!data && d >= data.from && d <= today;

    // replace: the bill this photo replaces; none: a new bill.
    const upload = async (date, camera, replace) => {
        let sent = null; // the photo sent: a refused one goes with her request
        try {
            if (camera) {
                const perm = await ImagePicker.requestCameraPermissionsAsync();
                if (!perm.granted) return Toast.show({ type: 'error', text1: 'Camera not allowed', text2: 'Allow the camera for this app in your phone settings, or choose from the gallery.' });
            }
            const pick = camera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync;
            const r = await pick({ mediaTypes: ['images'], quality: 0.8, base64: true });
            if (r.canceled || !r.assets?.[0]) return;
            const a = r.assets[0];
            setBusy(replace ?? `${date}|new`);
            const name = a.fileName || `bill_${date}.jpg`;
            const file = { name, data: a.base64 || (await base64Of({ uri: a.uri, name, type: a.mimeType || 'image/jpeg' })).data };
            sent = { date, uri: a.uri, file };
            const { bill } = await uploadTravelBill(date, file, replace);
            setLocal((x) => ({ ...x, [bill.id]: a.uri }));
            Toast.show({ type: 'success', text1: 'Bill added: the date matches', text2: 'Check the amount below, then submit.' });
            await load();
        } catch (e) {
            // Refused after reading (422: no date, another day, a payment not for BMTC or Metro; 409: already uploaded; 503: not
            // read): a box she must close, not a passing toast.
            setBusy(null); // not "Reading the bill…" behind the box
            // She can send admin a request about it from the box: one read as another day starts as "Bill dated a different
            // day", one that could not be read as "Bill could not be read".
            if ([409, 422, 503].includes(e.status)) {
                const start = /^This bill is dated/.test(e.message) ? 'date' : e.status === 503 || /No date could be read/.test(e.message) ? 'unread' : '';
                if (await ask({ title: 'Bill not added', text: e.message, icon: 'warning-circle', ok: 'Send a request', cancel: 'Close' })) {
                    if (sent) holdBill(sent); // the request uses this photo as the bill
                    router.push({ pathname: '/travel-request', params: { date, type: start } });
                }
            }
            else Toast.show({ type: 'error', text1: 'Bill not uploaded', text2: e.message });
        } finally {
            setBusy(null);
        }
    };
    const choose = (date, replace) => {
        if (Platform.OS === 'web') return upload(date, false, replace); // a browser (testing) has no camera choice
        Alert.alert(replace ? 'New photo for this bill' : 'Add a bill', `Bill for ${dayjs(date).format('D MMMM YYYY')}`, [
            { text: 'Take a photo', onPress: () => upload(date, true, replace) },
            { text: 'Choose from gallery', onPress: () => upload(date, false, replace) },
            { text: 'Cancel', style: 'cancel' },
        ]);
    };
    const remove = async (b, n) => {
        if (!(await ask({ title: `Remove bill ${n}?`, text: 'The photo is deleted. You can add another one.', ok: 'Remove', cancel: 'Cancel', tone: 'error' }))) return;
        setBusy(b.id);
        try { await removeTravelBill(b.id); await load(); } catch (e) { Toast.show({ type: 'error', text1: 'Not removed', text2: e.message }); } finally { setBusy(null); }
    };
    const showDay = (d) => { setDay(d); scroll.current?.scrollTo({ y: 0, animated: true }); };

    // The chosen day: its bills (oldest first), what was read, the total, and what can be submitted.
    const uploaded = bills.filter((b) => b.date === shown).sort((a, b) => a.id - b.id);
    const numberOf = (b) => uploaded.indexOf(b) + 1;
    const drafts = uploaded.filter((b) => b.status === 'draft');
    const total = sum(uploaded, amountOf);
    const reading = uploaded.some((b) => b.reading);
    const limits = data?.limits ?? { bill: 0, day: 0 };
    const overDay = limits.day > 0 && total > limits.day;
    // A copy of a bill uploaded before blocks the day's submit until she removes it (tap × on its photo).
    const copies = drafts.filter((b) => b.copyOf);
    // More to check on a bill: a copy of one uploaded before, or above the limit for one bill. [[text, colour, icon]].
    const checksOf = (b) => {
        const out = [];
        if (b.copyOf) {
            const twin = bills.find((x) => x.id === b.copyOf);
            out.push([`${twin ? (twin.date === shown ? `Same bill as Bill ${numberOf(twin)}` : `Same bill as one uploaded for ${short(twin.date)}`) : 'Same bill as one already uploaded'}. Remove it`, M.error, 'warning-circle']);
        }
        if (b.overLimit) out.push([`Over the ${rs(limits.bill)} limit for one bill`, M.warning, 'info']);
        return out;
    };

    const submit = async () => {
        const warn = [];
        for (const b of drafts) {
            if (b.copyOf) continue; // cannot be submitted: the button is off
            if (b.readDate && !b.dateMatches) warn.push(`Bill ${numberOf(b)}: it is dated ${short(b.readDate)}, not ${short(shown)}.`);
            if (!b.readAmount) warn.push(`Bill ${numberOf(b)}: no amount could be read. Admin will read it from the photo.`);
            for (const [text] of checksOf(b)) warn.push(`Bill ${numberOf(b)}: ${text}.`);
        }
        if (overDay) warn.push(`The day's total is over the ${rs(limits.day)} limit. Admin will check it.`);
        // Always asked: what is sent, the total, and anything to check.
        const n = drafts.length;
        const check = [
            `${n} ${n === 1 ? 'bill' : 'bills'} for ${dayjs(shown).format('dddd, D MMMM YYYY')}`,
            `Total: ${rs(sum(drafts, amountOf))}`,
            ...(warn.length ? ['', 'Please check:', ...warn] : []),
        ];
        if (!(await ask({ title: warn.length ? 'Check before you submit' : 'Submit these bills?', text: check.join('\n'), ok: 'Yes, submit', cancel: 'Go back', icon: warn.length ? 'warning' : 'send' }))) return;
        setSending(true);
        try {
            const { submitted = 0, approved = 0 } = await submitTravelDay(shown);
            const waiting = submitted - approved;
            Toast.show(waiting
                ? { type: 'success', text1: 'Bills submitted', text2: approved ? `${approved} added, ${waiting} will be checked. Paid with the week.` : 'They will be checked and paid with the week.' }
                : { type: 'success', text1: 'Bills added', text2: 'Added to your week. Paid with the week.' });
            await load();
        } catch (e) {
            Toast.show({ type: 'error', text1: 'Not submitted', text2: e.message });
        } finally {
            setSending(false);
        }
    };

    const openRequest = () => router.push({ pathname: '/travel-request', params: { date: shown } });
    // Her requests about the chosen day, newest first, with admin's answer.
    const asked = (data?.requests ?? []).filter((q) => q.date === shown);
    // Accepted requests with an amount: money admin added to the day, paid with the week.
    const granted = (q) => (q.status === 'accepted' || q.status === 'paid') && q.amount > 0;
    const added = asked.filter(granted);
    const dayTotal = sum([...uploaded.map(amountOf), ...added.map((q) => q.amount)], (x) => x);
    const REQ = { open: ['Waiting', 'amber'], accepted: ['Accepted', 'green'], declined: ['Declined', 'red'], paid: ['Paid', 'green'] };

    const returned = bills.filter((b) => b.status === 'returned' && canUpload(b.date));
    const thisWeek = weekOf(today);
    const yesterday = dayjs(today).subtract(1, 'day').format('YYYY-MM-DD');
    const pickDays = [today, yesterday]; // the rest of this week through the calendar
    const weekDays = Array.from({ length: 7 }, (_, i) => dayjs(thisWeek).add(i, 'day').format('YYYY-MM-DD')); // Monday to Sunday
    const sumOf = (list) => sum(list.filter(settled), (b) => b.amount);
    // Earlier weeks, newest first: their total and where they stand.
    // An accepted request with an amount counts like an approved (or paid) bill.
    const reqMoney = (data?.requests ?? []).filter((q) => (q.status === 'accepted' || q.status === 'paid') && q.amount > 0)
        .map((q) => ({ date: q.date, amount: q.amount, status: q.status === 'paid' ? 'paid' : 'approved', request: true }));
    const past = [...new Set([...bills, ...reqMoney].map((b) => weekOf(b.date)).filter((w) => w < thisWeek))].sort().reverse().map((w) => {
        const list = [...bills, ...reqMoney].filter((b) => weekOf(b.date) === w);
        const state = list.some((b) => b.status === 'returned') ? ['Needs a fix', 'red'] : list.some((b) => b.status === 'draft') ? ['Not submitted', 'amber']
            : list.some((b) => b.status === 'pending') ? ['Being checked', 'amber'] : list.every((b) => b.status === 'paid') ? ['Paid', 'green'] : ['Approved', 'violet'];
        return { w, list, state };
    });
    // This week so far: approved (or paid) money, incl. accepted requests, and bills being checked.
    const inWeek = (b) => weekOf(b.date) === thisWeek;
    const weekBills = bills.filter(inWeek);
    const weekApproved = sumOf([...weekBills, ...reqMoney.filter(inWeek)]);
    const weekChecking = sum(weekBills.filter((b) => b.status === 'pending'), amountOf);
    // The week's total: everything submitted (approved, paid or being checked); bills not submitted are shown apart.
    const weekTotal = sum([weekApproved, weekChecking], (x) => x);
    // A day's dot in the day picker: red sent back, amber not submitted, green submitted, none when empty.
    const dotOf = (d) => {
        const list = bills.filter((b) => b.date === d);
        if (!list.length) return null;
        if (list.some((b) => b.status === 'returned')) return M.error;
        if (list.some((b) => b.status === 'draft')) return M.warning;
        return M.success;
    };

    return (
        <>
            <Stack.Screen options={{ header: () => <BackHeader title="Travel allowance" onBack={() => router.back()} /> }} />
            {dialog}
            <ScrollView ref={scroll} style={{ flex: 1, backgroundColor: M.surface }} contentContainerStyle={{ padding: 16, paddingBottom: 60, rowGap: 24 }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load().finally(() => setRefreshing(false)); }} tintColor={M.primary} colors={[M.primary]} />}>
                {!data && !error && <ActivityIndicator style={{ marginVertical: 40 }} size="large" color={M.primary} />}
                {!data && !!error && (
                    <EmptyState icon="offline" tone="error" title="Couldn't load your bills" text={error}
                        action={<Button small kind="soft" icon="refresh" title="Try again" onPress={load} style={{ marginTop: 8 }} />} />
                )}
                {data && (
                    <>
                        {/* This week's total */}
                        <View style={{ backgroundColor: WEEK_BG, borderRadius: 20, padding: 20, rowGap: 16 }}
                            accessible accessibilityLabel={`Weekly travel allowance ${rs(weekTotal)}. Approved ${rs(weekApproved)}. Pending review ${rs(weekChecking)}.`}>
                            <View style={{ rowGap: 2 }}>
                                <Text style={[T.bodyMedium, { color: WEEK_SOFT }]}>Weekly travel allowance</Text>
                                <Text style={[T.labelMedium, { color: WEEK_SOFT }]}>{dayjs(weekDays[0]).format('D MMM')} – {dayjs(weekDays[6]).format('D MMM')}</Text>
                            </View>
                            <Text style={[T.number, { color: '#fff', fontFamily: 'jakartaBold', fontSize: 34, lineHeight: 40 }]}>{rs(weekTotal)}</Text>
                            <View style={{ flexDirection: 'row', columnGap: 16 }}>
                                {[['Approved', weekApproved], ['Pending review', weekChecking]].map(([label, value]) => (
                                    <View key={label} style={{ flex: 1, rowGap: 4 }}>
                                        <Text style={[T.bodyMedium, { color: WEEK_SOFT }]}>{label}</Text>
                                        <Text style={[T.number, { color: '#fff', fontFamily: 'jakartaBold', fontSize: 20, lineHeight: 26 }]}>{rs(value)}</Text>
                                    </View>
                                ))}
                            </View>
                        </View>

                        {/* Bills sent back: upload them again first */}
                        {returned.map((b) => (
                            <Card key={b.id} tone="error" gap={10}>
                                <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 10 }}>
                                    <Icon name="warning-circle" size={22} color={M.onErrorContainer} />
                                    <Text style={[T.titleMedium, { flex: 1, color: M.onErrorContainer }]}>Bill sent back · {dayName(b.date, today)}</Text>
                                </View>
                                <Text style={[T.bodyLarge, { color: M.onErrorContainer }]}>{b.note}</Text>
                                <Button kind="dangerFilled" icon="camera-alt" title="Upload it again" loading={busy === b.id}
                                    onPress={() => { showDay(b.date); choose(b.date, b.id); }} />
                            </Card>
                        ))}

                        {/* 1 the day, 2 its photos */}
                        <Card tone="primary" gap={14}>
                            <Step>Choose the day</Step>
                            <View style={{ flexDirection: 'row', columnGap: 8 }}>
                                {pickDays.map((d) => {
                                    const on = d === shown && !calendar, dot = dotOf(d);
                                    return (
                                        <Pressable key={d} onPress={() => pickDay(d)} accessibilityRole="button" accessibilityState={{ selected: on }}
                                            accessibilityLabel={`${d === today ? 'Today' : 'Yesterday'}, ${dayjs(d).format('dddd D MMMM YYYY')}${on ? ', chosen' : ''}`}
                                            style={{ flex: 1, minHeight: 64, borderRadius: 14, alignItems: 'center', justifyContent: 'center', rowGap: 2,
                                                backgroundColor: on ? M.primary : M.surfaceLowest }}>
                                            <Text style={[T.labelLarge, { color: on ? '#FFFFFF' : M.onSurface }]}>{d === today ? 'Today' : 'Yesterday'}</Text>
                                            <Text style={[T.labelMedium, T.number, { color: on ? '#FFFFFF' : M.onSurfaceVariant }]}>{dayjs(d).format('D MMM')}</Text>
                                            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot ? (on ? '#FFFFFF' : dot) : 'transparent' }} />
                                        </Pressable>
                                    );
                                })}
                                {(() => {
                                    const other = !pickDays.includes(shown); // a day chosen from the calendar
                                    const on = other || calendar;
                                    return (
                                        <Pressable onPress={() => setPick((p) => ({ ...p, calendar: !p.calendar }))} accessibilityRole="button" accessibilityState={{ expanded: calendar }}
                                            accessibilityLabel={other ? `Calendar, ${dayjs(shown).format('dddd D MMMM YYYY')} chosen` : 'Choose another day of this week'}
                                            style={{ flex: 1, minHeight: 64, borderRadius: 14, alignItems: 'center', justifyContent: 'center', rowGap: 2,
                                                backgroundColor: on ? M.primary : M.surfaceLowest }}>
                                            <Icon name="calendar" size={22} color={on ? '#FFFFFF' : M.primary} />
                                            <Text style={[T.labelMedium, T.number, { color: on ? '#FFFFFF' : M.onSurfaceVariant }]}>{other ? dayjs(shown).format('D MMM') : 'Calendar'}</Text>
                                        </Pressable>
                                    );
                                })()}
                            </View>
                            {calendar && !!data && (
                                <Card pad={12} gap={10}>
                                    <Text style={T.titleSmall}>This week · {dayjs(weekDays[0]).format('D MMM')} – {dayjs(weekDays[6]).format('D MMM YYYY')}</Text>
                                    <View style={{ flexDirection: 'row', columnGap: 4 }}>
                                        {weekDays.map((d) => {
                                            const later = d > today, on = d === shown, dot = dotOf(d);
                                            return (
                                                <Pressable key={d} disabled={later} onPress={() => pickDay(d)}
                                                    accessibilityRole="button" accessibilityState={{ selected: on, disabled: later }}
                                                    accessibilityLabel={`${dayjs(d).format('dddd D MMMM YYYY')}${on ? ', chosen' : ''}`}
                                                    style={{ flex: 1, minHeight: 60, borderRadius: 12, alignItems: 'center', justifyContent: 'center', rowGap: 2,
                                                        backgroundColor: on ? M.primary : 'transparent', borderWidth: d === today && !on ? 1 : 0, borderColor: M.primary }}>
                                                    <Text style={[T.labelMedium, { color: on ? '#FFFFFF' : later ? M.outlineVariant : M.onSurfaceVariant }]}>{dayjs(d).format('dd')}</Text>
                                                    <Text style={[T.titleMedium, T.number, { color: on ? '#FFFFFF' : later ? M.outlineVariant : M.onSurface }]}>{dayjs(d).format('D')}</Text>
                                                    <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: dot ? (on ? '#FFFFFF' : dot) : 'transparent' }} />
                                                </Pressable>
                                            );
                                        })}
                                    </View>
                                </Card>
                            )}
                            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
                                <Text style={[T.headlineSmall, { flex: 1, color: M.onPrimaryContainer }]}>{dayjs(shown).format('ddd, D MMM')}</Text>
                                <Text style={[T.titleMedium, T.number, { color: M.onPrimaryContainer }]}>Total: {rs(dayTotal)}</Text>
                            </View>

                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                                <View style={{ flex: 1 }}><Step>Upload the bills</Step></View>
                                <Text style={[T.labelLarge, T.number, { color: M.onPrimaryContainer }]}>{uploaded.length} of {DAY_MAX}</Text>
                            </View>
                            {!canUpload(shown) && !uploaded.length ? (
                                <Text style={[T.bodyMedium, { color: M.onPrimaryContainer }]}>Bills can be uploaded for the last 7 days only.</Text>
                            ) : (
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                                    {uploaded.map((b, i) => (
                                        <BillTile key={b.id} n={i + 1} bill={b} local={local[b.id]} open={canUpload(shown)} busy={busy === b.id}
                                            onPick={() => choose(shown, b.id)} onRemove={() => remove(b, i + 1)} />
                                    ))}
                                    {canUpload(shown) && uploaded.length < DAY_MAX && (
                                        <AddTile busy={busy === `${shown}|new`} left={DAY_MAX - uploaded.length} onPick={() => choose(shown)} />
                                    )}
                                    {uploaded.length % 2 === (canUpload(shown) && uploaded.length < DAY_MAX ? 0 : 1) && <View style={{ width: '48%', flexGrow: 1 }} />}
                                </View>
                            )}
                            {!uploaded.length && (
                                <Button kind="text" icon="help" title="Travelled without a bill? Send a request" onPress={openRequest} />
                            )}
                            {uploaded.length >= DAY_MAX && <Text style={[T.bodyMedium, { color: M.onPrimaryContainer }]}>That is the most for one day: {DAY_MAX} bills.</Text>}
                        </Card>

                        {/* 3 what was read, the total, and submit */}
                        {(uploaded.length > 0 || added.length > 0) && (
                            <Card gap={14}>
                                <Text style={T.titleMedium}>Check and submit</Text>
                                {uploaded.map((b) => {
                                    return (
                                        <View key={b.id} style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
                                            <View style={{ flex: 1, rowGap: 2 }}>
                                                <Text style={T.bodyLarge}>Bill {numberOf(b)}</Text>
                                                {[dateCheck(b), ...checksOf(b)].map(([text, color, icon]) => (
                                                    <View key={text} style={{ flexDirection: 'row', alignItems: 'center', columnGap: 5 }}>
                                                        <Icon name={icon} size={15} color={color} />
                                                        <Text style={[T.bodyMedium, T.number, { color, flexShrink: 1 }]}>{text}</Text>
                                                    </View>
                                                ))}
                                            </View>
                                            <Text style={[T.titleMedium, T.number]}>{b.reading ? '…' : amountOf(b) ? rs(amountOf(b)) : 'Not read'}</Text>
                                        </View>
                                    );
                                })}
                                {added.map((q) => (
                                    <View key={`q${q.id}`} style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
                                        <View style={{ flex: 1, rowGap: 2 }}>
                                            <Text style={T.bodyLarge}>Request: {q.label}</Text>
                                            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 5 }}>
                                                <Icon name="check-circle" size={15} color={M.success} />
                                                <Text style={[T.bodyMedium, { color: M.success }]}>{q.status === 'paid' ? 'Paid' : 'Added by admin'}</Text>
                                            </View>
                                        </View>
                                        <Text style={[T.titleMedium, T.number]}>{rs(q.amount)}</Text>
                                    </View>
                                ))}
                                <View style={{ flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: M.surfaceHigh, paddingTop: 12 }}>
                                    <Text style={[T.titleMedium, { flex: 1 }]}>Total amount</Text>
                                    <Text style={[T.headlineSmall, T.number]}>{rs(dayTotal)}</Text>
                                </View>
                                {overDay && (
                                    <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 5 }}>
                                        <Icon name="info" size={15} color={M.warning} />
                                        <Text style={[T.bodyMedium, { color: M.warning, flexShrink: 1 }]}>Over the {rs(limits.day)} limit for one day. Admin will check it.</Text>
                                    </View>
                                )}
                                {drafts.length > 0 ? (
                                    <>
                                        <View style={{ flexDirection: 'row', columnGap: 10 }}>
                                            <Button icon="send" title={reading ? 'Reading…' : copies.length ? 'Remove copy first' : `Submit ${rs(total)}`} loading={sending}
                                                disabled={reading || sending || !!busy || copies.length > 0} onPress={submit} style={{ flex: 1 }} />
                                            <Button kind="outline" icon="help" title="Request" onPress={openRequest} disabled={sending} style={{ flex: 1 }} />
                                        </View>
                                        {copies.length > 0 && (
                                            <Text style={[T.bodyMedium, { color: M.error }]}>
                                                {copies.length === 1 ? `Bill ${numberOf(copies[0])} is` : `Bills ${copies.map(numberOf).join(', ')} are`} the same as a bill already uploaded. A bill is paid once: tap × on its photo to remove it.
                                            </Text>
                                        )}
                                    </>
                                ) : (
                                    // Submitted: where the day stands, after the amount.
                                    <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
                                        <Icon name={uploaded.some((b) => b.status === 'returned') ? 'warning-circle' : 'check-circle'} size={20} filled
                                            color={uploaded.some((b) => b.status === 'returned') ? M.error : M.success} />
                                        <Text style={[T.titleSmall, { color: uploaded.some((b) => b.status === 'returned') ? M.error : M.success }]}>
                                            {uploaded.some((b) => b.status === 'returned') ? 'A bill was sent back'
                                                : uploaded.every((b) => b.status === 'paid') && added.every((q) => q.status === 'paid') ? 'Paid'
                                                : uploaded.every(settled) ? 'Approved' : 'Submitted'}
                                        </Text>
                                    </View>
                                )}
                            </Card>
                        )}

                        {/* Her requests about this day, with admin's answer */}
                        {asked.length > 0 && (
                            <Card gap={14}>
                                <Text style={T.titleMedium}>Your requests for this day</Text>
                                {asked.map((q, i) => (
                                    <View key={q.id} style={{ rowGap: 4, ...(i > 0 && { borderTopWidth: 1, borderTopColor: M.surfaceHigh, paddingTop: 12 }) }}>
                                        <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 10 }}>
                                            <Text style={[T.titleSmall, { flex: 1 }]}>{q.label}{q.amount ? ` · ${rs(q.amount)}` : ''}</Text>
                                            <Chip label={REQ[q.status]?.[0] ?? q.status} tone={REQ[q.status]?.[1] ?? 'grey'} />
                                        </View>
                                        {!!q.details && <Text style={T.bodyMedium}>{q.details}</Text>}
                                        {!!q.reply && (
                                            <View style={{ flexDirection: 'row', columnGap: 6, marginTop: 2 }}>
                                                <Icon name="chat" size={16} color={q.status === 'declined' ? M.error : M.success} />
                                                <Text style={[T.bodyMedium, { flex: 1, color: q.status === 'declined' ? M.error : M.success }]}>Admin: {q.reply}</Text>
                                            </View>
                                        )}
                                    </View>
                                ))}
                            </Card>
                        )}

                        {/* Earlier weeks */}
                        {past.length > 0 && (
                            <View style={{ rowGap: 12 }}>
                                <SectionTitle>Past weeks</SectionTitle>
                                <Card pad={0}>
                                    {past.map(({ w, list, state }, i) => (
                                        <View key={w} style={[{ flexDirection: 'row', alignItems: 'center', columnGap: 12, paddingHorizontal: 16, paddingVertical: 12, minHeight: 60 },
                                            i > 0 && { borderTopWidth: 1, borderTopColor: M.surfaceHigh }]}>
                                            <View style={{ flex: 1 }}>
                                                <Text style={T.bodyLarge}>{dayjs(w).format('D MMM')} – {dayjs(w).add(6, 'day').format('D MMM YYYY')}</Text>
                                                <Text style={[T.bodyMedium, T.number]}>{rs(sumOf(list))} · {(() => {
                                                    const nb = list.filter((b) => !b.request).length, nr = list.length - nb;
                                                    return [nb && `${nb} ${nb === 1 ? 'bill' : 'bills'}`, nr && `${nr} ${nr === 1 ? 'request' : 'requests'}`].filter(Boolean).join(' · ');
                                                })()}</Text>
                                            </View>
                                            <Chip label={state[0]} tone={state[1]} />
                                        </View>
                                    ))}
                                </Card>
                            </View>
                        )}
                    </>
                )}
            </ScrollView>
        </>
    );
}
