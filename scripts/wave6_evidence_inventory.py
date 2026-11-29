"""Offline evidence inventory only. Never authorizes release or verifies signatures."""
import argparse
import json
import re
from pathlib import Path

REQUIREMENTS = {
  "X01": [
    "do_api_contract",
    "erp_api_contract",
    "do_sandbox_access",
    "erp_sandbox_access",
    "approved_identity_mapping",
    "approved_dossier_status_mapping",
    "approved_payment_reversal_mapping",
    "data_security_approval",
    "integration_owner_approval"
  ],
  "X02": [
    "do_capability_probe",
    "do_dispatch_ack",
    "do_lost_ack_lookup",
    "do_duplicate_replay",
    "do_conflicting_replay_rejected",
    "do_out_of_order_rejected",
    "do_cross_company_rejected",
    "do_invalid_signature_rejected"
  ],
  "X03": [
    "erp_readonly_permission",
    "erp_full_coverage",
    "erp_stale_partial_rejected",
    "erp_duplicate_replay",
    "erp_conflicting_replay_rejected",
    "erp_payment_reconciled",
    "erp_reversal_reconciled",
    "erp_cross_company_rejected"
  ],
  "G04": [
    "integrated_ci",
    "representative_corpus",
    "staging_capacity",
    "staging_recovery",
    "finance_signoff",
    "security_signoff"
  ],
  "G05": [
    "owner_acceptance",
    "security_release_approval",
    "live_reconciliation",
    "rollback_rehearsal"
  ]
}
# Order follows original task dependencies, not an invented replacement DAG.
DEPENDENCIES = {"X01": [], "X02": ["X01"], "X03": ["X01"],
                "G04": [], "G05": ["G04", "X02", "X03"]}
FIELDS = {"artifact_id", "sha256", "commit", "review_record"}
SHA = re.compile(r"[0-9a-f]{64}")
COMMIT = re.compile(r"[0-9a-f]{40}")
REF = re.compile(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,159}")


def inspect(packet):
    if not isinstance(packet, dict) or set(packet) != {"version", "release_commit", "evidence"}:
        raise ValueError("unexpected packet fields")
    if packet["version"] != 1 or type(packet["version"]) is not int:
        raise ValueError("unsupported version")
    commit = packet["release_commit"]
    if commit is not None and (not isinstance(commit, str) or not COMMIT.fullmatch(commit)):
        raise ValueError("invalid release commit")
    expected = {key for keys in REQUIREMENTS.values() for key in keys}
    entries = packet["evidence"]
    if not isinstance(entries, dict) or set(entries) != expected:
        raise ValueError("evidence inventory mismatch")
    for key, item in entries.items():
        if item is None:
            continue
        if not isinstance(item, dict) or set(item) != FIELDS:
            raise ValueError(f"{key}: invalid evidence fields")
        if commit is None or item["commit"] != commit:
            raise ValueError(f"{key}: evidence not bound to release commit")
        if not isinstance(item["sha256"], str) or not SHA.fullmatch(item["sha256"]):
            raise ValueError(f"{key}: invalid digest")
        for field in ("artifact_id", "review_record"):
            value = item[field]
            if not isinstance(value, str) or not REF.fullmatch(value) or ".." in value:
                raise ValueError(f"{key}: invalid opaque reference")
    reports = {}
    for stage, keys in REQUIREMENTS.items():
        missing = [key for key in keys if entries[key] is None]
        prerequisites = [dep for dep in DEPENDENCIES[stage]
                         if reports[dep]["status"] != "REFERENCES_PRESENT_UNVERIFIED"]
        reports[stage] = {
            "status": "BLOCKED" if missing or prerequisites else "REFERENCES_PRESENT_UNVERIFIED",
            "missing": missing,
            "dependencies_blocked": prerequisites,
        }
    return {"release_authorized": False, "stages": reports}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("packet", type=Path)
    args = parser.parse_args()
    try:
        report = inspect(json.loads(args.packet.read_text(encoding="utf-8")))
    except (OSError, ValueError) as exc:
        parser.exit(2, f"Invalid inventory: {exc}\n")
    print(json.dumps(report, indent=2))
    # Even a complete inventory requires independent authenticated review.
    return 1 if any(s["status"] == "BLOCKED" for s in report["stages"].values()) else 0


if __name__ == "__main__":
    raise SystemExit(main())
