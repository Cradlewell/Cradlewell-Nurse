// Icons: Phosphor (SVG shapes, not an icon font: Android's "High contrast text" setting recolours font icons black).
// <Icon name="clock" size={20} color={C.primary} />; filled (or weight="fill") for the active tab and status marks.
// One name table for every set the app used, so old names (Feather, MaterialCommunityIcons, ...) keep working.
// Each icon is imported on its own file, so only these are in the app.
import { View } from 'react-native';
import { ArrowLeft } from 'phosphor-react-native/src/icons/ArrowLeft';
import { ArrowRight } from 'phosphor-react-native/src/icons/ArrowRight';
import { ArrowSquareOut } from 'phosphor-react-native/src/icons/ArrowSquareOut';
import { ArrowsClockwise } from 'phosphor-react-native/src/icons/ArrowsClockwise';
import { Baby } from 'phosphor-react-native/src/icons/Baby';
import { Bell } from 'phosphor-react-native/src/icons/Bell';
import { Briefcase } from 'phosphor-react-native/src/icons/Briefcase';
import { CalendarBlank } from 'phosphor-react-native/src/icons/CalendarBlank';
import { CalendarCheck } from 'phosphor-react-native/src/icons/CalendarCheck';
import { CalendarDots } from 'phosphor-react-native/src/icons/CalendarDots';
import { CalendarMinus } from 'phosphor-react-native/src/icons/CalendarMinus';
import { CalendarPlus } from 'phosphor-react-native/src/icons/CalendarPlus';
import { CalendarX } from 'phosphor-react-native/src/icons/CalendarX';
import { Camera } from 'phosphor-react-native/src/icons/Camera';
import { Crosshair } from 'phosphor-react-native/src/icons/Crosshair';
import { CaretDown } from 'phosphor-react-native/src/icons/CaretDown';
import { CaretLeft } from 'phosphor-react-native/src/icons/CaretLeft';
import { CaretRight } from 'phosphor-react-native/src/icons/CaretRight';
import { CaretUp } from 'phosphor-react-native/src/icons/CaretUp';
import { ChatCircleText } from 'phosphor-react-native/src/icons/ChatCircleText';
import { Check } from 'phosphor-react-native/src/icons/Check';
import { CheckCircle } from 'phosphor-react-native/src/icons/CheckCircle';
import { Checks } from 'phosphor-react-native/src/icons/Checks';
import { ClipboardText } from 'phosphor-react-native/src/icons/ClipboardText';
import { Clock } from 'phosphor-react-native/src/icons/Clock';
import { Image as ImageIcon } from 'phosphor-react-native/src/icons/Image';
import { Scooter } from 'phosphor-react-native/src/icons/Scooter';
import { Receipt } from 'phosphor-react-native/src/icons/Receipt';
import { ClockCountdown } from 'phosphor-react-native/src/icons/ClockCountdown';
import { DotOutline } from 'phosphor-react-native/src/icons/DotOutline';
import { DownloadSimple } from 'phosphor-react-native/src/icons/DownloadSimple';
import { Envelope } from 'phosphor-react-native/src/icons/Envelope';
import { Eye } from 'phosphor-react-native/src/icons/Eye';
import { FileText } from 'phosphor-react-native/src/icons/FileText';
import { Files } from 'phosphor-react-native/src/icons/Files';
import { Fingerprint } from 'phosphor-react-native/src/icons/Fingerprint';
import { FirstAidKit } from 'phosphor-react-native/src/icons/FirstAidKit';
import { Gear } from 'phosphor-react-native/src/icons/Gear';
import { Headset } from 'phosphor-react-native/src/icons/Headset';
import { Heart } from 'phosphor-react-native/src/icons/Heart';
import { Heartbeat } from 'phosphor-react-native/src/icons/Heartbeat';
import { Hourglass } from 'phosphor-react-native/src/icons/Hourglass';
import { House } from 'phosphor-react-native/src/icons/House';
import { IdentificationCard } from 'phosphor-react-native/src/icons/IdentificationCard';
import { Info } from 'phosphor-react-native/src/icons/Info';
import { Lock } from 'phosphor-react-native/src/icons/Lock';
import { Paperclip } from 'phosphor-react-native/src/icons/Paperclip';
import { PushPin } from 'phosphor-react-native/src/icons/PushPin';
import { PushPinSlash } from 'phosphor-react-native/src/icons/PushPinSlash';
import { MapPin } from 'phosphor-react-native/src/icons/MapPin';
import { MapTrifold } from 'phosphor-react-native/src/icons/MapTrifold';
import { Moon } from 'phosphor-react-native/src/icons/Moon';
import { NavigationArrow } from 'phosphor-react-native/src/icons/NavigationArrow';
import { Notepad } from 'phosphor-react-native/src/icons/Notepad';
import { Password } from 'phosphor-react-native/src/icons/Password';
import { PencilSimple } from 'phosphor-react-native/src/icons/PencilSimple';
import { PaperPlaneRight } from 'phosphor-react-native/src/icons/PaperPlaneRight';
import { Phone } from 'phosphor-react-native/src/icons/Phone';
import { Plus } from 'phosphor-react-native/src/icons/Plus';
import { PlusCircle } from 'phosphor-react-native/src/icons/PlusCircle';
import { Prohibit } from 'phosphor-react-native/src/icons/Prohibit';
import { Question } from 'phosphor-react-native/src/icons/Question';
import { SealCheck } from 'phosphor-react-native/src/icons/SealCheck';
import { ShieldCheck } from 'phosphor-react-native/src/icons/ShieldCheck';
import { SignIn } from 'phosphor-react-native/src/icons/SignIn';
import { SignOut } from 'phosphor-react-native/src/icons/SignOut';
import { Siren } from 'phosphor-react-native/src/icons/Siren';
import { Sun } from 'phosphor-react-native/src/icons/Sun';
import { SunHorizon } from 'phosphor-react-native/src/icons/SunHorizon';
import { Thermometer } from 'phosphor-react-native/src/icons/Thermometer';
import { Timer } from 'phosphor-react-native/src/icons/Timer';
import { Trash } from 'phosphor-react-native/src/icons/Trash';
import { Umbrella } from 'phosphor-react-native/src/icons/Umbrella';
import { UploadSimple } from 'phosphor-react-native/src/icons/UploadSimple';
import { User } from 'phosphor-react-native/src/icons/User';
import { UserCheck } from 'phosphor-react-native/src/icons/UserCheck';
import { UserCircle } from 'phosphor-react-native/src/icons/UserCircle';
import { Warning } from 'phosphor-react-native/src/icons/Warning';
import { WarningCircle } from 'phosphor-react-native/src/icons/WarningCircle';
import { WifiSlash } from 'phosphor-react-native/src/icons/WifiSlash';
import { X } from 'phosphor-react-native/src/icons/X';
import { XCircle } from 'phosphor-react-native/src/icons/XCircle';

