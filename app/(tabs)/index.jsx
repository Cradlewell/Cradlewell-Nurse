import dayjs from 'dayjs';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AttendanceCard from '../../components/AttendanceCard';
import CalendarArt from '../../components/CalendarArt';
import ChatButton from '../../components/ChatButton';
import { useCradlewellVisits } from '../../components/CradlewellVisits';
import { Icon } from '../../components/Icon';
import Notification from '../../components/Notification';
import TodayVisit from '../../components/TodayVisit';
import { backupLabel, Button, Card, EmptyState, M, RADIUS, SectionTitle, T } from '../../components/ui';
import { fmtTime } from '../../components/VisitCard';
import { useAuth } from '../../context/authcontext';
import { AxiosServices } from '../../services/api';
import { allowLocation, onTrackingStatus, trackingStatus } from '../../services/livelocation';

const ACTIONS = [
  ['calendar-plus', 'Apply for leave', '/leaverequest'],
  ['receipt', 'Travel allowance', '/travel'],
];

// Home: her name, Messages, today's attendance, live location sharing, today's visit with Check in / Check out, the next visit and quick actions.
// Visits come from the Cradlewell server; the photo from this app's server.
export default function Home() {
  const insets = useSafeAreaInsets();
  const [photo, setPhoto] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const { data, error, load } = useCradlewellVisits();
  const { token } = useAuth();
  const [tracking, setTracking] = useState(trackingStatus);
  useEffect(() => onTrackingStatus(setTracking), []);

  useFocusEffect(useCallback(() => {
    AxiosServices.request('/nurse/get-nurse', 'GET').then((r) => setPhoto(r?.data?.profile?.image ?? null)).catch(() => { });
  }, []));

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    load().finally(() => setRefreshing(false)); // load() never throws: a failure shows as error
  }, [load]);

  const now = data?.now ?? { date: dayjs().format('YYYY-MM-DD'), time: dayjs().format('HH:mm') };
  const visits = data?.visits ?? [];
  const today = visits.filter((v) => v.date <= now.date); // today's, and a night shift from yesterday still going
  const next = visits.find((v) => v.date > now.date);
  const name = (data?.nurse?.name ?? '').trim();
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

  return (
    <View style={{ flex: 1, backgroundColor: M.surface }}>
      {/* Top app bar: photo, her name, notifications */}
      <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12, paddingLeft: 20, paddingRight: 8, paddingTop: insets.top + 8, paddingBottom: 8 }}>
        {photo ? (
          <Image contentFit="cover" style={{ height: 44, width: 44, borderRadius: 22 }} source={{ uri: `${process.env.EXPO_PUBLIC_URL}${photo}`, headers: token ? { Authorization: `Bearer ${token}` } : undefined }} accessibilityLabel="Your photo" />
        ) : (
          <View style={{ height: 44, width: 44, borderRadius: 22, backgroundColor: M.primaryContainer, alignItems: 'center', justifyContent: 'center' }}>
            {initials ? <Text style={[T.titleMedium, { color: M.onPrimaryContainer }]}>{initials}</Text> : <Icon name="user" size={22} color={M.onPrimaryContainer} />}
          </View>
        )}
        {/* Home opens only for a nurse the care team approved, so she is shown as verified. */}
        <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', columnGap: 6 }}>
          <Text style={[T.titleLarge, { flexShrink: 1 }]} numberOfLines={1} accessibilityRole="header" accessibilityLabel={`${name}, verified nurse`}>{name}</Text>
          {!!name && <Icon name="verified" size={20} color={M.primary} filled />}
        </View>
        <ChatButton unread={data?.chatUnread ?? 0} />
        <Notification />
      </View>

      <ScrollView
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: 140, rowGap: 24 }}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={M.primary} colors={[M.primary]} />}
      >
        {/* Today's attendance: shown only while it is still to mark (7-9 AM). After 9 AM a missed mark comes as a notification, not a card. */}
        <AttendanceCard hidePresent />

        {/* Location refused: the family can't follow her on the way. Asks again, or opens the phone's settings. */}
        {tracking === 'denied' && (
          <Card tone="warning" gap={12}>
            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
              <Icon name="map-pin" size={24} color={M.onWarningContainer} />
              <Text style={[T.bodyLarge, { flex: 1, color: M.onWarningContainer }]}>{"Location is off. Families can't see you on the way."}</Text>
            </View>
            <Button kind="outline" icon="navigate" title="Allow location" onPress={allowLocation} />
          </Card>
        )}

        {/* Today's schedule */}
        <View style={{ rowGap: 12 }}>
          <SectionTitle right={data ? <Text style={[T.bodyMedium, T.number]}>{today.length === 1 ? '1 visit' : `${today.length} visits`}</Text> : null}>
            {"Today's schedule"}
          </SectionTitle>
          {data && !!error && (
            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }} accessibilityLiveRegion="polite">
              <Icon name="offline" size={18} color={M.error} />
              <Text style={[T.bodyMedium, { flex: 1 }]}>{"Can't update right now. These are your visits from earlier."}</Text>
            </View>
          )}
          {!data && !error && <ActivityIndicator style={{ marginVertical: 24 }} size="large" color={M.primary} />}
          {!data && !!error && (
            <EmptyState icon="offline" tone="error" title="Couldn't load your visits" text={error}
              action={<Button small kind="soft" icon="refresh" title="Try again" onPress={load} style={{ marginTop: 8 }} />} />
          )}
          {data && today.length === 0 && (
            <Card pad={20} gap={6} style={{ alignItems: 'center', borderWidth: 1, borderColor: M.outlineVariant, elevation: 0, shadowOpacity: 0 }}>
              <CalendarArt size={136} />
              <Text style={[T.titleLarge, { textAlign: 'center', marginTop: 4 }]}>No visits today</Text>
              <Text style={[T.bodyMedium, { textAlign: 'center' }]}>New bookings will appear here automatically.</Text>
              <Button kind="outline" title="View schedules" onPress={() => router.navigate('/slots')} style={{ alignSelf: 'stretch', marginTop: 14 }} />
            </Card>
          )}
          {today.map((v) => <TodayVisit key={`${v.bookingId}|${v.date}`} visit={v} now={now} nurseName={name} onChanged={load} />)}
        </View>

        {/* Next visit */}
        {next && (
          <View style={{ rowGap: 12 }}>
            <SectionTitle right={<Button kind="text" small title="View schedule" onPress={() => router.navigate('/slots')} />}>Next visit</SectionTitle>
            <Card onPress={() => router.navigate({ pathname: '/slots', params: { date: next.date } })} accessibilityLabel={`Next visit, ${next.family}`}
              style={{ flexDirection: 'row', alignItems: 'center', columnGap: 16 }}>
              <View style={{ height: 56, width: 56, borderRadius: RADIUS.inner, backgroundColor: M.primaryContainer, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={[T.titleLarge, T.number, { color: M.onPrimaryContainer, lineHeight: 26 }]}>{next.date.slice(8)}</Text>
                <Text style={[T.labelMedium, { color: M.onPrimaryContainer }]}>{dayjs(next.date).format('MMM')}</Text>
              </View>
              <View style={{ flex: 1, rowGap: 2 }}>
                <Text style={T.titleMedium} numberOfLines={1}>{next.family}</Text>
                <Text style={[T.bodyMedium, T.number]}>{backupLabel(next)}{fmtTime(next.start)} – {fmtTime(next.end)}</Text>
              </View>
              <Icon name="chevron-right" size={20} color={M.onSurfaceVariant} />
            </Card>
          </View>
        )}

        {/* Quick access */}
        <View style={{ rowGap: 12 }}>
          <SectionTitle>Quick access</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
            {ACTIONS.map(([icon, title, to]) => (
              <Card key={title} onPress={() => router.navigate(to)} accessibilityLabel={title} pad={14} gap={14}
                style={{ flexGrow: 1, flexBasis: '40%', borderWidth: 1, borderColor: M.outlineVariant, elevation: 0, shadowOpacity: 0 }}>
                <Icon name={icon} size={28} color={M.primary} />
                <View style={{ rowGap: 4 }}>
                  <Text style={T.titleMedium}>{title}</Text>
                </View>
              </Card>
            ))}
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
