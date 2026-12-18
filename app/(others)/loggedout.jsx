import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { Button, M, T, useAppWidth } from '../../components/ui';

const Loggedout = () => {
    const width = useAppWidth();
    return (
        <View style={{ flex: 1, justifyContent: 'center', backgroundColor: M.surface, paddingHorizontal: 24 }}>
            <View style={{ justifyContent: 'center', alignItems: 'center' }}>
                <Text style={[T.titleLarge, { textAlign: 'center' }]} accessibilityRole="header">We are going to miss you!</Text>
                <Image contentFit='contain' style={{ height: width, width: width }} source={require('../../assets/images/no_schedule.png')} />
            </View>
            <Button title="Go to Login Screen" icon="log-in" onPress={() => router.replace('/(auth)')} style={{ marginTop: 80 }} />
        </View>
    )
}

export default Loggedout
