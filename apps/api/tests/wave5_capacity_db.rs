use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode, header},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use finance_api::organizations::{OrganizationState, router};
use finance_identity::{Verifier, VerifierStore};
use finance_shared::ids::{CompanyId, CompanyScope, TenantId};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use rsa::{RsaPrivateKey, pkcs1::EncodeRsaPrivateKey, traits::PublicKeyParts};
use serde_json::{Value, json};
use sqlx::postgres::PgPoolOptions;
use std::{
    sync::Arc,
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tower::ServiceExt;
use uuid::Uuid;

fn id(n: u128) -> Uuid {
    Uuid::from_u128(n)
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}

async fn request(app: &Router, uri: &str, token: Option<&str>) -> (StatusCode, Value) {
    let mut builder = Request::builder().uri(uri);
    if let Some(token) = token {
        builder = builder.header(header::AUTHORIZATION, format!("Bearer {token}"));
    }
    let response = app
        .clone()
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    let value = serde_json::from_slice(&bytes).unwrap();
    (status, value)
}

async fn create_dossier(app: &Router, token: &str, key: &str, kind: &str) -> (StatusCode, Value) {
    let body = json!({"company_id":id(10),"kind":kind});
    let response = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/v1/dossiers")
                .header(header::AUTHORIZATION, format!("Bearer {token}"))
                .header(header::CONTENT_TYPE, "application/json")
                .header("idempotency-key", key)
                .body(Body::from(body.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let version = response.headers().get("finance-version").cloned();
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    let value: Value = serde_json::from_slice(&bytes).unwrap();
    if status == StatusCode::CREATED {
        assert_eq!(
            version.unwrap().to_str().unwrap(),
            format!("\"v1:dossier:{}:0\"", value["id"].as_str().unwrap())
        );
    }
    (status, value)
}

// Nearest-rank p95, including queue wait and response decoding.
fn p95_micros(samples: &mut [u128]) -> u128 {
    assert!(!samples.is_empty());
    samples.sort_unstable();
    samples[(samples.len() * 95).div_ceil(100) - 1]
}

#[test]
fn nearest_rank_p95() {
    assert_eq!(p95_micros(&mut [100, 1, 2, 3, 4]), 100);
    let mut samples: Vec<u128> = (1..=100).rev().collect();
    assert_eq!(p95_micros(&mut samples), 95);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "requires disposable PostgreSQL and wave5 capacity fixture"]
async fn synthetic_capacity_real_database() {
    let runtime = PgPoolOptions::new()
        .max_connections(16)
        .after_connect(|conn, _| {
            Box::pin(async move {
                sqlx::query("SET ROLE finance_runtime")
                    .execute(conn)
                    .await?;
                Ok(())
            })
        })
        .connect(&std::env::var("FINANCE_PROTOTYPE_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let lookup = PgPoolOptions::new()
        .max_connections(8)
        .after_connect(|conn, _| {
            Box::pin(async move {
                sqlx::query("SET ROLE finance_identity_lookup")
                    .execute(conn)
                    .await?;
                Ok(())
            })
        })
        .connect(&std::env::var("FINANCE_IDENTITY_TEST_DATABASE_URL").unwrap())
        .await
        .unwrap();
    let key = RsaPrivateKey::new(&mut rand::rngs::OsRng, 2048).unwrap();
    let jwks = json!({"keys":[{"kty":"RSA","kid":"http-test","alg":"RS256","n":URL_SAFE_NO_PAD.encode(key.n().to_bytes_be()),"e":URL_SAFE_NO_PAD.encode(key.e().to_bytes_be())}]}).to_string();
    let verifier = VerifierStore::new(
        Verifier::from_trusted_snapshot(
            "https://synthetic.invalid",
            "finance-api",
            &jwks,
            now(),
            600,
        )
        .unwrap(),
    );
    let signer = EncodingKey::from_rsa_der(key.to_pkcs1_der().unwrap().as_bytes());
    let mint = |sub: &str| {
        let mut header = Header::new(Algorithm::RS256);
        header.typ = Some("at+jwt".into());
        header.kid = Some("http-test".into());
        let time = now();
        encode(&header, &json!({"iss":"https://synthetic.invalid","sub":sub,"aud":"finance-api","iat":time,"exp":time+300,"role":"ORG_ADMIN"}), &signer).unwrap()
    };
    let scope = CompanyScope {
        tenant: TenantId::try_from(id(1)).unwrap(),
        company: CompanyId::try_from(id(10)).unwrap(),
    };
    let app = router(OrganizationState::synthetic(
        runtime.clone(),
        lookup.clone(),
        verifier,
        scope,
        [71; 32],
    ));
    let barrier = Arc::new(tokio::sync::Barrier::new(50));
    let mut tasks = Vec::new();
    for n in 1..=50 {
        let token = mint(&format!("wave5-user-{n}"));
        let app = app.clone();
        let barrier = barrier.clone();
        tasks.push(tokio::spawn(async move {
            barrier.wait().await;
            let mut reads = Vec::new();
            let mut own_id = None;
            for _ in 0..5 {
                let start = Instant::now();
                let (status, page) = request(&app, "/v1/dossiers?limit=100", Some(&token)).await;
                reads.push(start.elapsed().as_micros());
                assert_eq!(status, StatusCode::OK);
                let items = page["items"].as_array().unwrap();
                assert_eq!(items.len(), 100);
                let prefix = format!("W5-{n}-");
                assert!(
                    items
                        .iter()
                        .all(|item| { item["code"].as_str().unwrap().starts_with(&prefix) })
                );
                own_id = Some(items[0]["id"].as_str().unwrap().to_owned());
            }
            let key = format!("wave5-capacity-create-{n}");
            let kind = ["PAYMENT", "ADVANCE", "SETTLEMENT"][n % 3];
            let start = Instant::now();
            let (status, created) = create_dossier(&app, &token, &key, kind).await;
            let mutation = start.elapsed().as_micros();
            assert_eq!(status, StatusCode::CREATED);
            assert_eq!(created["kind"], kind);
            let replay = create_dossier(&app, &token, &key, kind).await;
            assert_eq!(replay, (status, created));
            (n, reads, mutation, own_id.unwrap(), token)
        }));
    }
    let mut reads = Vec::new();
    let mut writes = Vec::new();
    let mut identities = Vec::new();
    for task in tasks {
        let (n, samples, mutation, dossier, token) = task.await.unwrap();
        reads.extend(samples);
        writes.push(mutation);
        identities.push((n, dossier, token));
    }
    assert_eq!(reads.len(), 250);
    assert_eq!(writes.len(), 50);
    // Cross-owner access must stay denied after concurrent requests.
    for i in 0..identities.len() {
        let other = &identities[(i + 1) % identities.len()];
        let uri = format!("/v1/dossiers/{}", other.1);
        assert_eq!(
            request(&app, &uri, Some(&identities[i].2)).await.0,
            StatusCode::NOT_FOUND
        );
    }
    let read_p95_us = p95_micros(&mut reads);
    let mutation_p95_us = p95_micros(&mut writes);
    println!(
        "W5_CAPACITY synthetic in-process router / real PostgreSQL: users=50 seed_dossiers=10000 reads=250 writes=50 read_p95_us={read_p95_us} mutation_p95_us={mutation_p95_us}"
    );
    // These are diagnostic measurements, not a staging NFR acceptance claim.
    println!(
        "W5_CAPACITY target comparison: read_le_500ms={} mutation_le_1000ms={}",
        read_p95_us <= 500_000,
        mutation_p95_us <= 1_000_000
    );
}
