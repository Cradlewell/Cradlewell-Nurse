// Today's attendance (Home and Attendance tab), a tonal hero card whose colour follows the state:
// open (primary, Mark attendance button, 7-9 AM), before (surface, not open yet), marked (success, with the time),
// closed (error, absent), leave (tertiary), off (neutral). From the nurse server; kept current while on screen.
// hideWhenDone: shown only while she still has to mark (Attendance tab).
// hidePresent (Home): gone when she is present, on approved leave or on her weekly off, and after 9 AM when she missed it
// (she gets a notification for that instead, from the nurse server); only the open window and "opens at" stay.
import dayjs from 'dayjs';
import { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { getAttendance, markAttendance } from '../services/cradlewell';
import { Icon } from './Icon';
import { Button, Card, T, toneColors, useLiveRefresh } from './ui';
import { fmtTime } from './VisitCard';

// tone, status label, icon, title, line under the title
const LOOK = {
    open: ['primary', 'Open now', 'fingerprint', 'Mark your attendance', 'Available from {opens} to {closes}. Not marked by {closes} counts as absent.'],
    before: ['neutral', 'Not open yet', 'hourglass', 'Opens at {opens}', 'You can mark it from {opens} to {closes}.'],
    marked: ['success', 'Present', 'check-circle', 'Attendance marked', 'Recorded at {at}. Have a good day.'],
    closed: ['error', 'Absent', 'x-circle', 'Attendance missed', 'Not marked by {closes}. Contact Cradlewell admin if this is wrong.'],
    leave: ['tertiary', 'On leave', 'leave', 'On approved leave', 'No attendance needed today.'],
    off: ['neutral', 'Weekly off', 'sun', 'Weekly off today', 'No attendance needed today.'],
};

export default function AttendanceCard({ hideWhenDone = false, hidePresent = false, onChanged }) {
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            setData(await getAttendance(dayjs().format('YYYY-MM')));
            setError(null);
        } catch (e) {
            setError(e.message);
        }
    }, []);
    useLiveRefresh(load);

    const mark = async () => {
        setBusy(true);
        try {
            const r = await markAttendance();
            Toast.show({ type: 'success', text1: `Attendance marked at ${fmtTime(r.markedAt)}` });
        } catch (e) {
            Toast.show({ type: 'error', text1: e.message });
        } finally {
            await load();
            onChanged?.();
            setBusy(false);
        }
    };

    const t = data?.today;
    if (hideWhenDone && (!t || (t.state !== 'open' && t.state !== 'before'))) return null;
    const w = data?.window ?? { opens: '07:00', closes: '09:00' };
    if (hidePresent && ['marked', 'leave', 'off', 'closed'].includes(t?.state)) return null;
    const fill = (s) => s?.replace(/\{opens\}/g, fmtTime(w.opens)).replace(/\{closes\}/g, fmtTime(w.closes)).replace('{at}', t?.markedAt ? fmtTime(t.markedAt) : '');
    const [tone, label, icon, title, line] = LOOK[t?.state] ?? ['neutral', null, 'attendance', error ? 'Attendance' : 'Loading…', error ? "Couldn't load today's attendance. Trying again in a few seconds." : null];
    const [, fg] = toneColors(tone);
    const showWindow = t?.state === 'before';

    return (
        <Card tone={tone} pad={20} gap={16}>
            {/* Top: big status icon, today's date, status label */}
            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
                <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.55)', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name={icon} size={26} color={fg} filled />
                </View>
                <Text style={[T.titleSmall, { flex: 1, color: fg }]}>{dayjs(t?.date).format('dddd, D MMMM')}</Text>
                {!!label && (
                    <View style={{ backgroundColor: 'rgba(255,255,255,0.65)', borderRadius: 8, paddingHorizontal: 10, minHeight: 28, justifyContent: 'center' }}>
                        <Text style={[T.labelMedium, { color: fg }]}>{label}</Text>
                    </View>
                )}
            </View>

            {/* What to do / what happened */}
            <View style={{ rowGap: 4 }}>
                <Text style={[T.headlineSmall, { color: fg }]}>{fill(title)}</Text>
                {!!line && <Text style={[T.bodyMedium, { color: fg, opacity: 0.85 }]}>{fill(line)}</Text>}
            </View>

            {showWindow && (
                <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
                    <Icon name="clock" size={18} color={fg} />
                    <Text style={[T.labelLarge, T.number, { color: fg }]}>{`${fmtTime(w.opens)} – ${fmtTime(w.closes)} IST`}</Text>
                </View>
            )}

            {t?.state === 'open' && <Button title="Mark attendance" icon="fingerprint" iconRight="arrow-right" onPress={mark} loading={busy} />}
        </Card>
    );
}
