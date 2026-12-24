// lib/snapshot.js — my calendar as this device last saw it, so that it is there the
// moment the app opens (features/calendar-data.js writes and reads it, and loads
// the real thing right after). It belongs to one signed-in user and goes away with
// the sign-in (features/auth.js).
const KEY = "calendar-snapshot";

// shape: the columns the data was loaded with; another shape is of no use.
export function readSnapshot(user, shape) {
    try {
        const saved = JSON.parse(localStorage.getItem(KEY));
        return saved && saved.user === user && saved.shape === shape ? saved.data : null;
    } catch {
        return null;
    }
}

export function writeSnapshot(user, shape, data) {
    try {
        localStorage.setItem(KEY, JSON.stringify({ user, shape, data }));
    } catch {
        clearSnapshot(); // no room: better none than one that stays old
    }
}

export function clearSnapshot() {
    try {
        localStorage.removeItem(KEY);
    } catch { /* no storage, so nothing in it either */ }
}
