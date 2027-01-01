// The app's look: Material Design 3 on the Cradlewell blue, shared by every screen. Colours, type, shapes, and the parts built
// from them: Card, Button, IconButton, Chip, IconTile, ListRow, InfoLine, EmptyState, SectionTitle, ScreenHeader, useDialog.
import { useFocusEffect, useSegments } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Dimensions, Modal, Platform, Pressable, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { goBack, undoStep } from './BackButton';
import { getMonth, getVisits } from '../services/cradlewell';
import { Icon } from './Icon';
import Notification from './Notification';

// Material 3 colour roles on the Cradlewell blue #378ADD, light only (no dark fills anywhere). Text on every role meets 4.5:1.
// Status colours are kept apart: present green, absent red, leave orange, pending amber, off grey.
export const M = {
    primary: '#378ADD', onPrimary: '#FFFFFF', primaryContainer: '#E3EFFB', onPrimaryContainer: '#0E3A66',
    secondary: '#56677A', secondaryContainer: '#E6EDF5', onSecondaryContainer: '#22364B',
    tertiary: '#FFCC5C', tertiaryContainer: '#FFF5DB', onTertiaryContainer: '#6B4A00', // leave
    error: '#C62828', errorContainer: '#FDE4E4', onErrorContainer: '#8C1414',
    success: '#1B7F45', successContainer: '#DAF4E3', onSuccessContainer: '#0B5A2D',
    warning: '#9A6500', warningContainer: '#FFEFC8', onWarningContainer: '#5A3B00',
    surface: '#F8FAFD', surfaceDim: '#DFE5EC', surfaceLowest: '#FFFFFF', surfaceLow: '#F3F6FA', surfaceContainer: '#EDF2F8',
    surfaceHigh: '#E7EDF4', surfaceHighest: '#E0E7EF',
    onSurface: '#1A2230', onSurfaceVariant: '#526070', outline: '#8593A3', outlineVariant: '#D8E0EA',
    inverseSurface: '#FFFFFF', inverseOnSurface: '#1A2230',
    // Status colours (dots, the dashboard bar) and the soft calendar-day fills that match the count cards.
    present: '#90EE90', absent: '#FF4D4D', leave: '#FFCC5C', assigned: '#73C2FB',
    assignedContainer: '#E1F1FE', onAssignedContainer: '#0E3A66',
};

// The names every screen already uses, pointing at the Material roles (so every screen follows the theme).
export const C = {
    primary: M.primary, blue: M.primary, violet: M.primary, button: M.primary, buttonText: M.onPrimary, selBorder: M.primary,
    indigo: M.onSurface, text: M.onSurface, muted: M.onSurfaceVariant, border: M.outlineVariant, page: M.surface,
    lavender: M.primaryContainer, banner: M.primaryContainer, periwinkle: M.primaryContainer,
    soft: M.surfaceLow, track: M.surfaceHigh,
    violetBg: M.secondaryContainer, purpleBg: M.secondaryContainer,
    green: M.success, greenBg: M.successContainer, amber: M.warning, amberBg: M.warningContainer, red: M.error,
    leave: M.tertiary, leaveBg: M.tertiaryContainer,
    dotAssigned: M.assigned, dotDone: M.present, dotLeave: M.leave,
    details: M.secondaryContainer,
    logoGradient: [M.primary, '#5FA2E6'], heroGradient: [M.primaryContainer, M.surfaceLowest],
};
// --- screen size --------------------------------------------------------------------------------------------------------
// The app is a phone-width column: on a tablet, a phone on its side or a browser it is centred at APP_MAX wide.
export const APP_MAX = 560;
export function useAppWidth() {
    const { width } = useWindowDimensions();
    return Math.min(width, APP_MAX);
}
// Text size: follows the phone's shorter side (small phones a little smaller), capped so big screens never get huge text.
const { width: W0, height: H0 } = Dimensions.get('window');
const TYPE_SCALE = Math.min(1.08, Math.max(0.92, Math.min(W0, H0, APP_MAX) / 375));
const fs = (size) => Math.round(size * TYPE_SCALE * 10) / 10;

