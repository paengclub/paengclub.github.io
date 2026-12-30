import test from "node:test";
import assert from "node:assert/strict";
import { authorization, encrypt, fromBase64Url, knownService, newKeys, send } from "../supabase/functions/push/webpush.js";

const bytes = (value) => Buffer.from(value).toString("base64url");

// RFC 8291, section 5 and appendix A
test("a message is encrypted exactly as in the standard's example", async () => {
    const open = "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8";
    const point = fromBase64Url(open);
    const jwk = { kty: "EC", crv: "P-256", x: bytes(point.slice(1, 33)), y: bytes(point.slice(33)) };
    const curve = { name: "ECDH", namedCurve: "P-256" };
    const pair = {
        publicKey: await crypto.subtle.importKey("jwk", jwk, curve, true, []),
        privateKey: await crypto.subtle.importKey("jwk", { ...jwk, d: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw" }, curve, true, ["deriveBits"])
    };
    const device = { p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4", auth: "BTBZMqHH6r4Tts7J_aSIgg" };
    const sealed = await encrypt("When I grow up, I want to be a watermelon", device, pair, fromBase64Url("DGv6ra1nlYgDCS1FRnbzlw"));
    assert.equal(bytes(sealed), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("the signature names the push service and can be checked with the public key", async () => {
    const keys = await newKeys();
    const header = await authorization("https://web.push.apple.com/abc", keys, "https://paengclub.github.io");
    const [, head, body, signature, k] = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
    const claims = JSON.parse(Buffer.from(body, "base64url"));
    assert.equal(claims.aud, "https://web.push.apple.com");
    assert.ok(claims.exp > Date.now() / 1000 && claims.exp < Date.now() / 1000 + 86400);
    const key = await crypto.subtle.importKey("raw", fromBase64Url(k), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    assert.ok(await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, fromBase64Url(signature), new TextEncoder().encode(`${head}.${body}`)));
});

test("only the browsers' push services are ever called", async () => {
    for (const url of ["https://web.push.apple.com/x", "https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://wns2-pn1p.notify.windows.com/w/?token=x"]) assert.ok(knownService(url), url);
    for (const url of ["http://web.push.apple.com/x", "https://push.apple.com.evil.test/x", "https://evil.test/push.apple.com/", "https://fcm.googleapis.com@evil.test/", "https://localhost/", "https://evilpush.apple.com/x"]) assert.ok(!knownService(url), url);
    await assert.rejects(send({ endpoint: "https://example.test/" }, {}, {}), /unknown push service/);
});
