#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
image="finance-ocr-quality:${GITHUB_RUN_ID:-local}"
work="$(mktemp -d)"
trap 'rm -rf "$work"; docker image rm "$image" >/dev/null 2>&1 || true' EXIT
cargo build --locked -p finance-tools --bin finance-ocr
cp "target/debug/finance-ocr" "$work/"
# Use the signed distro test font already provisioned on the CI host.
# The isolated inference container no longer needs a second network APT install.
font=/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf
test -s "$font" || { echo 'Missing distro test fixture: install fonts-dejavu-core on the CI host' >&2; exit 65; }
install -m 0444 "$font" "$work/DejaVuSans.ttf"
sha256sum "$work/DejaVuSans.ttf"
docker build -f tests/ocr/quality/Dockerfile --tag "$image" "$work"
timeout --kill-after=5s 120s docker run --rm --network none --read-only \
  --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 \
  --cpus 1 --memory 768m --pids-limit 32 --tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777 \
  "$image"
echo 'PASS: synthetic grayscale quality metrics, bounded deskew, inverse affine mapping and negative probes'
