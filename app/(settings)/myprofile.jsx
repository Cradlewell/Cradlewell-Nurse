import dayjs from "dayjs";
import * as FileSystem from 'expo-file-system/legacy'; // SDK 54+: the old file API lives here
import * as ImagePicker from 'expo-image-picker';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useFormik } from 'formik';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Keyboard, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Dropdown } from 'react-native-element-dropdown';
import Toast from 'react-native-toast-message';
import DateTimePicker from "react-native-ui-datepicker";
import { Icon } from '../../components/Icon';
import LoadingModal from '../../components/modals/loading';
import { BackHeader, Button, Card, IconButton, IconTile, M, RADIUS, T, useAppWidth } from '../../components/ui';
import { profileValidationSchema } from '../../constants/validation';
import { useAuth } from '../../context/authcontext';
import { AxiosServices } from '../../services/api';
import { changeDocuments, getProfileChange, sendProfileChange } from '../../services/cradlewell';
import { applyApprovedChange, base64Of, formFile, MAX_DOCS, pickDocuments, PROFILE_FIELDS } from '../../services/profilechange';

// Material outlined text field: label above, 56 high, 1px outline (2px primary when focused), error text under it.
const LABEL = [T.labelLarge, { color: M.onSurface }];
const inputBox = (focused, error) => ({
    minHeight: 56, borderRadius: RADIUS.inner, backgroundColor: M.surfaceLowest,
    borderWidth: focused || error ? 2 : 1, borderColor: error ? M.error : focused ? M.primary : M.outline,
});
function Field({ label, error, helper, prefix, editable = true, multiline, style, ...input }) {
    const [focused, setFocused] = useState(false);
    return (
        <View style={[{ rowGap: 8 }, style]}>
            <Text style={LABEL}>{label}</Text>
            <View style={[inputBox(focused, !!error), { flexDirection: 'row', alignItems: multiline ? 'flex-start' : 'center' }, !editable && { backgroundColor: M.surfaceLow, borderColor: M.outlineVariant }]}>
                {!!prefix && (
                    <View style={{ paddingHorizontal: 14, alignSelf: 'stretch', justifyContent: 'center', borderRightWidth: 1, borderRightColor: M.outlineVariant }}>
                        <Text style={[T.bodyLarge, { color: editable ? M.onSurface : M.onSurfaceVariant }]}>{prefix}</Text>
                    </View>
                )}
                <TextInput
                    {...input}
                    editable={editable}
                    multiline={multiline}
                    textAlignVertical={multiline ? 'top' : 'center'}
                    accessibilityLabel={label}
                    placeholderTextColor={M.onSurfaceVariant}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    style={[T.bodyLarge, { flex: 1, paddingHorizontal: 16, paddingVertical: multiline ? 14 : 0, minHeight: multiline ? 112 : 52, color: editable ? M.onSurface : M.onSurfaceVariant }]}
                />
            </View>
            {!!helper && !error && <Text style={T.bodyMedium}>{helper}</Text>}
            {!!error && <Text style={[T.bodyMedium, { color: M.error }]}>{error}</Text>}
        </View>
    );
}

// Her changes do not count until the care team approves them (nurse server, Profile edits). This card says where her
// latest change is: waiting (with what she changed), approved (being saved now) or not approved (with their note).
const LABELS = { fullName: 'Full name', email: 'Email', gender: 'Gender', dob: 'Date of birth', qualification: 'Qualification',
    specialization: 'Specialization', experience: 'Experience', address: 'Address', photo: 'Photo', documents: 'Documents' };
