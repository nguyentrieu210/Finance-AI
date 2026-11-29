//! Synthetic-only E17 operational diagnostic. Not part of production OpenAPI.
use super::{OrganizationState, dossiers, error, random_id};
use axum::{
    Json,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use chrono::NaiveDate;
use serde::Deserialize;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiagnosticQuery {
    kind: String,
    day: String,
    q: String,
    limit: Option<i64>,
}

pub(super) async fn search(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<DiagnosticQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Query(query)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(day) = NaiveDate::parse_from_str(&query.day, "%Y-%m-%d") else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let model = "3333333333333333333333333333333333333333333333333333333333333333";
    let request = finance_knowledge::repository::Retrieval {
        kind: &query.kind,
        day,
        query: &query.q,
        model_sha256: model,
        vector: [1.0, 0.0, 0.0],
        limit: query.limit.unwrap_or(10),
    };
    match finance_knowledge::repository::retrieve(&state.runtime, &proof, request).await {
        Ok(items) => {
            let mut response = Json(items).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn lexical(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<DiagnosticQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Query(query)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(day) = NaiveDate::parse_from_str(&query.day, "%Y-%m-%d") else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_knowledge::lexical::search(
        &state.runtime,
        &proof,
        &query.kind,
        day,
        &query.q,
        query.limit.unwrap_or(10),
    )
    .await
    {
        Ok(items) => {
            let mut response = Json(items).into_response();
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
pub(super) struct ProposalRequest {
    kind: String,
    day: String,
    q: String,
    proposal: finance_knowledge::proposal::ProposalInput,
}

pub(super) async fn validate_proposal(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<ProposalRequest>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(day) = NaiveDate::parse_from_str(&body.day, "%Y-%m-%d") else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let request = finance_knowledge::repository::Retrieval {
        kind: &body.kind,
        day,
        query: &body.q,
        model_sha256: "3333333333333333333333333333333333333333333333333333333333333333",
        vector: [1.0, 0.0, 0.0],
        limit: 20,
    };
    let result =
        match finance_knowledge::repository::retrieve_with_policy(&state.runtime, &proof, request)
            .await
        {
            Ok(result) => result,
            Err(e) => return error(dossiers::status(e), correlation),
        };
    let (Some(policy), Some(version)) = (result.policy_id, result.policy_version) else {
        return error(StatusCode::CONFLICT, correlation);
    };
    match finance_knowledge::proposal::validate(policy, version, &result.hits, body.proposal) {
        Ok(draft) => {
            let mut response = Json(draft).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(finance_knowledge::proposal::Error::StaleVersion) => {
            error(StatusCode::CONFLICT, correlation)
        }
        Err(_) => error(StatusCode::UNPROCESSABLE_ENTITY, correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ProposalListQuery {
    after: Option<Uuid>,
    limit: Option<i32>,
}

fn private_json<T: serde::Serialize>(value: T) -> Response {
    let mut response = Json(value).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

pub(super) async fn proposal_list(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<ProposalListQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Query(query)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_knowledge::proposal_store::list(
        &state.runtime,
        &proof,
        query.after.unwrap_or_else(Uuid::nil),
        query.limit.unwrap_or(50),
    )
    .await
    {
        Ok(items) => private_json(items),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn proposal_submit(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<finance_knowledge::proposal_store::Submission>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_knowledge::proposal_store::submit(&state.runtime, &proof, body).await {
        Ok(id) => private_json(serde_json::json!({"id": id, "advisory_only": true})),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn proposal_review(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    body: Result<Json<finance_knowledge::proposal_store::Review>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_knowledge::proposal_store::review(&state.runtime, &proof, id, body).await {
        Ok(id) => private_json(serde_json::json!({"id": id, "advisory_only": true})),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn generate_fixture(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    // Reuse the authenticated governance read to require policy admin/approver.
    // No policy content from this read is passed to the model transport.
    if let Err(e) =
        finance_knowledge::proposal_store::list(&state.runtime, &proof, Uuid::nil(), 1).await
    {
        return error(dossiers::status(e), correlation);
    }
    match super::knowledge_model::generate_fixture().await {
        Ok(result) => private_json(result),
        Err(
            super::knowledge_model::Error::Disabled | super::knowledge_model::Error::Configuration,
        ) => error(StatusCode::SERVICE_UNAVAILABLE, correlation),
        Err(super::knowledge_model::Error::Transport | super::knowledge_model::Error::Output) => {
            error(StatusCode::BAD_GATEWAY, correlation)
        }
    }
}

pub(super) async fn embed_fixture(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    if let Err(e) =
        finance_knowledge::proposal_store::list(&state.runtime, &proof, Uuid::nil(), 1).await
    {
        return error(dossiers::status(e), correlation);
    }
    match super::knowledge_model::embed_fixture().await {
        Ok(report) => private_json(report),
        Err(
            super::knowledge_model::Error::Disabled | super::knowledge_model::Error::Configuration,
        ) => error(StatusCode::SERVICE_UNAVAILABLE, correlation),
        Err(super::knowledge_model::Error::Transport | super::knowledge_model::Error::Output) => {
            error(StatusCode::BAD_GATEWAY, correlation)
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SemanticRequest {
    kind: String,
    day: String,
    q: String,
    model_sha256: String,
    vector: Vec<f32>,
    limit: Option<i64>,
}

pub(super) async fn semantic(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<SemanticRequest>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let Ok(day) = NaiveDate::parse_from_str(&body.day, "%Y-%m-%d") else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let request = finance_knowledge::repository::SemanticRetrieval {
        kind: &body.kind,
        day,
        query: &body.q,
        model_sha256: &body.model_sha256,
        vector: &body.vector,
        limit: body.limit.unwrap_or(10),
    };
    match finance_knowledge::repository::retrieve_semantic(&state.runtime, &proof, request).await {
        Ok(result) => private_json(result),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct RagRequest {
    kind: String,
    day: String,
    q: String,
    model_sha256: String,
    vector: Vec<f32>,
    target_clause: Uuid,
    limit: Option<i64>,
    response: Option<finance_knowledge::rag::Response>,
}

pub(super) async fn rag(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<RagRequest>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    // This endpoint creates/validates source packets only. It must not transmit
    // them to a provider; D09 approval is a separate security/finance decision.
    let Ok(day) = NaiveDate::parse_from_str(&body.day, "%Y-%m-%d") else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let request = finance_knowledge::repository::SemanticRetrieval {
        kind: &body.kind,
        day,
        query: &body.q,
        model_sha256: &body.model_sha256,
        vector: &body.vector,
        limit: body.limit.unwrap_or(10),
    };
    let retrieved =
        match finance_knowledge::repository::retrieve_semantic(&state.runtime, &proof, request)
            .await
        {
            Ok(result) => result,
            Err(e) => return error(dossiers::status(e), correlation),
        };
    let context =
        match finance_knowledge::rag::context(retrieved, &body.model_sha256, body.target_clause) {
            Ok(context) => context,
            Err(finance_knowledge::rag::Error::NoEffectivePolicy) => {
                return error(StatusCode::CONFLICT, correlation);
            }
            Err(_) => return error(StatusCode::UNPROCESSABLE_ENTITY, correlation),
        };
    match body.response {
        None => private_json(context),
        Some(response) => match finance_knowledge::rag::validate(&context, response) {
            Ok(validated) => private_json(validated),
            Err(finance_knowledge::rag::Error::StaleContext) => {
                error(StatusCode::CONFLICT, correlation)
            }
            Err(_) => error(StatusCode::UNPROCESSABLE_ENTITY, correlation),
        },
    }
}

pub(super) async fn rag_submit(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    body: Result<Json<finance_knowledge::proposal_store::RagSubmission>, JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_knowledge::proposal_store::submit_rag(&state.runtime, &proof, body).await {
        Ok(id) => private_json(
            serde_json::json!({"id":id,"advisory_only":true,"requires_human_review":true}),
        ),
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn rag_provenance(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    match finance_knowledge::proposal_store::provenance(&state.runtime, &proof, id).await {
        Ok(result) => private_json(result),
        Err(e) => error(dossiers::status(e), correlation),
    }
}
