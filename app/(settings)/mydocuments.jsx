import * as FileSystem from 'expo-file-system/legacy'; // SDK 54+: the old file API lives here
import { router, Stack } from 'expo-router';
import * as Sharing from 'expo-sharing';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useState } from 'react';
import { Platform, ScrollView, Text, View } from 'react-native';
import { Icon } from '../../components/Icon';
import Toast from 'react-native-toast-message';
import LoadingModal from '../../components/modals/loading';
import ModableModal from '../../components/modals/modable';
import { BackHeader, Button, Card, EmptyState, IconButton, IconTile, M, T } from '../../components/ui';
import { useBackClose } from '../../components/BackButton';
import { AxiosServices } from '../../services/api';
import { getProfileChange } from '../../services/cradlewell';
import { applyApprovedChange, MAX_DOCS, pickDocuments, sendDocumentDelete, sendNewDocuments, takeBackDocument } from '../../services/profilechange';

// What her latest change does to her documents: added (new files) and removed (on her profile, not kept). Shown while
// Cradlewell admin decides (not approved comes as a notification). Approved ones are saved to her profile by the app.
// Each item: { kind: 'Add' | 'Delete', name, file? (a new file), path? (one on her profile) }, for taking it back.
function docChanges(change) {
    if (!change?.after?.documents) return { added: [], removed: [], total: null };
    const kept = new Set(change.after.documents.filter((d) => d.kept).map((d) => d.path));
    return { added: change.after.documents.filter((d) => !d.kept).map((d) => ({ kind: 'Add', name: d.name, file: d.file })),
        removed: change.before.documents.filter((d) => !kept.has(d.path)).map((d) => ({ kind: 'Delete', name: d.name, path: d.path })),
        total: change.after.documents.length };
}

const OUTLINED = { borderWidth: 1, borderColor: M.outlineVariant, elevation: 0, shadowOpacity: 0 };
// One line of a list with a remove button (a picked file, or something waiting for approval).
function ItemRow({ label, name, onRemove, removeLabel }) {
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
            <Icon name="file-text" size={18} color={M.onSurfaceVariant} />
            <Text style={[T.bodyMedium, { flex: 1, color: M.onSurface }]} numberOfLines={1}>
                {!!label && <Text style={{ fontFamily: 'jakartaBold' }}>{label}: </Text>}{name}
            </Text>
            {!!onRemove && <IconButton name="cross" label={removeLabel} color={M.error} onPress={onRemove} />}
        </View>
    );
}

