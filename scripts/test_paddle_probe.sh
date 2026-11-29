#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Native Paddle engine is an external, independently qualified provider.
# No Python fallback and no fabricated detection results.
image="${FINANCE_NATIVE_PADDLE_IMAGE:-}"
[[ "$image" =~ ^[a-z0-9./:_-]+@sha256:[0-9a-f]{64}$ ]] || {
  echo 'BLOCKED: supply a reviewed digest-pinned native Paddle image implementing the v1 synthetic probe contract' >&2
  exit 65
}
export FINANCE_PADDLE_RECOGNIZER="${FINANCE_PADDLE_RECOGNIZER:-latin_PP-OCRv5_mobile_rec}"
case "$FINANCE_PADDLE_RECOGNIZER" in latin_PP-OCRv5_mobile_rec|latin_PP-OCRv3_mobile_rec) ;; *) exit 2;; esac
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
docker pull "$image"
docker image inspect "$image" --format 'Native Paddle probe image ID: {{.Id}}'
# Real isolated inference, same exact acceptance test as the previous provider.
(
  ulimit -f 4096
  timeout --kill-after=5s 180s docker run --rm --network none --read-only \
    --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 \
    -e FINANCE_PADDLE_RECOGNIZER --cpus 2 --memory 3g --pids-limit 128 \
    --tmpfs /tmp:rw,nosuid,nodev,size=256m,mode=1777 "$image" > "$work/result.json"
)
FINANCE_PADDLE_JSON="$work/result.json" cargo test --locked -p finance-ocr --test real_paddle -- --ignored --exact real_paddle_vietnamese
echo 'PASS: native provider isolated Vietnamese inference -> Rust candidate geometry'
