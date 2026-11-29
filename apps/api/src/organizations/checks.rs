//! Scoped diagnostic reads, acknowledgment and durable preflight requests.
use super::{
    OrganizationState, PageQuery, decode_cursor, dossiers, encode_cursor, error, now, random_id,
};
use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use finance_shared::{
    contracts::{Principal, Version},
    http_contract::{IdempotencyKey, VersionTarget, VersionToken},
    ids::ResourceId,
};
use finance_workflow::checks::{self, Check};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Serialize)]
struct Page {
    items: Vec<Check>,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_cursor: Option<String>,
}

pub(super) async fn list(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
    query: Result<Query<PageQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Principal::User(actor) = proof.context().actor else {
        return error(StatusCode::FORBIDDEN, correlation);
    };
    let Ok(Query(query)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let limit = query.limit.unwrap_or(50);
    if !(1..=100).contains(&limit) || dossier.is_nil() {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let Some(time) = now() else {
        return error(StatusCode::SERVICE_UNAVAILABLE, correlation);
    };
    let key: [u8; 32] = Sha256::digest(
        [
            b"finance.check.cursor/v1".as_slice(),
            &state.cursor_key,
            dossier.as_bytes(),
        ]
        .concat(),
    )
    .into();
    let after = match query.cursor {
        None => Uuid::nil(),
        Some(value) => match decode_cursor(&key, state.scope, actor, &value, time) {
            Some(id) => id,
            None => return error(StatusCode::BAD_REQUEST, correlation),
        },
    };
    match checks::list(&state.runtime, &proof, dossier, after, limit).await {
        Ok(Some(items)) => {
            let next_cursor = if items.len() == limit as usize {
                items
                    .last()
                    .map(|row| encode_cursor(&key, state.scope, actor, row.id, time + 300))
            } else {
                None
            };
            let mut response = Json(Page { items, next_cursor }).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Ok(None) => error(StatusCode::NOT_FOUND, correlation),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct AcknowledgeBody {
    result_id: Uuid,
    reason: String,
}

pub(super) async fn acknowledge(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
    body: Result<Json<AcknowledgeBody>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let Some(token) = headers
        .get("if-finance-version")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| VersionToken::parse(s).ok())
    else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if token.target != VersionTarget::Dossier || Uuid::from(token.resource_id) != dossier {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let proof =
        match dossiers::authenticate_version(&state, &headers, correlation, Some(token.version))
            .await
        {
            Ok(proof) => proof,
            Err(s) => return error(s, correlation),
        };
    let Some(key) = headers
        .get("idempotency-key")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| IdempotencyKey::parse(s).ok())
    else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let input = checks::Acknowledge {
        dossier,
        result: body.result_id,
        acknowledgment: random_id(),
        reason: &body.reason,
    };
    match checks::acknowledge(&state.runtime, &proof, &key, input).await {
        Ok((row, version)) => {
            let token = VersionToken {
                target: VersionTarget::Dossier,
                resource_id: ResourceId::try_from(dossier).expect("stored dossier"),
                version: Version::try_from(version).expect("stored version"),
            };
            let mut response = Json(row).into_response();
            response.headers_mut().insert(
                "finance-version",
                HeaderValue::from_str(&token.to_string()).expect("canonical"),
            );
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RunBody {
    policy_version_id: Uuid,
}

pub(super) async fn run(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
    body: Result<Json<RunBody>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let Some(token) = headers
        .get("if-finance-version")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| VersionToken::parse(s).ok())
    else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if token.target != VersionTarget::Dossier || Uuid::from(token.resource_id) != dossier {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let proof =
        match dossiers::authenticate_version(&state, &headers, correlation, Some(token.version))
            .await
        {
            Ok(proof) => proof,
            Err(s) => return error(s, correlation),
        };
    let Some(key) = headers
        .get("idempotency-key")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| IdempotencyKey::parse(s).ok())
    else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match checks::request_preflight(
        &state.runtime,
        &proof,
        &key,
        dossier,
        body.policy_version_id,
        random_id(),
    )
    .await
    {
        Ok(job) => {
            let token = VersionToken {
                target: VersionTarget::Dossier,
                resource_id: ResourceId::try_from(dossier).expect("stored dossier"),
                version: Version::try_from(job.version).expect("stored version"),
            };
            let mut response = (StatusCode::ACCEPTED, Json(job)).into_response();
            response.headers_mut().insert(
                "finance-version",
                HeaderValue::from_str(&token.to_string()).expect("canonical"),
            );
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn policy_recheck(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    match finance_policy::repository::owner_recheck(&state.runtime, &proof, dossier).await {
        Ok(notice) => {
            let mut response = Json(notice).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn policy_assessment(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    match finance_policy::repository::owner_assessment(&state.runtime, &proof, dossier).await {
        Ok(assessment) => {
            let mut response = Json(assessment).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn policy_rule_preview(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    match finance_policy::repository::owner_rule_preview(&state.runtime, &proof, dossier).await {
        Ok(preview) => {
            let mut response = Json(preview).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SnapshotQuery {
    after: Option<Uuid>,
    limit: Option<i64>,
}
pub(super) async fn snapshot_history(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
    query: Result<Query<SnapshotQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(query)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_workflow::repository::snapshot_history(
        &state.runtime,
        &proof,
        dossier,
        query.after.unwrap_or_else(Uuid::nil),
        query.limit.unwrap_or(50),
    )
    .await
    {
        Ok(Some(rows)) => {
            let mut response = Json(rows).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Ok(None) => error(StatusCode::NOT_FOUND, correlation),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

// Current check receipt restricted to the requesting owner and revision.
#[derive(Serialize, sqlx::FromRow)]
struct CurrentRun {
    id: Uuid,
    dossier_version: i64,
    policy_id: Option<Uuid>,
    blocked: bool,
    input_hash: String,
}

pub(super) async fn current_run(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
) -> Response {
    use finance_core::prototype::{recheck_authenticated, scoped_transaction};
    use finance_permissions::{GrantError, Role, require_role};
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Principal::User(actor) = proof.context().actor else {
        return error(StatusCode::FORBIDDEN, correlation);
    };
    let result: Result<Option<CurrentRun>, StatusCode> = async {
        let mut tx = scoped_transaction(&state.runtime, proof.context())
            .await
            .map_err(dossiers::status)?;
        require_role(&mut tx, proof.context(), Role::Requester)
            .await
            .map_err(|e| match e {
                GrantError::Forbidden => StatusCode::FORBIDDEN,
                GrantError::Database(_) => StatusCode::SERVICE_UNAVAILABLE,
            })?;
        recheck_authenticated(&mut tx, Some(&proof)).await.map_err(dossiers::status)?;
        let t = Uuid::from(state.scope.tenant);
        let c = Uuid::from(state.scope.company);
        let a = Uuid::from(actor);
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM finance.dossier WHERE tenant_id=$1 AND company_id=$2 AND owner_id=$3 AND id=$4)")
            .bind(t).bind(c).bind(a).bind(dossier).fetch_one(&mut *tx).await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        if !exists {
            return Err(StatusCode::NOT_FOUND);
        }
        let row = sqlx::query_as::<_, CurrentRun>("SELECT r.id,r.dossier_version,r.policy_id,r.blocked,encode(r.input_hash,'hex') AS input_hash FROM finance.check_run r JOIN finance.dossier d ON (d.tenant_id,d.company_id,d.id,d.version)=(r.tenant_id,r.company_id,r.dossier_id,r.dossier_version) JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number,dr.id)=(d.tenant_id,d.company_id,d.id,d.revision,r.revision_id) WHERE r.tenant_id=$1 AND r.company_id=$2 AND r.actor_id=$3 AND r.dossier_id=$4 AND d.owner_id=$3 ORDER BY r.created_at DESC,r.id DESC LIMIT 1")
            .bind(t).bind(c).bind(a).bind(dossier).fetch_optional(&mut *tx).await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        recheck_authenticated(&mut tx, Some(&proof)).await.map_err(dossiers::status)?;
        tx.commit().await.map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        Ok(row)
    }.await;
    match result {
        Ok(row) => {
            let mut response = Json(row).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(status) => error(status, correlation),
    }
}
