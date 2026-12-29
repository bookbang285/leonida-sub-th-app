// Android Key Attestation for /api/attest app:"android": the checks of server/guard/attest.py on
// Web Crypto (tests/proxy/keyattest.test.mjs runs the same chains through both).
//
// The phone makes an EC P-256 key in its TEE / StrongBox with our challenge; the Keystore gives a
// certificate chain whose leaf carries the KeyDescription extension. Accepted only when the chain
// reaches one of our roots, its number and dates are good (checkAbove) and none is on Google's status list, the
// challenge is ours, the key lives in hardware, the phone booted a verified system with a locked
// bootloader, and the app is ours (package + signing certificate).
//
// AttestError.code is one of REASONS; nothing here logs or returns a certificate or a challenge.
// CommonJS + Web globals only, like ./appattest.js.
"use strict";

const { AttestError, equal, sha256, frame, oidString, derTime, derSigToRaw } = require("./appattest.js");

const REASONS = ["chain", "revoked", "malformed", "challenge", "level", "boot", "app"];
const bad = (why) => new AttestError(why);
const subtle = () => globalThis.crypto.subtle;

const MAX_CHAIN = 8;
const OID_ATTEST = "1.3.6.1.4.1.11129.2.1.17";
const OID_BASIC = "2.5.29.19";
const OID_SERIAL_NUMBER = "2.5.4.5";
const TAG_ROOT_OF_TRUST = 704, TAG_APP_ID = 709;
const ENUM = 0x0a, INT = 0x02, OCTETS = 0x04, BOOL = 0x01, BITS = 0x03, SEQ = 0x30, SET = 0x31;

const OID_RSA = "1.2.840.113549.1.1.1", OID_EC = "1.2.840.10045.2.1";
const CURVES = {
  "1.2.840.10045.3.1.7": { name: "P-256", n: 32 },
  "1.3.132.0.34": { name: "P-384", n: 48 },
  "1.3.132.0.35": { name: "P-521", n: 66 },
};
const SIG_ALGS = {
  "1.2.840.113549.1.1.11": ["RSA", "SHA-256"], "1.2.840.113549.1.1.12": ["RSA", "SHA-384"], "1.2.840.113549.1.1.13": ["RSA", "SHA-512"],
  "1.2.840.10045.4.3.2": ["EC", "SHA-256"], "1.2.840.10045.4.3.3": ["EC", "SHA-384"], "1.2.840.10045.4.3.4": ["EC", "SHA-512"],
};

// ---- DER: like appattest.js, plus tag numbers over 30 (KeyDescription uses [704], [709]) ----
// n = the number of a context-specific constructed tag, else null
function tlv(u8, off, end = u8.length) {
  let p = off;
  const byte = () => { if (p >= end) throw bad("malformed"); return u8[p++]; };
  const tag = byte();
  let n = (tag & 0xe0) === 0xa0 ? tag & 0x1f : null;
  if ((tag & 0x1f) === 0x1f) {
    let v = 0, b, i = 0;
    do { if (++i > 4) throw bad("malformed"); b = byte(); v = v * 128 + (b & 0x7f); } while (b & 0x80);
    if (n !== null) n = v;
  }
  let len = byte();
  if (len & 0x80) {
    const k = len & 0x7f;
    if (k < 1 || k > 3) throw bad("malformed");
    len = 0;
    for (let i = 0; i < k; i++) len = len * 256 + byte();
  }
  if (p + len > end) throw bad("malformed");
  return { tag, n, start: off, body: p, end: p + len };
}
function children(u8, t) {
  const out = [];
  for (let o = t.body; o < t.end;) { const c = tlv(u8, o, t.end); out.push(c); o = c.end; }
  return out;
}
const value = (u8, t) => u8.subarray(t.body, t.end);
const whole = (u8, t) => u8.subarray(t.start, t.end);
function want(t, tag) { if (!t || t.tag !== tag) throw bad("malformed"); return t; }
// the one element that `u8` is, nothing after it
function only(u8, tag) { const t = want(tlv(u8, 0), tag); if (t.end !== u8.length) throw bad("malformed"); return t; }
function smallInt(u8, t, tag) {
  const v = value(u8, want(t, tag));
  if (v.length < 1 || v.length > 4 || v[0] & 0x80) throw bad("malformed");
  return v.reduce((a, b) => a * 256 + b, 0);
}
const oidOf = (u8, t) => oidString(value(u8, want(t, 0x06)));

