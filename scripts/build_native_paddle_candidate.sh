#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Run on an authorized Linux CI runner, never the production VPS.
# Observed-input diagnostics are not release qualification.
case "${FINANCE_PADDLE_INPUT_MODE:-reviewed}" in
  reviewed) ;;
  observed-diagnostic)
    [[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || { echo 'Diagnostic requires disposable GitHub-hosted runner' >&2; exit 65; }
    echo 'OBSERVED INPUTS: diagnostic only; no approval or release evidence' ;;
  *) exit 65 ;;
esac
: "${FINANCE_PADDLE_BASE_IMAGE:?pinned Ubuntu 24.04 image digest required}"
: "${FINANCE_PADDLE_SDK_ARCHIVE:?pinned Paddle Inference 3.0.0 MKL CPU SDK archive required}"
: "${FINANCE_PADDLE_SDK_SHA256:?pinned SDK SHA256 required}"
: "${FINANCE_PADDLE_MODEL_MANIFEST:?pinned model manifest required}"
: "${FINANCE_PADDLE_MODEL_MANIFEST_SHA256:?pinned model manifest SHA256 required}"
: "${FINANCE_PADDLE_MODEL_ARCHIVES:?directory containing the three pinned model archives required}"
[[ "$FINANCE_PADDLE_BASE_IMAGE" =~ ^[a-z0-9./:_-]+@sha256:[0-9a-f]{64}$ ]]
[[ "$FINANCE_PADDLE_SDK_SHA256" =~ ^[0-9a-f]{64}$ ]]
[[ "$FINANCE_PADDLE_MODEL_MANIFEST_SHA256" =~ ^[0-9a-f]{64}$ ]]
[[ "$(sha256sum "$FINANCE_PADDLE_SDK_ARCHIVE" | cut -d' ' -f1)" == "$FINANCE_PADDLE_SDK_SHA256" ]]
[[ "$(sha256sum "$FINANCE_PADDLE_MODEL_MANIFEST" | cut -d' ' -f1)" == "$FINANCE_PADDLE_MODEL_MANIFEST_SHA256" ]]
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
cargo build --locked -p finance-tools --bin finance-ocr --bin finance-paddle-probe
target/debug/finance-ocr prepare-models "$FINANCE_PADDLE_MODEL_MANIFEST" "$FINANCE_PADDLE_MODEL_ARCHIVES" "$work/models"
cp target/debug/finance-paddle-probe "$work/"
cp "$FINANCE_PADDLE_SDK_ARCHIVE" "$work/paddle-sdk.tar"
cp tests/ocr/paddle/native_main.cpp "$work/"
image="finance-paddle-native-candidate:${GITHUB_RUN_ID:-local}"
mirror=$(awk '$1=="URIs:" {for(i=2;i<=NF;i++) if ($i ~ /^http:\/\/([a-z0-9-]+\.)*archive\.ubuntu\.com\/ubuntu\/?$/) {print $i; exit}}' /etc/apt/sources.list.d/ubuntu.sources 2>/dev/null || true)
mirror="${mirror:-http://archive.ubuntu.com/ubuntu}"
docker build --network=host --build-arg "BASE_IMAGE=$FINANCE_PADDLE_BASE_IMAGE" --build-arg "UBUNTU_MIRROR=${mirror%/}" -f tests/ocr/paddle/Dockerfile.native -t "$image" "$work"
# Report actual linked SDK identity in a restricted, input-free process.
# Do not normalize, override or weaken the version check in the native probe.
timeout --kill-after=5s 30s docker run --rm --network none --read-only \
  --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 \
  --cpus 1 --memory 512m --pids-limit 64 \
  --entrypoint /usr/local/bin/finance-paddle-native "$image" --runtime-version
for model in latin_PP-OCRv5_mobile_rec latin_PP-OCRv3_mobile_rec; do
  (
    ulimit -f 4096
    timeout --kill-after=5s 180s docker run --rm --network none --read-only \
      --cap-drop ALL --security-opt no-new-privileges --user 65534:65534 \
      -e "FINANCE_PADDLE_RECOGNIZER=$model" --cpus 2 --memory 3g --pids-limit 128 \
      --tmpfs /tmp:rw,nosuid,nodev,size=256m,mode=1777 "$image" > "$work/result.json"
  )
  FINANCE_PADDLE_RECOGNIZER="$model" FINANCE_PADDLE_JSON="$work/result.json" cargo test --locked -p finance-ocr --test real_paddle -- --ignored --exact real_paddle_vietnamese
done
docker image inspect "$image" --format 'Candidate image ID: {{.Id}}'
if [[ "${FINANCE_PADDLE_INPUT_MODE:-reviewed}" == observed-diagnostic ]]; then
  echo 'DIAGNOSTIC ONLY: native inference tests completed; independent input/image review and release qualification remain required.'
else
  echo 'Candidate inference qualification completed; independent review and immutable registry digest still required.'
fi
