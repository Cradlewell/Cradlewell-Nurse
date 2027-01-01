import { useRef, useState } from "react";
import { Keyboard, TextInput, View } from "react-native";
import { M, RADIUS, T } from "./ui";

const OtpInputBox = ({
    digits = 4,
    value = "",
    onChange,
    onFilled,
    error = false,
    autoFocus = false,
}) => {
    // The digit boxes, filled in by their ref callbacks below (one list, not a hook per box).
    const inputs = useRef([]);
    const focusBox = (i) => inputs.current[i]?.focus();

    // The digits shown, one per box: kept here so a cleared middle box stays empty instead of the digits shifting.
    const toCodes = (v) => Array.from({ length: digits }, (_, i) => (v || "")[i] || "");
    const [codes, setCodes] = useState(() => toCodes(value));
    // The parent changed the value (cleared it, or filled it from an SMS): follow it. Set during render, React's way
    // to follow a prop; compared as box contents, so it settles at once.
    if (toCodes(value).join("") !== codes.join("")) setCodes(toCodes(value));


    const [focusedIndex, setFocusedIndex] = useState(null);

    const handleChange = (text, index) => {
        // Sanitize input to allow only numbers
        const numericText = text.replace(/[^0-9]/g, "");

        // --- Paste Logic ---
        if (numericText.length > 1) {
            const pastedText = numericText.slice(0, digits);
            const newCodes = Array.from({ length: digits }, (_, i) => pastedText[i] || "");
            setCodes(newCodes); // Update internal state
            onChange(pastedText); // Notify parent

            if (pastedText.length === digits) {
                Keyboard.dismiss();
                onFilled?.(pastedText);
            } else {
                focusBox(pastedText.length);
            }
            return;
        }

        // --- Single Digit Logic ---
        const newCodes = [...codes];
        newCodes[index] = numericText;
        setCodes(newCodes); // Update internal state immediately for responsive UI

        const newOtpString = newCodes.join("");
        onChange(newOtpString); // Notify parent with the compact string

        // Move focus forward if a digit was entered.
        if (numericText && index < digits - 1) {
            focusBox(index + 1);
        }

        // If all digits are filled, dismiss the keyboard.
        if (newOtpString.length === digits && !newCodes.some(d => d === "")) {
            Keyboard.dismiss();
            onFilled?.(newOtpString);
        }
    };

    const handleKeyPress = ({ nativeEvent: { key } }, index) => {
        // If backspace is pressed on an empty input, focus the previous one.
        if (key === "Backspace" && !codes[index] && index > 0) {
            focusBox(index - 1);
        }
    };

    return (
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', columnGap: 12 }}>
            {Array.from({ length: digits }).map((_, index) => {
                const focused = focusedIndex === index;
                return (
                    <TextInput
                        key={index}
                        underlineColorAndroid="transparent"
                        ref={(el) => { inputs.current[index] = el; }}
                        autoFocus={autoFocus && index === 0}
                        value={codes[index]} // Value now comes from internal state
                        onChangeText={(text) => handleChange(text, index)}
                        onKeyPress={(e) => handleKeyPress(e, index)}
                        onFocus={() => setFocusedIndex(index)}
                        onBlur={() => setFocusedIndex((i) => (i === index ? null : i))}
                        maxLength={1}
                        keyboardType="numeric"
                        inputMode="numeric"
                        accessibilityLabel={`OTP digit ${index + 1} of ${digits}`}
                        style={[T.titleLarge, T.number, {
                            width: 56, height: 56, textAlign: 'center', color: M.onSurface, padding: 0,
                            borderRadius: RADIUS.inner, borderWidth: focused || error ? 2 : 1,
                            borderColor: error ? M.error : focused ? M.primary : M.outline, backgroundColor: M.surfaceLowest,
                        }]}
                    />
                );
            })}
        </View>
    );
};

export default OtpInputBox;