// Material type scale. <Text style={T.titleMedium}>
const face = { regular: 'jakarta', medium: 'jakartaMedium', bold: 'jakartaBold' };
export const T = {
    headlineMedium: { fontFamily: face.regular, fontSize: fs(27), lineHeight: fs(35), color: M.onSurface },
    headlineSmall: { fontFamily: face.regular, fontSize: fs(23), lineHeight: fs(30), color: M.onSurface },
    titleLarge: { fontFamily: face.regular, fontSize: fs(21), lineHeight: fs(28), color: M.onSurface },
    titleMedium: { fontFamily: face.medium, fontSize: fs(16), lineHeight: fs(23), color: M.onSurface, letterSpacing: 0.15 },
    titleSmall: { fontFamily: face.medium, fontSize: fs(14), lineHeight: fs(20), color: M.onSurface, letterSpacing: 0.1 },
    bodyLarge: { fontFamily: face.regular, fontSize: fs(16), lineHeight: fs(23), color: M.onSurface },
    bodyMedium: { fontFamily: face.regular, fontSize: fs(14), lineHeight: fs(20), color: M.onSurfaceVariant },
    labelLarge: { fontFamily: face.medium, fontSize: fs(14), lineHeight: fs(20), letterSpacing: 0.1 },
    labelMedium: { fontFamily: face.medium, fontSize: fs(12), lineHeight: fs(16), letterSpacing: 0.4 },
    number: { fontVariant: ['tabular-nums'] },
};

// --- shapes ------------------------------------------------------------------------------------------------------------
// Cards 16, inner tiles 12, status labels 8, buttons fully round (Material 3 stadium).
export const RADIUS = { card: 16, button: 999, inner: 12, chip: 8 };
const SHADOW = Platform.select({
    ios: { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 8, shadowOffset: { width: 0, height: 2 } },
    android: { elevation: 1 },
    default: {},
});
export const cardStyle = { backgroundColor: M.surfaceLowest, borderRadius: RADIUS.card, ...SHADOW };
const RIPPLE = { color: 'rgba(0,0,0,0.08)' };

// Tonal colours: [container, on-container].
const TONED = {
    primary: [M.primaryContainer, M.onPrimaryContainer], success: [M.successContainer, M.onSuccessContainer],
    warning: [M.warningContainer, M.onWarningContainer], error: [M.errorContainer, M.onErrorContainer],
    tertiary: [M.tertiaryContainer, M.onTertiaryContainer], secondary: [M.secondaryContainer, M.onSecondaryContainer],
    neutral: [M.surfaceHigh, M.onSurfaceVariant],
};
export const toneColors = (tone) => TONED[tone] ?? [M.surfaceLowest, M.onSurface];

// <Card> for every white box (Material elevated card). tone: a tonal hero card ('primary' | 'success' | 'warning' | 'error' | 'tertiary').
export function Card({ children, style, pad = 16, gap, onPress, tone, accessibilityLabel }) {
    const s = [cardStyle, tone && { backgroundColor: TONED[tone]?.[0], elevation: 0, shadowOpacity: 0 }, { padding: pad, overflow: 'hidden' }, gap != null && { rowGap: gap }, style];
    if (!onPress) return <View style={s}>{children}</View>;
    return <PressableCard s={s} onPress={onPress} accessibilityLabel={accessibilityLabel}>{children}</PressableCard>;
}
// Styles on a Pressable are always plain objects, never a ({ pressed }) => ... function: NativeWind drops function styles on
// the phone (the card or button then loses its background and border). The pressed look on iOS comes from state instead.
function PressableCard({ s, onPress, accessibilityLabel, children }) {
    const [pressed, setPressed] = useState(false);
    return (
        <Pressable onPress={onPress} onPressIn={() => setPressed(true)} onPressOut={() => setPressed(false)} accessibilityRole="button"
            accessibilityLabel={accessibilityLabel} android_ripple={RIPPLE} style={[...s, Platform.OS === 'ios' && pressed && { opacity: 0.8 }]}>
            {children}
        </Pressable>
    );
}

