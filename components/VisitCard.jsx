// One Cradlewell visit: day, time, family, address, and Check in / Check out with the PIN the family gives the nurse.
// The shift starts (or ends) only when the server accepts the PIN.
import { Icon } from './Icon';
import dayjs from 'dayjs';
import { useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { checkPin } from '../services/cradlewell';
import OtpModal from './modals/otp';
import { Button, Card, Chip, InfoLine, M, RADIUS, T } from './ui';

export const fmtTime = (t) => (t ? dayjs(`2000-01-01T${t}`).format('h:mm A') : '');
function dayLabel(date, today) {
    if (date === today) return 'Today';
    const d = dayjs(date).diff(dayjs(today), 'day');
    if (d === 1) return 'Tomorrow';
    if (d === -1) return 'Yesterday';
    return dayjs(date).format('ddd, D MMM');
}

// Check in / Check out with the family's PIN: open() shows the PIN box; render modal once in the card.
export function usePinCheck(v, onChanged) {
    const [pinOpen, setPinOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState(null);
    const [round, setRound] = useState(0); // a fresh, empty PIN box each time it opens
    const checkIn = v.step === 'check-in';
    const sending = useRef(false); // a second tap while the PIN is being checked is ignored

    const submit = async (pin) => {
        if (sending.current) return;
        if (!/^\d{4}$/.test(pin ?? '')) { setError('Enter the 4-digit PIN.'); return; }
        sending.current = true;
        setLoading(true);
        try {
            const r = await checkPin({ bookingId: v.bookingId, date: v.date, step: v.step, pin });
            if (!r.ok) { setError(r.error || 'That PIN is not right.'); return; }
            setPinOpen(false);
            setError(null);
            Toast.show({ type: 'success', text1: checkIn ? 'Checked in. Your shift has started.' : 'Checked out. Your shift has ended.' });
            onChanged?.();
        } catch (e) {
            setError(e.message);
        } finally {
            sending.current = false;
            setLoading(false);
        }
    };

    const modal = (
        <OtpModal
            key={round}
            visible={pinOpen}
            setModalVisible={setPinOpen}
            onSubmit={submit}
            loading={loading}
            error={error}
            setError={setError}
            title={checkIn ? 'Enter the check-in PIN the family gives you.' : 'Enter the check-out PIN the family gives you.'}
        />
    );
    return { open: () => { setError(null); setRound((n) => n + 1); setPinOpen(true); }, modal, checkIn };
}

// Why check-in is locked: an earlier visit is still missing a PIN.
// The check-in and check-out times of a visit side by side ('—' when not yet).
export function CheckTimes({ v }) {
    return (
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
    );
}

export function BlockedNote({ by }) {
    return (
        <View style={{ flexDirection: 'row', columnGap: 10, padding: 12, backgroundColor: M.errorContainer, borderRadius: RADIUS.inner }}>
            <Icon name="lock" size={20} color={M.onErrorContainer} />
            <Text style={[T.bodyMedium, { flex: 1, color: M.onErrorContainer }]}>
                Check-in is locked. First enter the {by.pin} PIN for your visit with {by.family} on {dayjs(by.date).format('D MMM')}.
            </Text>
        </View>
    );
}

export default function VisitCard({ visit: v, today, onChanged }) {
    const { open, modal, checkIn } = usePinCheck(v, onChanged);
    const status = v.step === 'done' ? `Done · in ${fmtTime(v.checkedInAt)}, out ${fmtTime(v.checkedOutAt)}`
        : v.step === 'check-out' ? `Checked in at ${fmtTime(v.checkedInAt)}` : null;

    return (
        <Card gap={10} style={{ width: '100%' }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', columnGap: 8 }}>
                <Text style={[T.labelLarge, T.number, { color: M.primary, flexShrink: 1 }]}>
                    {dayLabel(v.date, today)} · {fmtTime(v.start)} – {fmtTime(v.end)}
                </Text>
                {v.coverFor && <Chip label={`Backup for ${(v.coverForName ?? 'a colleague').split(' ')[0]}`} tone="violet" />}
            </View>
            <Text style={T.titleMedium}>{v.family}</Text>
            {!!v.address && <InfoLine icon="map-pin" color={M.onSurfaceVariant}>{v.address}</InfoLine>}
            <InfoLine icon="baby" color={M.onSurfaceVariant}>{v.care}</InfoLine>
            {!!v.familyPhone && (
                <Button kind="text" small icon="phone" title="Call the family" onPress={() => Linking.openURL(`tel:${v.familyPhone}`)} style={{ alignSelf: 'flex-start', marginHorizontal: -12 }} />
            )}
            {status && <Chip label={status} tone="green" icon="check-circle" />}

            {v.blockedBy ? <BlockedNote by={v.blockedBy} /> : v.step !== 'done' && (v.open ? (
                <Button title={checkIn ? 'Check in' : 'Check out'} icon={checkIn ? 'log-in' : 'log-out'} onPress={open} style={{ marginTop: 4 }} />
            ) : (
                <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
                    <Icon name="hourglass" size={16} color={M.onSurfaceVariant} />
                    <Text style={T.bodyMedium}>{checkIn ? 'Check-in' : 'Check-out'} opens at {fmtTime(v.opensAt)}.</Text>
                </View>
            ))}

            {modal}
        </Card>
    );
}
