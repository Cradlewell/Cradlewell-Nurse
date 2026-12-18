import dayjs from 'dayjs';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { SectionList, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { useAuth } from '../../context/authcontext';
import { BackHeader, Button, Card, EmptyState, IconTile, M, T } from '../../components/ui';
import { AxiosServices } from '../../services/api';
import { readInbox } from '../../services/cradlewell';

// Memoized Item Component for performance
const NotificationItem = React.memo(function NotificationItem({ item, handleRoute, now }) {
    return (
    <Card pad={16} onPress={() => handleRoute(item?.type, item?.id)} accessibilityLabel={item?.title}
        style={{ flexDirection: 'row', alignItems: 'flex-start', columnGap: 16 }}>
        <IconTile name={item?.type === 'nurseAssignment' ? 'calendar' : String(item?.type ?? '').startsWith('attendance') ? 'attendance' : item?.type === 'profile-edit' ? 'id-card' : item?.type === 'documents' ? 'files' : item?.type === 'leave' ? 'leave' : 'user'} tone={item?.read ? 'neutral' : 'primary'} />
        <View style={{ flex: 1, rowGap: 4 }}>
            {/* Title on the left; the time (and a blue dot while unread) on the right. */}
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', columnGap: 8 }}>
                <Text style={[T.titleSmall, { flex: 1 }]}>{item?.title}</Text>
                <Text style={[T.labelMedium, T.number, { color: M.onSurfaceVariant, marginTop: 2 }]}>
                    {now.diff(dayjs(item?.createdAt), 'minute') < 5
                        ? 'Just now'
                        : dayjs(item?.createdAt).format('h:mm A')}
                </Text>
                {!item?.read && <View accessible accessibilityLabel="Unread" style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: M.primary, marginTop: 7 }} />}
            </View>
            <Text style={T.bodyMedium}>{item?.body}</Text>
        </View>
    </Card>
    );
});

const Notifications = () => {
    const { notifcationData, getNotifications } = useAuth();

    useFocusEffect(useCallback(() => {
        getNotifications();
    }, [getNotifications]));

    // Wrap handler in useCallback to prevent re-creating it for each item
    const handleRoute = useCallback(async (type, id) => {
        // From the Cradlewell nurse server: mark it read there, then open its screen (profile changes: My Profile Details;
        // document changes: My Documents; leave: Leave; attendance: Attendance).
        if (String(id).startsWith('cw-')) {
            try { await readInbox(String(id).slice(3)); } catch { /* still opens */ }
            await getNotifications();
            router.navigate({ 'profile-edit': '/myprofile', documents: '/mydocuments', leave: '/leave' }[type] ?? '/attendance');
            return;
        }
        try {
            const res = await AxiosServices.request(`/nurse/notifications/${id}`, 'PUT');
            if (res?.status === 200) {
                await getNotifications();
                if (type === "nurseAssignment") router.navigate('/slots');
                else if (type === "pause") router.navigate('(tabs)');
                else router.navigate('/attendance');
            }
        } catch (err) {
            Toast.show({ type: 'error', text2: err?.response?.data?.message || 'Something went wrong' });
        }
    }, [getNotifications]);

    // Calculate current time once per render
    const now = dayjs();

    // Only unread ones (a read one leaves the list), grouped by day, newest first: Today, Yesterday, then the date.
    const sections = useMemo(() => {
        const today = dayjs();
        const groups = [];
        for (const n of (notifcationData ?? []).filter((x) => !x?.read)) {
            const d = dayjs(n?.createdAt);
            const title = d.isSame(today, 'day') ? 'Today' : d.isSame(today.subtract(1, 'day'), 'day') ? 'Yesterday' : d.format('D MMMM');
            const last = groups[groups.length - 1];
            if (last?.title === title) last.data.push(n); else groups.push({ title, data: [n] });
        }
        return groups;
    }, [notifcationData]);

    // Mark all as read: neither server has a "read all" call, so each unread one is marked with its own call.
    const unread = (notifcationData ?? []).filter((n) => !n?.read);
    const [marking, setMarking] = useState(false);
    const markAll = useCallback(async () => {
        setMarking(true);
        await Promise.allSettled(unread.map((n) => String(n.id).startsWith('cw-')
            ? readInbox(String(n.id).slice(3))
            : AxiosServices.request(`/nurse/notifications/${n.id}`, 'PUT')));
        await getNotifications();
        setMarking(false);
    }, [unread, getNotifications]);

    // Memoize the renderItem function
    const renderItem = useCallback(({ item }) => (
        <NotificationItem
            item={item}
            handleRoute={handleRoute}
            now={now}
        />
    ), [handleRoute, now]);

    // Create a memoized empty state component
    const ListEmptyComponent = useCallback(() => (
        <EmptyState icon="bell" title="No new notifications"
            text="You have read them all. We'll let you know when something new arrives." />
    ), []);

    return (
        <View style={{ flex: 1, backgroundColor: M.surface }}>
            <BackHeader title="Notifications" onBack={() => router.back()}
                right={unread.length > 0 && <Button kind="text" small title="Mark all as read" onPress={markAll} loading={marking} disabled={marking} />} />
            <SectionList
                sections={sections}
                renderItem={renderItem}
                renderSectionHeader={({ section }) => <Text style={[T.titleSmall, { marginTop: 8 }]} accessibilityRole="header">{section.title}</Text>}
                stickySectionHeadersEnabled={false}
                keyExtractor={(item) => item.id.toString()}
                ListEmptyComponent={ListEmptyComponent}
                contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 50, rowGap: 12 }}
                showsVerticalScrollIndicator={false}
            />
        </View>
    );
};

export default Notifications;