// <Button title="Check in" icon="log-in" onPress={...} />  Material 3 common buttons, fully round, 52 high (40 small).
// kind: primary (filled) | soft (tonal) | outline (outlined) | text | danger (outlined, error) | dangerFilled | light (white, on a coloured card)
const KIND = {
    primary: { bg: M.primary, fg: M.onPrimary, border: M.primary, ripple: 'rgba(255,255,255,0.24)' },
    soft: { bg: M.secondaryContainer, fg: M.onSecondaryContainer, border: M.secondaryContainer, ripple: 'rgba(0,0,0,0.08)' },
    outline: { bg: M.surfaceLowest, fg: M.primary, border: M.primary, ripple: 'rgba(55,138,221,0.12)' },
    text: { bg: 'transparent', fg: M.primary, border: 'transparent', ripple: 'rgba(55,138,221,0.12)' },
    danger: { bg: 'transparent', fg: M.error, border: M.error, ripple: 'rgba(198,40,40,0.12)' },
    dangerFilled: { bg: M.error, fg: '#FFFFFF', border: M.error, ripple: 'rgba(255,255,255,0.24)' },
    light: { bg: M.surfaceLowest, fg: M.primary, border: M.surfaceLowest, ripple: 'rgba(55,138,221,0.12)' },
};
const OUTER = ['flex', 'width', 'alignSelf', 'marginTop', 'marginBottom', 'marginHorizontal', 'marginVertical', 'margin', 'minWidth'];
export function Button({ title, onPress, kind = 'primary', icon, iconRight, loading = false, disabled = false, small = false, style, accessibilityLabel }) {
    const k = KIND[kind] ?? KIND.primary;
    const off = disabled || loading;
    const flat = Object.assign({}, ...[].concat(style ?? []));
    const outer = Object.fromEntries(Object.entries(flat).filter(([key]) => OUTER.includes(key)));
    const fg = disabled ? 'rgba(26,34,48,0.38)' : k.fg;
    const ghost = kind === 'text' || kind === 'outline' || kind === 'danger';
    const [pressed, setPressed] = useState(false);
    // Colour and border sit on the outer View; the Pressable only lays out its content (see PressableCard).
    return (
        <View style={[{
            borderRadius: RADIUS.button, overflow: 'hidden', borderWidth: 1,
            borderColor: disabled ? 'rgba(26,34,48,0.12)' : k.border,
            backgroundColor: disabled ? (ghost ? 'transparent' : 'rgba(26,34,48,0.12)') : k.bg,
            opacity: Platform.OS === 'ios' && pressed ? 0.85 : 1,
        }, outer]}>
            <Pressable onPress={onPress} onPressIn={() => setPressed(true)} onPressOut={() => setPressed(false)} disabled={off}
                accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? title}
                accessibilityState={{ disabled: off, busy: loading }} android_ripple={{ color: k.ripple }}
                style={{
                    minHeight: small ? 38 : 50, paddingHorizontal: kind === 'text' ? 12 : small ? 16 : 24,
                    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', columnGap: 8,
                }}>
                {loading ? <ActivityIndicator color={fg} /> : !!icon && <Icon name={icon} size={small ? 18 : 20} color={fg} />}
                <Text style={[T.labelLarge, { fontSize: fs(small ? 14 : 15), color: fg }]}>{title}</Text>
                {!!iconRight && !loading && <Icon name={iconRight} size={small ? 18 : 20} color={fg} />}
            </Pressable>
        </View>
    );
}

