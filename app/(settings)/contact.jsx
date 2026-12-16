import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import { BackHeader, Card, ListRow, M } from '../../components/ui';
import { AxiosServices } from '../../services/api';

// The support phone and email always come from the sign-in server's settings, never from the link that opened this
// screen: another app or a web page could open it with its own number.
const Contact = () => {
    const [help, setHelp] = useState(null);
    useEffect(() => {
        AxiosServices.request('/nurse/get-settings', 'GET').then((r) => setHelp(r?.data ?? {})).catch(() => setHelp({}));
    }, []);
    const phoneNumber = help?.contactSupport, email = help?.emailSupport;
    const wait = help ? 'Not available' : 'Loading…';

    return (
        <>
            <Stack.Screen options={{
                header: () => <BackHeader title="Help & Support" onBack={() => router.back()} />,
                contentStyle: { backgroundColor: M.surface },
            }} />
            <View style={{ flex: 1, backgroundColor: M.surface, paddingHorizontal: 16, paddingTop: 16 }}>
                <Card pad={0}>
                    <ListRow icon="phone" title="Customer Support Call" subtitle={phoneNumber ? `+91 ${phoneNumber}` : wait}
                        onPress={phoneNumber ? () => Linking.openURL(`tel:${phoneNumber}`) : undefined} />
                    <ListRow icon="mail" title="Email ID" subtitle={email || wait} last
                        onPress={email ? () => Linking.openURL(`mailto:${email}`) : undefined} />
                </Card>
            </View>
        </>
    )
}

export default Contact
