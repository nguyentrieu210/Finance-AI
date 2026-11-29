#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Clamd is installed by GitHub Actions, never on VPS. Synthetic local signature only.
work="$(mktemp -d)"
pid=""
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
mkdir "$work/db"
cargo build --locked -p finance-tools --bin finance-qualification-utils
tool="$PWD/target/debug/finance-qualification-utils"
"$tool" clamd-fixture "$work/db/synthetic.ndb"
port="$("$tool" free-port)"
cat > "$work/clamd.conf" <<EOF
Foreground yes
DatabaseDirectory $work/db
TCPSocket $port
TCPAddr 127.0.0.1
StreamMaxLength 25M
MaxFileSize 25M
MaxScanSize 25M
MaxThreads 2
ReadTimeout 15
CommandReadTimeout 15
SelfCheck 0
EOF
clamd --version
clamd --config-file="$work/clamd.conf" >"$work/clamd.log" 2>&1 &
pid=$!
"$tool" clamd-ready "$port"
FINANCE_CLAMD_PROBE_ADDRESS="127.0.0.1:$port" cargo test --locked -p finance-documents --test scan_db -- --ignored --exact real_clamd_synthetic_signatures
echo 'PASS: Rust INSTREAM adapter with actual ClamAV engine and local synthetic signature; not a current malware database'
