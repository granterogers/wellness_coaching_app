#!/usr/bin/env bash
# Checks scripts/backup/encrypt.sh refuses, loudly and leaving no file, everything that could put an
# unencrypted or wrongly encrypted backup in an artifact; and that the coach's real key works.
# Run by CI's db job after scripts/backup/install-age.sh. Needs age 1.3 or later.
#   scripts/backup/encrypt-selftest.sh
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/src"
echo 'not real data' > "$work/src/data.sql"
age-keygen -o "$work/pq.key" 2> /dev/null
age-keygen -y "$work/pq.key" > "$work/pq.pub"
n=0

refuses() { # <what> <recipients file> <output name> [source directory]
  n=$((n + 1))
  local out="$work/out-$n/$3"
  mkdir -p "$work/out-$n"
  if BACKUP_RECIPIENTS="$2" bash "$here/encrypt.sh" "${4:-$work/src}" "$out" > "$work/log" 2>&1; then
    echo "FAIL: accepted $1"; exit 1
  fi
  grep -q '::error::backup encryption failed' "$work/log" || { echo "FAIL: no error for $1"; exit 1; }
  [ -z "$(ls -A "$work/out-$n")" ] || { echo "FAIL: left a file for $1"; exit 1; }
  echo "ok: refuses $1"
}

# A private key pasted into the recipients file.
cp "$work/pq.key" "$work/secret.txt"
refuses 'a private key in the recipients file' "$work/secret.txt" b.tar.gz.age
# A classical (not post-quantum) key.
printf 'age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p\n' > "$work/x25519.txt"
refuses 'a key that is not post-quantum' "$work/x25519.txt" b.tar.gz.age
# A key cut short, and one with a character changed.
head -c 1900 "$work/pq.pub" > "$work/short.txt"; echo >> "$work/short.txt"
refuses 'a key cut short' "$work/short.txt" b.tar.gz.age
sed 's/.$/b/' "$work/pq.pub" > "$work/typo.txt"
refuses 'a key with a character no age key has' "$work/typo.txt" b.tar.gz.age
# No key at all, and a missing source.
printf '# nothing yet\n' > "$work/none.txt"
refuses 'no key' "$work/none.txt" b.tar.gz.age
refuses 'a missing directory' "$work/pq.pub" b.tar.gz.age "$work/nowhere"
refuses 'an output that is not .age' "$work/pq.pub" b.tar.gz
# An output that already exists: refused, and the earlier file is left as it was.
mkdir -p "$work/keep"; echo earlier > "$work/keep/b.tar.age"
if BACKUP_RECIPIENTS="$work/pq.pub" bash "$here/encrypt.sh" "$work/src" "$work/keep/b.tar.age" > /dev/null 2>&1; then
  echo "FAIL: overwrote an existing output"; exit 1
fi
[ "$(cat "$work/keep/b.tar.age")" = earlier ] || { echo "FAIL: an existing output was changed"; exit 1; }
echo "ok: refuses an existing output and leaves it alone"

# A throwaway key's backup opens again; the coach's key can only be shown to encrypt (no private key here).
out="$work/ok/b.tar.gz.age"; mkdir -p "$work/ok"
BACKUP_RECIPIENTS="$work/pq.pub" bash "$here/encrypt.sh" "$work/src" "$out" > /dev/null
age -d -i "$work/pq.key" "$out" | tar -xzO ./data.sql | grep -q 'not real data' || { echo "FAIL: round trip"; exit 1; }
echo "ok: a throwaway key's backup opens again"
bash "$here/encrypt.sh" "$work/src" "$work/ok/real.tar.age" > /dev/null
echo "ok: the coach's key in backup/age-recipients.txt encrypts"
