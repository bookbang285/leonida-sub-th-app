// Apple App Attest checks for /api/attest and /api/libkey app:"ios" (design: whatsub-rp
// docs/ios-app-attest.md, final draft 3d77882). Apple's own steps: "Validating apps that connect
// to your server" (attestation) and "Assessing fraud risk" is not used (no receipt check yet).
// CommonJS + Web globals only (crypto.subtle, TextEncoder), like ./gh.js: no Buffer, no node APIs.
// Nothing here logs or returns a key id, an attestation or an assertion.
"use strict";

class AttestError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const bad = (why) => new AttestError(why);

const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const sha256 = async (u8) => new Uint8Array(await subtle().digest("SHA-256", u8));
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const equal = (a, b) => {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
};

// F(x): 4-byte big-endian length, then the bytes (strings as UTF-8). Fields framed like this
// cannot slide into each other (g "ab" + l "c" never hashes like g "a" + l "bc").
function frame(...parts) {
  const out = [];
  for (const p of parts) {
    const b = typeof p === "string" ? enc.encode(p) : p;
    const n = new Uint8Array(4);
    new DataView(n.buffer).setUint32(0, b.length);
    out.push(n, b);
  }
  return concat(...out);
}
const attestClientData = (challenge, pub) => sha256(frame("attest", challenge, pub));
const libkeyClientData = (challenge, g, l, pub, v) => sha256(frame("libkey", challenge, g, l, pub, v));

// ---- CBOR (RFC 8949): the subset Apple uses -- maps, arrays, byte/text strings, unsigned ints ----
function cborDecode(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let o = 0;
  const need = (n) => { if (o + n > u8.length) throw bad("cbor"); };
  function len(info) {
    if (info < 24) return info;
    if (info === 24) { need(1); return u8[o++]; }
    if (info === 25) { need(2); const v = dv.getUint16(o); o += 2; return v; }
    if (info === 26) { need(4); const v = dv.getUint32(o); o += 4; return v; }
    throw bad("cbor");  // 8-byte lengths and indefinite length: never in App Attest
  }
  function item(depth) {
    if (depth > 8) throw bad("cbor");
    need(1);
    const b = u8[o++], major = b >> 5, info = b & 31;
    if (major === 0) return len(info);
    if (major === 1) return -1 - len(info);
    if (major === 2 || major === 3) {
      const n = len(info); need(n);
      const s = u8.subarray(o, o + n); o += n;
      return major === 2 ? s : new TextDecoder("utf-8", { fatal: true }).decode(s);
    }
    if (major === 4) {
      const n = len(info); if (n > 64) throw bad("cbor");
      const a = []; for (let i = 0; i < n; i++) a.push(item(depth + 1)); return a;
    }
    if (major === 5) {
      const n = len(info); if (n > 64) throw bad("cbor");
      const m = new Map();
      for (let i = 0; i < n; i++) { const k = item(depth + 1); m.set(k, item(depth + 1)); }
      return m;
    }
    if (major === 7 && info === 20) return false;
    if (major === 7 && info === 21) return true;
    if (major === 7 && info === 22) return null;
    throw bad("cbor");
  }
  const v = item(0);
  if (o !== u8.length) throw bad("cbor");
  return v;
}

// ---- DER / X.509: just what the chain check needs ----
function tlv(u8, off) {
  if (off + 2 > u8.length) throw bad("der");
  const tag = u8[off];
  let n = u8[off + 1], p = off + 2;
  if (n & 0x80) {
    const k = n & 0x7f;
    if (k < 1 || k > 3 || p + k > u8.length) throw bad("der");
    n = 0;
    for (let i = 0; i < k; i++) n = n * 256 + u8[p + i];
    p += k;
  }
  if (p + n > u8.length) throw bad("der");
  return { tag, start: off, body: p, end: p + n };
}
function children(u8, t) {
  const out = [];
  for (let o = t.body; o < t.end;) { const c = tlv(u8, o); out.push(c); o = c.end; }
  return out;
}
function oidString(b) {
  if (!b.length) throw bad("der");
  const parts = [Math.floor(b[0] / 40), b[0] % 40];
  let v = 0;
  for (let i = 1; i < b.length; i++) {
    v = v * 128 + (b[i] & 0x7f);
    if (!(b[i] & 0x80)) { parts.push(v); v = 0; }
  }
  return parts.join(".");
}
function derTime(u8, t) {
  const s = new TextDecoder().decode(u8.subarray(t.body, t.end));
  const m = t.tag === 0x17 ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s)
    : t.tag === 0x18 ? /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/.exec(s) : null;
  if (!m) throw bad("der");
  let y = Number(m[1]);
  if (t.tag === 0x17) y += y < 50 ? 2000 : 1900;
  return Date.UTC(y, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}

