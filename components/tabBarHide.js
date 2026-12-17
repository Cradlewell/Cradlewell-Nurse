// When the bottom tab bar steps out of the way:
// - on a tab other than Home, a tap on anything on the page hides it until she leaves that tab;
// - anywhere, it is away while the keyboard is open.
// Scrolling never hides it, and just selecting a tab keeps it.
import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

const SLOP = 10; // a finger that moves more than this is scrolling, not tapping
let hidden = false;
let typing = false;
let pinned = false;
let onBar = false;
let start = null; // where the current touch began
const subs = new Set();

const show = () => {
    const v = typing || pinned;
    if (v === hidden) return;
    hidden = v;
    subs.forEach((f) => f(v));
};

// The tab bar marks its own touches first (they bubble up to the page next), so tapping a tab is not a page touch.
export const barTouched = () => { onBar = true; };

const point = (e) => {
    const n = e?.nativeEvent ?? {};
    const t = n.changedTouches?.[0] ?? n;
    return { x: t.pageX ?? t.clientX ?? 0, y: t.pageY ?? t.clientY ?? 0 };
};
// The page's touch handlers: a touch that ends near where it began is a tap.
export function pageDown(e) {
    if (onBar) { onBar = false; start = null; return; }
    start = point(e);
}
export function pageUp(e, onHome) {
    const s = start;
    start = null;
    if (!s || onHome) return;
    const p = point(e);
    if (Math.abs(p.x - s.x) > SLOP || Math.abs(p.y - s.y) > SLOP) return;
    pinned = true;
    show();
}
// The list took over the touch to scroll it: not a tap.
export const pageCancel = () => { start = null; };

// A new tab: the bar is back.
export function unpin() {
    onBar = false;
    start = null;
    pinned = false;
    show();
}

const typingOn = () => { typing = true; show(); };
const typingOff = () => { typing = false; show(); };
const isField = (el) => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

// True while the bar should be hidden. Used by the tab bar, which also starts the keyboard listeners.
export function useTabBarHidden() {
    const [h, setH] = useState(hidden);
    useEffect(() => {
        subs.add(setH);
        const off = [];
        if (Platform.OS === 'web') {
            // Browser: typing in a field.
            const onFocusIn = (e) => { if (isField(e.target)) typingOn(); };
            const onFocusOut = (e) => { if (isField(e.target)) typingOff(); };
            const add = (type, fn) => { document.addEventListener(type, fn, true); off.push(() => document.removeEventListener(type, fn, true)); };
            add('focusin', onFocusIn);
            add('focusout', onFocusOut);
        } else {
            const a = Keyboard.addListener('keyboardDidShow', typingOn);
            const b = Keyboard.addListener('keyboardDidHide', typingOff);
            off.push(() => a.remove(), () => b.remove());
        }
        return () => { subs.delete(setH); off.forEach((f) => f()); };
    }, []);
    return h;
}
