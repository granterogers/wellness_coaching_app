#!/usr/bin/env bash
# Installs age from its official release, checked against a pinned SHA-256 (DECISIONS 2026-12-23).
# Ubuntu's own age is 1.1.1, which can't encrypt to the coach's post-quantum key (age1pq1…): that
# needs age 1.3.0 or later. To move to a newer release, change both lines below together, taking the
# SHA-256 from the release page and checking it against a download.
#   scripts/backup/install-age.sh
set -euo pipefail

version=v1.4.0
sha256=63d2f666efd5456eff86c956449ecb322f2b6eb6c5a5af4714ebb318650867cd

[ "$(uname -sm)" = "Linux x86_64" ] || { echo "install-age.sh: Linux x86_64 only"; exit 1; }
sudo=sudo
[ "$(id -u)" = 0 ] && sudo=

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
curl -fsSL --retry 3 -o "$tmp/age.tar.gz" \
  "https://github.com/FiloSottile/age/releases/download/$version/age-$version-linux-amd64.tar.gz"
echo "$sha256  $tmp/age.tar.gz" | sha256sum -c --quiet - \
  || { echo "::error::age $version download doesn't match its pinned SHA-256"; exit 1; }
tar -xzf "$tmp/age.tar.gz" -C "$tmp"
$sudo install -m 0755 "$tmp/age/age" "$tmp/age/age-keygen" /usr/local/bin/
hash -r
[ "$(age --version)" = "$version" ] || { echo "::error::age on PATH is $(age --version), not $version"; exit 1; }
echo "age $version installed (SHA-256 checked)"
