# Transparency log signing keys

The log is signed with two NIST post-quantum signature standards:

| File | Algorithm | Standard |
| --- | --- | --- |
| `ml-dsa-87.pub.pem` | ML-DSA-87 | FIPS 204 |
| `slh-dsa-sha2-256s.pub.pem` | SLH-DSA-SHA2-256s (stateless hash-based) | FIPS 205 |

Only the **public** keys live in this repository. The private keys exist in exactly two places: the founder's offline copy, and this repository's Actions secrets `TLOG_ML_DSA_87_KEY` and `TLOG_SLH_DSA_KEY`. Until both public keys are committed and both secrets are set, the daily run signs nothing and says so (`keys_not_configured`). The log itself is never held back by signing.

## Generating the keys (founder, on your own machine)

Needs OpenSSL 3.5 or later (`brew install openssl@3`, then check `$(brew --prefix openssl@3)/bin/openssl version`).

```sh
OSSL="$(brew --prefix openssl@3)/bin/openssl"
umask 077
"$OSSL" genpkey -algorithm ML-DSA-87 -out ml-dsa-87.key.pem
"$OSSL" pkey -in ml-dsa-87.key.pem -pubout -out ml-dsa-87.pub.pem
"$OSSL" genpkey -algorithm SLH-DSA-SHA2-256s -out slh-dsa-sha2-256s.key.pem
"$OSSL" pkey -in slh-dsa-sha2-256s.key.pem -pubout -out slh-dsa-sha2-256s.pub.pem
shasum -a 256 *.pub.pem
```

Then:

1. Add the two `*.key.pem` files as repository secrets (Settings → Secrets and variables → Actions): `TLOG_ML_DSA_87_KEY` and `TLOG_SLH_DSA_KEY`. Paste the whole PEM, header lines included.
2. Commit the two `*.pub.pem` files to this folder.
3. Keep an offline backup of the two private keys. Never commit them or paste them anywhere else.
4. Run the workflow once by hand. It signs today's line and verifies every signature.

## Verifying (anyone)

Node.js 24.7+ (OpenSSL 3.5) checks every signature against `log.txt` and these keys:

```sh
node transparency-log/pq-signatures.mjs verify
```

Each `signatures/<day>.json` signs the UTF-8 bytes `veridion-transparency-log/v1\n` followed by that day's exact log line, so any FIPS 204 / FIPS 205 implementation can verify it independently.

## What this does and does not claim

The signatures prove the holder of these keys published each line, using algorithms designed to resist known quantum attacks. The SHA-256 Merkle roots and the RFC 3161 and Bitcoin timestamps were already hash-based. None of this is a claim that anything is "quantum-proof", and it is not a compliance certification.
