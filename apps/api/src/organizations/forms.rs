//! E19 form draft/read/revise routes.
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
use finance_forms::repository::{self, DraftField, Form};
use finance_shared::{
    contracts::{Principal, Version},
    http_contract::{IdempotencyKey, VersionTarget, VersionToken},
    ids::ResourceId,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Create {
    policy_id: Uuid,
    name: String,
    fields: Vec<DraftField>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Revise {
    name: String,
    fields: Vec<DraftField>,
    reason: String,
}
#[derive(Serialize)]
struct Page {
    items: Vec<Form>,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_cursor: Option<String>,
}
fn receipt(form: Form, status: StatusCode) -> Response {
    let token = VersionToken {
        target: VersionTarget::Form,
        resource_id: ResourceId::try_from(form.id).expect("stored form id"),
        version: Version::try_from(form.version).expect("stored form version"),
    };
    let mut response = (status, Json(form)).into_response();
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
        form: random_id(),
        row: random_id(),
        name: &body.name,
        fields: &body.fields,
    };
    match repository::create(&state.runtime, &proof, &key, draft).await {
        Ok(form) => receipt(form, StatusCode::CREATED),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
pub(super) async fn revise(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(form): Path<Uuid>,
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
    if token.target != VersionTarget::Form || Uuid::from(token.resource_id) != form {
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
        form,
        row: random_id(),
        name: &body.name,
        fields: &body.fields,
        reason: &body.reason,
    };
    match repository::revise(&state.runtime, &proof, &key, draft).await {
        Ok(form) => receipt(form, StatusCode::OK),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
pub(super) async fn get(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(form): Path<Uuid>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match repository::get(&state.runtime, &proof, form).await {
        Ok(Some(form)) => receipt(form, StatusCode::OK),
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
        Sha256::digest([b"finance.form.cursor/v1".as_slice(), &state.cursor_key].concat()).into();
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
pub(super) struct PreviewBody {
    fields: Vec<DraftField>,
    values: std::collections::BTreeMap<String, serde_json::Value>,
}

fn private_json<T: Serialize>(result: T) -> Response {
    let mut response = Json(result).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

pub(super) async fn designer_preview(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<PreviewBody>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match repository::preview_draft(&state.runtime, &proof, &body.fields, &body.values).await {
        Ok(result) => private_json(result),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn table_preview(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<finance_forms::table_preview::Request>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match repository::preview_table(&state.runtime, &proof, &body).await {
        Ok(result) => private_json(result),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn exact_version(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path((id, version)): Path<(Uuid, i64)>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match repository::exact_version(&state.runtime, &proof, id, version).await {
        Ok(Some(result)) => private_json(result),
        Ok(None) => error(StatusCode::NOT_FOUND, correlation),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct MigrationBody {
    from_version: i64,
    to_version: i64,
    values: std::collections::BTreeMap<String, serde_json::Value>,
}

pub(super) async fn migration_preview(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    body: Result<Json<MigrationBody>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match repository::migration_preview(
        &state.runtime,
        &proof,
        id,
        body.from_version,
        body.to_version,
        &body.values,
    )
    .await
    {
        Ok(result) => private_json(result),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn sealed_form(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path((dossier, snapshot)): Path<(Uuid, Uuid)>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match repository::sealed_form(&state.runtime, &proof, dossier, snapshot).await {
        Ok(Some(result)) => private_json(result),
        Ok(None) => error(StatusCode::NOT_FOUND, correlation),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RevisionQuery {
    revision: Option<i64>,
}

pub(super) async fn revision_form(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
    query: Result<Query<RevisionQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(query)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match repository::revision_form(&state.runtime, &proof, dossier, query.revision).await {
        Ok(result) => private_json(result),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RevisionValidation {
    revision_id: Uuid,
    schema_hash: String,
    values: std::collections::BTreeMap<String, serde_json::Value>,
}

pub(super) async fn validate_revision_form(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
    body: Result<Json<RevisionValidation>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if body.values.len() > 256
        || serde_json::to_vec(&body.values).map_or(true, |v| v.len() > 262144)
    {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let pin = match repository::revision_form(&state.runtime, &proof, dossier, None).await {
        Ok(Some(pin)) => pin,
        Ok(None) => return error(StatusCode::CONFLICT, correlation),
        Err(e) => return error(dossiers::status(e), correlation),
    };
    if pin.revision_id != body.revision_id
        || pin.schema_hash != body.schema_hash
        || !pin.policy_current
    {
        return error(StatusCode::CONFLICT, correlation);
    }
    let Ok(bytes) = serde_json::to_vec(&pin.schema) else {
        return error(StatusCode::CONFLICT, correlation);
    };
    let Ok(compiled) = finance_forms::schema::compile(&bytes) else {
        return error(StatusCode::CONFLICT, correlation);
    };
    let validation = compiled.inspect(&body.values);
    let computed = if validation.valid {
        match compiled.computed_tables(&body.values) {
            Ok(result) => Some(result),
            Err(_) => return error(StatusCode::BAD_REQUEST, correlation),
        }
    } else {
        None
    };
    private_json(
        serde_json::json!({"revision_id":pin.revision_id,"schema_hash":pin.schema_hash,
      "preview_only":true,"validation":validation,"computed_tables":computed}),
    )
}

pub(super) async fn save_revision_values(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(dossier): Path<Uuid>,
    body: Result<Json<RevisionValidation>, JsonRejection>,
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
            Ok(p) => p,
            Err(s) => return error(s, correlation),
        };
    let Some(key) = key(&headers) else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let input = repository::SaveValues {
        dossier,
        revision: body.revision_id,
        schema_hash: &body.schema_hash,
        values: &body.values,
    };
    match repository::save_values(&state.runtime, &proof, &key, input).await {
        Ok(saved) => {
            let Ok(version) = Version::try_from(saved.dossier_version) else {
                return error(StatusCode::SERVICE_UNAVAILABLE, correlation);
            };
            let token = VersionToken {
                target: VersionTarget::Dossier,
                resource_id: ResourceId::try_from(dossier).expect("validated dossier"),
                version,
            };
            let mut response = private_json(saved);
            response.headers_mut().insert(
                "finance-version",
                HeaderValue::from_str(&token.to_string()).expect("canonical version"),
            );
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn read_revision_values(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path((dossier, revision)): Path<(Uuid, Uuid)>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match repository::read_values(&state.runtime, &proof, dossier, revision).await {
        Ok(saved) => private_json(saved),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
