#!/usr/bin/env bash
# OpenTimestamps (Bitcoin) witnesses for transparency-log/log.txt, beside the
# RFC 3161 tokens. A proof commits to the SHA-256 of the whole log file as it
# was in that day's commit, through a chain of SHA-256 operations that ends in
# a Bitcoin block header. It uses no signature and no key, and it does not
# rely on Veridion, GitHub or a time-stamp authority staying honest.
#
#   stamp   : submit today's log to the public OpenTimestamps calendars and
#             write ots/<UTC date>.log.txt.ots (pending until a block confirms)
#   upgrade : ask the calendars to complete every pending proof with its
#             Bitcoin block attestation; a still-pending proof is left as is
#
# Neither mode can block the git record: the workflow runs them with
# continue-on-error, exactly like the RFC 3161 witnesses.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p ots
case "${1:-}" in
  stamp)
    day="$(date -u +%F)"
    tmp="$(mktemp -d)"
    cp log.txt "$tmp/log.txt"
    ots stamp "$tmp/log.txt"
    mv "$tmp/log.txt.ots" "ots/${day}.log.txt.ots"
    echo "ots: stamped ots/${day}.log.txt.ots sha256=$(sha256sum log.txt | cut -d' ' -f1)"
    ;;
  upgrade)
    shopt -s nullglob
    for proof in ots/*.ots; do
      ots upgrade "$proof" || echo "ots: $proof still pending"
      rm -f "$proof.bak"
    done
    ;;
  *)
    echo "usage: ots.sh stamp|upgrade" >&2
    exit 2
    ;;
esac
