// sw.js — shows notifications while the site is closed, and nothing else. It has no
// fetch handler on purpose: pages and files load as if it were not there, so the
// self-update (features/update.js) keeps working. lib/push.js registers it, only on
// devices that turn notifications on. Messages: supabase/functions/push/index.ts.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("push", (event) => {
    let message = {};
    try {
        message = event.data.json().notification;
    } catch { /* still has to show something, or the browser takes the permission back */ }
    const { title = "PaengClub", body = "", navigate = "/?tab=calendar", tag } = message;
    event.waitUntil(self.registration.showNotification(title, {
        body, tag, renotify: Boolean(tag), lang: "ko", icon: "/images/app-192.png", data: { url: navigate }
    }));
});

self.addEventListener("notificationclick", (event) => {
    event.notification.close();
    const url = new URL(event.notification.data?.url || "/", self.location.origin);
    if (url.origin !== self.location.origin) return;
    event.waitUntil((async () => {
        const [open] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
        if (!open) return self.clients.openWindow(url.href);
        open.postMessage("open-today"); // app.js goes there unless something is half typed
        return open.focus();
    })());
});
