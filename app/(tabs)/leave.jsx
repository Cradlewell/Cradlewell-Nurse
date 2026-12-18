// Leave: apply for leave (personal, sick or emergency) and see each request's approval. The care team answers on the
// nurse server's /admin page. Approved leave days need no attendance; pending, rejected or cancelled ones still do.
// Tabs All / Pending / Approved / Rejected / Cancelled filter the list.
import dayjs from 'dayjs';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { Icon } from '../../components/Icon';
import { Button, Card, Chip, EmptyState, M, RADIUS, ScreenHeader, SectionTitle, T, useLiveRefresh } from '../../components/ui';
import { useBackState } from '../../components/BackButton';
import { getLeaves, leaveDayCount, offSet } from '../../services/cradlewell';

const TYPE = { personal: 'Personal leave', sick: 'Sick leave', emergency: 'Emergency leave' };
// label, chip tone, line under the reason
const STATUS = {
    pending: ['Pending', 'amber', 'Awaiting admin approval'],
    approved: ['Approved', 'green', null],
    rejected: ['Rejected', 'red', null],
    cancelled: ['Cancelled', 'grey', null],
};
const TABS = [[null, 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['cancelled', 'Cancelled']];
const OUTLINED = { borderWidth: 1, borderColor: M.outlineVariant, elevation: 0, shadowOpacity: 0 };

const leaveDates = (from, to) => {
    const a = dayjs(from), b = dayjs(to);
    if (from === to) return a.format('D MMM YYYY');
    if (a.isSame(b, 'month')) return `${a.format('D')} – ${b.format('D MMM YYYY')}`;
    return `${a.format(a.isSame(b, 'year') ? 'D MMM' : 'D MMM YYYY')} – ${b.format('D MMM YYYY')}`;
};

function LeaveRequestCard({ l, off }) {
    const [label, tone, hint] = STATUS[l.status] ?? STATUS.pending;
    const days = leaveDayCount(l.from, l.to, off);
    return (
        <Card pad={16} gap={10} style={OUTLINED}>
            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
                <Text style={[T.titleMedium, { flex: 1 }]} numberOfLines={1}>{TYPE[l.type] ?? 'Leave'}</Text>
                <Chip label={label} tone={tone} />
            </View>
            <Text style={[T.titleLarge, T.number]}>{leaveDates(l.from, l.to)}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
                <Icon name="calendar" size={16} color={M.onSurfaceVariant} />
                <Text style={[T.bodyMedium, T.number]}>{days === 1 ? '1 day' : `${days} days`}</Text>
            </View>
            {(!!l.reason || !!hint || !!l.note) && (
                <View style={{ rowGap: 6, paddingTop: 12, marginTop: 4, borderTopWidth: 1, borderTopColor: M.surfaceHigh }}>
                    {!!l.reason && <Text style={T.bodyMedium}>{l.reason}</Text>}
                    {!!l.note && <Text style={[T.bodyMedium, { color: M.onSurface }]}>Reason: {l.note}</Text>}
                    {!!hint && <Text style={[T.bodyMedium, { fontSize: 12, lineHeight: 16 }]}>{hint}</Text>}
                </View>
            )}
        </Card>
    );
}

export default function Leave() {
    const [leaves, setLeaves] = useState(null);
    const [off, setOff] = useState(() => offSet());
    const [error, setError] = useState(null);
    const [refreshing, setRefreshing] = useState(false);
    const [filter, setFilter] = useBackState(null); // Back puts the last filter back
    const [more, setMore] = useState(false); // false: only the 3 newest of the tab; View all shows the rest
    const load = useCallback(async () => {
        try {
            const r = await getLeaves();
            setLeaves(r.leaves ?? []);
            setOff(offSet(r.weeklyOff));
            setError(null);
        } catch (e) {
            setError(e.message);
        }
    }, []);
    useLiveRefresh(load);
    const onRefresh = useCallback(() => { setRefreshing(true); load().finally(() => setRefreshing(false)); }, [load]);

    const all = leaves ?? [];
    const shown = filter ? all.filter((l) => l.status === filter) : all;

    return (
        <View style={{ flex: 1, backgroundColor: M.surface }}>
            <ScreenHeader title="Leave" back subtitle="Manage your time off." />
            <ScrollView contentContainerStyle={{ paddingBottom: 140, paddingHorizontal: 16, paddingTop: 8, rowGap: 16 }} showsVerticalScrollIndicator={false}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={M.primary} colors={[M.primary]} />}>

                {/* Apply */}
                <Card tone="primary" pad={16} gap={16}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 14 }}>
                        <View style={{ width: 48, height: 48, borderRadius: RADIUS.inner, backgroundColor: M.surfaceLowest, alignItems: 'center', justifyContent: 'center' }}>
                            <Icon name="calendar-plus" size={26} color={M.primary} />
                        </View>
                        <View style={{ flex: 1, rowGap: 2 }}>
                            <Text style={[T.titleLarge, { color: M.onPrimaryContainer }]}>Need time off?</Text>
                            <Text style={[T.bodyMedium, { color: M.onPrimaryContainer }]}>Submit a leave request for approval.</Text>
                        </View>
                    </View>
                    <Button title="Apply for leave" iconRight="arrow-right" onPress={() => router.navigate('/leaverequest')} />
                </Card>

                <View style={{ rowGap: 8 }}>
                    <SectionTitle right={leaves ? <Text style={[T.bodyMedium, T.number]}>{all.length === 1 ? '1 request' : `${all.length} requests`}</Text> : null}>
                        My leave requests
                    </SectionTitle>
                    {/* Filter tabs */}
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 4 }} accessibilityRole="tablist">
                        {TABS.map(([k, t]) => {
                            const on = filter === k;
                            return (
                                <Pressable key={t} onPress={() => { setFilter(k); setMore(false); }} accessibilityRole="tab" accessibilityState={{ selected: on }} hitSlop={4}
                                    style={{ minHeight: 40, paddingHorizontal: 16, borderRadius: RADIUS.button, justifyContent: 'center', backgroundColor: on ? M.surfaceHighest : 'transparent' }}>
                                    <Text style={[T.labelLarge, { color: on ? M.onSurface : M.onSurfaceVariant }]}>{t}</Text>
                                </Pressable>
                            );
                        })}
                    </ScrollView>
                </View>

                {leaves === null && !error && <ActivityIndicator size="large" color={M.primary} />}
                {leaves === null && !!error && (
                    <EmptyState icon="offline" tone="error" title="Couldn't load your requests" text={error}
                        action={<Button small kind="soft" icon="refresh" title="Try again" onPress={load} style={{ marginTop: 8 }} />} />
                )}
                {leaves?.length === 0 && <EmptyState icon="leave" tone="tertiary" title="No leave requests yet" text="Requests you send show here with their approval." />}
                {!!all.length && shown.length === 0 && <EmptyState icon="leave" tone="neutral" title={`No ${STATUS[filter][0].toLowerCase()} requests`} />}
                {(more ? shown : shown.slice(0, 3)).map((l) => <LeaveRequestCard key={l.id} l={l} off={off} />)}
                {shown.length > 3 && (
                    <Button kind="text" small iconRight={more ? 'chevron-up' : 'chevron-down'} style={{ alignSelf: 'center' }}
                        title={more ? 'Show less' : `View all (${shown.length})`} onPress={() => setMore(!more)} />
                )}
            </ScrollView>
        </View>
    );
}
