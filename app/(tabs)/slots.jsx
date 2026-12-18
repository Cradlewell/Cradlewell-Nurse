// Schedule: a month calendar of this nurse's Cradlewell visits (assigned, completed = both PINs confirmed, leave)
// and the chosen day's visit below. Check in / Check out is on Home. The arrows change the month.
import { Icon } from '../../components/Icon';
import dayjs from 'dayjs';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { backupLabel, Button, Card, Chip, EmptyState, IconButton, InfoLine, M, onLeave, RADIUS, ScreenHeader, SectionTitle, T, useMonth } from '../../components/ui';
import { useBackState } from '../../components/BackButton';
import { fmtTime } from '../../components/VisitCard';

const WD = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const done = (v) => !!(v?.checkedInAt && v?.checkedOutAt);
// Day squares like the Attendance calendar: background, text, in the soft tints of the count cards.
const DAY = {
    assigned: [M.assignedContainer, M.onAssignedContainer],
    completed: [M.successContainer, M.onSuccessContainer],
    leave: [M.tertiaryContainer, M.onTertiaryContainer],
    none: [M.surfaceLow, M.onSurface],
};

// Month like the Attendance calendar: arrows change the month, each day is a square filled blue (assigned visit),
// green (completed) or yellow (leave); the chosen day has a thick blue border, today a thin one.
function Calendar({ month, setMonth, sel, setSel, goToday, visits, leaves, today }) {
    const first = dayjs(`${month}-01`);
    const lead = first.day(); // Sunday first, like Attendance
    const cells = [...Array(lead).fill(null), ...Array.from({ length: first.daysInMonth() }, (_, i) => first.add(i, 'day').format('YYYY-MM-DD'))];
    while (cells.length % 7) cells.push(null);
    const rows = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    const go = (k) => setMonth(first.add(k, 'month').format('YYYY-MM'));
    return (
        <Card pad={12}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 8, marginBottom: 4 }}>
                <Text style={[T.titleMedium, { flex: 1 }]}>{first.format('MMMM YYYY')}</Text>
                {!today.startsWith(month) && <Button kind="text" small title="Today" onPress={() => goToday(today)} />}
                <IconButton name="chevron-left" label="Previous month" onPress={() => go(-1)} />
                <IconButton name="chevron-right" label="Next month" onPress={() => go(1)} />
            </View>
            <View style={{ flexDirection: 'row', paddingVertical: 8 }}>
                {WD.map((d, i) => <Text key={i} style={[T.labelMedium, { flex: 1, textAlign: 'center', color: M.onSurfaceVariant }]}>{d}</Text>)}
            </View>
            {rows.map((row, r) => (
                <View key={r} style={{ flexDirection: 'row', gap: 6, marginBottom: 6 }}>
                    {row.map((d, i) => {
                        if (!d) return <View key={i} style={{ flex: 1, aspectRatio: 1.1 }} />;
                        const v = visits.find((x) => x.date === d);
                        const leave = !v && onLeave(leaves, d);
                        const selected = d === sel;
                        const [bg, fg] = done(v) ? DAY.completed : v ? DAY.assigned : leave ? DAY.leave : DAY.none;
                        return (
                            <Pressable key={i} onPress={() => setSel(d)} android_ripple={{ color: 'rgba(55,138,221,0.12)' }}
                                accessibilityRole="button" accessibilityState={{ selected }}
                                accessibilityLabel={`${dayjs(d).format('D MMMM')}${done(v) ? ', completed' : v ? ', visit' : leave ? ', leave' : ''}`}
                                style={{ flex: 1, aspectRatio: 1.1, borderRadius: 10, overflow: 'hidden', alignItems: 'center', justifyContent: 'center',
                                    backgroundColor: bg, borderWidth: selected ? 2 : d === today ? 1 : 0, borderColor: M.primary }}>
                                <Text style={[T.bodyMedium, T.number, { color: bg !== DAY.none[0] ? fg : d === today ? M.primary : d < today ? M.outline : fg, fontFamily: v || leave || selected ? 'jakartaBold' : 'jakarta' }]}>{Number(d.slice(8))}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            ))}
            <View style={{ flexDirection: 'row', justifyContent: 'center', columnGap: 20, marginTop: 8, marginBottom: 4 }}>
                {[['Assigned', DAY.assigned], ['Completed', DAY.completed], ['Leave', DAY.leave]].map(([k, [bg, fg]]) => (
                    <View key={k} style={{ flexDirection: 'row', alignItems: 'center', columnGap: 6 }}>
                        <View style={{ width: 14, height: 14, borderRadius: 4, backgroundColor: bg, borderWidth: 1, borderColor: fg + '55' }} />
                        <Text style={T.bodyMedium}>{k}</Text>
                    </View>
                ))}
            </View>
        </Card>
    );
}

// The chosen day's visit: status, shift, family, date, time, area; View details shows the check-in / check-out times.
function DayCard({ v, today }) {
    const [open, setOpen] = useState(false);
    const [label, tone, icon] = done(v) ? ['Completed', 'green', 'check-circle'] : v.checkedInAt ? ['On shift', 'green', 'heartbeat']
        : v.date < today ? ['Not checked in', 'red', 'warning-circle'] : ['Scheduled', 'violet', 'clock'];
    const night = v.end <= v.start;
    return (
        <Card pad={20} gap={14}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Chip label={label} tone={tone} icon={icon} />
                <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 6 }}>
                    <Icon name={night ? 'night' : 'day'} size={16} color={M.onSurfaceVariant} />
                    <Text style={T.bodyMedium}>{backupLabel(v)}{night ? 'Night shift' : 'Day shift'}</Text>
                </View>
            </View>
            <Text style={T.headlineSmall}>{v.family}</Text>
            <View style={{ rowGap: 10 }}>
                <InfoLine icon="calendar" strong>{dayjs(v.date).format('dddd, D MMMM')}</InfoLine>
                <InfoLine icon="clock" strong>{fmtTime(v.start)} – {fmtTime(v.end)}</InfoLine>
                {!!v.area && <InfoLine icon="map-pin">{v.area}</InfoLine>}
            </View>
            {open && (
                <View style={{ flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: M.surfaceLow, borderRadius: RADIUS.inner }}>
                    {[['Check-in', v.checkedInAt, 'log-in'], ['Check-out', v.checkedOutAt, 'log-out']].map(([k, t, ic]) => (
                        <View key={k} style={{ flex: 1, rowGap: 4 }}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 6 }}>
                                <Icon name={ic} size={14} color={M.onSurfaceVariant} />
                                <Text style={[T.labelMedium, { color: M.onSurfaceVariant }]}>{k}</Text>
                            </View>
                            <Text style={[T.titleMedium, T.number]}>{t ? fmtTime(t) : '—'}</Text>
                        </View>
                    ))}
                </View>
            )}
            <Button kind="outline" title={open ? 'Hide details' : 'View details'} iconRight={open ? 'chevron-up' : 'chevron-down'}
                onPress={() => setOpen((o) => !o)} />
        </Card>
    );
}

