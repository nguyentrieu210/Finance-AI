//! Requester-scoped current-state operational dashboard.
use super::{OrganizationState, PageQuery, dossiers, error, now, random_id};
use axum::{
    Json,
    extract::{Query, State, rejection::QueryRejection},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use std::sync::Arc;

#[derive(serde::Serialize)]
struct Page {
    items: Vec<finance_analytics::dashboard::Metric>,
}

pub(super) async fn get(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<PageQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Query(query)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if query.cursor.is_some() {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let limit = query.limit.unwrap_or(50);
    if !(1..=100).contains(&limit) {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let (counts, review) =
        match finance_workflow::analytics::dashboard_counts(&state.runtime, &proof).await {
            Ok(counts) => counts,
            Err(e) => return error(dossiers::status(e), correlation),
        };
    let Some(epoch) = now() else {
        return error(StatusCode::SERVICE_UNAVAILABLE, correlation);
    };
    let Some(as_of) = chrono::DateTime::<chrono::Utc>::from_timestamp(epoch as i64, 0) else {
        return error(StatusCode::SERVICE_UNAVAILABLE, correlation);
    };
    let as_of = as_of.to_rfc3339();
    let mut items = finance_analytics::dashboard::from_state_counts(counts, &as_of);
    items.extend(finance_analytics::dashboard::from_review_history(
        review, &as_of,
    ));
    let operations =
        match finance_workflow::analytics::operational_counts(&state.runtime, &proof).await {
            Ok(counts) => counts,
            Err(e) => return error(dossiers::status(e), correlation),
        };
    items.extend(finance_analytics::dashboard::from_operational_counts(
        operations,
    ));
    items.truncate(limit as usize);
    let mut response = Json(Page { items }).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ReviewPeriodQuery {
    start: String,
    end: String,
}
pub(super) async fn company_review_period(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<ReviewPeriodQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if q.start.len() > 64 || q.end.len() > 64 {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let (Ok(start), Ok(end)) = (
        chrono::DateTime::parse_from_rfc3339(&q.start),
        chrono::DateTime::parse_from_rfc3339(&q.end),
    ) else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let (start, end) = (
        start.with_timezone(&chrono::Utc),
        end.with_timezone(&chrono::Utc),
    );
    match finance_workflow::analytics::company_review_period(&state.runtime, &proof, start, end)
        .await
    {
        Ok(counts) => {
            #[derive(serde::Serialize)]
            struct Report {
                start: String,
                end_exclusive: String,
                counts: finance_workflow::analytics::ReviewPeriod,
                definition: &'static str,
            }
            let mut response = Json(Report {
                start: start.to_rfc3339(),
                end_exclusive: end.to_rfc3339(),
                counts,
                definition: "recorded_review_decisions_v1",
            })
            .into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn company_operations(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    match finance_workflow::analytics::company_operations(&state.runtime, &proof).await {
        Ok(report) => {
            let mut response = Json(report).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn export_review_period(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<ReviewPeriodQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if q.start.len() > 64 || q.end.len() > 64 {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let (Ok(start), Ok(end)) = (
        chrono::DateTime::parse_from_rfc3339(&q.start),
        chrono::DateTime::parse_from_rfc3339(&q.end),
    ) else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_workflow::analytics::export_company_review_period(
        &state.runtime,
        &proof,
        start.with_timezone(&chrono::Utc),
        end.with_timezone(&chrono::Utc),
    )
    .await
    {
        Ok(file) => {
            let mut response = file.csv.into_response();
            let h = response.headers_mut();
            h.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/csv; charset=utf-8"),
            );
            h.insert(
                header::CONTENT_DISPOSITION,
                HeaderValue::from_static("attachment; filename=finance-review-kpi.csv"),
            );
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            h.insert(
                "x-finance-export-receipt",
                HeaderValue::from_str(&file.receipt.to_string()).expect("UUID"),
            );
            h.insert(
                "x-finance-export-sha256",
                HeaderValue::from_str(&file.sha256).expect("hex"),
            );
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct AttributionQuery {
    start: String,
    end: String,
    dimension: String,
    after: Option<String>,
    limit: Option<i32>,
}
pub(super) async fn review_attribution(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<AttributionQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if q.start.len() > 64 || q.end.len() > 64 {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let (Ok(start), Ok(end)) = (
        chrono::DateTime::parse_from_rfc3339(&q.start),
        chrono::DateTime::parse_from_rfc3339(&q.end),
    ) else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let limit = q.limit.unwrap_or(30);
    match finance_workflow::analytics::review_attribution_period(
        &state.runtime,
        &proof,
        start.with_timezone(&chrono::Utc),
        end.with_timezone(&chrono::Utc),
        &q.dimension,
        q.after.as_deref(),
        limit,
    )
    .await
    {
        Ok(items) => {
            #[derive(serde::Serialize)]
            struct Page {
                items: Vec<finance_workflow::analytics::AttributionRow>,
                next_after: Option<String>,
                definition: &'static str,
            }
            let next_after = if items.len() == limit as usize {
                items.last().map(|x| x.group_key.clone())
            } else {
                None
            };
            let mut response = Json(Page {
                items,
                next_after,
                definition: "review_attribution_v1",
            })
            .into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn processing_period(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<ReviewPeriodQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if q.start.len() > 64 || q.end.len() > 64 {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let (Ok(start), Ok(end)) = (
        chrono::DateTime::parse_from_rfc3339(&q.start),
        chrono::DateTime::parse_from_rfc3339(&q.end),
    ) else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_workflow::analytics::processing_period(
        &state.runtime,
        &proof,
        start.with_timezone(&chrono::Utc),
        end.with_timezone(&chrono::Utc),
    )
    .await
    {
        Ok(report) => {
            let mut response = Json(report).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn return_categories(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<ReviewPeriodQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if q.start.len() > 64 || q.end.len() > 64 {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let (Ok(start), Ok(end)) = (
        chrono::DateTime::parse_from_rfc3339(&q.start),
        chrono::DateTime::parse_from_rfc3339(&q.end),
    ) else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_workflow::analytics::return_categories(
        &state.runtime,
        &proof,
        start.with_timezone(&chrono::Utc),
        end.with_timezone(&chrono::Utc),
    )
    .await
    {
        Ok(report) => {
            let mut response = Json(report).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ReturnCategoryBody {
    category: String,
}
pub(super) async fn classify_return(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    axum::extract::Path(review): axum::extract::Path<uuid::Uuid>,
    body: Result<Json<ReturnCategoryBody>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Json(body)) = body else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_workflow::analytics::classify_return(
        &state.runtime,
        &proof,
        review,
        &body.category,
    )
    .await
    {
        Ok(id) => {
            let mut response =
                Json(serde_json::json!({"id":id,"review_id":review,"category":body.category}))
                    .into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}

pub(super) async fn control_period(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<ReviewPeriodQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Ok(Query(q)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    if q.start.len() > 64 || q.end.len() > 64 {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let (Ok(start), Ok(end)) = (
        chrono::DateTime::parse_from_rfc3339(&q.start),
        chrono::DateTime::parse_from_rfc3339(&q.end),
    ) else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    match finance_workflow::analytics::control_period(
        &state.runtime,
        &proof,
        start.with_timezone(&chrono::Utc),
        end.with_timezone(&chrono::Utc),
    )
    .await
    {
        Ok(report) => {
            let mut response = Json(report).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(e) => error(dossiers::status(e), correlation),
    }
}