// ---- X.509 ----
// Some phones write an extension's `critical` flag in a way DER does not allow (an explicit
// FALSE: Xiaomi, 2026-12-14). It does not matter here: the flag is never read, and the signature is
// always checked over the certificate's own bytes.
function parseCert(der) {
  const top = only(der, SEQ), parts = children(der, top);
  if (parts.length !== 3) throw bad("malformed");
  const [tbsT, algT, sigT] = parts;
  want(tbsT, SEQ); want(algT, SEQ); want(sigT, BITS);
  let f = children(der, tbsT);
  if (f[0] && f[0].tag === 0xa0) f = f.slice(1);  // version
  const [serialT, , issuerT, validityT, subjectT, spkiT, ...rest] = f;
  want(serialT, INT); want(issuerT, SEQ); want(validityT, SEQ); want(subjectT, SEQ); want(spkiT, SEQ);
  const [nb, na] = children(der, validityT);
  const [keyAlgT] = children(der, spkiT);
  const alg = children(der, want(keyAlgT, SEQ));
  const keyOid = oidOf(der, alg[0]);
  const ext = new Map();
  const extT = rest.find((c) => c.tag === 0xa3);
  if (extT) {
    for (const e of children(der, want(children(der, extT)[0], SEQ))) {
      const p = children(der, want(e, SEQ)), id = oidOf(der, p[0]);
      if (ext.has(id)) throw bad("malformed");
      ext.set(id, value(der, want(p[p.length - 1], OCTETS)));
    }
  }
  let ca = null;  // null = no basicConstraints (some phones' batch certificates have none)
  if (ext.has(OID_BASIC)) {
    const b = ext.get(OID_BASIC), first = children(b, only(b, SEQ))[0];
    ca = !!(first && first.tag === BOOL && value(b, first)[0]);
  }
  if (!nb || !na || value(der, sigT)[0] !== 0) throw bad("malformed");
  return {
    tbs: whole(der, tbsT),
    sigAlg: SIG_ALGS[oidOf(der, children(der, algT)[0])] || null,
    sig: value(der, sigT).subarray(1),
    serial: serialHex(value(der, serialT)),
    issuer: whole(der, issuerT), subject: whole(der, subjectT),
    notBefore: derTime(der, nb), notAfter: derTime(der, na),
    spki: whole(der, spkiT),
    key: keyOid === OID_RSA ? { kind: "RSA" } : keyOid === OID_EC && alg[1] && alg[1].tag === 0x06 && CURVES[oidOf(der, alg[1])]
      ? { kind: "EC", curve: CURVES[oidOf(der, alg[1])] } : null,
    ext, ca,
  };
}

// lowercase hex without leading zeros, as in Google's list
const normSerial = (s) => String(s).trim().toLowerCase().replace(/^0+/, "") || "0";
const serialHex = (b) => normSerial(Array.from(b, (x) => x.toString(16).padStart(2, "0")).join(""));

async function signedBy(child, parent) {
  if (!child.sigAlg || !parent.key || child.sigAlg[0] !== parent.key.kind || !equal(child.issuer, parent.subject)) return false;
  const hash = child.sigAlg[1];
  try {
    if (parent.key.kind === "RSA") {
      const alg = { name: "RSASSA-PKCS1-v1_5", hash };
      const key = await subtle().importKey("spki", parent.spki, alg, false, ["verify"]);
      return await subtle().verify(alg.name, key, child.sig, child.tbs);
    }
    const key = await subtle().importKey("spki", parent.spki, { name: "ECDSA", namedCurve: parent.key.curve.name }, false, ["verify"]);
    return await subtle().verify({ name: "ECDSA", hash }, key, derSigToRaw(child.sig, parent.key.curve.n), child.tbs);
  } catch (_) {
    return false;
  }
}

