// A chat with one family. Their messages on the left, hers on the right with ticks from the server's status:
// one tick sent (family offline), two white ticks delivered (family online), two green ticks read.
// New messages show within 4 seconds while it is open. The phone button calls the family. The clip button picks a
// photo, PDF or Word file under 10 MB, shown first with Send and Remove.
// Tapping (or holding) a message opens its menu: Open (files), Pin (one pinned message shows at the top), and for her own messages Edit (text
// only) and Delete (gone for the family too, after she confirms).
// Messages are temporary: the nurse server deletes them 2 days after they were sent.
import dayjs from 'dayjs';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Toast from 'react-native-toast-message';
import { Avatar } from '../../components/ChatParts';
import { Icon } from '../../components/Icon';
import { BackHeader, Button, EmptyState, IconButton, M, RADIUS, T } from '../../components/ui';
import { useBackClose } from '../../components/BackButton';
import { chatFileUrl, deleteChat, editChat, getChat, pinChat, sendChat, sendChatFile } from '../../services/cradlewell';
import { base64Of } from '../../services/profilechange';

const MAX = 1000, MAX_FILE = 10 * 1024 * 1024;
const FILE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
const sizeLabel = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const preview = (m) => (m.file ? `${m.file.type?.startsWith('image/') ? 'Photo' : 'File'}: ${m.file.name}` : m.text);

const openFile = (file) => Linking.openURL(chatFileUrl(file.url)).catch(() => Toast.show({ type: 'error', text1: 'Could not open the file' }));

// A file in a message: a photo shows small; anything else as its name and size. Tapping the message opens its menu
// (Open, Pin, Delete).
function FileBubble({ file, mine }) {
    const color = mine ? M.onPrimary : M.onSurface;
    if (file.url && file.type?.startsWith('image/')) {
        return <Image source={{ uri: chatFileUrl(file.url) }} accessibilityLabel={`Photo ${file.name}`} style={{ width: 220, height: 220, borderRadius: 12, backgroundColor: M.surfaceHigh }} resizeMode="cover" />;
    }
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 10, minHeight: 44 }}>
            <View style={{ height: 40, width: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: mine ? 'rgba(255,255,255,0.18)' : M.surfaceHigh }}>
                <Icon name="file-text" size={22} color={color} />
            </View>
            <View style={{ flexShrink: 1 }}>
                <Text style={[T.bodyLarge, { color }]} numberOfLines={2}>{file.name}</Text>
                <Text style={[T.labelMedium, { color: mine ? 'rgba(255,255,255,0.85)' : M.onSurfaceVariant }]}>{sizeLabel(file.size)}</Text>
            </View>
        </View>
    );
}

function MenuRow({ icon, label, danger, onPress }) {
    return (
        <Pressable onPress={onPress} accessibilityRole="button" style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', columnGap: 16, minHeight: 52, paddingHorizontal: 20, backgroundColor: pressed ? M.surfaceHigh : 'transparent' })}>
            <Icon name={icon} size={22} color={danger ? M.error : M.onSurfaceVariant} />
            <Text style={[T.bodyLarge, { color: danger ? M.error : M.onSurface }]}>{label}</Text>
        </Pressable>
    );
}

