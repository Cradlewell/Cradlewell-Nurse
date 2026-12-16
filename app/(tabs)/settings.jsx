// Profile: the nurse's photo, name and Cradlewell ID (from the Cradlewell server), her account screens,
// support and policies, and Log out. Editing her details needs the care team's approval (see myprofile.jsx).
import Constants from "expo-constants";
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useCradlewellVisits } from '../../components/CradlewellVisits';
import ModableModal from '../../components/modals/modable';
import { Button, Card, Chip, ListRow, M, ScreenHeader, SectionTitle, T } from '../../components/ui';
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
            <ScreenHeader title="Profile" />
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
                    <View style={{ alignItems: 'center', rowGap: 4 }}>
                        <Text style={[T.headlineSmall, { color: M.onPrimaryContainer, textAlign: 'center' }]} numberOfLines={2}>{nurse?.name ?? ' '}</Text>
                        <Text style={[T.bodyMedium, { color: M.onPrimaryContainer }]}>Newborn Care Nurse</Text>
                    </View>
                    {nurse && (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
                            {/* Only the Nurse ID the care team typed in the Cradlewell dashboard; nothing until one is set. */}
                            {!!nurse.staffId && <Chip label={`ID ${nurse.staffId}`} tone="grey" icon="id-card" style={{ backgroundColor: M.surfaceLowest }} />}
                            <Chip label="Verified nurse" tone="green" icon="verified" />
                        </View>
                    )}
                    <Button small kind="light" icon="edit" title="Edit profile" onPress={() => router.navigate('/myprofile')} />
                </Card>

                <SectionTitle>My account</SectionTitle>
                <Rows items={[
                    ['id-card', 'Personal details', 'Photo, contact and address', () => router.navigate('/myprofile'), 'primary'],
                    ['files', 'My documents', 'Your uploaded files', () => router.navigate('/mydocuments'), 'primary'],
                    ['leave', 'Leave requests', 'Apply and track approval', () => router.navigate('/leave'), 'tertiary'],
                    ['attendance', 'Attendance', 'Your monthly record', () => router.navigate('/attendance'), 'success'],
                ]} />

                <SectionTitle>Support & policies</SectionTitle>
                <Rows items={[
                    ['headphones', 'Help & Support', 'Call or email Cradlewell admin', () => router.navigate({ pathname: '/contact', params: { phoneNumber: help?.contactSupport, email: help?.emailSupport } }), 'primary'],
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
