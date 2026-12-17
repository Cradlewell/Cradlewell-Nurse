import dayjs from 'dayjs';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback } from 'react';
import { FlatList, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { useAuth } from '../../context/authcontext';
import { BackHeader, Card, Chip, EmptyState, IconTile, M, T } from '../../components/ui';
import { AxiosServices } from '../../services/api';
import { readInbox } from '../../services/cradlewell';

// Memoized Item Component for performance
const NotificationItem = React.memo(function NotificationItem({ item, handleRoute, now }) {
    return (
    <Card pad={16} onPress={() => handleRoute(item?.type, item?.id)} accessibilityLabel={item?.title}
        style={{ flexDirection: 'row', alignItems: 'flex-start', columnGap: 16 }}>
        <IconTile name={item?.type === 'nurseAssignment' ? 'calendar' : String(item?.type ?? '').startsWith('attendance') ? 'attendance' : 'user'} tone={item?.read ? 'neutral' : 'primary'} />
        <View style={{ flex: 1, rowGap: 4 }}>
            <Text style={T.titleSmall}>{item?.title}</Text>
            <Text style={T.bodyMedium}>{item?.body}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8, marginTop: 4 }}>
                <Text style={[T.labelMedium, T.number, { color: M.onSurfaceVariant }]}>
                    {now.diff(dayjs(item?.createdAt), 'minute') < 5
                        ? 'Just now'
                        : dayjs(item?.createdAt).format('h:mm a')}
                </Text>
                {!item?.read && <Chip label="New" tone="violet" />}
            </View>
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
        // From the Cradlewell nurse server (attendance): mark it read there, then open Attendance.
        if (String(id).startsWith('cw-')) {
            try { await readInbox(String(id).slice(3)); } catch { /* still opens */ }
            await getNotifications();
            router.navigate('/attendance');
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
        <EmptyState icon="bell" title="No notifications"
            text="You don't have any notifications at the moment. We'll let you know when something new arrives." />
    ), []);

    return (
        <View style={{ flex: 1, backgroundColor: M.surface }}>
            <BackHeader title="Notifications" onBack={() => router.back()} />
            <FlatList
                data={notifcationData}
                renderItem={renderItem}
                keyExtractor={(item) => item.id.toString()}
                ListEmptyComponent={ListEmptyComponent}
                contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 50, rowGap: 12 }}
                showsVerticalScrollIndicator={false}
            />
        </View>
    );
};

export default Notifications;
