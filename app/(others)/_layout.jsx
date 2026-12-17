import { Stack } from 'expo-router'

const _layout = () => {
    return (
        <Stack>
            <Stack.Screen name='loggedout' options={{ headerShown: false }} />
            <Stack.Screen name='notifications' options={{ headerShown: false }} />
            <Stack.Screen name='leaverequest' />
            <Stack.Screen name='travel' />
            <Stack.Screen name='travel-request' />
            <Stack.Screen name='chats' options={{ headerShown: false }} />
            <Stack.Screen name='chat' options={{ headerShown: false }} />
            <Stack.Screen name='visit-map' />
        </Stack>
    )
}

export default _layout