// The app's own message box, the same on phones and in a browser (never the browser's "localhost says" box).
// const [dialog, ask] = useDialog(); render {dialog}; await ask({ title, text, ok, cancel?, tone?: 'error' | 'primary', icon? })
// answers true (ok) or false (cancel, back button, tap outside).
export function useDialog() {
    const [open, setOpen] = useState(null);
    const ask = useCallback((d) => new Promise((done) => setOpen({ ...d, done })), []);
    const close = (answer) => { open?.done(answer); setOpen(null); };
    const red = open?.tone === 'error';
    const dialog = (
        <Modal transparent animationType="fade" visible={!!open} statusBarTranslucent onRequestClose={() => close(false)}>
            <Pressable onPress={() => close(false)} accessibilityLabel="Close"
                style={{ flex: 1, backgroundColor: 'rgba(14,28,46,0.45)', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
                {open && (
                    <Pressable onPress={() => {}} accessibilityViewIsModal accessibilityRole="alert"
                        style={{ width: '100%', maxWidth: 400, backgroundColor: M.surfaceLowest, borderRadius: 24, padding: 24, rowGap: 16, ...SHADOW }}>
                        <View style={{ width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
                            backgroundColor: red ? M.errorContainer : M.primaryContainer }}>
                            <Icon name={open.icon ?? (red ? 'warning-circle' : 'info')} size={26} color={red ? M.error : M.primary} />
                        </View>
                        <Text style={T.headlineSmall}>{open.title}</Text>
                        {!!open.text && <Text style={[T.bodyLarge, { color: M.onSurfaceVariant }]}>{open.text}</Text>}
                        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', columnGap: 8, marginTop: 4 }}>
                            {!!open.cancel && <Button kind="outline" title={open.cancel} onPress={() => close(false)} style={{ minWidth: 96 }} />}
                            <Button kind={red && open.cancel ? 'dangerFilled' : 'primary'} title={open.ok ?? 'OK'} onPress={() => close(true)} style={{ minWidth: 96 }} />
                        </View>
                    </Pressable>
                )}
            </Pressable>
        </Modal>
    );
    return [dialog, ask];
}

// Round icon-only button with a 48 x 48 touch area. tone: 'plain' | 'tonal' | 'filled'
export function IconButton({ name, onPress, label, tone = 'plain', size = 22, color, filled = false }) {
    const bg = tone === 'tonal' ? M.secondaryContainer : tone === 'filled' ? M.primary : 'transparent';
    const fg = color ?? (tone === 'filled' ? M.onPrimary : tone === 'tonal' ? M.onSecondaryContainer : M.onSurfaceVariant);
    return (
        <View style={{ width: 48, height: 48, borderRadius: 24, overflow: 'hidden' }}>
            <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} android_ripple={RIPPLE}
                style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: bg }}>
                <Icon name={name} size={size} color={fg} filled={filled} />
            </Pressable>
        </View>
    );
}