// The menu of a held message, as a sheet from the bottom. Delete asks once more before it deletes.
function MessageMenu({ message: m, onClose, onPin, onEdit, onDelete }) {
    const [confirm, setConfirm] = useState(false);
    const insets = useSafeAreaInsets();
    const mine = m?.from === 'nurse';
    return (
        <Modal visible={!!m} transparent animationType="fade" onRequestClose={onClose}>
            <View style={{ flex: 1, justifyContent: 'flex-end' }}>
                <Pressable onPress={onClose} accessibilityLabel="Close" style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.35)' }]} />
                {m && (
                    <View style={{ backgroundColor: M.surfaceLowest, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingTop: 16, paddingBottom: Math.max(insets.bottom, 12) }}>
                        <Text style={[T.bodyMedium, { paddingHorizontal: 20, paddingBottom: 12, color: M.onSurfaceVariant }]} numberOfLines={2}>{preview(m)}</Text>
                        {confirm ? (
                            <View style={{ paddingHorizontal: 20, rowGap: 12, paddingTop: 4 }}>
                                <Text style={T.titleMedium}>Delete this message?</Text>
                                <Text style={T.bodyMedium}>It is removed for the family too. This cannot be undone.</Text>
                                <View style={{ flexDirection: 'row', columnGap: 12, paddingTop: 4 }}>
                                    <Button kind="outline" title="Cancel" onPress={onClose} style={{ flex: 1 }} />
                                    <Button kind="danger" icon="delete" title="Delete" onPress={() => onDelete(m)} style={{ flex: 1 }} />
                                </View>
                            </View>
                        ) : (
                            <View>
                                {m.file?.url && <MenuRow icon="file-text" label={m.file.type?.startsWith('image/') ? 'Open photo' : 'Open file'} onPress={() => { onClose(); openFile(m.file); }} />}
                                <MenuRow icon={m.pinned ? 'unpin' : 'pushpin'} label={m.pinned ? 'Unpin' : 'Pin'} onPress={() => onPin(m)} />
                                {mine && !m.file && <MenuRow icon="edit" label="Edit" onPress={() => onEdit(m)} />}
                                {mine && <MenuRow icon="delete" label="Delete" danger onPress={() => setConfirm(true)} />}
                            </View>
                        )}
                    </View>
                )}
            </View>
        </Modal>
    );
}

const dayLabel = (ms) => {
    const d = dayjs(ms);
    if (d.isSame(dayjs(), 'day')) return 'Today';
    if (d.isSame(dayjs().subtract(1, 'day'), 'day')) return 'Yesterday';
    return d.format('dddd, D MMMM');
};

