// Web Push without libraries: the payload is encrypted for the browser (RFC 8291, aes128gcm)
// and the request is signed with the server's VAPID key (RFC 8292). Uses only Web Crypto, so it
// runs the same in Workers, Node and browsers.

const enc = new TextEncoder();

export function b64u(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64u(text) {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) {
    out.set(p, i);
    i += p.length;
  }
  return out;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

// Encrypts `payload` (a string) for one subscription's keys. Returns the request body.
export async function encrypt(payload, p256dh, auth) {
  const uaPublic = fromB64u(p256dh);
  const authSecret = fromB64u(auth);
  const local = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", local.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, local.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  // One record: the text, then the delimiter 0x02 that marks the last record.
  const plain = concat(enc.encode(payload), new Uint8Array([2]));
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, plain));

  const rs = 4096;
  const header = concat(salt, new Uint8Array([rs >>> 24, (rs >>> 16) & 255, (rs >>> 8) & 255, rs & 255]), new Uint8Array([asPublic.length]), asPublic);
  return concat(header, sealed);
}

// Signs VAPID tokens. One token per push service origin, reused for the life of the object.
export class Vapid {
  constructor({ publicKey, privateKey, subject }) {
    this.publicKey = publicKey;
    this.privateKey = privateKey;
    this.subject = subject;
    this.tokens = new Map();
  }

  async key() {
    if (!this.signingKey) {
      const pub = fromB64u(this.publicKey);
      const jwk = { kty: "EC", crv: "P-256", x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: this.privateKey, ext: true };
      this.signingKey = await crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    }
    return this.signingKey;
  }

  async header(endpoint) {
    const aud = new URL(endpoint).origin;
    const cached = this.tokens.get(aud);
    if (cached) return cached;
    const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    // An hour: short enough for every push service (Apple refuses long-lived tokens).
    const claims = { aud, exp: Math.floor(Date.now() / 1000) + 3600, sub: this.subject };
    const body = b64u(enc.encode(JSON.stringify(claims)));
    const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await this.key(), enc.encode(`${head}.${body}`));
    const value = `vapid t=${head}.${body}.${b64u(sig)}, k=${this.publicKey}`;
    this.tokens.set(aud, value);
    return value;
  }
}

// Sends one message. Returns the push service's HTTP status (0 when the request failed).
export async function sendPush(vapid, sub, message, { ttl = 600, urgency = "normal", topic } = {}) {
  try {
    const body = await encrypt(JSON.stringify(message), sub.p256dh, sub.auth);
    const headers = {
      Authorization: await vapid.header(sub.endpoint),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(Math.max(0, Math.round(ttl))),
      Urgency: urgency,
    };
    if (topic) headers.Topic = topic;
    const res = await fetch(sub.endpoint, { method: "POST", headers, body });
    return res.status;
  } catch (err) {
    console.error("push failed", err);
    return 0;
  }
}

// A new key pair for VAPID: the public key as the browser wants it, the private key as JWK "d".
export async function generateVapidKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
  const publicKey = b64u(await crypto.subtle.exportKey("raw", pair.publicKey));
  const { d } = await crypto.subtle.exportKey("jwk", pair.privateKey);
  return { publicKey, privateKey: d };
}
