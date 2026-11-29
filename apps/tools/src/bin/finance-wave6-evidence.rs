//! Offline reference inventory, never a release authorization.
use serde_json::{Value, json};
use std::{collections::BTreeSet, env, fs, process::ExitCode};

type Stage = (
    &'static str,
    &'static [&'static str],
    &'static [&'static str],
);
const STAGES: &[Stage] = &[
    (
        "X01",
        &[
            "do_api_contract",
            "erp_api_contract",
            "do_sandbox_access",
            "erp_sandbox_access",
            "approved_identity_mapping",
            "approved_dossier_status_mapping",
            "approved_payment_reversal_mapping",
            "data_security_approval",
            "integration_owner_approval",
        ],
        &[],
    ),
    (
        "X02",
        &[
            "do_capability_probe",
            "do_dispatch_ack",
            "do_lost_ack_lookup",
            "do_duplicate_replay",
            "do_conflicting_replay_rejected",
            "do_out_of_order_rejected",
            "do_cross_company_rejected",
            "do_invalid_signature_rejected",
        ],
        &["X01"],
    ),
    (
        "X03",
        &[
            "erp_readonly_permission",
            "erp_full_coverage",
            "erp_stale_partial_rejected",
            "erp_duplicate_replay",
            "erp_conflicting_replay_rejected",
            "erp_payment_reconciled",
            "erp_reversal_reconciled",
            "erp_cross_company_rejected",
        ],
        &["X01"],
    ),
    (
        "G04",
        &[
            "integrated_ci",
            "representative_corpus",
            "staging_capacity",
            "staging_recovery",
            "finance_signoff",
            "security_signoff",
        ],
        &[],
    ),
    (
        "G05",
        &[
            "owner_acceptance",
            "security_release_approval",
            "live_reconciliation",
            "rollback_rehearsal",
        ],
        &["G04", "X02", "X03"],
    ),
];
fn exact(v: &Value, fields: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|m| m.len() == fields.len() && fields.iter().all(|k| m.contains_key(*k)))
}
fn hex(v: &Value, len: usize) -> bool {
    v.as_str().is_some_and(|s| {
        s.len() == len
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}
fn reference(v: &Value) -> bool {
    v.as_str().is_some_and(|s| {
        !s.is_empty()
            && s.len() <= 160
            && s.as_bytes()[0].is_ascii_alphanumeric()
            && !s.contains("..")
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b))
    })
}
fn inspect(packet: &Value) -> Result<Value, String> {
    if !exact(packet, &["version", "release_commit", "evidence"]) {
        return Err("unexpected packet fields".into());
    }
    if packet["version"].as_i64() != Some(1) {
        return Err("unsupported version".into());
    }
    let commit = &packet["release_commit"];
    if !commit.is_null() && !hex(commit, 40) {
        return Err("invalid release commit".into());
    }
    let expected: BTreeSet<_> = STAGES
        .iter()
        .flat_map(|(_, keys, _)| keys.iter().copied())
        .collect();
    let entries = packet["evidence"]
        .as_object()
        .ok_or("evidence inventory mismatch")?;
    if entries.keys().map(String::as_str).collect::<BTreeSet<_>>() != expected {
        return Err("evidence inventory mismatch".into());
    }
    for (key, item) in entries {
        if item.is_null() {
            continue;
        }
        if !exact(item, &["artifact_id", "sha256", "commit", "review_record"]) {
            return Err(format!("{key}: invalid evidence fields"));
        }
        if commit.is_null() || &item["commit"] != commit {
            return Err(format!("{key}: evidence not bound to release commit"));
        }
        if !hex(&item["sha256"], 64) {
            return Err(format!("{key}: invalid digest"));
        }
        if !reference(&item["artifact_id"]) || !reference(&item["review_record"]) {
            return Err(format!("{key}: invalid opaque reference"));
        }
    }
    let mut reports = serde_json::Map::new();
    for &(stage, keys, deps) in STAGES {
        let missing: Vec<_> = keys
            .iter()
            .copied()
            .filter(|k| entries[*k].is_null())
            .collect();
        let blocked: Vec<_> = deps
            .iter()
            .copied()
            .filter(|d| {
                reports
                    .get(*d)
                    .is_none_or(|v: &Value| v["status"] != "REFERENCES_PRESENT_UNVERIFIED")
            })
            .collect();
        reports.insert(stage.into(), json!({"status":if missing.is_empty() && blocked.is_empty() {"REFERENCES_PRESENT_UNVERIFIED"} else {"BLOCKED"},"missing":missing,"dependencies_blocked":blocked}));
    }
    Ok(json!({"release_authorized":false,"stages":reports}))
}
fn main() -> ExitCode {
    let args: Vec<_> = env::args_os().skip(1).collect();
    let result = if args.len() != 1 {
        Err("usage: finance-wave6-evidence PACKET".into())
    } else {
        fs::read(&args[0])
            .map_err(|e| e.to_string())
            .and_then(|raw| serde_json::from_slice(&raw).map_err(|e| e.to_string()))
            .and_then(|v| inspect(&v))
    };
    match result {
        Ok(report) => {
            println!(
                "{}",
                serde_json::to_string_pretty(&report).expect("serialize report")
            );
            if report["stages"]
                .as_object()
                .expect("stages")
                .values()
                .any(|s| s["status"] == "BLOCKED")
            {
                ExitCode::from(1)
            } else {
                ExitCode::SUCCESS
            }
        }
        Err(e) => {
            eprintln!("Invalid inventory: {e}");
            ExitCode::from(2)
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn empty() -> Value {
        serde_json::from_str(include_str!(
            "../../../../docs/integration/wave6-evidence.template.json"
        ))
        .unwrap()
    }
    fn full() -> Value {
        let mut v = empty();
        v["release_commit"] = json!("a".repeat(40));
        for (k, entry) in v["evidence"].as_object_mut().unwrap() {
            *entry = json!({"artifact_id":format!("synthetic/{k}"),"sha256":"b".repeat(64),"commit":"a".repeat(40),"review_record":format!("synthetic-review/{k}")});
        }
        v
    }
    #[test]
    fn empty_blocks_all() {
        let r = inspect(&empty()).unwrap();
        assert_eq!(r["release_authorized"], false);
        assert!(
            r["stages"]
                .as_object()
                .unwrap()
                .values()
                .all(|s| s["status"] == "BLOCKED")
        );
    }
    #[test]
    fn complete_never_authorizes() {
        let r = inspect(&full()).unwrap();
        assert_eq!(r["release_authorized"], false);
        assert!(
            r["stages"]
                .as_object()
                .unwrap()
                .values()
                .all(|s| s["status"] == "REFERENCES_PRESENT_UNVERIFIED")
        );
    }
    #[test]
    fn x01_dependencies() {
        let mut v = full();
        v["evidence"]["do_api_contract"] = Value::Null;
        let r = inspect(&v).unwrap();
        for s in ["X01", "X02", "X03", "G05"] {
            assert_eq!(r["stages"][s]["status"], "BLOCKED");
        }
    }
    #[test]
    fn g04_dependency() {
        let mut v = full();
        v["evidence"]["finance_signoff"] = Value::Null;
        assert_eq!(inspect(&v).unwrap()["stages"]["G05"]["status"], "BLOCKED");
    }
    #[test]
    fn stale_commit() {
        let mut v = full();
        v["evidence"]["integrated_ci"]["commit"] = json!("c".repeat(40));
        assert!(inspect(&v).is_err());
    }
    #[test]
    fn exact_fields() {
        let mut v = full();
        v["evidence"]["do_sandbox_access"]["password"] = json!("synthetic");
        assert!(inspect(&v).is_err());
        let mut v = full();
        v["evidence"]
            .as_object_mut()
            .unwrap()
            .remove("rollback_rehearsal");
        assert!(inspect(&v).is_err());
    }
    #[test]
    fn invalid_reference_and_digest() {
        let mut v = full();
        v["evidence"]["do_api_contract"]["sha256"] = json!("invalid");
        assert!(inspect(&v).is_err());
        let mut v = full();
        v["evidence"]["do_api_contract"]["artifact_id"] = json!("../secret");
        assert!(inspect(&v).is_err());
    }
}
