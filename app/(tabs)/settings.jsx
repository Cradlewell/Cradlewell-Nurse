// Profile: the nurse's photo, name and Cradlewell ID (from the Cradlewell server), her account screens,
// support and policies, Log out and Delete my account (Google Play needs it; the server deletes, or asks the care team to:
// see nurse-server/signin.mjs deleteAccount). Editing her details needs the care team's approval (see myprofile.jsx).
import Constants from "expo-constants";
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import Toast from 'react-native-toast-message';
import { useCradlewellVisits } from '../../components/CradlewellVisits';
import { Icon } from '../../components/Icon';
import ModableModal from '../../components/modals/modable';
import { Card, Chip, ListRow, M, ScreenHeader, SectionTitle, T } from '../../components/ui';
import { useAuth } from '../../context/authcontext';
import { AxiosServices } from '../../services/api';

function Rows({ items }) {
    return (
        <Card pad={0}>
            {items.map(([icon, title, subtitle, onPress, tone, danger], i) => (
                <ListRow key={title} icon={icon} title={title} subtitle={subtitle} onPress={onPress} tone={tone} danger={danger} last={i === items.length - 1} />
            ))}
        </Card>
    );
}

export default function Profile() {
    const { nurseLogout } = useAuth();
    const { data } = useCradlewellVisits();
    const [logoutOpen, setLogoutOpen] = useState(false);
    const [deleteOpen, setDeleteOpen] = useState(false);
    const [deleted, setDeleted] = useState(''); // the server's answer, shown before she is signed out
    const [help, setHelp] = useState({});
    const [photo, setPhoto] = useState(null);
    const version = Constants.expoConfig?.version ?? '1.0.0';
    const nurse = data?.nurse;
    const initials = (nurse?.name ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('');

    useFocusEffect(useCallback(() => {
        AxiosServices.request('/nurse/get-settings', 'GET').then((r) => setHelp(r?.data ?? {})).catch(() => { });
        AxiosServices.request('/nurse/get-nurse', 'GET').then((r) => setPhoto(r?.data?.profile?.image ?? null)).catch(() => { });
    }, []));

    const logout = async () => {
        setLogoutOpen(false);
        await nurseLogout();
        router.replace('/(auth)');
    };
    const deleteAccount = async () => {
        setDeleteOpen(false);
        try {
            const r = await AxiosServices.request('/nurse/delete-account', 'POST');
            setDeleted(r?.data?.message ?? 'Your account has been deleted.');
        } catch (e) {
            Toast.show({ type: 'error', text1: 'Could not delete your account', text2: e?.response?.data?.message ?? e.message });
        }
    };
    const policy = (headerTxt) => () => router.navigate({ pathname: '/otherinfo', params: { headerTxt } });

    return (
        <View style={{ flex: 1, backgroundColor: M.surface }}>
            <ScreenHeader title="Profile" back />
            <ScrollView contentContainerStyle={{ paddingBottom: 140, paddingHorizontal: 16, paddingTop: 8, rowGap: 16 }} showsVerticalScrollIndicator={false}>
                {/* Who she is */}
                <Card tone="primary" pad={24} gap={14} style={{ alignItems: 'center' }}>
                    <View style={{ padding: 4, borderRadius: 52, backgroundColor: M.surfaceLowest }}>
                        {photo ? (
                            <Image contentFit="cover" style={{ height: 92, width: 92, borderRadius: 46 }} source={{ uri: `${process.env.EXPO_PUBLIC_URL}${photo}` }} accessibilityLabel="Your photo" />
                        ) : (
                            <View style={{ height: 92, width: 92, borderRadius: 46, backgroundColor: M.secondaryContainer, alignItems: 'center', justifyContent: 'center' }}>
                                <Text style={[T.headlineMedium, { color: M.primary }]}>{initials || '?'}</Text>
                            </View>
                        )}
                    </View>
                    {/* Name with a blue verified tick (this tab opens only for an approved nurse), then her ID. */}
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', columnGap: 6, maxWidth: '100%' }}>
                        <Text style={[T.headlineSmall, { color: M.onPrimaryContainer, textAlign: 'center', flexShrink: 1 }]} numberOfLines={2}>{nurse?.name ?? ' '}</Text>
                        {nurse && <View accessible accessibilityLabel="Verified nurse"><Icon name="verified" size={24} color={M.primary} filled /></View>}
                    </View>
                    {/* Only the Nurse ID the care team typed in the Cradlewell dashboard; nothing until one is set. */}
                    {/* Centred right under the name; editing is in "Personal details" below. */}
                    {!!nurse?.staffId && <Chip label={`ID ${nurse.staffId}`} tone="grey" icon="id-card" style={{ backgroundColor: M.surfaceLowest, alignSelf: 'center', marginTop: -6 }} />}
                </Card>

                <SectionTitle>My account</SectionTitle>
                <Rows items={[
                    ['id-card', 'Personal details', null, () => router.navigate('/myprofile'), 'primary'],
                    ['files', 'My documents', null, () => router.navigate('/mydocuments'), 'primary'],
                    ['receipt', 'Travel allowance', null, () => router.navigate('/travel'), 'success'],
                ]} />

                <SectionTitle>Support & policies</SectionTitle>
                <Rows items={[
                    ['headphones', 'Help & Support', null, () => router.navigate({ pathname: '/contact', params: { phoneNumber: help?.contactSupport, email: help?.emailSupport } }), 'primary'],
                    ['shield', 'Terms & Conditions', null, policy('Terms & Conditions'), 'secondary'],
                    ['lock', 'Privacy Policy', null, policy('Privacy Policy'), 'secondary'],
                ]} />

                <Rows items={[
                    ['log-out', 'Log out', null, () => setLogoutOpen(true), 'error', true],
                    ['delete', 'Delete my account', null, () => setDeleteOpen(true), 'error', true],
                ]} />

                <View style={{ alignItems: 'center', rowGap: 2, paddingTop: 4 }}>
                    <Text style={T.bodyMedium}>Cradlewell Nurse · Version {version}</Text>
                </View>
            </ScrollView>
            <ModableModal visible={logoutOpen} setModalVisible={setLogoutOpen} onSubmit={logout} title='Log out?' description="You will need your mobile number and a code to sign in again." btnOneTitle='Log out' btnTwoTitle='Cancel' />
            <ModableModal visible={deleteOpen} setModalVisible={setDeleteOpen} onSubmit={deleteAccount} title='Delete your account?'
                description="Your account, profile, Aadhaar number, photo, documents and requests will be deleted, and you will be signed out. Families' visit records are kept as the Privacy Policy explains. If you have visits coming up, the care team hands them to another nurse first. This cannot be undone."
                btnOneTitle='Delete' btnTwoTitle='Cancel' />
            <ModableModal visible={!!deleted} onSubmit={logout} title='Account deletion' description={deleted} btnOneTitle='OK' />
        </View>
    );
}
