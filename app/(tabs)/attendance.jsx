// Attendance: today's "Mark attendance" card (open 7:00-9:00 AM only; gone once marked), this month's counts, a
// calendar coloured by day. A working day not marked by 9:00 AM is absent. Weekly off days and
// approved leave need no mark. All from the nurse server (GET/POST /api/app/nurse/attendance).
import dayjs from 'dayjs';
import { useCallback, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import AttendanceCard from '../../components/AttendanceCard';
import { Icon } from '../../components/Icon';
import { Button, Card, EmptyState, IconButton, M, ScreenHeader, T, toneColors, useLiveRefresh } from '../../components/ui';
import { useBackState } from '../../components/BackButton';
import { getAttendance } from '../../services/cradlewell';

// Day colours: background, text, the same soft tints as the count cards. Off and other days grey.
const DAY = {
    present: [M.successContainer, M.onSuccessContainer],
    absent: [M.errorContainer, M.onErrorContainer],
    leave: [M.tertiaryContainer, M.onTertiaryContainer],
    off: [M.surfaceLow, M.outline],
    none: [M.surfaceLow, M.outline],
    future: [M.surfaceLow, M.onSurface],
    pending: [M.surfaceLow, M.onSurface],
};
const LABEL = { present: 'Present', absent: 'Absent', leave: 'Leave' };
const WEEK = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

// One count, tinted in its status colour: icon, the number, its name.
function Stat({ label, value, icon, tone }) {
    const [, fg] = toneColors(tone);
    return (
        <Card tone={tone} gap={10} style={{ flexBasis: '47%', flexGrow: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <Text style={[T.headlineMedium, T.number, { color: fg }]}>{value}</Text>
                <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.7)', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={icon} size={22} color={fg} filled />
                </View>
            </View>
            <Text style={[T.labelLarge, { color: fg }]}>{label}</Text>
        </Card>
    );
}

function Calendar({ month, days, today, canNext, onMonth }) {
    const first = dayjs(`${month}-01`);
    const cells = [...Array(first.day()).fill(null), ...days];
    while (cells.length % 7) cells.push(null);
    const rows = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    return (
        <Card pad={12} gap={8}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 8 }}>
                <Text style={[T.titleMedium, { flex: 1 }]}>{first.format('MMMM YYYY')}</Text>
                <IconButton name="chevron-left" label="Previous month" onPress={() => onMonth(-1)} />
                <IconButton name="chevron-right" label="Next month" onPress={() => canNext && onMonth(1)} color={canNext ? M.onSurfaceVariant : M.outlineVariant} />
            </View>
            <View style={{ flexDirection: 'row' }}>
                {WEEK.map((w, i) => <Text key={i} style={[T.labelMedium, { flex: 1, textAlign: 'center', color: M.onSurfaceVariant }]}>{w}</Text>)}
            </View>
            {rows.map((row, r) => (
                <View key={r} style={{ flexDirection: 'row', gap: 6 }}>
                    {row.map((d, i) => {
                        if (!d) return <View key={i} style={{ flex: 1, aspectRatio: 1.1 }} />;
                        const [bg, fg] = DAY[d.status] ?? DAY.future;
                        const isToday = d.date === today;
                        return (
                            <View key={i} style={{ flex: 1, aspectRatio: 1.1, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: bg, borderWidth: isToday ? 2 : 0, borderColor: M.primary }}
                                accessibilityLabel={`${dayjs(d.date).format('D MMMM')}: ${LABEL[d.status] ?? (d.status === 'off' ? 'Weekly off' : 'No record')}`}>
                                <Text style={[T.bodyMedium, T.number, { color: fg, fontFamily: LABEL[d.status] ? 'jakartaMedium' : 'jakarta' }]}>{Number(d.date.slice(8))}</Text>
                            </View>
                        );
                    })}
                </View>
            ))}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 16, rowGap: 4, paddingTop: 12, paddingHorizontal: 8, marginTop: 4, borderTopWidth: 1, borderColor: M.surfaceHigh }}>
                {[[DAY.present, 'Present'], [DAY.absent, 'Absent'], [DAY.leave, 'Leave'], [DAY.off, 'Off / no record']].map(([[bg, fg], t]) => (
                    <View key={t} style={{ flexDirection: 'row', alignItems: 'center', columnGap: 6 }}>
                        <View style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: bg, borderWidth: 1, borderColor: fg + '55' }} />
                        <Text style={T.bodyMedium}>{t}</Text>
                    </View>
                ))}
            </View>
        </Card>
    );
}


export default function Attendance() {
    const thisMonth = dayjs().format('YYYY-MM');
    const [month, setMonth] = useBackState(thisMonth); // Back goes to the month shown before
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);
    const [refreshing, setRefreshing] = useState(false);

    const load = useCallback(async () => {
        try {
            const d = await getAttendance(month);
            setData(d);
            setError(null);
        } catch (e) {
            setError(e.message);
        }
    }, [month]);
    useLiveRefresh(load);

    const onRefresh = useCallback(() => { setRefreshing(true); load().finally(() => setRefreshing(false)); }, [load]);
    const shown = data?.month === month ? data : null;
    const today = shown?.now?.date ?? dayjs().format('YYYY-MM-DD');
    const current = (shown?.now?.date ?? dayjs().format('YYYY-MM-DD')).slice(0, 7);
    const moveMonth = (n) => setMonth((m) => dayjs(`${m}-01`).add(n, 'month').format('YYYY-MM'));

    return (
        <View style={{ flex: 1, backgroundColor: M.surface }}>
            <ScreenHeader title="Attendance" back />
            <ScrollView contentContainerStyle={{ paddingBottom: 140, paddingHorizontal: 16, paddingTop: 8, rowGap: 16 }} showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={M.primary} colors={[M.primary]} />}>
                {!shown && !error && <ActivityIndicator size="large" color={M.primary} />}
                {!shown && !!error && (
                    <EmptyState icon="offline" tone="error" title="Couldn't load attendance" text={error}
                        action={<Button small kind="soft" icon="refresh" title="Try again" onPress={load} style={{ marginTop: 8 }} />} />
                )}
                {shown && (
                    <>
                        {month === current && <AttendanceCard hideWhenDone onChanged={load} />}
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                            <Stat label="Present" value={shown.counts.present} icon="check-circle" tone="success" />
                            <Stat label="Absent" value={shown.counts.absent} icon="x-circle" tone="error" />
                            <Stat label="Approved leave" value={shown.counts.leave} icon="leave" tone="tertiary" />
                            <Stat label="Weekly off" value={shown.counts.off} icon="sun" tone="neutral" />
                        </View>
                        <Calendar month={month} days={shown.days} today={today} canNext={month < current} onMonth={moveMonth} />
                    </>
                )}
            </ScrollView>
        </View>
    );
}
