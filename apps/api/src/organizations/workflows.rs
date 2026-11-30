//! E18 workflow draft/read/revise routes.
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
use finance_workflow::repository::{self, Transition, Workflow};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Create {
    policy_id: Uuid,
    name: String,
    transitions: Vec<Transition>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Revise {
    name: String,
    transitions: Vec<Transition>,
    reason: String,
}
#[derive(Serialize)]
struct Page {
    items: Vec<Workflow>,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_cursor: Option<String>,
}
fn receipt(workflow: Workflow, status: StatusCode) -> Response {
    let token = VersionToken {
        target: VersionTarget::Workflow,
        resource_id: ResourceId::try_from(workflow.id).expect("stored workflow id"),
        version: Version::try_from(workflow.version).expect("stored workflow version"),
    };
    let mut response = (status, Json(workflow)).into_response();
    response.headers_mut().insert(
        "finance-version",
        HeaderValue::from_str(&token.to_string()).expect("canonical header"),
    );
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}
fn key(headers: &HeaderMap) -> Option<IdempotencyKey> {
    headers
        .get("idempotency-key")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| IdempotencyKey::parse(s).ok())
}
pub(super) async fn create(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<Create>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Some(key) = key(&headers) else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let draft = repository::CreateDraft {
        policy: body.policy_id,
        workflow: random_id(),
        row: random_id(),
        name: &body.name,
        transitions: &body.transitions,
    };
    match repository::create(&state.runtime, &proof, &key, draft).await {
        Ok(workflow) => receipt(workflow, StatusCode::CREATED),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
pub(super) async fn revise(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(workflow): Path<Uuid>,
    body: Result<Json<Revise>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let Some(token) = headers
        .get("if-finance-version")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| VersionToken::parse(s).ok())
    else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if token.target != VersionTarget::Workflow || Uuid::from(token.resource_id) != workflow {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let proof =
        match dossiers::authenticate_version(&state, &headers, correlation, Some(token.version))
            .await
        {
            Ok(p) => p,
            Err(s) => return error(s, correlation),
        };
    let Some(key) = key(&headers) else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let draft = repository::ReviseDraft {
        workflow,
        row: random_id(),
        name: &body.name,
        transitions: &body.transitions,
        reason: &body.reason,
    };
    match repository::revise(&state.runtime, &proof, &key, draft).await {
        Ok(workflow) => receipt(workflow, StatusCode::OK),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
pub(super) async fn get(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(workflow): Path<Uuid>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match repository::get(&state.runtime, &proof, workflow).await {
        Ok(Some(workflow)) => receipt(workflow, StatusCode::OK),
        Ok(None) => error(StatusCode::NOT_FOUND, correlation),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
pub(super) async fn list(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<PageQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Principal::User(actor) = proof.context().actor else {
        return error(StatusCode::FORBIDDEN, correlation);
    };
    let Ok(Query(query)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let limit = query.limit.unwrap_or(50);
    if !(1..=100).contains(&limit) {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let Some(time) = now() else {
        return error(StatusCode::SERVICE_UNAVAILABLE, correlation);
    };
    let cursor_key: [u8; 32] =
        Sha256::digest([b"finance.workflow.cursor/v1".as_slice(), &state.cursor_key].concat())
            .into();
    let after = match query.cursor {
        None => Uuid::nil(),
        Some(value) => match decode_cursor(&cursor_key, state.scope, actor, &value, time) {
            Some(id) => id,
            None => return error(StatusCode::BAD_REQUEST, correlation),
        },
    };
    match repository::list(&state.runtime, &proof, after, limit).await {
        Ok(items) => {
            let next_cursor = if items.len() == limit as usize {
                items
                    .last()
                    .map(|item| encode_cursor(&cursor_key, state.scope, actor, item.id, time + 300))
            } else {
                None
            };
            let mut response = Json(Page { items, next_cursor }).into_response();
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
pub(super) struct DesignerQuery {
    version: Option<i64>,
}

fn private_json(value: serde_json::Value) -> Response {
    let mut response = Json(value).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

pub(super) async fn designer_defaults(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match repository::designer_defaults(&state.runtime, &proof).await {
        Ok(transitions) => private_json(
            serde_json::json!({"transitions":transitions,"runtime_custom_edges":false}),
        ),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn designer_version(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(workflow): Path<Uuid>,
    query: Result<Query<DesignerQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match repository::designer_version(&state.runtime, &proof, workflow, q.version).await {
        Ok(Some(row)) => private_json(serde_json::json!(row)),
        Ok(None) => error(StatusCode::NOT_FOUND, correlation),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn definition(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path((id, version)): Path<(Uuid, i64)>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match repository::definition(&state.runtime, &proof, id, version).await {
        Ok(Some(definition)) => {
            let mut r = Json(definition).into_response();
            r.headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            r
        }
        Ok(None) => error(StatusCode::NOT_FOUND, correlation),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
