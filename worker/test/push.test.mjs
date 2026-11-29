// Decrypts what encrypt() produces the way a browser does (RFC 8291), with node:crypto
// instead of Web Crypto, and checks the VAPID token's signature.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, createDecipheriv, hkdfSync, randomBytes, createPublicKey, verify } from "node:crypto";
import { Vapid, b64u, encrypt, fromB64u, generateVapidKeys } from "../src/push.js";

function browserKeys() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { ecdh, p256dh: b64u(ecdh.getPublicKey()), auth: b64u(randomBytes(16)) };
}

function decrypt(body, { ecdh, auth }) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const rs = buf.readUInt32BE(16);
  const idlen = buf[20];
  const asPublic = buf.subarray(21, 21 + idlen);
  const sealed = buf.subarray(21 + idlen);
  assert.equal(rs, 4096);
  assert.equal(idlen, 65);
  const shared = ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(hkdfSync("sha256", shared, fromB64u(auth), info, 32));
  const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(sealed.subarray(sealed.length - 16));
  const plain = Buffer.concat([d.update(sealed.subarray(0, sealed.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, "last-record delimiter");
  return plain.subarray(0, plain.length - 1).toString("utf8");
}

test("a browser can decrypt the payload", async () => {
  const keys = browserKeys();
  const text = JSON.stringify({ title: "あと10分：英語", body: "2–3時間目 · 9:45〜11:45 · 241教室" });
  const body = await encrypt(text, keys.p256dh, keys.auth);
  assert.equal(decrypt(body, keys), text);
});

test("the VAPID token is a valid ES256 JWT for the push service", async () => {
  const { publicKey, privateKey } = await generateVapidKeys();
  const v = new Vapid({ publicKey, privateKey, subject: "https://example.com/" });
  const header = await v.header("https://web.push.apple.com/abc123");
  const m = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.ok(m);
  assert.equal(m[2], publicKey);
  const [h, c, s] = m[1].split(".");
  const claims = JSON.parse(Buffer.from(fromB64u(c)).toString());
  assert.equal(claims.aud, "https://web.push.apple.com");
  assert.equal(claims.sub, "https://example.com/");
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 3600 + 5);
  const pub = fromB64u(publicKey);
  const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33)) }, format: "jwk" });
  assert.ok(verify("sha256", Buffer.from(`${h}.${c}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(fromB64u(s))));
  assert.equal(await v.header("https://web.push.apple.com/other"), header, "one token per origin");
});