// <Chip label="Present" tone="green" icon="check-circle" />  A status label: always words, colour only supports them.
// tone: green | red | amber | violet (primary) | blue (tertiary: leave orange) | grey
const TONE = {
    green: [M.successContainer, M.onSuccessContainer], red: [M.errorContainer, M.onErrorContainer], amber: [M.warningContainer, M.onWarningContainer],
    violet: [M.primaryContainer, M.onPrimaryContainer], blue: [M.tertiaryContainer, M.onTertiaryContainer], grey: [M.surfaceHigh, M.onSurfaceVariant],
};
export function Chip({ label, tone = 'violet', icon, style }) {
    const [bg, fg] = TONE[tone] ?? TONE.violet;
    return (
        <View style={[{ backgroundColor: bg, borderRadius: RADIUS.chip, paddingHorizontal: 10, minHeight: 28, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', columnGap: 5 }, style]}>
            {!!icon && <Icon name={icon} size={14} color={fg} filled />}
            <Text style={[T.labelMedium, { color: fg }]}>{label}</Text>
        </View>
    );
}

// A leading icon in a round tonal tile (list rows, cards).
export function IconTile({ name, tone = 'secondary', size = 40, filled = false, square = false }) {
    const [bg, fg] = toneColors(tone);
    return (
        <View style={{ width: size, height: size, borderRadius: square ? Math.round(size * 0.28) : size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={name} size={Math.round(size * 0.5)} color={fg} filled={filled} />
        </View>
    );
}

// One line of a list: leading icon tile, title, supporting text, trailing chevron. Put rows in a <Card pad={0}>.
export function ListRow({ icon, title, subtitle, onPress, trailing, last = false, danger = false, tone = 'primary' }) {
    const body = (
        <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 16, paddingHorizontal: 16, minHeight: 64, paddingVertical: 10 }}>
            {!!icon && <IconTile name={icon} tone={danger ? 'error' : tone} />}
            <View style={{ flex: 1, rowGap: 2 }}>
                <Text style={[T.bodyLarge, danger && { color: M.error }]}>{title}</Text>
                {!!subtitle && <Text style={T.bodyMedium}>{subtitle}</Text>}
            </View>
            {trailing ?? (onPress ? <Icon name="chevron-right" size={20} color={M.onSurfaceVariant} /> : null)}
        </View>
    );
    return (
        <View style={!last ? { borderBottomWidth: 1, borderBottomColor: M.surfaceHigh } : null}>
            {onPress ? <Pressable onPress={onPress} android_ripple={RIPPLE} accessibilityRole="button" accessibilityLabel={title}>{body}</Pressable> : body}
        </View>
    );
}

// An icon + text line inside a card (time, place, phone).
// Material outlined text field: its label above (optional: a screen may put its own heading over it), 56 high, 1px border
// (2px primary when focused; the box grows 1px outwards, so nothing inside or around it moves), error text under it.
export const FIELD_LABEL = [T.labelLarge, { color: M.onSurface }];
export const PLACEHOLDER = '#697686'; // hint text: lighter than typed text, still 4.6:1 on white
export const inputBox = (focused, error) => {
    const ring = error ? M.error : focused ? M.primary : null;
    return {
        minHeight: ring ? 58 : 56, margin: ring ? -1 : 0, borderRadius: RADIUS.inner, backgroundColor: M.surfaceLowest,
        borderWidth: ring ? 2 : 1, borderColor: ring ?? M.outline,
    };
};
export function TextField({ label, error, helper, prefix, suffix, editable = true, multiline, style, ...input }) {
    const [focused, setFocused] = useState(false);
    return (
        <View style={[{ rowGap: 8 }, style]}>
            {!!label && <Text style={FIELD_LABEL}>{label}</Text>}
            <View style={[inputBox(focused, !!error), { flexDirection: 'row', alignItems: multiline ? 'flex-start' : 'center' }, !editable && { backgroundColor: M.surfaceLow, borderColor: M.outlineVariant }]}>
                {!!prefix && (
                    <View style={{ paddingHorizontal: 14, alignSelf: 'stretch', justifyContent: 'center', borderRightWidth: 1, borderRightColor: M.outlineVariant }}>
                        <Text style={[T.bodyLarge, { color: editable ? M.onSurface : M.onSurfaceVariant }]}>{prefix}</Text>
                    </View>
                )}
                <TextInput
                    accessibilityLabel={label}
                    {...input}
                    editable={editable}
                    multiline={multiline}
                    textAlignVertical={multiline ? 'top' : 'center'}
                    placeholderTextColor={PLACEHOLDER}
                    underlineColorAndroid="transparent"
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    // No second line inside the box: Android's own underline is hidden above, the browser's focus ring here (web).
                    style={[T.bodyLarge, { flex: 1, paddingHorizontal: 16, paddingVertical: multiline ? 14 : 0, minHeight: multiline ? 112 : 52, color: editable ? M.onSurface : M.onSurfaceVariant },
                        Platform.OS === 'web' && { outlineStyle: 'none' }]}
                />
                {!!suffix && <Text style={[T.bodyLarge, { color: M.onSurfaceVariant, paddingRight: 16 }]}>{suffix}</Text>}
            </View>
            {!!helper && !error && <Text style={T.bodyMedium}>{helper}</Text>}
            {!!error && <Text style={[T.bodyMedium, { color: M.error }]}>{error}</Text>}
        </View>
    );
}

export function InfoLine({ icon, children, strong = false, color = M.primary }) {
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
            <Icon name={icon} size={20} color={color} />
            <Text style={[strong ? T.titleSmall : T.bodyLarge, T.number, { flex: 1, color: M.onSurface }]}>{children}</Text>
        </View>
    );
}

// Nothing to show: an icon, a line, optional text and action.
export function EmptyState({ icon = 'info', title, text, action, tone = 'secondary' }) {
    return (
        <Card pad={24} gap={8} style={{ alignItems: 'center' }}>
            <IconTile name={icon} tone={tone} size={56} />
            <Text style={[T.titleMedium, { textAlign: 'center', marginTop: 4 }]}>{title}</Text>
            {!!text && <Text style={[T.bodyMedium, { textAlign: 'center' }]}>{text}</Text>}
            {action}
        </Card>
    );
}

// Section title above a group of cards, with an optional action on the right.
export function SectionTitle({ children, right }) {
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40, marginTop: 4 }}>
            <Text style={T.titleMedium}>{children}</Text>
            {right}
        </View>
    );
}

