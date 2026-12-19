// Links from outside the app (another app, or a web page opening cradlewellnurse://...) are not followed. Every screen
// is opened from inside the app with the server's data, so a link cannot open the visit map or a chat with made-up
// details. Opened from a link while closed, the app starts as usual.
export function redirectSystemPath({ initial }) {
    return initial ? '/' : null;
}
