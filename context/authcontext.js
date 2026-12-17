import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import Toast from "react-native-toast-message";
import { AxiosServices } from "../services/api";
import { forgetCradlewell, forgetPhone, getInbox } from "../services/cradlewell";
import { stopTracking } from "../services/livelocation";

const AuthContext = createContext();
export const useAuth = () => useContext(AuthContext);

export const AuthProvider = ({ children }) => {
    const [token, setToken] = useState('');
    const [loading, setLoading] = useState(true);
    const [phoneNumber, setPhoneNumber] = useState('');
    const [count, setCount] = useState(0);
    const [notifcationData, setNotificationData] = useState([]);


    // Stable (useCallback), so screens can list it as an effect dependency without loading again on every render.
    // One list from both servers: the sign-in server's notifications and the Cradlewell nurse server's (attendance), newest
    // first. Cradlewell's ids start with "cw-" (opened with readInbox). Either one failing still shows the other.
    const getNotifications = useCallback(async () => {
        const [own, cw] = await Promise.allSettled([AxiosServices.request('/nurse/nurse-notifications', 'GET'), getInbox()]);
        if (own.status === 'rejected' && cw.status === 'rejected') {
            Toast.show({ type: 'error', text1: own.reason?.response?.data?.message || "Network Error" });
            return;
        }
        const mine = own.status === 'fulfilled' && own.value?.status === 200 ? own.value.data : null;
        const theirs = cw.status === 'fulfilled' ? cw.value : null;
        const list = [...(mine?.notifications ?? []),
            ...(theirs?.notifications ?? []).map((n) => ({ ...n, id: `cw-${n.id}`, type: n.kind, source: 'cradlewell' }))];
        list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        setCount((mine?.unreadCount ?? 0) + (theirs?.unread ?? 0));
        setNotificationData(list);
    }, []);

    useEffect(() => {
        const loadToken = async () => {
            const savedToken = await AsyncStorage.getItem('token');
            const savedPhoneNumber = await AsyncStorage.getItem('userPhoneNumber');
            if (savedToken) {
                setPhoneNumber(savedPhoneNumber);
                setToken(savedToken)
                await getNotifications();
            }
            setLoading(false);
        };
        loadToken();
    }, [token, getNotifications])


    const nurseLogin = async (newToken, phoneNumber) => {
        await AsyncStorage.setItem("non-verified-token", newToken);
        await AsyncStorage.setItem('userPhoneNumber', phoneNumber);
        setPhoneNumber(phoneNumber);
    }

    const nurseVerify = async (newToken) => {
        await AsyncStorage.setItem("token", newToken);
        await AsyncStorage.removeItem('non-verified-token');
        await forgetCradlewell(); // a new sign-in: Cradlewell links again
        setToken(newToken);
    }

    const nurseLogout = async () => {
        await stopTracking().catch(() => {}); // her location is no longer shared
        await forgetPhone(); // before the Cradlewell sign-in is forgotten: it is needed to ask
        await AsyncStorage.removeItem("token");
        await AsyncStorage.removeItem('userPhoneNumber');
        await forgetCradlewell();
        setToken("");
        setPhoneNumber("");
    }

    return (
        <AuthContext.Provider value={{ token, count, loading, phoneNumber, notifcationData, nurseLogin, nurseLogout, nurseVerify, getNotifications }}>
            {children}
        </AuthContext.Provider>
    )
}