export default function Schedule() {
    const params = useLocalSearchParams(); // date=YYYY-MM-DD when opened from Home or Attendance
    const isDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d ?? '');
    // The month and the tapped day; Back shows the ones before. Today = one change of both.
    const [view, setView, setViewQuiet] = useBackState({ month: isDay(params.date) ? params.date.slice(0, 7) : dayjs().format('YYYY-MM'), sel: isDay(params.date) ? params.date : null });
    const { month, sel } = view;
    const setMonth = (m) => setView((v) => ({ ...v, month: m }));
    const setSel = (d) => setView((v) => ({ ...v, sel: d }));
    const goToday = (d) => setView({ month: d.slice(0, 7), sel: d });
    // Opened again with another date (the tab stays mounted): show that day. Set during render, React's way to follow a prop.
    const [shownDate, setShownDate] = useState(params.date);
    if (params.date !== shownDate) {
        setShownDate(params.date);
        if (isDay(params.date)) setViewQuiet({ month: params.date.slice(0, 7), sel: params.date });
    }
    const { data, error, load } = useMonth(month);
    const [refreshing, setRefreshing] = useState(false);
    const today = data?.now?.date ?? dayjs().format('YYYY-MM-DD');
    const visits = data?.visits ?? [];
    // Chosen day: the tapped day, else today if it is in this month, else the month's first visit, else the 1st.
    const day = sel?.startsWith(month) ? sel : today.startsWith(month) ? today : visits[0]?.date ?? `${month}-01`;
    const visit = visits.find((v) => v.date === day);
    const leave = !visit && onLeave(data?.leaves, day);

    const onRefresh = useCallback(() => { setRefreshing(true); load().finally(() => setRefreshing(false)); }, [load]);

    return (
        <View style={{ flex: 1, backgroundColor: M.surface }}>
            <ScreenHeader title="Schedule" back />
            <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 140, rowGap: 20 }} showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={M.primary} colors={[M.primary]} />}>
                <Calendar month={month} setMonth={setMonth} sel={day} setSel={setSel} goToday={goToday} visits={visits} leaves={data?.leaves} today={today} />
                {!data && !error && <ActivityIndicator size="large" color={M.primary} />}
                {!data && !!error && (
                    <EmptyState icon="offline" tone="error" title="Couldn't load your schedule" text={error}
                        action={<Button small kind="soft" icon="refresh" title="Try again" onPress={load} style={{ marginTop: 8 }} />} />
                )}
                {data && (
                    <View style={{ rowGap: 12 }}>
                        <SectionTitle>{dayjs(day).format('dddd, D MMMM')}</SectionTitle>
                        {visit ? <DayCard key={day} v={visit} today={today} /> : leave
                            ? <EmptyState icon="leave" tone="tertiary" title="On leave" text={leave.reason} />
                            : <EmptyState icon="calendar" title="No visit" text="No visit is scheduled on this day." />}
                    </View>
                )}
            </ScrollView>
        </View>
    );
}
