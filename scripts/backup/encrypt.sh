#!/usr/bin/env bash
# Packs a directory and encrypts it with age to the coach's public key (backup/age-recipients.txt), for
# backup.yml and deploy.yml. It fails loudly and leaves no output file unless the result is an age file
# encrypted to exactly the keys listed, so nothing unencrypted can be uploaded. Plain text never goes to
# the output path: age writes there, and only after the checks does the file take its name.
#   scripts/backup/encrypt.sh <directory> <output: name.tar.gz.age (gzipped) or name.tar.age>
# BACKUP_RECIPIENTS names another recipients file (the restore drill's throwaway key).
set -euo pipefail

src=${1:?directory to pack}
out=${2:?output file}
here=$(cd "$(dirname "$0")" && pwd)
recipients=${BACKUP_RECIPIENTS:-$here/../../backup/age-recipients.txt}
part="$out.part"

# Removes only the part file: the output exists only after the final rename, and an earlier file with
# the same name is never touched.
fail() {
  rm -f "$part"
  echo "::error::backup encryption failed: $1"
  exit 1
}

[ -d "$src" ] || fail "no directory to pack"
[ -e "$out" ] && fail "the output file already exists"
case "$out" in
  *.tar.gz.age) gz=1 ;;
  *.tar.age) gz=0 ;;
  *) fail "the output must end .tar.gz.age or .tar.age" ;;
esac

# The recipients: public keys only, each post-quantum (age 1.3+), at least one.
[ -f "$recipients" ] || fail "no recipients file"
grep -qi 'AGE-SECRET-KEY' "$recipients" && fail "the recipients file holds a PRIVATE key: remove it now"
keys=$(grep -v '^[[:space:]]*#' "$recipients" | grep -c '[^[:space:]]' || true)
[ "$keys" -ge 1 ] || fail "the recipients file lists no key"
bad=$(grep -v '^[[:space:]]*#' "$recipients" | grep '[^[:space:]]' | grep -vc '^age1pq1[02-9ac-hj-np-z]*$' || true)
[ "$bad" = 0 ] || fail "every key must be one whole age1pq1… line (post-quantum, nothing else on it)"

v=$(age --version 2> /dev/null || true)
[ -n "$v" ] || fail "age is not installed (scripts/backup/install-age.sh)"
v=${v#v}
[ "$(printf '%s\n' 1.3.0 "$v" | sort -V | head -n1)" = 1.3.0 ] || fail "age $v can't use post-quantum keys: 1.3.0 or later needed"

# Pack and encrypt; pipefail makes a failure anywhere in the pipe fail it.
if [ "$gz" = 1 ]; then
  tar -C "$src" -cf - . | gzip -9 | age -R "$recipients" -o "$part" || fail "packing or encrypting stopped"
else
  tar -C "$src" -cf - . | age -R "$recipients" -o "$part" || fail "packing or encrypting stopped"
fi

# The result must be an age file whose header holds one post-quantum stanza per key and nothing else.
[ -s "$part" ] || fail "no encrypted output"
[ "$(head -n 1 "$part")" = "age-encryption.org/v1" ] || fail "the output is not an age file"
stanzas=$(awk 'NR == 1 { next } /^--- / { exit } /^-> / { print $2 }' "$part")
[ "$(printf '%s\n' "$stanzas" | grep -c .)" = "$keys" ] || fail "the output isn't encrypted to every key"
[ -z "$(printf '%s\n' "$stanzas" | grep -v '^mlkem768x25519$' | grep -v '^$' || true)" ] \
  || fail "the output holds a key stanza that isn't post-quantum"

mv "$part" "$out"
echo "encrypted to $keys post-quantum key(s): $(basename "$out") ($(du -h "$out" | cut -f1))"
