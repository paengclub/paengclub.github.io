// lib/push.js — this device's registration for notifications: with the browser's push
// service, and in public.push_devices, where supabase/functions/push finds it. It
// belongs to whoever is signed in and ends with the sign-in (features/auth.js).
import { supabase } from "/supabaseClient.js";

// The site's public key, made by the Edge Function (a GET to it answers with this).
const PUBLIC_KEY = "BJSvB3P68jd_LZvcnPyhl_SUg09MxGwWdWOqWIjl0SquyUAa6p7H8c6MV9ULS4OCXCCU7nWXtccneWAOF2KZwvw";
const PATIENCE_MS = 3000;

// On iPhones and iPads this is only true in the app on the home screen.
export const CAN_PUSH = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export function blocked() {
    return CAN_PUSH && Notification.permission === "denied";
}

async function subscription() {
    if (!CAN_PUSH) return null;
    const registration = await navigator.serviceWorker.getRegistration("/");
    return await registration?.pushManager.getSubscription() ?? null;
}

// Both ends have to know each other: the server drops devices that are gone.
export async function deviceOn() {
    const own = await subscription();
    if (!own || Notification.permission !== "granted") return false;
    const { data, error } = await supabase.from("push_devices").select("endpoint").eq("endpoint", own.endpoint).maybeSingle();
    if (error) throw error;
    return Boolean(data);
}

// Call it straight from a press: browsers only ask for permission then.
// Resolves to false if the answer was no.
export async function turnOn() {
    if (await Notification.requestPermission() !== "granted") return false;
    await navigator.serviceWorker.register("/sw.js");
    const { pushManager } = await navigator.serviceWorker.ready;
    await (await pushManager.getSubscription())?.unsubscribe(); // it may have been someone else's
    const own = await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: PUBLIC_KEY });
    const { endpoint, keys } = own.toJSON();
    const { error } = await supabase.from("push_devices").insert({ endpoint, p256dh: keys.p256dh, auth: keys.auth });
    if (!error) return true;
    await own.unsubscribe();
    throw error;
}

// Once the browser has let go of it nothing arrives any more, so a row that could
// not be deleted does no harm: the server drops it at the next message.
export async function turnOff() {
    const own = await subscription();
    if (!own) return;
    const row = supabase.from("push_devices").delete().eq("endpoint", own.endpoint).then(() => {}, () => {});
    await Promise.race([row, new Promise((resolve) => setTimeout(resolve, PATIENCE_MS))]);
    if (!await own.unsubscribe()) throw new Error("still subscribed");
}

// Which of the daily ones to send, for all of my devices: { morning, evening }
export async function loadTimes() {
    const { data, error } = await supabase.from("push_settings").select("morning, evening").maybeSingle();
    if (error) throw error;
    return data ?? { morning: true, evening: true };
}

export async function saveTimes(user, times) {
    const { error } = await supabase.from("push_settings").upsert({ user_id: user, ...times });
    if (error) throw error;
}

// "sent", "gone" (registered no more), "unknown" or "failed"
export async function sendTest(wait) {
    const own = await subscription();
    if (!own) return "gone";
    const { data, error } = await supabase.functions.invoke("push", { body: { endpoint: own.endpoint, wait } });
    if (error) throw error;
    return data.result;
}
