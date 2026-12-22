// Home: today's visit card (status, shift, family, date, time, area) with Check in / Check out (the family's PIN).
// Before the PIN can be entered, the button says when it opens.
// Client location opens Google Maps with directions to the family's home: the exact spot when the family saved it in
// the Cradlewell app, otherwise the address. Shown from 3 hours before the shift starts until she checks in.
// Once she has reached the home (live tracking, within 100 m) and until she checks in, Call and Chat show for that family.
import dayjs from 'dayjs';
import { router } from 'expo-router';
import { Linking, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { Icon } from './Icon';
import { backupLabel, Button, Card, Chip, InfoLine, M, T } from './ui';
import { BlockedNote, CheckTimes, fmtTime, usePinCheck } from './VisitCard';

const MAP_BEFORE_MIN = 180; // the map button shows 3 hours before the shift starts

// Google Maps directions to the family's home (the app when installed, else the website): by two-wheeler, navigation started.
const mapsUrl = (v) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(v.lat != null && v.lng != null ? `${v.lat},${v.lng}` : v.address)}&travelmode=two-wheeler&dir_action=navigate`;
const openMaps = (v) => Linking.openURL(mapsUrl(v)).catch(() => Toast.show({ type: 'error', text1: 'Could not open Google Maps' }));

// [label, chip tone, chip icon] for the status at the top of the card.
function status(v) {
    if (v.step === 'done') return ['Completed', 'green', 'check-circle'];
    if (v.pending === 'check-in') return ['Check-in pending', 'red', 'warning-circle'];
    if (v.pending === 'check-out') return ['Check-out pending', 'red', 'warning-circle'];
    if (v.step === 'check-out') return ['On shift', 'green', 'heartbeat'];
    if (v.blockedBy) return ['Locked', 'red', 'lock'];
    return ['Scheduled', 'violet', 'clock'];
}

export default function TodayVisit({ visit: v, now, onChanged }) {
    const { open, modal, checkIn } = usePinCheck(v, onChanged);
    const [label, tone, chipIcon] = status(v);
    const night = v.end <= v.start;
    // Client location: from MAP_BEFORE_MIN before the shift starts until she checks in (now: server time, refreshed every 15 s).
    const mapOpen = !v.checkedInAt && dayjs(`${now.date}T${now.time}`).isAfter(dayjs(`${v.date}T${v.start}`).subtract(MAP_BEFORE_MIN, 'minute'));
    const reached = !!v.arrivedAt && !v.checkedInAt; // at the family's door, PIN not entered yet
    const press = () => (v.open ? open() : Toast.show({ type: 'info', text1: `${checkIn ? 'Check-in' : 'Check-out'} opens at ${fmtTime(v.opensAt)}` }));

    return (
        <Card pad={20} gap={16}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Chip label={label} tone={tone} icon={chipIcon} />
                <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 6 }}>
                    <Icon name={night ? 'night' : 'day'} size={16} color={M.onSurfaceVariant} />
                    <Text style={T.bodyMedium}>{backupLabel(v)}{night ? 'Night shift' : 'Day shift'}</Text>
                </View>
            </View>

            <Text style={T.headlineSmall}>{v.family}</Text>

            <View style={{ rowGap: 10 }}>
                {/* The visit's date (a night shift still going from yesterday shows yesterday's) */}
                <InfoLine icon="calendar" strong>{dayjs(v.date).format('dddd, D MMMM')}</InfoLine>
                <InfoLine icon="clock" strong>{fmtTime(v.start)} – {fmtTime(v.end)}</InfoLine>
                {!!v.address && <InfoLine icon="map-pin">{v.address}</InfoLine>}
            </View>

            {!!v.checkedInAt && (
                <CheckTimes v={v} />
            )}

            <View style={{ rowGap: 8 }}>
                {v.blockedBy && <BlockedNote by={v.blockedBy} />}
                {v.step !== 'done' && !v.blockedBy && <Button title={checkIn ? 'Check in' : 'Check out'} icon={checkIn ? 'log-in' : 'log-out'} onPress={press} />}
                {reached && (!!v.familyPhone || !!v.customerId) && (
                    <View style={{ flexDirection: 'row', columnGap: 8 }}>
                        {!!v.familyPhone && <Button kind="outline" icon="phone" title="Call" accessibilityLabel={`Call ${v.family}`}
                            onPress={() => Linking.openURL(`tel:${v.familyPhone}`).catch(() => {})} style={{ flex: 1 }} />}
                        {!!v.customerId && <Button kind="outline" icon="chat" title="Chat" accessibilityLabel={`Chat with ${v.family}`}
                            onPress={() => router.push({ pathname: '/chat', params: { customer: String(v.customerId), family: v.family } })} style={{ flex: 1 }} />}
                    </View>
                )}
                {mapOpen && !reached && !!(v.lat != null || v.address) && (
                    <Button kind="outline" icon="navigate" title="Client location" accessibilityLabel={`Directions to ${v.family}'s home in Google Maps`}
                        onPress={() => openMaps(v)} />
                )}
            </View>
            {modal}
        </Card>
    );
}