const SHAPES = {
    // The app's own names (use these in new code)
    home: House, schedule: CalendarDots, attendance: UserCheck, leave: Umbrella, profile: UserCircle,
    bell: Bell, sos: Siren, check: Check, 'check-circle': CheckCircle, 'x-circle': XCircle, warning: Warning, 'warning-circle': WarningCircle,
    info: Info, help: Question, chat: ChatCircleText, settings: Gear, edit: PencilSimple, 'arrow-left': ArrowLeft, 'arrow-right': ArrowRight,
    'external-link': ArrowSquareOut, refresh: ArrowsClockwise, baby: Baby, 'first-aid': FirstAidKit, heart: Heart, heartbeat: Heartbeat,
    'id-card': IdentificationCard, files: Files, download: DownloadSimple, eye: Eye, fingerprint: Fingerprint, pin: Password,
    navigate: NavigationArrow, map: MapTrifold, night: Moon, day: SunHorizon, sun: Sun, timer: Timer, hourglass: Hourglass,
    'clock-countdown': ClockCountdown, notes: Notepad, sick: Thermometer, personal: User, emergency: FirstAidKit, briefcase: Briefcase,
    verified: SealCheck, 'calendar-plus': CalendarPlus, 'calendar-x': CalendarX, 'calendar-check': CalendarCheck, blocked: Prohibit,
    offline: WifiSlash, 'chevron-down': CaretDown, send: PaperPlaneRight, checks: Checks, receipt: Receipt, image: ImageIcon,
    scooter: Scooter, crosshair: Crosshair,
    // Feather
    calendar: CalendarBlank, 'chevron-left': CaretLeft, 'chevron-right': CaretRight, 'chevron-up': CaretUp, clock: Clock,
    'log-in': SignIn, 'log-out': SignOut, 'map-pin': MapPin, phone: Phone, plus: Plus, shield: ShieldCheck,
    headphones: Headset, user: User, 'file-text': FileText, lock: Lock, paperclip: Paperclip, pushpin: PushPin, unpin: PushPinSlash, close: X,
    // MaterialCommunityIcons
    'calendar-check-outline': CalendarCheck, 'clock-outline': Clock, 'clock-alert-outline': ClockCountdown, 'calendar-minus': CalendarMinus,
    upload: UploadSimple, 'home-outline': House, 'calendar-month-outline': CalendarDots, 'clipboard-check-outline': ClipboardText,
    'account-outline': UserCircle,
    // AntDesign, Entypo, FontAwesome5, Ionicons, MaterialIcons
    arrowright: ArrowRight, clockcircle: Clock, pluscircle: PlusCircle, cross: X, 'dot-single': DotOutline, 'user-alt': User,
    document: FileText, mail: Envelope, notifications: Bell, 'camera-alt': Camera, delete: Trash,
};

// weight: 'regular' (default) | 'bold' | 'fill' | 'duotone'. filled is a shortcut for weight="fill".
export function Icon({ name, size = 24, color = '#1A2230', weight, filled = false, style }) {
    const Shape = SHAPES[name] ?? Question;
    if (!SHAPES[name]) console.warn(`Icon "${name}" has no shape in components/Icon.jsx`);
    const shape = <Shape size={size} color={color} weight={filled ? 'fill' : (weight ?? 'regular')} />;
    return style ? <View style={style}>{shape}</View> : shape;
}

// Drop-in names for the former @expo/vector-icons sets.
