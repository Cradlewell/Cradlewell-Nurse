// Profile: the nurse's photo, name and Cradlewell ID (from the Cradlewell server), her account screens,
// support and policies, and Log out. Editing her details needs the care team's approval (see myprofile.jsx).
import Constants from "expo-constants";
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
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
                    ['lock', 'Privacy Policy', null, policy('Privacy Policies'), 'secondary'],
                ]} />

                <Rows items={[['log-out', 'Log out', null, () => setLogoutOpen(true), 'error', true]]} />

                <View style={{ alignItems: 'center', rowGap: 2, paddingTop: 4 }}>
                    <Text style={T.bodyMedium}>Cradlewell Nurse · Version {version}</Text>
                </View>
            </ScrollView>
            <ModableModal visible={logoutOpen} setModalVisible={setLogoutOpen} onSubmit={logout} title='Log out?' description="You will need your mobile number and a code to sign in again." btnOneTitle='Log out' btnTwoTitle='Cancel' />
        </View>
    );
}
