//! Authenticated, company-scoped direct-assignee signing inbox.
use super::{OrganizationState, dossiers, error, random_id};
use axum::{
    Json,
    extract::{Query, State, rejection::QueryRejection},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use finance_workflow::signing_query::{Cursor, Task, inbox};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SigningQuery {
    limit: Option<u16>,
    cursor: Option<String>,
}

#[derive(Serialize)]
struct Page {
    items: Vec<Task>,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_cursor: Option<String>,
}

fn decode(value: &str) -> Option<Cursor> {
    if value.len() != 110 {
        return None;
    }
    let mut parts = value.split('.');
    let result = Cursor {
        envelope: Uuid::parse_str(parts.next()?).ok()?,
        revision: Uuid::parse_str(parts.next()?).ok()?,
        obligation: Uuid::parse_str(parts.next()?).ok()?,
    };
    if parts.next().is_some()
        || [result.envelope, result.revision, result.obligation]
            .iter()
            .any(Uuid::is_nil)
    {
        return None;
    }
    Some(result)
}

pub(super) async fn list(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    query: Result<Query<SigningQuery>, QueryRejection>,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let Ok(Query(query)) = query else {
        return error(StatusCode::BAD_REQUEST, correlation);
    };
    let limit = query.limit.unwrap_or(50);
    if !(1..=100).contains(&limit) {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    // The cursor is only a sort position, never an access token.
    // Authentication and scoped membership/assignment are rechecked every page.
    let after = match query.cursor {
        Some(value) => match decode(&value) {
            Some(cursor) => Some(cursor),
            None => return error(StatusCode::BAD_REQUEST, correlation),
        },
        None => None,
    };
    match inbox(&state.runtime, &proof, after, limit).await {
        Ok(items) => {
            let next_cursor = if items.len() == usize::from(limit) {
                items.last().map(|task| {
                    format!(
                        "{}.{}.{}",
                        task.envelope_id, task.revision_id, task.obligation_id
                    )
                })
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cursor_is_only_three_non_nil_uuid_positions() {
        let a = Uuid::from_u128(1);
        let b = Uuid::from_u128(2);
        let c = Uuid::from_u128(3);
        assert_eq!(
            decode(&format!("{a}.{b}.{c}")),
            Some(Cursor {
                envelope: a,
                revision: b,
                obligation: c
            })
        );
        assert!(decode(&format!("{a}.{b}.{}", Uuid::nil())).is_none());
        assert!(decode("bad").is_none());
    }
}