const OID_EC_KEY = "1.2.840.10045.2.1";
const CURVES = { "1.2.840.10045.3.1.7": { name: "P-256", n: 32 }, "1.3.132.0.34": { name: "P-384", n: 48 } };
const SIG_HASH = { "1.2.840.10045.4.3.2": "SHA-256", "1.2.840.10045.4.3.3": "SHA-384" };
const OID_NONCE = "1.2.840.113635.100.8.2";
const OID_BASIC = "2.5.29.19";

function parseCert(der) {
  const top = tlv(der, 0);
  if (top.tag !== 0x30 || top.end !== der.length) throw bad("der");
  const [tbsT, algT, sigT] = children(der, top);
  if (!tbsT || !algT || !sigT || tbsT.tag !== 0x30 || sigT.tag !== 0x03) throw bad("der");
  const sigAlg = oidString(der.subarray(children(der, algT)[0].body, children(der, algT)[0].end));
  let f = children(der, tbsT);
  if (f[0] && f[0].tag === 0xa0) f = f.slice(1);  // version
  const [, , issuerT, validityT, subjectT, spkiT, ...rest] = f;
  if (!spkiT || spkiT.tag !== 0x30) throw bad("der");
  const [nb, na] = children(der, validityT);
  const [keyAlgT, keyBitsT] = children(der, spkiT);
  const keyAlg = children(der, keyAlgT).map((c) => oidString(der.subarray(c.body, c.end)));
  if (keyAlg[0] !== OID_EC_KEY || !CURVES[keyAlg[1]] || keyBitsT.tag !== 0x03 || der[keyBitsT.body] !== 0) throw bad("der");
  const ext = new Map();
  let ca = false;
  const extT = rest.find((c) => c.tag === 0xa3);
  if (extT) {
    for (const e of children(der, children(der, extT)[0])) {
      const parts = children(der, e);
      const id = oidString(der.subarray(parts[0].body, parts[0].end));
      const val = parts[parts.length - 1];
      if (val.tag !== 0x04) throw bad("der");
      ext.set(id, der.subarray(val.body, val.end));
      if (id === OID_BASIC) {
        const bc = ext.get(id), s = tlv(bc, 0), inner = children(bc, s);
        ca = !!(inner[0] && inner[0].tag === 0x01 && bc[inner[0].body] !== 0);
      }
    }
  }
  return {
    tbs: der.subarray(tbsT.start, tbsT.end),
    sigAlg,
    sig: der.subarray(sigT.body + 1, sigT.end),  // skip the unused-bits byte
    issuer: der.subarray(issuerT.start, issuerT.end),
    subject: der.subarray(subjectT.start, subjectT.end),
    notBefore: derTime(der, nb),
    notAfter: derTime(der, na),
    spki: der.subarray(spkiT.start, spkiT.end),
    point: der.subarray(keyBitsT.body + 1, keyBitsT.end),
    curve: CURVES[keyAlg[1]],
    ext,
    ca,
  };
}

// ECDSA-Sig-Value (DER SEQUENCE {r, s}) -> r||s of n bytes each, as WebCrypto wants it
function derSigToRaw(sig, n) {
  const s = tlv(sig, 0);
  if (s.tag !== 0x30 || s.end !== sig.length) throw bad("sig");
  const ints = children(sig, s);
  if (ints.length !== 2) throw bad("sig");
  const out = new Uint8Array(2 * n);
  ints.forEach((t, i) => {
    if (t.tag !== 0x02) throw bad("sig");
    let v = sig.subarray(t.body, t.end);
    while (v.length > 1 && v[0] === 0) v = v.subarray(1);
    if (v.length > n) throw bad("sig");
    out.set(v, i * n + (n - v.length));
  });
  return out;
}

async function verifyEcdsa(spki, curve, hash, derSig, data) {
  const key = await subtle().importKey("spki", spki, { name: "ECDSA", namedCurve: curve.name }, false, ["verify"]);
  return subtle().verify({ name: "ECDSA", hash }, key, derSigToRaw(derSig, curve.n), data);
}

// child was signed by parent: names chain, parent is a CA, both valid now
async function signedBy(child, parent, now) {
  const hash = SIG_HASH[child.sigAlg];
  if (!hash || !parent.ca || !equal(child.issuer, parent.subject)) return false;
  for (const c of [child, parent]) if (!(now >= c.notBefore && now <= c.notAfter)) return false;
  try { return await verifyEcdsa(parent.spki, parent.curve, hash, child.sig, child.tbs); } catch (_) { return false; }
}

function pemToDer(pem) {
  const b = String(pem).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  return Uint8Array.from(atob(b), (ch) => ch.charCodeAt(0));
}

