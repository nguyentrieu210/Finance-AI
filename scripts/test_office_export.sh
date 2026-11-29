#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
image="finance-office-export:${GITHUB_RUN_ID:-local}"
work="$(mktemp -d)"
trap 'rm -rf "$work"; docker image rm "$image" >/dev/null 2>&1 || true' EXIT
cargo build --locked -p finance-tools --bin finance-office-probe
cp "target/debug/finance-office-probe" "$work/"
# Use the runner's reachable, signed Ubuntu archive mirror (including security).
mirror=$(awk '$1=="URIs:" {for(i=2;i<=NF;i++) if ($i ~ /^http:\/\/([a-z0-9-]+\.)*archive\.ubuntu\.com\/ubuntu\/?$/) {print $i; exit}}' /etc/apt/sources.list.d/ubuntu.sources 2>/dev/null || true)
mirror="${mirror:-http://archive.ubuntu.com/ubuntu}"
docker build --network=host --build-arg "UBUNTU_MIRROR=${mirror%/}" -f tests/export/Dockerfile --tag "$image" "$work"
(
 ulimit -f 8192
 timeout --kill-after=5s 120s docker run --rm --network none --read-only \
 --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 \
 --cpus 2 --memory 1024m --pids-limit 64 --tmpfs /tmp:rw,nosuid,nodev,size=128m,mode=1777 \
 "$image" > "$work/result.json"
)
FINANCE_EXPORT_JSON="$work/result.json" cargo test --locked -p finance-templates --test real_export -- --ignored --exact real_office_export
echo 'PASS: actual DOCX, XLSX, LibreOffice PDF and Rust manifest readback'