const Mydocuments = () => {
    const [selected, setSelected] = useState(null);
    const [documents, setDocuments] = useState([]);
    const [visible, setModalVisible] = useState(false);
    const [isLoading, setIsLoading] = useState(true); // the list loads when the screen opens
    const [change, setChange] = useState(null); // her latest profile change { state, change }
    const loadChange = () => getProfileChange().then(setChange, () => setChange(null));

    // Callers that reload show the spinner first (delete does); on opening it is already showing.
    const fetchDocuments = () => AxiosServices.request('/nurse/get-nurse-docs', 'GET')
        .then((res) => { if (res?.status === 200) setDocuments(res?.data?.document); },
            (err) => {
                console.log(err);
                Toast.show({ type: 'error', text1: err?.response?.data?.message || "Network Error" });
            })
        .finally(() => setIsLoading(false));

    useEffect(() => {
        fetchDocuments();
        // Documents admin approved are saved to her profile first (if that has not happened yet), then shown.
        applyApprovedChange().then((saved) => { if (saved) fetchDocuments(); }, () => {}).finally(loadChange);
    }, []);

    // Add documents: she picks files (several at once, or more with Add more), checks the list, then Send sends them
    // to Cradlewell admin; they appear in her documents once approved. Cancel drops the picked files.
    const [picked, setPicked] = useState([]);
    useBackClose(picked.length > 0, () => setPicked([])); // Back: the chosen files are dropped first, like Cancel
    const pickMore = async () => {
        try {
            const files = await pickDocuments(MAX_DOCS - total - picked.length);
            setPicked((now) => [...now, ...files.filter((f) => !now.some((d) => d.name === f.name && d.size === f.size))]);
        } catch (err) {
            Toast.show({ type: 'error', text1: err?.message || 'Could not open your files' });
        }
    };
    const run = async (work, done) => {
        try {
            setIsLoading(true);
            await work();
            await loadChange();
            if (done) Toast.show({ type: 'success', ...done });
        } catch (err) {
            Toast.show({ type: 'error', text1: err?.message || 'Could not send your request' });
        } finally {
            setIsLoading(false);
        }
    };
    const sendPicked = () => run(async () => { await sendNewDocuments(picked); setPicked([]); },
        { text1: 'Sent for approval', text2: 'Your documents are added once Cradlewell admin approves.' });
    const takeBack = (d) => run(() => takeBackDocument(d), { text1: d.kind === 'Add' ? 'Document taken back' : 'Delete taken back' });


    const handleSubmit = async () => {
        try {
            setIsLoading(true)
            // Not deleted yet: Cradlewell admin approves first, then the app removes it from her profile.
            await sendDocumentDelete(documents[selected]);
            setModalVisible(false);
            await loadChange();
            Toast.show({ type: 'success', text1: 'Sent for approval', text2: 'The document is deleted once Cradlewell admin approves.' });
        } catch (err) {
            setModalVisible(false);
            Toast.show({ type: 'error', text1: err?.message || 'Could not send your request' });
            console.log(err);
        } finally {
            setIsLoading(false);
        }
    };


    const handleView = async (url) => {
        try {
            await WebBrowser.openBrowserAsync(`${process.env.EXPO_PUBLIC_URL}${url}`);
        } catch (err) {
            Toast.show({ type: 'error', text1: err })
        }
    }

    const handleDownload = async (url) => {
        try {
            const fileName = url.split('/').pop();
            const fileUri = FileSystem.documentDirectory + fileName;
            const { uri } = await FileSystem.downloadAsync(`${process.env.EXPO_PUBLIC_URL}${url}`, fileUri);


            if (Platform.OS === 'android') {
                const { StorageAccessFramework } = FileSystem;
                const permissions = await StorageAccessFramework.requestDirectoryPermissionsAsync();

                if (permissions.granted) {
                    const base64 = await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64 });

                    const newUri = await StorageAccessFramework.createFileAsync(permissions.directoryUri, fileName, "application/octet-stream");

                    await FileSystem.writeAsStringAsync(newUri, base64, { encoding: FileSystem.EncodingType.Base64 });

                    Toast.show({ type: 'success', text1: 'Document saved successfully' });
                }
                else Toast.show({ type: 'info', text1: 'Please select a directory to save' });
            }
            if (Platform.OS === "ios") {
                if (!(await Sharing.isAvailableAsync())) {
                    Toast.show({ type: 'error', text1: "Sharing is not available on this device" });
                    return;
                }

                await Sharing.shareAsync(uri);
            }
        } catch (err) {
            console.log(err)
            Toast.show({ type: 'error', text1: err?.response?.data?.message });
        }
    }
    const hasDocs = !documents.includes(null) && documents.length > 0;
    const count = hasDocs ? documents.length : 0;
    const pending = change?.state === 'pending', saving = change?.state === 'approved';
    const { added, removed, total: after } = docChanges(change?.change);
    const changes = [...added, ...removed];
    const total = (pending || saving) && after !== null ? after : count; // her documents once what waits is approved
    const deleting = new Set(pending ? removed.map((d) => d.path) : []);
    const room = MAX_DOCS - total - picked.length;

    return (
        <>
            <Stack.Screen options={{
                header: () => <BackHeader title="My Documents" onBack={() => router.back()} />,
                contentStyle: { backgroundColor: M.surface },
            }} />
            <View style={{ flex: 1, backgroundColor: M.surface }}>
                <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ rowGap: 12, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 50 }}>
                    {hasDocs ? documents?.map((doc, idx) => (
                        <Card key={idx} pad={0}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 16, paddingLeft: 16, paddingRight: 4, paddingVertical: 12 }}>
                                <IconTile name="file-text" tone="primary" />
                                <View style={{ flex: 1, rowGap: 2 }}>
                                    <Text style={T.bodyLarge} numberOfLines={2}>{doc.split('/').slice(-1)}</Text>
                                    {deleting.has(doc) && <Text style={[T.labelMedium, { color: M.error }]}>Waiting to be deleted</Text>}
                                </View>
                                <IconButton name="delete" label="Delete document" color={M.error} onPress={() => {
                                    if (isLoading) return;
                                    if (saving) { Toast.show({ type: 'info', text1: 'Your approved changes are being saved. Try again in a minute.' }); return; }
                                    if (deleting.has(doc)) { Toast.show({ type: 'info', text1: 'This document is already waiting to be deleted' }); return; }
                                    setModalVisible(true);
                                    setSelected(idx);
                                }} />
                            </View>
                            <View style={{ flexDirection: 'row', columnGap: 8, paddingHorizontal: 16, paddingBottom: 12 }}>
                                <Button title="View" icon="eye" kind="soft" small onPress={() => handleView(doc)} />
                                <Button title="Download" icon="download" kind="outline" small onPress={() => handleDownload(doc)} />
                            </View>
                        </Card>
                    )) : (
                        <EmptyState icon="files" title="No Documents were uploaded." />
                    )}

                    {/* New documents waiting for approval, or not approved */}
                    {(pending || saving) && changes.length > 0 && (
                        <Card gap={6} style={OUTLINED}>
                            <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 8 }}>
                                <Icon name="hourglass" size={18} color={M.onSurfaceVariant} />
                                <Text style={T.titleMedium}>Waiting for approval</Text>
                            </View>
                            {changes.map((d) => <ItemRow key={d.kind + (d.file ?? d.path)} label={d.kind} name={d.name}
                                onRemove={pending ? () => takeBack(d) : null} removeLabel={`Take back: ${d.kind} ${d.name}`} />)}
                            <Text style={T.bodyMedium}>{saving ? 'Approved. Updating your documents…' : 'Your documents change once Cradlewell admin approves. Tap ✕ to take one back.'}</Text>
                        </Card>
                    )}
                    {/* Not approved: no card here; she gets a notification instead (nurse server, Profile edits). */}

                    {/* Files she picked, not sent yet: remove any, add more, cancel or send */}
                    {picked.length > 0 ? (
                        <Card gap={6} style={OUTLINED}>
                            <Text style={T.titleMedium}>{picked.length === 1 ? '1 document to send' : `${picked.length} documents to send`}</Text>
                            {picked.map((d, i) => <ItemRow key={d.name + i} name={d.name} removeLabel={`Remove ${d.name}`}
                                onRemove={() => setPicked((now) => now.filter((_, j) => j !== i))} />)}
                            <View style={{ flexDirection: 'row', columnGap: 8, marginTop: 8 }}>
                                <Button title="Add more" icon="upload" kind="outline" small disabled={room <= 0 || saving} onPress={pickMore} style={{ flex: 1 }} />
                                <Button title="Cancel" kind="text" small onPress={() => setPicked([])} style={{ flex: 1 }} />
                            </View>
                            <Button title="Send for approval" icon="check" disabled={saving} onPress={sendPicked} />
                        </Card>
                    ) : (
                        <Button title="Add documents" icon="upload" kind="outline" disabled={room <= 0 || saving} onPress={pickMore} />
                    )}
                    <Text style={[T.bodyMedium, { textAlign: 'center' }]}>
                        {saving ? 'Your approved changes are being saved. You can add more in a minute.'
                            : room <= 0 ? `That makes ${MAX_DOCS} documents, the most allowed. Delete one to add another.`
                                : `${total + picked.length} of ${MAX_DOCS} documents. PDF, JPG, PNG, DOC or DOCX, each under 10 MB. Adding or deleting needs approval.`}
                    </Text>
                </ScrollView>
            </View>
            <ModableModal visible={visible} setModalVisible={setModalVisible} onSubmit={handleSubmit} title={'Delete this document?'} description='Cradlewell admin must approve first. The document stays until then.' btnOneTitle='Send for approval' btnTwoTitle='Cancel' />
            <LoadingModal loadingModalVisible={isLoading} />
        </>
    )
}

export default Mydocuments