const AAGUID = {
  development: enc.encode("appattestdevelop"),
  production: concat(enc.encode("appattest"), new Uint8Array(7)),
};

// authenticator data: rpIdHash(32) flags(1) counter(4) [aaguid(16) credIdLen(2) credId ...]
function readAuthData(a) {
  if (!(a instanceof Uint8Array) || a.length < 37) throw bad("authdata");
  return { rpIdHash: a.subarray(0, 32), counter: new DataView(a.buffer, a.byteOffset + 33, 4).getUint32(0), rest: a.subarray(37) };
}

// [appId] = one app id, or a list of them (WhatSub and WhatSub Play)
async function isOurApp(rpIdHash, appId) {
  for (const id of [].concat(appId)) if (equal(rpIdHash, await sha256(enc.encode(id)))) return true;
  return false;
}

// The attestation of a new key. -> {spki, env} to store, or throws AttestError.
//   attestation  CBOR bytes from DCAppAttestService.attestKey
//   keyId        the 32 key id bytes the app sent
//   clientData   attestClientData(challenge, pub), made here from the request, never sent by the app
//   appId        "<TeamID>.<bundle id>"      envs  allowed environments ("development" / "production")
//   roots        trusted root certificates (DER): Apple's App Attestation Root CA in production
async function verifyAttestation({ attestation, keyId, clientData, appId, envs, roots, now = Date.now() }) {
  const obj = cborDecode(attestation);
  if (!(obj instanceof Map) || obj.get("fmt") !== "apple-appattest") throw bad("format");
  const st = obj.get("attStmt"), authData = obj.get("authData");
  const x5c = st instanceof Map ? st.get("x5c") : null;
  if (!Array.isArray(x5c) || x5c.length !== 2 || !x5c.every((c) => c instanceof Uint8Array)) throw bad("format");
  // 1. leaf <- intermediate <- one of our roots
  const [leaf, mid] = x5c.map(parseCert);
  if (!(await signedBy(leaf, mid, now))) throw bad("chain");
  let rooted = false;
  for (const r of roots) if (await signedBy(mid, parseCert(r), now)) { rooted = true; break; }
  if (!rooted) throw bad("chain");
  // 2-4. the nonce in the leaf = SHA256(authData || clientData)
  const nonce = await sha256(concat(authData, clientData));
  const ext = leaf.ext.get(OID_NONCE);
  if (!ext) throw bad("nonce");
  const seq = tlv(ext, 0), tagged = children(ext, seq)[0];
  const inner = tagged && tagged.tag === 0xa1 ? children(ext, tagged)[0] : null;
  if (!inner || inner.tag !== 0x04 || !equal(ext.subarray(inner.body, inner.end), nonce)) throw bad("nonce");
  // 5. key id = SHA256 of the leaf's public key
  if (!equal(await sha256(leaf.point), keyId) || leaf.curve.name !== "P-256") throw bad("key");
  // 6-9. our app, a new key, the environment, the credential id
  const ad = readAuthData(authData);
  if (!(await isOurApp(ad.rpIdHash, appId))) throw bad("app");
  if (ad.counter !== 0) throw bad("counter");
  const env = envs.find((e) => AAGUID[e] && equal(ad.rest.subarray(0, 16), AAGUID[e]));
  if (!env) throw bad("env");
  if (ad.rest.length < 18) throw bad("authdata");
  const idLen = (ad.rest[16] << 8) | ad.rest[17];
  if (!equal(ad.rest.subarray(18, 18 + idLen), keyId)) throw bad("key");
  return { spki: new Uint8Array(leaf.spki), env };
}

// An assertion by a key we stored. -> the counter it carries (the caller stores it atomically,
// only when it is larger than the stored one), or throws AttestError.
async function verifyAssertion({ assertion, clientData, spki, appId }) {
  const obj = cborDecode(assertion);
  const sig = obj instanceof Map ? obj.get("signature") : null, authData = obj instanceof Map ? obj.get("authenticatorData") : null;
  if (!(sig instanceof Uint8Array)) throw bad("format");
  const ad = readAuthData(authData);
  if (!(await isOurApp(ad.rpIdHash, appId))) throw bad("app");
  const nonce = await sha256(concat(authData, clientData));
  let ok = false;
  try { ok = await verifyEcdsa(spki, CURVES["1.2.840.10045.3.1.7"], "SHA-256", sig, nonce); } catch (_) { ok = false; }
  if (!ok) throw bad("signature");
  return ad.counter;
}

module.exports = {
  AttestError, frame, attestClientData, libkeyClientData, cborDecode, parseCert, derSigToRaw, pemToDer,
  verifyAttestation, verifyAssertion, AAGUID,
  equal, sha256, oidString, derTime,  // for ./keyattest.js
};
