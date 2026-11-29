//! Minimal role-scoped dossier command context and actor-owned jobs.
use super::{
    OrganizationState, PageQuery, decode_cursor, dossiers, encode_cursor, error, now, random_id,
};
use axum::{
    Json,
    extract::{Path, Query, State, rejection::QueryRejection},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use finance_core::prototype::{recheck_authenticated, scoped_transaction};
use finance_permissions::{GrantError, lock_roles};
use finance_shared::contracts::Principal;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::sync::Arc;
use uuid::Uuid;

#[derive(Serialize, sqlx::FromRow)]
struct Context {
    id: Uuid,
    code: String,
    kind: String,
    status: String,
    revision: i64,
    version: i64,
    policy_id: Option<Uuid>,
    can_request: bool,
    can_account: bool,
    can_approve: bool,
}
#[derive(Serialize, sqlx::FromRow)]
struct Job {
    id: Uuid,
    state: String,
    attempt: i64,
    progress: i64,
    error_code: Option<String>,
}
#[derive(Serialize)]
struct Page<T> {
    items: Vec<T>,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_cursor: Option<String>,
}
fn private<T: Serialize>(data: T) -> Response {
    let mut response = Json(data).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}
pub(super) async fn context(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Response {
    serve(
        state,
        headers,
        Some(id),
        false,
        PageQuery {
            cursor: None,
            limit: Some(1),
        },
    )
    .await
}
pub(super) async fn contexts(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    q: Result<Query<PageQuery>, QueryRejection>,
) -> Response {
    let Ok(Query(q)) = q else {
        return error(StatusCode::BAD_REQUEST, random_id());
    };
    serve(state, headers, None, false, q).await
}
pub(super) async fn jobs(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
    q: Result<Query<PageQuery>, QueryRejection>,
) -> Response {
    let Ok(Query(q)) = q else {
        return error(StatusCode::BAD_REQUEST, random_id());
    };
    serve(state, headers, None, true, q).await
}
async fn serve(
    state: Arc<OrganizationState>,
    headers: HeaderMap,
    id: Option<Uuid>,
    jobs: bool,
    q: PageQuery,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(p) => p,
        Err(s) => return error(s, correlation),
    };
    let Principal::User(actor) = proof.context().actor else {
        return error(StatusCode::FORBIDDEN, correlation);
    };
    let limit = q.limit.unwrap_or(50);
    if !(1..=100).contains(&limit) || id.is_some_and(|x| x.is_nil()) {
        return error(StatusCode::BAD_REQUEST, correlation);
    }
    let Some(time) = now() else {
        return error(StatusCode::SERVICE_UNAVAILABLE, correlation);
    };
    let tag = if jobs {
        b"workspace.jobs/v1".as_slice()
    } else {
        b"workspace.contexts/v1".as_slice()
    };
    let ck: [u8; 32] = Sha256::digest([tag, &state.cursor_key].concat()).into();
    let after = match q.cursor {
        None => Uuid::nil(),
        Some(v) => match decode_cursor(&ck, state.scope, actor, &v, time) {
            Some(x) => x,
            None => return error(StatusCode::BAD_REQUEST, correlation),
        },
    };
    let result: Result<Response, StatusCode> = async {
        let mut tx = scoped_transaction(&state.runtime, proof.context())
            .await
            .map_err(dossiers::status)?;
        let roles = lock_roles(&mut tx, proof.context())
            .await
            .map_err(|e| match e {
                GrantError::Forbidden => StatusCode::FORBIDDEN,
                GrantError::Database(_) => StatusCode::SERVICE_UNAVAILABLE,
            })?;
        if roles.is_empty() {
            return Err(StatusCode::FORBIDDEN);
        }
        recheck_authenticated(&mut tx, Some(&proof))
            .await
            .map_err(dossiers::status)?;
        let t = Uuid::from(state.scope.tenant);
        let c = Uuid::from(state.scope.company);
        let a = Uuid::from(actor);
        let response = if jobs {
            let rows = sqlx::query_as::<_, Job>(
                "SELECT * FROM finance.runtime_workspace_jobs($1,$2,$3,$4,$5)",
            )
            .bind(t)
            .bind(c)
            .bind(a)
            .bind(after)
            .bind(limit as i32)
            .fetch_all(&mut *tx)
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
            let next_cursor = if rows.len() == limit as usize {
                rows.last()
                    .map(|x| encode_cursor(&ck, state.scope, actor, x.id, time + 300))
            } else {
                None
            };
            private(Page {
                items: rows,
                next_cursor,
            })
        } else {
            let rows = sqlx::query_as::<_, Context>(
                "SELECT * FROM finance.runtime_workspace_dossier_context($1,$2,$3,$4,$5,$6)",
            )
            .bind(t)
            .bind(c)
            .bind(a)
            .bind(id)
            .bind(after)
            .bind(limit as i32)
            .fetch_all(&mut *tx)
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
            if id.is_some() {
                private(rows.into_iter().next().ok_or(StatusCode::NOT_FOUND)?)
            } else {
                let next_cursor = if rows.len() == limit as usize {
                    rows.last()
                        .map(|x| encode_cursor(&ck, state.scope, actor, x.id, time + 300))
                } else {
                    None
                };
                private(Page {
                    items: rows,
                    next_cursor,
                })
            }
        };
        recheck_authenticated(&mut tx, Some(&proof))
            .await
            .map_err(dossiers::status)?;
        tx.commit()
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        Ok(response)
    }
    .await;
    result.unwrap_or_else(|s| error(s, correlation))
}
