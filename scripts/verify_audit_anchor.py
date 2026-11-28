#!/usr/bin/env python3
"""Offline E22 checkpoint verifier. Public key fingerprint and checkpoint
files must be obtained from independent custody, not the restored database.
No database access, signing keys, export of secrets or external network calls.
"""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess
import tempfile
import uuid

DOMAIN = b"finance.audit.checkpoint/v1\x00"
HEX = re.compile(r"[0-9a-f]{64}")
MAX_LINE = 16384


def require(ok, message):
    if not ok:
        raise ValueError(message)


def strict_pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON key")
        result[key] = value
    return result


def parse(raw):
    return json.loads(raw, object_pairs_hook=strict_pairs)


def read_bounded(path, n):
    with path.open("rb") as stream:
        result = stream.read(n + 1)
    require(len(result) <= n, "input exceeds bound")
    return result


def digest(value):
    require(isinstance(value, str) and HEX.fullmatch(value), "invalid digest")
    return bytes.fromhex(value)


def identifier(value):
    require(isinstance(value, str), "invalid UUID")
    u = uuid.UUID(value)
    require(str(u) == value and u.int != 0, "noncanonical UUID")
    return u.bytes


def number(value, minimum=0):
    require(type(value) is int and minimum <= value <= (1 << 63) - 1,
            "invalid integer")
    return value


def checkpoint(path, signature_path, public_key, pinned_key, tenant):
    raw = read_bounded(path, 4096)
    sig = read_bounded(signature_path, 64)
    require(len(sig) == 64, "invalid signature size")
    require(hashlib.sha256(public_key).digest() == pinned_key,
            "independent public key fingerprint mismatch")
    obj = parse(raw)
    require(set(obj) == {"schema", "tenant", "sequence", "digest"}
            and obj["schema"] == "finance.audit.checkpoint.v1", "checkpoint schema")
    require(identifier(obj["tenant"]) == tenant, "checkpoint tenant mismatch")
    seq = number(obj["sequence"], 1)
    hashed = digest(obj["digest"])
    # Verify Ed25519 over exact domain-separated bytes. Never sign here.
    with tempfile.TemporaryDirectory(prefix="finance-anchor-") as td:
        root = pathlib.Path(td)
        (root / "key.pem").write_bytes(public_key)
        (root / "message").write_bytes(DOMAIN + raw)
        (root / "signature").write_bytes(sig)
        p = subprocess.run(
            ["openssl", "pkeyutl", "-verify", "-pubin", "-inkey",
             str(root / "key.pem"), "-rawin", "-in", str(root / "message"),
             "-sigfile", str(root / "signature")],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, timeout=10, check=False)
        require(p.returncode == 0, "independent checkpoint signature invalid")
    return seq, hashed


def verify_events(stream, tenant, start, end):
    seq, previous = start
    require(end[0] >= seq, "checkpoint rollback")
    keys = {"tenant", "company", "id", "actor", "command", "correlation",
            "resource", "sequence", "unix_micros", "action", "previous", "digest"}
    while True:
        raw = stream.readline(MAX_LINE + 1)
        if not raw:
            break
        require(len(raw) <= MAX_LINE, "event exceeds bound")
        e = parse(raw)
        require(set(e) == keys, "event schema")
        require(identifier(e["tenant"]) == tenant, "wrong tenant")
        require(number(e["sequence"], 1) == seq + 1 and seq < end[0], "sequence gap or overrun")
        require(digest(e["previous"]) == previous, "previous digest mismatch")
        action = e["action"]
        require(isinstance(action, str) and re.fullmatch(r"[A-Z0-9_]{1,128}", action), "action")
        body = b"finance.audit/v1" + previous
        for k in ("tenant", "company", "id", "actor", "command", "correlation", "resource"):
            body += identifier(e[k])
        body += e["sequence"].to_bytes(8, "big") + number(e["unix_micros"]).to_bytes(8, "big")
        calculated = hashlib.sha256(body + action.encode("ascii")).digest()
        require(calculated == digest(e["digest"]), "event digest mismatch")
        seq, previous = e["sequence"], calculated
    require((seq, previous) == end, "truncated or rewritten chain")
    return seq


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("tenant", "key-sha256"):
        parser.add_argument("--" + name, required=True)
    for name in ("public-key", "end", "end-signature", "events"):
        parser.add_argument("--" + name, type=pathlib.Path, required=True)
    parser.add_argument("--minimum-through", type=int, required=True,
                        help="minimum sequence obtained from independent checkpoint custody")
    parser.add_argument("--start", type=pathlib.Path)
    parser.add_argument("--start-signature", type=pathlib.Path)
    args = parser.parse_args()
    tenant = identifier(args.tenant)
    key = read_bounded(args.public_key, 4096)
    pin = digest(args.key_sha256)
    require(bool(args.start) == bool(args.start_signature), "start and signature required together")
    start = checkpoint(args.start, args.start_signature, key, pin, tenant) if args.start else (0, bytes(32))
    end = checkpoint(args.end, args.end_signature, key, pin, tenant)
    require(end[0] >= number(args.minimum_through, 1), "checkpoint older than independently required sequence")
    with args.events.open("rb") as stream:
        seq = verify_events(stream, tenant, start, end)
    print(json.dumps({"status": "VERIFIED", "tenant": args.tenant, "from": start[0], "through": seq}))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, TypeError, KeyError, OSError, subprocess.SubprocessError) as exc:
        raise SystemExit("checkpoint verification failed: " + str(exc))