export default function Chat() {
    const { customer, family: familyParam } = useLocalSearchParams();
    const insets = useSafeAreaInsets();
    const [chat, setChat] = useState(null); // { family, phone, pinned, messages }
    const [error, setError] = useState(null);
    const [text, setText] = useState('');
    const [sending, setSending] = useState([]); // her messages on their way: { key, text, file? }
    const [picked, setPicked] = useState(null); // a file chosen but not sent yet: { uri, name, type, size }
    const [menu, setMenu] = useState(null); // the held message
    const [editing, setEditing] = useState(null); // the message she is editing
    // Back: first stops editing, then drops the chosen file, then leaves the chat.
    useBackClose(!!picked, () => setPicked(null));
    useBackClose(!!editing, () => { setEditing(null); setText(''); });
    const busy = useRef(false);

    const load = useCallback(async () => {
        if (busy.current) return;
        busy.current = true;
        try {
            const d = await getChat(customer);
            // A message she sent while this was loading is kept until the next load has it.
            setChat((c) => {
                const top = d.messages.length ? d.messages[d.messages.length - 1].id : 0;
                return { ...d, messages: [...d.messages, ...(c?.messages ?? []).filter((m) => m.id > top)] };
            });
            setError(null);
        } catch (e) { setError(e.message); } finally { busy.current = false; }
    }, [customer]);
    const loadRef = useRef(load);
    useEffect(() => { loadRef.current = load; });
    useFocusEffect(useCallback(() => {
        loadRef.current();
        const t = setInterval(() => loadRef.current(), 4000);
        return () => clearInterval(t);
    }, []));

    const change = (fn) => setChat((c) => (c ? fn(c) : c));
    const added = (message) => change((c) => (c.messages.some((m) => m.id === message.id) ? c : { ...c, messages: [...c.messages, message] }));

    const send = async () => {
        const body = text.trim();
        if (!body) return;
        if (editing) {
            const m = editing;
            if (body === m.text) { setEditing(null); setText(''); return; }
            try {
                await editChat(m.id, body);
                change((c) => ({ ...c, messages: c.messages.map((x) => (x.id === m.id ? { ...x, text: body, edited: true } : x)),
                    pinned: c.pinned?.id === m.id ? { ...c.pinned, text: body } : c.pinned }));
                setEditing(null); setText('');
            } catch (e) { Toast.show({ type: 'error', text1: 'Message not edited', text2: e.message }); }
            return;
        }
        const key = `${Date.now()}`;
        setText('');
        setSending((s) => [...s, { key, text: body }]);
        try {
            added((await sendChat(customer, body)).message);
        } catch (e) {
            setText((t) => t || body); // kept, to send again
            Toast.show({ type: 'error', text1: 'Message not sent', text2: e.message });
        } finally {
            setSending((s) => s.filter((x) => x.key !== key));
        }
    };

    // Picking only shows the file; it goes when she taps Send.
    const attach = async () => {
        const r = await DocumentPicker.getDocumentAsync({ type: FILE_TYPES, copyToCacheDirectory: true }).catch(() => null);
        const f = r && !r.canceled ? r.assets[0] : null;
        if (!f) return;
        const size = f.size ?? 0;
        if (size > MAX_FILE) return Toast.show({ type: 'error', text1: 'File is over 10 MB', text2: `${f.name} is ${sizeLabel(size)}. Send a smaller file.` });
        if (f.mimeType && !FILE_TYPES.includes(f.mimeType)) return Toast.show({ type: 'error', text1: 'Send a photo, PDF or Word file' });
        setPicked({ uri: f.uri, name: f.name, type: f.mimeType, size });
    };
    const sendFile = async () => {
        const f = picked;
        if (!f) return;
        setPicked(null);
        const key = `${Date.now()}`;
        setSending((s) => [...s, { key, text: f.name, file: { name: f.name, size: f.size } }]);
        try {
            const { data } = await base64Of(f);
            added((await sendChatFile(customer, { name: f.name, data })).message);
        } catch (e) {
            setPicked((p) => p ?? f); // kept, to send again
            Toast.show({ type: 'error', text1: 'File not sent', text2: e.message });
        } finally {
            setSending((s) => s.filter((x) => x.key !== key));
        }
    };

    const pin = async (m) => {
        setMenu(null);
        try {
            await pinChat(m.id, !m.pinned);
            change((c) => ({ ...c, pinned: m.pinned ? null : { ...m, pinned: true }, messages: c.messages.map((x) => ({ ...x, pinned: !m.pinned && x.id === m.id })) }));
        } catch (e) { Toast.show({ type: 'error', text1: m.pinned ? 'Not unpinned' : 'Not pinned', text2: e.message }); }
    };
    const startEdit = (m) => { setMenu(null); setPicked(null); setEditing(m); setText(m.text); };
    const remove = async (m) => {
        setMenu(null);
        try {
            await deleteChat(m.id);
            change((c) => ({ ...c, messages: c.messages.filter((x) => x.id !== m.id), pinned: c.pinned?.id === m.id ? null : c.pinned }));
            if (editing?.id === m.id) { setEditing(null); setText(''); }
            Toast.show({ type: 'success', text1: 'Message deleted' });
        } catch (e) { Toast.show({ type: 'error', text1: 'Message not deleted', text2: e.message }); }
    };

    const family = chat?.family ?? familyParam ?? 'Family';
    const phone = chat?.phone;
    const ready = !!text.trim() && !!chat;
    // Newest first for the inverted list (it starts at the bottom, like every messaging app).
    const items = [...sending.map((x) => ({ id: `s${x.key}`, from: 'nurse', text: x.text, file: x.file, atMs: Number(x.key), pending: true })).reverse(),
        ...[...(chat?.messages ?? [])].reverse()];

    return (
        <View style={{ flex: 1, backgroundColor: M.surface }}>
            <BackHeader title={family} onBack={() => (router.canGoBack() ? router.back() : router.replace('/chats'))}
                right={phone ? <IconButton name="phone" label={`Call ${family}`} color={M.primary} onPress={() => Linking.openURL(`tel:${phone}`).catch(() => {})} /> : null} />

            {/* The pinned message */}
            {chat?.pinned && (
                <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12, paddingLeft: 16, paddingRight: 4, paddingVertical: 6, backgroundColor: M.surfaceLowest, borderBottomWidth: 1, borderBottomColor: M.outlineVariant }}>
                    <Icon name="pushpin" size={20} color={M.primary} filled />
                    <View style={{ flex: 1 }}>
                        <Text style={[T.labelMedium, { color: M.primary }]}>Pinned message</Text>
                        <Text style={T.bodyMedium} numberOfLines={1}>{preview(chat.pinned)}</Text>
                    </View>
                    <IconButton name="close" label="Unpin message" onPress={() => pin(chat.pinned)} />
                </View>
            )}

            <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
                {!chat && !error && <ActivityIndicator style={{ marginTop: 48 }} size="large" color={M.primary} />}
                {!chat && !!error && (
                    <View style={{ padding: 16 }}>
                        <EmptyState icon="offline" tone="error" title="Couldn't load this chat" text={error}
                            action={<Button small kind="soft" icon="refresh" title="Try again" onPress={load} style={{ marginTop: 8 }} />} />
                    </View>
                )}
                {chat && (
                    <FlatList
                        inverted
                        data={items}
                        keyExtractor={(m) => String(m.id)}
                        contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 12, flexGrow: 1 }}
                        keyboardShouldPersistTaps="handled"
                        ListEmptyComponent={
                            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, rowGap: 12, transform: [{ scaleY: -1 }] }}>
                                <Avatar name={family} size={64} />
                                <Text style={[T.titleMedium, { textAlign: 'center' }]}>Message {family}</Text>
                                <Text style={[T.bodyMedium, { textAlign: 'center' }]}>Let them know when you are on the way, or ask about the visit. They reply from the Cradlewell app. Messages are deleted after 2 days.</Text>
                            </View>
                        }
                        renderItem={({ item: m, index }) => {
                            const mine = m.from === 'nurse';
                            const older = items[index + 1];
                            const newDay = !older || !dayjs(older.atMs).isSame(m.atMs, 'day');
                            const hold = m.pending ? undefined : () => setMenu(m);
                            const soft = mine ? 'rgba(255,255,255,0.85)' : M.onSurfaceVariant;
                            return (
                                <View>
                                    {newDay && (
                                        <View style={{ alignItems: 'center', marginVertical: 12 }}>
                                            <Text style={[T.labelMedium, { color: M.onSurfaceVariant, backgroundColor: M.surfaceHigh, paddingHorizontal: 12, paddingVertical: 4, borderRadius: RADIUS.chip, overflow: 'hidden' }]}>{dayLabel(m.atMs)}</Text>
                                        </View>
                                    )}
                                    <View style={{ alignItems: mine ? 'flex-end' : 'flex-start', marginVertical: 3 }}>
                                        <Pressable onPress={hold} onLongPress={hold} delayLongPress={350} accessibilityRole="button" accessibilityHint="Opens the message options" style={{
                                            maxWidth: '82%', paddingHorizontal: 14, paddingTop: 9, paddingBottom: 7, rowGap: 2,
                                            backgroundColor: mine ? M.primary : M.surfaceLowest, borderWidth: editing?.id === m.id ? 2 : mine ? 0 : 1,
                                            borderColor: editing?.id === m.id ? M.onPrimaryContainer : M.outlineVariant,
                                            borderRadius: 18, borderBottomRightRadius: mine ? 6 : 18, borderBottomLeftRadius: mine ? 18 : 6, opacity: m.pending ? 0.7 : 1,
                                        }}>
                                            {m.file ? <FileBubble file={m.file} mine={mine} />
                                                : <Text style={[T.bodyLarge, { color: mine ? M.onPrimary : M.onSurface }]}>{m.text}</Text>}
                                            <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', columnGap: 4 }}>
                                                {m.pinned && <Icon name="pushpin" size={12} color={soft} filled />}
                                                <Text style={[T.labelMedium, T.number, { color: soft }]}>
                                                    {m.pending ? 'Sending…' : `${m.edited ? 'Edited · ' : ''}${dayjs(m.atMs).format('h:mm A')}`}
                                                </Text>
                                                {mine && !m.pending && <Icon name={m.status === 'read' || m.status === 'delivered' ? 'checks' : 'check'} size={14} color={m.status === 'read' ? '#86F7B4' : 'rgba(255,255,255,0.9)'} weight="bold" />}
                                            </View>
                                        </Pressable>
                                    </View>
                                </View>
                            );
                        }}
                    />
                )}

                {/* A picked file, waiting for Send or Remove */}
                {picked && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12, padding: 12, marginHorizontal: 12, marginBottom: 4, backgroundColor: M.surfaceLowest, borderRadius: RADIUS.card, borderWidth: 1, borderColor: M.outlineVariant }}>
                        {picked.type?.startsWith('image/')
                            ? <Image source={{ uri: picked.uri }} style={{ width: 56, height: 56, borderRadius: 10, backgroundColor: M.surfaceHigh }} />
                            : <View style={{ width: 56, height: 56, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: M.surfaceHigh }}><Icon name="file-text" size={26} color={M.onSurfaceVariant} /></View>}
                        <View style={{ flex: 1 }}>
                            <Text style={T.titleSmall ?? T.bodyLarge} numberOfLines={2}>{picked.name}</Text>
                            <Text style={[T.labelMedium, { color: M.onSurfaceVariant }]}>{sizeLabel(picked.size)}</Text>
                        </View>
                        <IconButton name="delete" label="Remove file" color={M.error} onPress={() => setPicked(null)} />
                        <Pressable onPress={sendFile} accessibilityRole="button" accessibilityLabel="Send file"
                            style={({ pressed }) => ({ height: 48, width: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? M.onPrimaryContainer : M.primary })}>
                            <Icon name="send" size={22} color={M.onPrimary} filled />
                        </Pressable>
                    </View>
                )}

                {/* Editing a message */}
                {editing && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12, paddingLeft: 16, paddingRight: 4, paddingVertical: 4, borderTopWidth: 1, borderTopColor: M.outlineVariant, backgroundColor: M.surfaceLowest }}>
                        <Icon name="edit" size={20} color={M.primary} />
                        <View style={{ flex: 1 }}>
                            <Text style={[T.labelMedium, { color: M.primary }]}>Edit message</Text>
                            <Text style={T.bodyMedium} numberOfLines={1}>{editing.text}</Text>
                        </View>
                        <IconButton name="close" label="Cancel editing" onPress={() => { setEditing(null); setText(''); }} />
                    </View>
                )}

                {/* Typing bar */}
                <View style={{ flexDirection: 'row', alignItems: 'flex-end', columnGap: 8, paddingHorizontal: 12, paddingTop: 8, paddingBottom: Math.max(insets.bottom, 8) + 4, backgroundColor: M.surface, borderTopWidth: 1, borderTopColor: M.outlineVariant }}>
                    {!editing && (
                        <Pressable onPress={attach} disabled={!chat} accessibilityRole="button" accessibilityLabel="Attach a file (up to 10 MB)"
                            style={({ pressed }) => ({ height: 48, width: 44, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: pressed ? M.surfaceHigh : 'transparent' })}>
                            <Icon name="paperclip" size={24} color={chat ? M.onSurfaceVariant : M.outline} />
                        </Pressable>
                    )}
                    <TextInput
                        underlineColorAndroid="transparent"
                        value={text}
                        onChangeText={setText}
                        placeholder="Message"
                        placeholderTextColor={M.outline}
                        multiline
                        maxLength={MAX}
                        editable={!!chat}
                        accessibilityLabel={editing ? 'Edit your message' : `Message to ${family}`}
                        style={[T.bodyLarge, { flex: 1, minHeight: 48, maxHeight: 140, paddingHorizontal: 18, paddingTop: 13, paddingBottom: 13, backgroundColor: M.surfaceLowest, borderRadius: 24, borderWidth: 1, borderColor: M.outlineVariant, textAlignVertical: 'center' }]}
                    />
                    <Pressable onPress={send} disabled={!ready} accessibilityRole="button" accessibilityLabel={editing ? 'Save edit' : 'Send'}
                        style={({ pressed }) => ({ height: 48, width: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center',
                            backgroundColor: ready ? (pressed ? M.onPrimaryContainer : M.primary) : M.surfaceHigh })}>
                        <Icon name={editing ? 'check' : 'send'} size={22} color={ready ? M.onPrimary : M.outline} filled />
                    </Pressable>
                </View>
            </KeyboardAvoidingView>

            {menu && <MessageMenu key={menu.id} message={menu} onClose={() => setMenu(null)} onPin={pin} onEdit={startEdit} onDelete={remove} />}
        </View>
    );
}