const shown = (k, v) => (!v ? '–' : k === 'dob' ? dayjs(v).format('DD-MM-YYYY') : k === 'experience' ? `${v} years` : v);
function ChangeCard({ change, onRetry }) {
    if (!change || change.error) {
        return change?.error ? (
            <Card pad={16} gap={12} style={{ marginBottom: 16 }}>
                <Text style={T.titleSmall}>Could not check your profile changes</Text>
                <Text style={T.bodyMedium}>{change.error}</Text>
                <Button small kind="outline" icon="refresh" title="Try again" onPress={onRetry} />
            </Card>
        ) : null;
    }
    const c = change.change;
    if (change.state === 'pending') {
        return (
            <Card tone="warning" pad={16} gap={12} style={{ marginBottom: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
                    <IconTile name="hourglass" tone="warning" size={40} filled />
                    <Text style={[T.titleMedium, { flex: 1 }]}>Changes waiting for approval</Text>
                </View>
                <Text style={[T.bodyMedium, { color: M.onSurface }]}>Your profile stays as it is until Cradlewell admin approves. Sending new changes replaces these.</Text>
                {c.changed.map((k) => (
                    <View key={k} style={{ rowGap: 2 }}>
                        <Text style={[T.labelLarge, { color: M.onSurface }]}>{LABELS[k] ?? k}</Text>
                        <Text style={[T.bodyMedium, { color: M.onSurface }]}>{k === 'photo' ? 'New photo' : k === 'documents'
                            ? c.after.documents.map((d) => d.name).join(', ')
                            : `${shown(k, c.before.fields[k])}  →  ${shown(k, c.after.fields[k])}`}</Text>
                    </View>
                ))}
                <Button small kind="outline" icon="refresh" title="Check again" onPress={onRetry} />
            </Card>
        );
    }
    if (change.state === 'approved') {
        return (
            <Card tone="success" pad={16} style={{ marginBottom: 16, flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
                <ActivityIndicator color={M.onSuccessContainer} />
                <Text style={[T.bodyMedium, { color: M.onSurface, flex: 1 }]}>Cradlewell admin approved your changes. Saving them to your profile…</Text>
            </Card>
        );
    }
    if (change.state === 'rejected') {
        return (
            <Card tone="error" pad={16} gap={12} style={{ marginBottom: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12 }}>
                    <IconTile name="x-circle" tone="error" size={40} filled />
                    <Text style={[T.titleMedium, { flex: 1 }]}>Changes not approved</Text>
                </View>
                <Text style={[T.bodyMedium, { color: M.onSurface }]}>{`Your profile was not changed.${c.note ? ` Reason: ${c.note}` : ''} You can edit and send again.`}</Text>
            </Card>
        );
    }
    return null;
}

// A file as base64 for the nurse server: a file on the phone, or one already on her profile (downloaded first).

const MyProfile = () => {
    const width = useAppWidth();
    // mode=create: a new nurse, straight after her first sign-in. She fills in everything (no approval needed for
    // that); then the app waits until the care team approves her account.
    const creating = useLocalSearchParams().mode === 'create';
    const [genderFocus, setGenderFocus] = useState(false);

    const [open, setOpen] = useState(false);
    const [date, setDate] = useState(null);
    const [selectedDocs, setSelectedDocs] = useState([]);
    const { phoneNumber, nurseLogout } = useAuth();
    const [image, setImage] = useState({});
    const [userImage, setUserImage] = useState('');
    const [data, setData] = useState({});
    const [isLoading, setIsLoading] = useState(false);

    const [imageError, setImageError] = useState(false);
    const [documentError, setDocumentError] = useState(false);
    const [errorImage, setErrorImage] = useState(false);

    // Changes wait for the care team's approval (nurse server: profile-change); an approved one is saved here.
    const [change, setChange] = useState(null);
    const [reload, setReload] = useState(0);
    const checkChange = () => {
        getProfileChange().then(setChange, (e) => setChange({ error: e.message }));
    };
    useEffect(() => {
        if (creating) return;
        let live = true;
        getProfileChange().then(async (c) => {
            if (!live) return;
            setChange(c);
            if (c.state !== 'approved') return;
            try {
                if (await applyApprovedChange()) {
                    Toast.show({ type: 'success', text1: 'Your approved profile changes are saved' });
                    setReload((n) => n + 1); // show the saved details
                }
                if (live) setChange(await getProfileChange());
            } catch (e) { if (live) setChange({ error: e.message }); }
        }, (e) => live && setChange({ error: e.message }));
        return () => { live = false; };
    }, [creating]);
    const saving = change?.state === 'approved';


    const { values, errors, touched, setFieldValue, handleSubmit } = useFormik({
        initialValues: {
            fullName: data?.fullName || "",
            email: data?.email || "",
            aadharNumber: data?.aadhaarNumber || "",
            gender: data?.gender || "",
            dob: data?.dob || "",
            qualification: data?.qualification || "",
            specialization: data?.specialization || "",
            experience: data?.experience || "",
            preferredWorkingHours: data?.preferredWorkingHours || "",
            time: data?.time || "",
            address: data?.address || "",
        },
        enableReinitialize: true,
        validationSchema: profileValidationSchema,
        onSubmit: async () => {
            try {
                setIsLoading(true);
                if (!(Object.keys(image).length > 0 || userImage)) {
                    console.log('[profile debug] no photo in the form state', JSON.stringify(Object.keys(image)));
                    setImageError(true);
                    return;
                }
                if (selectedDocs?.length === 0) {
                    setDocumentError(true);
                    return;
                }
                const formdata = new FormData();
                if (image?.uri) formdata.append("image", await formFile(image));
                formdata.append('fullName', values.fullName);
                formdata.append('email', values.email);
                formdata.append('aadhaarNumber', values.aadharNumber);
                formdata.append('gender', values.gender);
                formdata.append('dob', values.dob);
                formdata.append('qualification', values.qualification);
                formdata.append('specialization', values.specialization);
                formdata.append('experience', values.experience);
                formdata.append('preferredWorkingHours', values.preferredWorkingHours);
                formdata.append('time', values.time);
                formdata.append('address', values.address);
                for (const doc of selectedDocs) if (!doc.path) formdata.append("document", await formFile(doc));

                if (creating) {
                    // DEBUG (remove): what goes to the sign-in server, names and files only, never her details.
                    if (formdata.entries) console.log('[profile debug] sending', JSON.stringify([...formdata.entries()].map(([k, v]) => [k, typeof File !== 'undefined' && v instanceof File ? `File name=${v.name} type=${v.type} size=${v.size}` : v && typeof v === 'object' ? `object name=${v.name} type=${v.type}` : `text(${String(v).length})`])));
                    const res = await AxiosServices.request('/nurse/create-nurse-profile', 'POST', formdata);
                    if (res?.status === 200) router.replace('/access'); // shows "Profile submitted" until approved
                    return;
                }
                // Not saved to her profile yet: sent to the care team, with what her profile shows now, for approval.
                const now = Object.fromEntries(PROFILE_FIELDS.map((k) => [k, String(data?.[k] ?? '')]));
                const next = Object.fromEntries(PROFILE_FIELDS.map((k) => [k, String(values[k] ?? '')]));
                // Documents: the ones on her profile she kept (paths) and new ones she picked (sent as files).
                const kept = data?.document ?? [];
                const keep = selectedDocs.filter((d) => d.path).map((d) => d.path), added = selectedDocs.filter((d) => !d.path);
                const docsChanged = added.length > 0 || keep.length !== kept.length;
                const photo = image?.uri ? await base64Of(image) : undefined;
                // The first new document goes with the change, the others one at a time after it (one per request).
                const [first, ...rest] = added;
                const documents = docsChanged ? (first ? [await base64Of(first)] : []) : undefined;
                if (!photo && !docsChanged && PROFILE_FIELDS.every((k) => now[k].trim() === next[k].trim())) {
                    Toast.show({ type: 'info', text1: 'You have not changed anything' });
                    return;
                }
                let sent = await sendProfileChange({ before: { fields: now, photo: data?.image ?? null, documents: kept }, after: { fields: next, ...(docsChanged ? { keep } : {}) }, photo, documents });
                for (const d of rest) sent = await changeDocuments({ add: [await base64Of(d)] });
                setChange(sent);
                setImage({}); // the new photo is with the request now
                Toast.show({ type: 'success', text1: 'Sent for approval', text2: 'Your profile changes once Cradlewell admin approves.' });
            } catch (err) {
                console.log(err);
                const status = err?.response?.status;
                Toast.show({ type: 'error', text1: err?.response?.data?.message || (status ? `Could not load or save the profile (error ${status})` : "Network Error") });
            } finally {
                setIsLoading(false);
            }
        },
    });


    useEffect(() => {
        if (creating) return; // nothing to load yet
        const fetchNurse = async () => {
            try {
                setIsLoading(true);
                const res = await AxiosServices.request('/nurse/get-nurse', 'GET');
                if (res?.status === 200) {
                    setData(res?.data?.profile);
                    setUserImage(res?.data?.profile?.image);
                    setDate(res?.data?.profile?.dob);
                    if (res?.data?.profile?.document) {
                        setSelectedDocs(
                            res?.data?.profile?.document.map((doc, idx) => ({
                                uri: `${process.env.EXPO_PUBLIC_URL}${doc}`,
                                path: doc, // on her profile already
                                type: "application/pdf", // or detect from extension
                                name: doc.split("/").pop() || `doc_${idx}.pdf`,
                            }))
                        );
                    }
                }
            } catch (err) {
                console.log(err);
                const status = err?.response?.status;
                Toast.show({ type: 'error', text1: err?.response?.data?.message || (status ? `Could not load or save the profile (error ${status})` : "Network Error") });
            } finally {
                setIsLoading(false);
            }
        }
        fetchNurse();
    }, [creating, reload])


    const genders = [
        { gender: 'Male', value: 'Male' },
        { gender: 'Female', value: 'Female' },
        { gender: 'Other', value: 'Other' },
    ]

    const pickImage = async () => {
        try {
            let result = await ImagePicker.launchImageLibraryAsync({
                mediaTypes: ImagePicker.MediaTypeOptions.Images,
                quality: 1,
                allowsEditing: true,
                aspect: [9, 9],
                allowsMultipleSelection: false,
            });

            if (!result.canceled) {
                const asset = result.assets[0];
                const { uri } = asset;

                // iOS: fileName and mimeType are often missing
                const fileName =
                    asset.fileName || uri.split("/").pop() || `image_${Date.now()}.jpg`;
                const type =
                    asset.mimeType ||
                    (fileName.endsWith(".png") ? "image/png" : "image/jpeg");

                // iOS: fileSize is not provided → get it manually
                let fileSize = asset.fileSize;
                if (!fileSize) {
                    const fileInfo = await FileSystem.getInfoAsync(uri);
                    fileSize = fileInfo.size;
                }

                if (fileSize > 5 * 1024 * 1024) {
                    return Toast.show({
                        type: "error",
                        text1: "Image should be less than 5MB",
                    });
                }

                const imageData = {
                    uri,
                    type,
                    name: fileName,
                };

                setImage(imageData);
            }
        } catch (err) {
            console.log("Image Picker Error:", err);
            Toast.show({ type: "error", text1: "Something went wrong" });
        } finally {
            setImageError(false);
        }
    };

    // Adds to the documents she has chosen (up to MAX_DOCS); the same file twice is added once.
    const pickDocument = async () => {
        try {
            const files = await pickDocuments(MAX_DOCS - selectedDocs.length);
            setSelectedDocs((docs) => [...docs, ...files.filter((f) => !docs.some((d) => d.name === f.name && d.size === f.size))].slice(0, MAX_DOCS));
        } catch (err) {
            console.log("Document Picker Error:", err);
            Toast.show({ type: "error", text1: "Something went wrong" });
        } finally {
            setDocumentError(false);
        }
    };

    const delDocument = (id) => {
        setSelectedDocs(selectedDocs.filter((doc, idx) => idx !== id));
    };

    // Leaving Create profile signs her out: she comes back to it at the next sign-in.
    const leaveCreate = async () => {
        await nurseLogout();
        router.replace('/(auth)');
    };

    const dropdownText = [T.bodyLarge, { color: M.onSurface }];
    const errText = (msg) => <Text style={[T.bodyMedium, { color: M.error }]}>{msg}</Text>;
    const avatarSize = width * 0.2;
    const avatarBadge = (
        <View style={{ position: 'absolute', bottom: -2, right: -2, backgroundColor: M.surfaceLowest, borderRadius: 12 }}>
            <Icon name="camera-alt" size={20} color={M.primary} filled />
        </View>
    );

    return (
        <>
            <Stack.Screen options={{
                header: () => (
                    <BackHeader title={creating ? 'Create your profile' : 'My Profile Details'}
                        onBack={creating ? leaveCreate : () => router.back()} />
                ),
                contentStyle: { backgroundColor: M.surface },
            }} />
            <KeyboardAvoidingView
                keyboardVerticalOffset={10} // safer offset
                behavior={Platform.OS === "ios" ? "padding" : "height"}
                style={{ flex: 1, backgroundColor: M.surface }}
            >
                <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 16 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
                    {creating ? (
                        <Text style={[T.bodyLarge, { color: M.onSurfaceVariant, marginBottom: 16 }]}>
                            Tell us about yourself. Cradlewell admin checks your details and documents before you can start.
                        </Text>
                    ) : (
                        <ChangeCard change={change} onRetry={checkChange} />
                    )}
                    {/* Read-only only while an approved change is being saved. */}
                    <View pointerEvents={saving ? 'none' : 'auto'}>
                    <Card pad={20} gap={16}>
                        <Text style={T.titleMedium}>Personal Information</Text>
                        <View style={{ backgroundColor: M.surfaceLow, rowGap: 12, paddingVertical: 20, borderRadius: RADIUS.inner, alignItems: 'center', width: '100%' }}>
                            <Pressable onPress={pickImage} accessibilityRole="button" accessibilityLabel="Upload your image"
                                style={{ height: avatarSize, width: avatarSize, borderRadius: avatarSize / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: M.secondaryContainer }}>
                                {Object.keys(image).length > 0 ? (
                                    <Image style={{ height: avatarSize, width: avatarSize, borderRadius: avatarSize / 2 }} source={{ uri: image.uri }} />
                                ) : !errorImage && userImage ? (
                                    <Image style={{ height: avatarSize, width: avatarSize, borderRadius: avatarSize / 2 }} source={{ uri: `${process.env.EXPO_PUBLIC_URL}${userImage}` }} onError={() => setErrorImage(true)} />
                                ) : (
                                    <Icon name="user" size={avatarSize * 0.45} color={M.onSecondaryContainer} />
                                )}
                                {avatarBadge}
                            </Pressable>
                            <Text style={[T.bodyMedium, { color: M.onSurface }]}>Upload your image here *</Text>
                            {imageError && errText('Please select an image to upload')}
                        </View>
                        <Field label="Full Name *" value={values.fullName} placeholder="Enter your name"
                            onChangeText={(text) => setFieldValue('fullName', text)}
                            error={errors?.fullName && touched?.fullName ? errors.fullName : null} />
                        <Field label="Mobile Number" prefix="+91" value={phoneNumber} editable={false} helper="Non-editable" />
                        <Field label="Email ID *" value={values.email} placeholder="Enter your email" keyboardType="email-address" autoCapitalize="none"
                            onChangeText={(text) => setFieldValue('email', text)}
                            error={errors?.email && touched?.email ? errors.email : null} />
                        <Field label="Aadhaar Number *" value={values.aadharNumber} placeholder="12-digit number" editable={creating}
                            keyboardType="number-pad" maxLength={12} onChangeText={(text) => setFieldValue('aadharNumber', text.replace(/[^0-9]/g, ''))}
                            error={errors?.aadharNumber && touched?.aadharNumber ? errors.aadharNumber : null} />
                        <View style={{ flexDirection: 'row', columnGap: 16 }}>
                            <View style={{ flex: 1, rowGap: 8 }}>
                                <Text style={LABEL}>Gender *</Text>
                                <Dropdown
                                    data={genders}
                                    style={[inputBox(genderFocus, errors?.gender && touched?.gender), { paddingHorizontal: 16 }]}
                                    placeholderStyle={[T.bodyLarge, { color: M.onSurfaceVariant }]}
                                    selectedTextStyle={dropdownText}
                                    itemTextStyle={dropdownText}
                                    activeColor={M.secondaryContainer}
                                    containerStyle={{ marginTop: 8, borderRadius: RADIUS.inner, backgroundColor: M.surfaceLowest }}
                                    renderRightIcon={() => <Icon name="chevron-down" size={20} color={M.onSurfaceVariant} />}
                                    labelField="gender"
                                    valueField="value"
                                    placeholder={!genderFocus ? 'Select Gender' : ''}
                                    value={values.gender}
                                    onFocus={() => setGenderFocus(true)}
                                    onBlur={() => setGenderFocus(false)}
                                    onChange={(item) => {
                                        setFieldValue('gender', item.value);
                                        setGenderFocus(false);
                                    }}
                                />
                                {errors?.gender && touched?.gender && errText(errors.gender)}
                            </View>
                            <View style={{ flex: 1, rowGap: 8 }}>
                                <Text style={LABEL}>Date of Birth *</Text>
                                <Pressable
                                    onPress={() => setOpen(!open)}
                                    accessibilityRole="button"
                                    accessibilityLabel="Date of Birth"
                                    style={[inputBox(open, errors?.dob && touched?.dob), { paddingHorizontal: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }]}
                                >
                                    <Text style={[T.bodyLarge, T.number, { color: date ? M.onSurface : M.onSurfaceVariant }]}>
                                        {date ? dayjs(date).format("DD-MM-YYYY") : "dd-mm-yyyy"}
                                    </Text>
                                    <Icon name="calendar" size={20} color={M.onSurfaceVariant} />
                                </Pressable>
                                {errors?.dob && touched?.dob && errText(errors.dob)}
                            </View>
                        </View>
                        {/* Dropdown-style inline calendar */}
                        {open && (
                            <View style={{ backgroundColor: M.surfaceLowest, borderRadius: RADIUS.inner, borderWidth: 1, borderColor: M.outlineVariant, padding: 8 }}>
                                <DateTimePicker
                                    mode="single"
                                    maxDate={dayjs()}
                                    date={date ? dayjs(date) : undefined}
                                    styles={{
                                        selected: {
                                            backgroundColor: M.primary,
                                            borderRadius: 999
                                        },
                                        selected_label: {
                                            color: M.onPrimary,
                                            fontFamily: 'jakartaMedium'
                                        }
                                    }}
                                    components={{
                                        IconPrev: <Icon name="chevron-left" size={20} color={M.primary} />,
                                        IconNext: <Icon name="chevron-right" size={20} color={M.primary} />
                                    }}
                                    onChange={(params) => {
                                        setDate(params.date);
                                        setFieldValue('dob', dayjs(params.date).format("YYYY-MM-DD"));
                                        setOpen(false);
                                    }}
                                />
                            </View>
                        )}
                    </Card>
                    <Card pad={20} gap={16} style={{ marginTop: 16 }}>
                        <Text style={T.titleMedium}>Professional Information</Text>
                        <Field label="Qualification *" value={values.qualification} placeholder="For example: GNM, B.Sc Nursing"
                            onChangeText={(text) => setFieldValue('qualification', text)}
                            error={errors?.qualification && touched?.qualification ? errors.qualification : null} />
                        <View style={{ flexDirection: 'row', columnGap: 16 }}>
                            <Field label="Specialization *" value={values.specialization} placeholder="Newborn care" style={{ flex: 1 }}
                                onChangeText={(text) => setFieldValue('specialization', text)}
                                error={errors?.specialization && touched?.specialization ? errors.specialization : null} />
                            <Field label="Experience *" value={values.experience} placeholder="Years" maxLength={2} keyboardType='number-pad' style={{ flex: 1 }}
                                onChangeText={(text) => {
                                    const sanitized = text.replace(/[^0-9]/g, '');
                                    setFieldValue('experience', sanitized)
                                    if (sanitized.length === 2) Keyboard.dismiss();
                                }}
                                error={errors?.experience && touched?.experience ? errors.experience : null} />
                        </View>
                        {/* Working hours and the time slot go together and are set by the care team (the sign-in server has no
                            list of slots to choose from), so they are shown here, not changed. */}
                        {!creating && <View style={{ flexDirection: 'row', columnGap: 16 }}>
                            <Field label="Working hours" value={values.preferredWorkingHours ? `${values.preferredWorkingHours} hours` : '–'} editable={false} style={{ flex: 1 }} />
                            <Field label="Time slot" value={values.time || '–'} editable={false} style={{ flex: 1 }} />
                        </View>}
                        <Text style={[T.bodyMedium, { marginTop: creating ? 0 : -8 }]}>{creating
                            ? 'Cradlewell admin sets your working hours and time slot after approving you.'
                            : 'To change your working hours or time slot, contact Cradlewell admin.'}</Text>
                        <Field label="Address *" value={values.address} placeholder="House, street, area, city" multiline numberOfLines={4}
                            onChangeText={(text) => setFieldValue('address', text)}
                            error={errors?.address && touched?.address ? errors.address : null} />
                        <View style={{ rowGap: 8 }}>
                            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                                <Text style={LABEL}>Documents *</Text>
                                <Text style={[T.bodyMedium, T.number]}>{selectedDocs.length} of {MAX_DOCS}</Text>
                            </View>
                            <Pressable onPress={pickDocument} accessibilityRole="button" accessibilityLabel={selectedDocs.length ? 'Add more documents' : 'Upload documents'}
                                style={{ backgroundColor: M.surfaceLow, flexDirection: 'row', columnGap: 12, justifyContent: 'center', alignItems: 'center', paddingVertical: 40, borderWidth: 1, borderStyle: 'dashed', borderColor: documentError ? M.error : M.outline, borderRadius: RADIUS.inner, width: '100%' }}>
                                <Icon name="upload" size={22} color={M.primary} />
                                <Text style={[T.labelLarge, { color: M.primary }]}>{selectedDocs.length ? 'Add more documents' : 'Upload here'}</Text>
                            </Pressable>
                            <Text style={T.bodyMedium}>File format: JPG, PNG, PDF, DOC & DOCX{'\n'}Up to {MAX_DOCS} documents, each under 10 MB</Text>
                        </View>
                        {(selectedDocs?.length > 0 && !selectedDocs.includes(null)) && selectedDocs.map((doc, idx) => (
                            <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', columnGap: 12, backgroundColor: M.surfaceLowest, borderRadius: RADIUS.inner, borderWidth: 1, borderColor: M.outlineVariant, paddingLeft: 12, paddingVertical: 4 }}>
                                <IconTile name="file-text" tone="primary" size={36} />
                                <Text style={[T.bodyMedium, { color: M.onSurface, flex: 1 }]} numberOfLines={2}>{doc.name || doc}</Text>
                                <IconButton name="cross" label="Remove document" color={M.error} onPress={() => delDocument(idx)} />
                            </View>
                        ))}
                        {documentError && errText('Select at least one document')}
                        {(imageError) && (
                            <Text style={[T.bodyMedium, { color: M.error, textAlign: 'center' }]}>Some required fields are missing!</Text>
                        )}
                    </Card>
                    </View>
                    {!creating && <Text style={[T.bodyMedium, { marginTop: 20, textAlign: 'center' }]}>Changes are saved to your profile only after Cradlewell admin approves them.</Text>}
                    <Button title={creating ? 'Create profile' : 'Send for approval'} icon="check" disabled={isLoading || saving} onPress={handleSubmit}
                        style={{ marginTop: creating ? 24 : 12, marginBottom: 80 }} />
                </ScrollView >
            </KeyboardAvoidingView>
            <LoadingModal loadingModalVisible={isLoading} />
        </>
    )
}

export default MyProfile
