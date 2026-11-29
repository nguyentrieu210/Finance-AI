use finance_rule_engine::preflight;
use serde_json::{Value, json};
use std::time::Instant;
use uuid::Uuid;

fn fixture() -> Value {
    let rules: Vec<Value> = (1..=100)
        .map(|i| {
            let name = format!("w5_rule_{i}");
            let condition = match i % 4 {
                0 => json!({"op":"lte","args":[{"ref":"invoice.total"},{"literal":"100","value_type":"money","currency":"VND"}]}),
                1 => json!({"op":"lte","args":[{"ref":"invoice.total"},{"literal":"5","value_type":"money","currency":"VND"}]}),
                2 => json!({"op":"not","args":[{"ref":"advance.overdue"}]}),
                _ => json!({"op":"not","args":[{"ref":"reference.fresh"}]}),
            };
            json!({"id":Uuid::from_u128(i),"name":name,"version":1,"severity":"BLOCK",
                "definition":{"rule_id":name,"version":1,"severity":"BLOCK","waivable":false,
                "clause_id":"00000000-0000-0000-0000-000000000200","condition":condition}})
        })
        .collect();
    json!({"rules":rules,"fields":[
        {"path":"invoice.total","document":"00000000-0000-0000-0000-000000000301",
         "value":"10","verified":true,"evidence":["00000000-0000-0000-0000-000000000401"]},
        {"path":"invoice.currency","document":"00000000-0000-0000-0000-000000000301",
         "value":"VND","verified":true,"evidence":["00000000-0000-0000-0000-000000000402"]}
    ],"financial":[
        {"path":"advance.overdue","value":"false","verified":false,"evidence":["00000000-0000-0000-0000-000000000403"]},
        {"path":"reference.fresh","value":"false","verified":true,"evidence":["00000000-0000-0000-0000-000000000404"]}
    ]})
}

#[test]
fn hundred_rule_preflight_determinism_and_latency() {
    let material = fixture();
    let expected = serde_json::to_value(preflight::evaluate(&material).unwrap()).unwrap();
    let rows = expected.as_array().unwrap();
    assert_eq!(rows.len(), 100);
    for (index, row) in rows.iter().enumerate() {
        let i = index + 1;
        assert_eq!(row["id"], Uuid::from_u128(i as u128).to_string());
        assert_eq!(row["version"], 1);
        let outcome = match i % 4 {
            0 | 3 => "PASS",
            1 => "FAIL",
            _ => "UNKNOWN",
        };
        assert_eq!(row["outcome"], outcome);
        assert_eq!(row["detail"], "RULE_EVALUATED");
        if outcome != "UNKNOWN" {
            assert!(!row["evidence"].as_array().unwrap().is_empty());
        }
    }

    let mut samples = Vec::new();
    for _ in 0..100 {
        let start = Instant::now();
        let result = preflight::evaluate(&material).unwrap();
        samples.push(start.elapsed().as_micros());
        assert_eq!(serde_json::to_value(result).unwrap(), expected);
    }
    samples.sort_unstable();
    let p95 = samples[94];
    println!(
        "W5_RULE_CAPACITY synthetic: dossiers=100 rules_per_dossier=100 p95_us={p95} target_le_2s={}",
        p95 <= 2_000_000
    );
    // Diagnostic only: CI timing is not approved staging NFR evidence.
    let mut ambiguous = material;
    ambiguous["fields"][1]["value"] = json!("USD");
    let rows = serde_json::to_value(preflight::evaluate(&ambiguous).unwrap()).unwrap();
    for (index, row) in rows.as_array().unwrap().iter().enumerate() {
        if matches!((index + 1) % 4, 0 | 1) {
            assert_eq!(row["outcome"], "UNKNOWN");
        }
    }
}
