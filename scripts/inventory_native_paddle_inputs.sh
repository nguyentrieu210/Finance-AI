#!/usr/bin/env bash
set -euo pipefail
# Discovery only: checksums observed from public HTTPS downloads are NOT approvals.
# No execution or extraction of untrusted archives to the filesystem.
out="${1:?output directory required}"
mkdir -p "$out"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
printf '%s\n' 'OBSERVED_NOT_APPROVED — independent review required; not release evidence.' > "$out/STATUS.txt"
download() {
  curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 15 --max-time 180 --retry 2 --retry-max-time 210 --max-filesize "$3" \
    --output "$2" "$1"
  test -s "$2"
}
sdk='https://paddle-inference-lib.bj.bcebos.com/3.0.0/cxx_c/Linux/CPU/gcc8.2_avx_mkl/paddle_inference.tgz'
printf '%s\n' "$sdk" > "$out/sdk-source.txt"
download "$sdk" "$work/sdk.tgz" 800000000
sha256sum "$work/sdk.tgz" | cut -d' ' -f1 > "$out/sdk-observed-sha256.txt"
timeout 60s tar -tzf "$work/sdk.tgz" > "$out/sdk-archive-paths.txt"
rm "$work/sdk.tgz"
base='https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0'
for model in PP-OCRv5_mobile_det latin_PP-OCRv5_mobile_rec latin_PP-OCRv3_mobile_rec; do
  url="$base/${model}_infer.tar"
  printf '%s\n' "$url" > "$out/$model-source.txt"
  archive="$work/$model.tar"
  download "$url" "$archive" 104857600
  sha256sum "$archive" | cut -d' ' -f1 > "$out/$model-observed-sha256.txt"
  timeout 30s tar -tf "$archive" > "$out/$model-archive-paths.txt"
  timeout 30s tar -tvf "$archive" > "$out/$model-archive-types.txt"
  : > "$out/$model-file-sha256.txt"
  for name in inference.json inference.pdmodel inference.pdiparams inference.yml; do
    mapfile -t matches < <(grep -E "(^|/)$name$" "$out/$model-archive-paths.txt" || true)
    if (( ${#matches[@]} == 0 )); then continue; fi
    [[ ${#matches[@]} == 1 ]]
    member="${matches[0]}"
    [[ "$member" =~ ^[A-Za-z0-9_./-]+$ && "$member" != /* && "$member" != -* && "$member" != *../* ]]
    # Stream the exact file, bounded by the OS and never extract onto disk.
    (ulimit -f 204800; timeout 30s tar -xOf "$archive" -- "$member" > "$work/member")
    test -s "$work/member"
    [[ "$(stat -c %s "$work/member")" -le 104857600 ]]
    printf '%s %s\n' "$(sha256sum "$work/member" | cut -d' ' -f1)" "$name" >> "$out/$model-file-sha256.txt"
    rm "$work/member"
  done
  grep -q ' inference.yml$' "$out/$model-file-sha256.txt"
  grep -q ' inference.pdiparams$' "$out/$model-file-sha256.txt"
  grep -Eq ' inference.(json|pdmodel)$' "$out/$model-file-sha256.txt"
  rm "$archive"
done
docker buildx imagetools inspect ubuntu:24.04 > "$out/base-image-observed.txt"
echo 'Observed candidate inputs only. No native inference or release approval claimed.'