const validNow = (c, now) => now >= c.notBefore && now <= c.notAfter;

// Number and dates of the certificates above the leaf, as Google's own verifier takes them
// (github.com/android/keyattestation):
// - a factory chain has two between the leaf and the root, one fetched later (RKP) three. One more is a
//   key the phone certified for something else (the leaf's signer): keys made inside a protected VM have
//   no attestation extension, and the phone's owner can read them;
// - the leaf's are written by the phone, by its clock: not checked;
// - certificates put in at the factory (the one under the root has a serialNumber in its name) ran out
//   on phones from before 2021 and cannot be renewed: still trusted unless revoked;
// - all others (fetched later, RKP) live for weeks on purpose: they must be valid;
// - a copy of our root in the chain (the one of 2016 ran out on 2026-05-24): our own one counts. Every
//   copy at the end goes: Google's root has a serialNumber in its own name, so a second one would make
//   any chain look factory-made.
function checkAbove(certs, roots, now) {
  const above = certs.slice(1);
  while (above.length && roots.some((r) => equal(r.spki, above[above.length - 1].spki))) above.pop();
  const factory = above.length > 0 && hasSerialNumber(above[above.length - 1].subject);
  if (above.length > (factory ? 2 : 3)) throw bad("chain");
  for (const c of above) if (now < c.notBefore || (now > c.notAfter && !factory)) throw bad("chain");
}

// a Name (SEQUENCE OF SET OF SEQUENCE { type, value }) with the attribute serialNumber
function hasSerialNumber(name) {
  return children(name, only(name, SEQ)).some((set) => children(name, want(set, SET)).some((a) => oidOf(name, children(name, want(a, SEQ))[0]) === OID_SERIAL_NUMBER));
}

async function checkChain(certs, roots, now, revoked) {
  checkAbove(certs, roots, now);
  for (let i = 0; i + 1 < certs.length; i++) {
    // the leaf's own signer may say CA:FALSE: the factories' batch certificates of 2016 do (Pixel 2,
    // Xperia 10 III); a key that is no CA and signs a leaf is found by the number of certificates above,
    // and an attested one by its extension below
    if ((i && certs[i + 1].ca === false) || !(await signedBy(certs[i], certs[i + 1]))) throw bad("chain");
  }
  // only the leaf may carry an attestation: else a key attested for any app (its certificate has no
  // basicConstraints) could sign a leaf that says whatever it likes
  if (certs.slice(1).some((c) => c.ext.has(OID_ATTEST))) throw bad("chain");
  if (certs.some((c) => revoked.has(c.serial))) throw bad("revoked");
  const top = certs[certs.length - 1];
  let rootRevoked = false;
  for (const r of roots) {
    if (!equal(r.spki, top.spki) && !(await signedBy(top, r))) continue;
    if (revoked.has(r.serial)) rootRevoked = true;
    else if (validNow(r, now)) return;
  }
  throw bad(rootRevoked ? "revoked" : "chain");
}

