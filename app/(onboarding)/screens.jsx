// The splash screen, shown each time the app opens: the Cradlewell mark for a moment, then Login, or the app when
// the nurse is already signed in.
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Animated, Easing, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { M, T } from '../../components/ui';

const SHOW_MS = 1600;
const BRAND_BLUE = '#6488FF'; // the Cradlewell brand blue, also Android's start screen (app.json)

export default function Splash() {
    const insets = useSafeAreaInsets();
    const [progress] = useState(() => new Animated.Value(0));

    useEffect(() => {
        Animated.timing(progress, { toValue: 1, duration: SHOW_MS, easing: Easing.out(Easing.quad), useNativeDriver: false }).start();
        const shown = new Promise((r) => setTimeout(r, SHOW_MS));
        Promise.all([AsyncStorage.getItem('token'), shown]).then(([token]) => {
            router.replace(token ? '/access' : '/(auth)');
        });
    }, [progress]);

    return (
        // The Cradlewell brand splash (as in the Cradlewell app): its gradient, the white mark, the wordmark with NURSE.
        <View style={{ flex: 1, backgroundColor: BRAND_BLUE, paddingTop: insets.top, paddingBottom: insets.bottom + 32, paddingHorizontal: 32 }}>
            <Image source={require('../../assets/images/splash-bg.jpg')} contentFit="cover" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }} />
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', rowGap: 20 }} accessible accessibilityRole="header" accessibilityLabel="Cradlewell Nurse">
                <Image source={require('../../assets/images/splash-logo.png')} contentFit="contain" style={{ width: 112, height: 113 }} />
                <Image source={require('../../assets/images/splash-word.png')} contentFit="contain" style={{ width: 240, height: 80 }} />
            </View>
            <View style={{ alignItems: 'center', rowGap: 16 }}>
                <Text style={[T.bodyLarge, { color: M.onPrimary }]}>Care with confidence.</Text>
                <View style={{ width: 96, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)', overflow: 'hidden' }}
                    accessibilityRole="progressbar" accessibilityLabel="Loading">
                    <Animated.View style={{ height: 4, borderRadius: 2, backgroundColor: M.onPrimary, width: progress.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }} />
                </View>
            </View>
        </View>
    );
}