// Material top app bar for a tab: large title, optional line under it, notifications on the right.
// back: a back arrow before the title (the tabs other than Home): to the screen she was on before (components/BackButton.js).
export function ScreenHeader({ title, subtitle, right, back }) {
    const insets = useSafeAreaInsets();
    const segments = useSegments();
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: back ? 4 : 20, paddingRight: 8, paddingBottom: 8, paddingTop: insets.top + 8, backgroundColor: M.surface, columnGap: 4 }}>
            {!!back && <IconButton name="arrow-left" label="Back" onPress={() => goBack(segments)} color={M.onSurface} />}
            <View style={{ flex: 1, rowGap: 2 }}>
                <Text style={T.headlineSmall} accessibilityRole="header">{title}</Text>
                {!!subtitle && <Text style={T.bodyMedium}>{subtitle}</Text>}
            </View>
            {right}
            <Notification />
        </View>
    );
}

// Top bar for a screen opened from a tab (back arrow, title).
export function BackHeader({ title, onBack, right }) {
    const insets = useSafeAreaInsets();
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, paddingBottom: 4, paddingTop: insets.top + 4, backgroundColor: M.surface, columnGap: 4 }}>
            {/* A change she made on this screen is undone first (components/BackButton.js). */}
            <IconButton name="arrow-left" label="Back" onPress={() => undoStep() || onBack?.()} color={M.onSurface} />
            <Text style={[T.titleLarge, { flex: 1 }]} numberOfLines={1} accessibilityRole="header">{title}</Text>
            {right}
        </View>
    );
}

// Keeps a screen current while it is open: loads when it opens, every REFRESH_MS, and when the app comes back to the
// front. Date changes and backups made in the CRM then show within seconds.
const REFRESH_MS = 15000;
export function useLiveRefresh(load) {
    const ref = useRef(load);
    useEffect(() => { ref.current = load; }); // the latest load, for the timer and app-state callbacks
    const [focused, setFocused] = useState(false);
    useFocusEffect(useCallback(() => {
        setFocused(true);
        ref.current();
        const t = setInterval(() => ref.current(), REFRESH_MS);
        return () => { clearInterval(t); setFocused(false); };
    }, []));
    useEffect(() => {
        if (!focused) return undefined;
        const sub = AppState.addEventListener('change', (s) => { if (s === 'active') ref.current(); });
        return () => sub.remove();
    }, [focused]);
    // A new load (e.g. another month chosen) runs at once.
    useEffect(() => { if (focused) load(); }, [load]); // eslint-disable-line react-hooks/exhaustive-deps
}
export const backupLabel = (v) => (v.coverFor ? `Backup for ${(v.coverForName ?? 'a colleague').split(' ')[0]} · ` : '');

// The same shape as GET /api/app/nurse/month, built from GET /api/app/nurse/visits (yesterday to 14 days ahead, no leaves),
// for a Cradlewell server that has not been updated yet. Earlier days of the month are then missing.
async function monthFromVisits(month) {
    const { now, visits } = await getVisits();
    return {
        now, month, leaves: [],
        visits: visits.filter((v) => v.date.startsWith(month)).map((v) => ({
            bookingId: v.bookingId, date: v.date, start: v.start, end: v.end, coverFor: v.coverFor ?? null, coverForName: v.coverForName ?? null,
            family: v.family, care: v.care, area: shortAddress(v.address), checkedInAt: v.checkedInAt ?? null, checkedOutAt: v.checkedOutAt ?? null, checkedOutOn: null,
        })),
    };
}

// One month of visits and leaves from the Cradlewell server: { data, error, loading, load }. Kept current (useLiveRefresh).
export function useMonth(month) {
    const [data, setData] = useState(null);
    const [error, setError] = useState(null);
    const [loading, setLoading] = useState(false);
    const load = useCallback(async () => {
        setLoading(true);
        try {
            let d;
            try {
                d = await getMonth(month);
            } catch (e) {
                if (e.status !== 404) throw e;
                d = await monthFromVisits(month); // an older Cradlewell server without GET /api/app/nurse/month
            }
            setData(d);
            setError(null);
        } catch (e) {
            setError(e.message);
        } finally {
            setLoading(false);
        }
    }, [month]);
    useLiveRefresh(load);
    return { data: data?.month === month ? data : null, error, loading, load };
}

// '9:00 AM' etc. and short area line ('New Tavarekere, Bengaluru') from a full address.
const shortAddress = (a) => (a ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(-2).join(', ');
export const onLeave = (leaves, date) => (leaves ?? []).find((l) => date >= l.from && date <= l.to);
