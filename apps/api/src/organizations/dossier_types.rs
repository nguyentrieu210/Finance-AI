//! Same-origin administrative dossier type catalog.
use super::{OrganizationState, dossiers, error, random_id};
use axum::{
    Json,
    extract::{
        Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use finance_shared::http_contract::IdempotencyKey;
use finance_workflow::dossier_type_repository::{self, Change};
use serde::Deserialize;
use std::sync::Arc;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct List {
    after: Option<String>,
    limit: Option<i64>,
}
fn private(response: impl IntoResponse) -> Response {
    let mut response = response.into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}
pub(super) async fn list(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<List>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let limit = q.limit.unwrap_or(50);
    match dossier_type_repository::list(
        &state.runtime,
        &proof,
        q.after.as_deref().unwrap_or(""),
        limit,
    )
    .await
    {
        Ok(items) => {
            let next = if items.len() == limit as usize {
                items.last().map(|e| e.code.clone())
            } else {
                None
            };
            private(Json(serde_json::json!({"items":items,"next_after":next})))
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}
pub(super) async fn save(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<Change>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Some(key) = headers
        .get("idempotency-key")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| IdempotencyKey::parse(s).ok())
    else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(Json(change)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match dossier_type_repository::save(&state.runtime, &proof, &key, random_id(), &change).await {
        Ok(entry) => private((StatusCode::CREATED, Json(entry))),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ComponentQuery {
    policy_id: uuid::Uuid,
}
pub(super) async fn components(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<ComponentQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match dossier_type_repository::components(&state.runtime, &proof, q.policy_id).await {
        Ok(items) => private(Json(serde_json::json!({"items":items}))),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn approval_directory(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match dossier_type_repository::approval_directory(&state.runtime, &proof).await {
        Ok(items) => private(Json(serde_json::json!({"items":items}))),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RuntimeQuery {
    checker: Option<bool>,
}

pub(super) async fn runtime_catalog(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<RuntimeQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match dossier_type_repository::runtime_catalog(
        &state.runtime,
        &proof,
        q.checker.unwrap_or(false),
    )
    .await
    {
        Ok(items) => private(Json(serde_json::json!({"items":items}))),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
pub(super) async fn activate(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match dossier_type_repository::activate(&state.runtime, &proof, id).await {
        Ok(id) => private(Json(serde_json::json!({"id":id,"activated":true}))),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ApprovalQuery {
    after: Option<uuid::Uuid>,
    limit: Option<i32>,
}

pub(super) async fn approval_queue(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<ApprovalQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match dossier_type_repository::approval_queue(
        &state.runtime,
        &proof,
        q.after.unwrap_or(uuid::Uuid::nil()),
        q.limit.unwrap_or(50),
    )
    .await
    {
        Ok(page) => private(Json(page)),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
pub(super) async fn approval_decide(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
    body: Result<Json<dossier_type_repository::ApprovalDecision>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Some(key) = headers
        .get("idempotency-key")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| IdempotencyKey::parse(s).ok())
    else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(Json(change)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match dossier_type_repository::approval_decide(
        &state.runtime,
        &proof,
        id,
        random_id(),
        &key,
        &change,
    )
    .await
    {
        Ok(id) => private(Json(serde_json::json!({"id":id,"recorded":true}))),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct DetailQuery {
    digest: String,
}
pub(super) async fn approval_detail(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
    query: Result<Query<DetailQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match dossier_type_repository::approval_detail(&state.runtime, &proof, id, &q.digest).await {
        Ok(detail) => private(Json(detail)),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn document_requirements(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match dossier_type_repository::document_requirements(&state.runtime, &proof, id).await {
        Ok(view) => private(Json(view)),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn financial_preview(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<finance_financial::operations::PreviewRequest>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Json(input)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match dossier_type_repository::financial_preview(&state.runtime, &proof, &input).await {
        Ok(view) => private(Json(view)),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn dossier_calculation(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    axum::extract::Path(id): axum::extract::Path<uuid::Uuid>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match dossier_type_repository::dossier_calculation(&state.runtime, &proof, id).await {
        Ok(view) => private(Json(view)),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
