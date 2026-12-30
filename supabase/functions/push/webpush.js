// webpush.js — sends one Web Push message: encryption (RFC 8291, RFC 8188) and
// the sender's signature (VAPID, RFC 8292). Only Web Crypto and fetch, no imports,
// so tests/webpush.test.mjs can run it in Node.
const text = new TextEncoder();
const CURVE = { name: "ECDH", namedCurve: "P-256" };
const RECORD = 4096;

export function toBase64Url(bytes) {
    return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function fromBase64Url(value) {
    return Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
}

function join(...parts) {
    const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
    let at = 0;
    for (const part of parts) {
        all.set(part, at);
        at += part.length;
    }
    return all;
}

async function derive(secret, salt, info, length) {
    const key = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

// device: { p256dh, auth }, as the browser gave them. pair and salt are new for
// every message; only the test passes its own.
export async function encrypt(message, device, pair = null, salt = crypto.getRandomValues(new Uint8Array(16))) {
    const { publicKey, privateKey } = pair ?? await crypto.subtle.generateKey(CURVE, true, ["deriveBits"]);
    const theirs = fromBase64Url(device.p256dh);
    const ours = new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
    const theirKey = await crypto.subtle.importKey("raw", theirs, CURVE, false, []);
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirKey }, privateKey, 256));
    const secret = await derive(shared, fromBase64Url(device.auth), join(text.encode("WebPush: info\0"), theirs, ours), 32);
    const key = await crypto.subtle.importKey("raw", await derive(secret, salt, text.encode("Content-Encoding: aes128gcm\0"), 16), "AES-GCM", false, ["encrypt"]);
    const iv = await derive(secret, salt, text.encode("Content-Encoding: nonce\0"), 12);
    const plain = join(text.encode(message), new Uint8Array([2])); // 2 = the last record
    if (plain.length + 16 > RECORD) throw new Error("message too long");
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plain));
    const size = new Uint8Array(4);
    new DataView(size.buffer).setUint32(0, RECORD);
    return join(salt, size, new Uint8Array([ours.length]), ours, sealed);
}

// The site's own key pair: { publicKey, privateKey }, the private one as a JWK.
export async function newKeys() {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    return {
        publicKey: toBase64Url(await crypto.subtle.exportKey("raw", pair.publicKey)),
        privateKey: await crypto.subtle.exportKey("jwk", pair.privateKey)
    };
}

export async function authorization(endpoint, keys, subject, now = Date.now()) {
    const part = (value) => toBase64Url(text.encode(JSON.stringify(value)));
    const claims = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
    const key = await crypto.subtle.importKey("jwk", keys.privateKey, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, text.encode(claims));
    return `vapid t=${claims}.${toBase64Url(signature)}, k=${keys.publicKey}`;
}

// The push services of the browsers. The address comes from the device, so nothing
// else may be called with it (the same list is in the migration).
const SERVICES = /^https:\/\/(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)\//;

export function knownService(endpoint) {
    return SERVICES.test(endpoint);
}

// device: { endpoint, p256dh, auth }. ttl: seconds the message may wait for a device
// that is off. Answers with the status: 201 sent, 404 or 410 the device is gone.
export async function send(device, message, { keys, subject, ttl }) {
    if (!knownService(device.endpoint)) throw new Error("unknown push service");
    const response = await fetch(device.endpoint, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: {
            Authorization: await authorization(device.endpoint, keys, subject),
            "Content-Encoding": "aes128gcm",
            "Content-Type": "application/octet-stream",
            TTL: String(ttl),
            Urgency: "high"
        },
        body: await encrypt(JSON.stringify(message), device)
    });
    const reason = response.ok ? "" : (await response.text()).slice(0, 300);
    return { status: response.status, reason };
}
