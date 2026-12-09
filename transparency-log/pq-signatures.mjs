#!/usr/bin/env node
// Post-quantum signatures over the transparency log (FIPS 204 ML-DSA-87 and
// FIPS 205 SLH-DSA-SHA2-256s). Each signed day gets one file,
// transparency-log/signatures/<day>.json, holding both signatures over the
// exact log line for that day. The line already commits to the day's export
// sha256 and Merkle root, so a valid signature binds Veridion's key to that
// root. Hashes (SHA-256 Merkle tree, RFC 3161 and Bitcoin timestamps) are not
// broken by a quantum computer the way RSA and elliptic-curve signatures are;
// these two signature schemes are the NIST post-quantum standards. Neither is
// a claim that anything is "quantum-proof".
//
// Needs Node.js 24.7 or later (OpenSSL 3.5 provides both algorithms).
//
//   node transparency-log/pq-signatures.mjs sign [--day <YYYY-MM-DD>]
//     Signs one day (default: the last line of log.txt). Private keys come
//     only from the environment: TLOG_ML_DSA_87_KEY and TLOG_SLH_DSA_KEY
//     (PKCS#8 PEM). With neither set it signs nothing and exits 0
//     ("keys_not_configured"); with one set it fails. A key whose public half
//     differs from the committed keys/*.pub.pem fails. An existing signature
//     file for the day is never rewritten.
//   node transparency-log/pq-signatures.mjs verify
//     Verifies every signatures/*.json against log.txt and keys/*.pub.pem.
//   node transparency-log/pq-signatures.mjs self-test
//     Generates throwaway keys and round-trips both algorithms. No file is written.
//
// Prints one JSON object. Exit 0 on success, 1 on any failure.

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const LOG = join(HERE, "log.txt");
const KEYS = join(HERE, "keys");
const SIGS = join(HERE, "signatures");
export const SCHEMA = "veridion-transparency-signature/v1";
// Domain separation: a signature here can never be replayed as a signature over anything else.
export const DOMAIN = "veridion-transparency-log/v1\n";
export const ALGORITHMS = Object.freeze([
  { id: "ML-DSA-87", standard: "FIPS 204", keyType: "ml-dsa-87", env: "TLOG_ML_DSA_87_KEY", pub: "ml-dsa-87.pub.pem" },
  { id: "SLH-DSA-SHA2-256s", standard: "FIPS 205", keyType: "slh-dsa-sha2-256s", env: "TLOG_SLH_DSA_KEY", pub: "slh-dsa-sha2-256s.pub.pem" },
]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const sha256 = data => createHash("sha256").update(data).digest("hex");
const spki = key => (key.type === "public" ? key : createPublicKey(key)).export({ type: "spki", format: "der" });

export function logLines(text) {
  return text.split("\n").filter(line => line && !line.startsWith("#"));
}

export function messageFor(line) {
  if (!line || /[\r\n]/.test(line)) throw new Error("bad_line");
  return Buffer.from(DOMAIN + line, "utf8");
}

export function signDay({ line, keys, signedAt }) {
  const day = line.split(" ")[0];
  if (!DAY.test(day)) throw new Error("bad_line");
  const message = messageFor(line);
  return {
    schema: SCHEMA, day, line, line_sha256: sha256(line), domain: DOMAIN.trim(), signed_at: signedAt,
    signatures: ALGORITHMS.map(alg => {
      const { privateKey } = keys[alg.id];
      const signature = sign(null, message, privateKey);
      if (!verify(null, message, createPublicKey(privateKey), signature)) throw new Error("self_verify_failed");
      return { algorithm: alg.id, standard: alg.standard, public_key_sha256: sha256(spki(privateKey)),
        signature_base64: signature.toString("base64") };
    }),
  };
}

export function verifyRecord({ record, lines, publicKeys }) {
  if (record?.schema !== SCHEMA || !DAY.test(record.day) || record.domain !== DOMAIN.trim()) throw new Error("bad_record");
  const matches = lines.filter(line => line.split(" ")[0] === record.day);
  if (matches.length !== 1 || matches[0] !== record.line || sha256(record.line) !== record.line_sha256) throw new Error(`line_mismatch:${record.day}`);
  const message = messageFor(record.line);
  if (!Array.isArray(record.signatures) || record.signatures.length !== ALGORITHMS.length) throw new Error(`signature_set:${record.day}`);
  for (const [i, alg] of ALGORITHMS.entries()) {
    const s = record.signatures[i];
    const key = publicKeys[alg.id];
    if (s?.algorithm !== alg.id || s.public_key_sha256 !== sha256(spki(key))) throw new Error(`key_mismatch:${record.day}:${alg.id}`);
    if (!verify(null, message, key, Buffer.from(s.signature_base64, "base64"))) throw new Error(`bad_signature:${record.day}:${alg.id}`);
  }
  return true;
}

function committedPublicKeys() {
  const out = {};
  for (const alg of ALGORITHMS) {
    const path = join(KEYS, alg.pub);
    if (!existsSync(path)) throw new Error(`public_key_missing:${alg.pub}`);
    out[alg.id] = createPublicKey(readFileSync(path, "utf8"));
    if (out[alg.id].asymmetricKeyType !== alg.keyType) throw new Error(`public_key_type:${alg.pub}`);
  }
  return out;
}

function run(argv, env) {
  const [command] = argv;
  if (command === "self-test") {
    const keys = Object.fromEntries(ALGORITHMS.map(alg => [alg.id, generateKeyPairSync(alg.keyType)]));
    const line = "2000-01-01 self-test";
    const record = signDay({ line, keys, signedAt: new Date().toISOString() });
    verifyRecord({ record, lines: [line], publicKeys: Object.fromEntries(ALGORITHMS.map(a => [a.id, keys[a.id].publicKey])) });
    let tampered = false;
    try { verifyRecord({ record, lines: [line + "x"], publicKeys: Object.fromEntries(ALGORITHMS.map(a => [a.id, keys[a.id].publicKey])) }); } catch { tampered = true; }
    if (!tampered) throw new Error("tamper_not_detected");
    return { action: "self_test_passed", node: process.version, openssl: process.versions.openssl,
      signature_bytes: Object.fromEntries(record.signatures.map(s => [s.algorithm, Buffer.from(s.signature_base64, "base64").length])) };
  }
  const lines = logLines(readFileSync(LOG, "utf8"));
  if (command === "verify") {
    if (!existsSync(SIGS)) return { action: "verified", days: 0 };
    const publicKeys = committedPublicKeys();
    const files = readdirSync(SIGS).filter(name => /^\d{4}-\d{2}-\d{2}\.json$/.test(name)).sort();
    for (const name of files) {
      const record = JSON.parse(readFileSync(join(SIGS, name), "utf8"));
      if (`${record.day}.json` !== name) throw new Error(`file_name:${name}`);
      verifyRecord({ record, lines, publicKeys });
    }
    return { action: "verified", days: files.length };
  }
  if (command === "sign") {
    const present = ALGORITHMS.filter(alg => env[alg.env]);
    if (present.length === 0) return { action: "keys_not_configured" };
    if (present.length !== ALGORITHMS.length) throw new Error("partial_keys");
    const dayIndex = argv.indexOf("--day");
    const day = dayIndex < 0 ? lines.at(-1)?.split(" ")[0] : argv[dayIndex + 1];
    const matches = lines.filter(line => line.split(" ")[0] === day);
    if (!DAY.test(day ?? "") || matches.length !== 1) throw new Error("day_not_in_log");
    const publicKeys = committedPublicKeys();
    const keys = {};
    for (const alg of ALGORITHMS) {
      const privateKey = createPrivateKey(env[alg.env]);
      if (privateKey.asymmetricKeyType !== alg.keyType) throw new Error(`private_key_type:${alg.id}`);
      if (!spki(privateKey).equals(spki(publicKeys[alg.id]))) throw new Error(`private_key_not_committed:${alg.id}`);
      keys[alg.id] = { privateKey };
    }
    const path = join(SIGS, `${day}.json`);
    if (existsSync(path)) {
      verifyRecord({ record: JSON.parse(readFileSync(path, "utf8")), lines, publicKeys });
      return { action: "already_signed", day };
    }
    const record = signDay({ line: matches[0], keys, signedAt: new Date().toISOString() });
    verifyRecord({ record, lines, publicKeys });
    mkdirSync(SIGS, { recursive: true });
    writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`, { flag: "wx" });
    return { action: "signed", day, line_sha256: record.line_sha256 };
  }
  throw new Error("usage: sign [--day YYYY-MM-DD] | verify | self-test");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(run(process.argv.slice(2), process.env))); }
  catch (error) { console.log(JSON.stringify({ action: "failed", reason: error.message })); process.exitCode = 1; }
}
