// push — the only Edge Function: sends notifications to the devices that asked for them
// (public.push_devices). Deployed by hand (see ARCHITECTURE.md); it checks who is
// calling by itself, so verify_jwt is off.
//   GET                       the public key that lib/push.js holds
//   POST { endpoint, wait }   a test, to one of the caller's own devices
//   POST { slot }             the daily ones, "morning" or "evening"; only for pg_cron,
//                             which knows the secret (migrations/20261231_push_daily.sql)
import { dailyMessage } from "./daily.js";
import { newKeys, send } from "./webpush.js";

const URL_BASE = Deno.env.get("SUPABASE_URL")!;
const SECRET = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const SITE = "https://paengclub.github.io";
const CORS = {
    "Access-Control-Allow-Origin": SITE,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS"
};

function answer(body: unknown, status = 200) {
    return Response.json(body, { status, headers: CORS });
}

async function api(path: string, init: RequestInit = {}) {
    const response = await fetch(`${URL_BASE}${path}`, {
        ...init, headers: { apikey: SECRET, "Content-Type": "application/json", ...(SECRET.startsWith("sb_") ? {} : { Authorization: `Bearer ${SECRET}` }), ...init.headers }
    });
    if (!response.ok) throw new Error(`${path.split("?")[0]}: ${response.status}`);
    const body = await response.text();
    return body ? JSON.parse(body) : null;
}

// Made once, by the first call, and kept in the Vault: nobody ever has to see it.
let keys: Promise<any> | null = null;
function siteKeys() {
    keys ??= (async () => {
        const ask = (fresh: string | null) => api("/rest/v1/rpc/push_keys", { method: "POST", body: JSON.stringify({ p_new: fresh }) });
        return JSON.parse(await ask(null) ?? await ask(JSON.stringify(await newKeys())));
    })().catch((error) => {
        keys = null;
        throw error;
    });
    return keys;
}

async function caller(request: Request) {
    const authorization = request.headers.get("Authorization");
    if (!authorization) return null;
    const response = await fetch(`${URL_BASE}/auth/v1/user`, { headers: { apikey: SECRET, Authorization: authorization } });
    return response.ok ? (await response.json()).id as string : null;
}

// One text for both ways of showing it: iOS 18.4 and later read this form by
// themselves (Declarative Web Push), everywhere else sw.js does.
function notice(title: string, body: string) {
    return { web_push: 8030, notification: { title, body, lang: "ko", navigate: `${SITE}/?tab=calendar`, tag: "calendar" } };
}

type Device = { endpoint: string, p256dh: string, auth: string };

function rowOf(user: string, endpoint: string) {
    return `/rest/v1/push_devices?user_id=eq.${user}&endpoint=eq.${encodeURIComponent(endpoint)}`;
}

// "sent", "gone" (its row is deleted then) or "failed"
async function tell(user: string, device: Device, message: unknown, ttl: number) {
    const { status, reason } = await send(device, message, { keys: await siteKeys(), subject: SITE, ttl });
    if (status === 404 || status === 410) {
        await api(rowOf(user, device.endpoint), { method: "DELETE", headers: { Prefer: "return=minimal" } });
        return "gone";
    }
    if (status >= 300) {
        console.error("push refused:", new URL(device.endpoint).host, status, reason);
        return "failed";
    }
    return "sent";
}

async function test(user: string, endpoint: string, wait: number) {
    const [device] = await api(`${rowOf(user, endpoint)}&select=endpoint,p256dh,auth`);
    if (!device) return "unknown";
    await new Promise((resolve) => setTimeout(resolve, wait * 1000));
    return tell(user, device, notice("시험 알림", "알림이 잘 오고 있어요"), 60);
}

const rpc = (name: string, body: unknown) => api(`/rest/v1/rpc/${name}`, { method: "POST", body: JSON.stringify(body) });

// A device that is off gets it later, but not after the next one is due or the day is over.
const LASTS: Record<string, number> = { morning: 12 * 3600, evening: 3 * 3600 };

async function daily(secret: string, slot: string) {
    const { day, users } = await rpc("push_due", { p_secret: secret, p_slot: slot });
    const counts: Record<string, number> = { people: users.length, quiet: 0, sent: 0, gone: 0, failed: 0 };
    await Promise.all(users.map(async (user: any) => {
        const text = dailyMessage(user, day, slot);
        const results = text ? await Promise.all(user.devices.map((device: Device) =>
            tell(user.id, device, notice(text.title, text.body), LASTS[slot]).catch((error) => {
                console.error("push failed:", error.message);
                return "failed";
            }))) : [];
        if (!text) counts.quiet += 1;
        for (const result of results) counts[result] += 1;
        // nobody reached: the timer comes again in five minutes
        if (results.length && results.every((result) => result === "failed")) return;
        await rpc("push_done", { p_user: user.id, p_day: day, p_slot: slot });
    }));
    console.log("daily", slot, day, JSON.stringify(counts));
    return counts;
}

Deno.serve(async (request: Request) => {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    try {
        if (request.method === "GET") return answer({ publicKey: (await siteKeys()).publicKey });
        if (request.method !== "POST") return answer({ error: "method" }, 405);
        const { endpoint, wait, slot } = await request.json().catch(() => ({}));
        const secret = request.headers.get("x-push-cron");
        if (secret) {
            if (!(slot in LASTS)) return answer({ error: "slot" }, 400);
            const work = daily(secret, slot); // push_due() refuses a wrong secret
            (globalThis as any).EdgeRuntime?.waitUntil(work.catch(() => {}));
            return answer(await work);
        }
        const user = await caller(request);
        if (!user) return answer({ error: "sign in" }, 401);
        if (typeof endpoint !== "string") return answer({ error: "endpoint" }, 400);
        const work = test(user, endpoint, Math.min(Math.max(Number(wait) || 0, 0), 10));
        // the app may be closed while this waits, and that ends the request
        (globalThis as any).EdgeRuntime?.waitUntil(work.catch(() => {}));
        return answer({ result: await work });
    } catch (error) {
        console.error("push failed:", (error as Error).message);
        return answer({ error: "failed" }, 500);
    }
});