// ---- KeyDescription ----
function readDescription(raw) {
  const k = children(raw, only(raw, SEQ));
  if (k.length !== 8) throw bad("malformed");
  const lists = [k[6], k[7]].map((t) => children(raw, want(t, SEQ)));
  // [n] EXPLICIT: exactly one element inside
  const fields = (list, n) => list.filter((t) => t.n === n).map((t) => {
    const c = children(raw, t);
    if (c.length !== 1) throw bad("malformed");
    return c[0];
  });
  const apps = [...fields(lists[0], TAG_APP_ID), ...fields(lists[1], TAG_APP_ID)].map((t) => {
    const b = value(raw, want(t, OCTETS));
    const [infos, digests, more] = children(b, only(b, SEQ));
    if (more) throw bad("malformed");
    return {
      names: children(b, want(infos, SET)).map((i) => new TextDecoder("utf-8", { fatal: true }).decode(value(b, want(children(b, want(i, SEQ))[0], OCTETS)))),
      digests: children(b, want(digests, SET)).map((d) => Array.from(value(b, want(d, OCTETS)), (x) => x.toString(16).padStart(2, "0")).join("")),
    };
  });
  // hardware list only
  const trust = fields(lists[1], TAG_ROOT_OF_TRUST).map((t) => {
    const r = children(raw, want(t, SEQ));
    want(r[0], OCTETS);
    const locked = value(raw, want(r[1], BOOL));
    return { locked: locked.length === 1 && locked[0] !== 0, state: smallInt(raw, r[2], ENUM) };
  });
  return {
    level: smallInt(raw, k[1], ENUM), kmLevel: smallInt(raw, k[3], ENUM),
    challenge: value(raw, want(k[4], OCTETS)), apps, trust,
  };
}

// -> the phone's public key (SPKI bytes), or throws AttestError.
//   chain      certificates (DER), leaf first        challenge  the bytes the key was made with
//   packages   allowed package names                 signers    allowed signing certificates (sha256 hex)
//   roots      trusted certificates (parseCert)      revoked    Set from readStatusList
async function verifyKeyAttestation({ chain, challenge, packages, signers, roots, revoked, now = Date.now() }) {
  if (!Array.isArray(chain) || !chain.length) throw bad("malformed");
  if (chain.length > MAX_CHAIN) throw bad("chain");
  let certs;
  try { certs = chain.map(parseCert); } catch (_) { throw bad("malformed"); }
  await checkChain(certs, roots, now, revoked);
  const leaf = certs[0];
  if (!leaf.key || leaf.key.kind !== "EC" || leaf.key.curve.name !== "P-256") throw bad("level");
  const raw = leaf.ext.get(OID_ATTEST);
  if (!raw) throw bad("malformed");
  let d;
  try { d = readDescription(raw); } catch (_) { throw bad("malformed"); }
  const hardware = (v) => v === 1 || v === 2;  // TrustedEnvironment, StrongBox
  if (!hardware(d.level) || !hardware(d.kmLevel)) throw bad("level");
  if (!equal(d.challenge, challenge)) throw bad("challenge");
  if (d.trust.length !== 1 || !d.trust[0].locked || d.trust[0].state !== 0) throw bad("boot");
  if (!d.apps.length) throw bad("app");
  for (const a of d.apps) {
    if (!a.names.some((n) => packages.includes(n))) throw bad("app");
    if (!a.digests.length || !a.digests.every((x) => signers.includes(x))) throw bad("app");
  }
  return new Uint8Array(leaf.spki);
}

// Google's status list {"entries": {"<serial hex>": {"status": "REVOKED" | "SUSPENDED"}}} -> Set of serials
function readStatusList(j) {
  if (!j || typeof j !== "object" || !j.entries || typeof j.entries !== "object" || Array.isArray(j.entries)) throw new Error("bad status list");
  const out = new Set();
  for (const [serial, e] of Object.entries(j.entries)) if (e && (e.status === "REVOKED" || e.status === "SUSPENDED")) out.add(normSerial(serial));
  return out;
}

// What the phone signs (frame: appattest.js). The Keystore challenge ties the hardware key to the
// library core's own key (pub); a signature is good for one challenge, one library and that pub.
const attestChallenge = (challenge, pub) => sha256(frame("attest android", challenge, pub));
const libkeyMessage = (challenge, g, l, pub, v) => frame("libkey android", challenge, g, l, pub, v);

// SHA256withECDSA (DER) by the stored key
async function verifySignature(spki, message, sig) {
  try {
    const key = await subtle().importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await subtle().verify({ name: "ECDSA", hash: "SHA-256" }, key, derSigToRaw(sig, 32), message);
  } catch (_) {
    return false;
  }
}

module.exports = { REASONS, MAX_CHAIN, parseCert, verifyKeyAttestation, readStatusList, attestChallenge, libkeyMessage, verifySignature };
