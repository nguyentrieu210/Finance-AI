//! Current verified company context; no client-selected tenant or elevated grants.
use super::{OrganizationState, dossiers, error, random_id};
use axum::{
    Json,
    extract::State,
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use finance_core::prototype::{recheck_authenticated, scoped_transaction};
use finance_permissions::{Role, lock_roles};
use serde::Serialize;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Serialize)]
struct SessionScope {
    actor_id: Uuid,
    company_id: Uuid,
    company_name: String,
    can_create_dossier: bool,
    legacy_word_upload: bool,
    roles: Vec<&'static str>,
}

/// Separate rollout gate: an old backend, absent migration, or absent object
/// storage must never advertise legacy Word admission.
pub(super) async fn legacy_word_upload_available(state: &OrganizationState) -> bool {
    if state.storage.is_none()
        || std::env::var("FINANCE_LEGACY_DOC_ENABLED").as_deref() != Ok("1")
    {
        return false;
    }
    sqlx::query_scalar::<_, bool>(
        "SELECT pg_catalog.to_regprocedure('finance.legacy_word_originals_schema_v1()') IS NOT NULL",
    )
    .fetch_one(&state.runtime)
    .await
    .unwrap_or(false)
}

pub(super) async fn get(
    State(state): State<Arc<OrganizationState>>,
    headers: HeaderMap,
) -> Response {
    let correlation = random_id();
    let proof = match dossiers::authenticate_version(&state, &headers, correlation, None).await {
        Ok(proof) => proof,
        Err(status) => return error(status, correlation),
    };
    let result: Result<SessionScope, StatusCode> = async {
        let mut tx = scoped_transaction(&state.runtime, proof.context())
            .await
            .map_err(dossiers::status)?;
        let roles = lock_roles(&mut tx, proof.context())
            .await
            .map_err(|e| match e {
                finance_permissions::GrantError::Forbidden => StatusCode::FORBIDDEN,
                finance_permissions::GrantError::Database(_) => StatusCode::SERVICE_UNAVAILABLE,
            })?;
        if roles.is_empty() {
            return Err(StatusCode::FORBIDDEN);
        }
        recheck_authenticated(&mut tx, Some(&proof))
            .await
            .map_err(dossiers::status)?;
        let company_id = Uuid::from(state.scope.company);
        let company_name = sqlx::query_scalar::<_, String>(
            "SELECT name FROM finance.company WHERE tenant_id=$1 AND id=$2 AND active",
        )
        .bind(Uuid::from(state.scope.tenant))
        .bind(company_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        .ok_or(StatusCode::FORBIDDEN)?;
        recheck_authenticated(&mut tx, Some(&proof))
            .await
            .map_err(dossiers::status)?;
        tx.commit()
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        let finance_shared::contracts::Principal::User(actor) = proof.context().actor else {
            return Err(StatusCode::FORBIDDEN);
        };
        Ok(SessionScope {
            actor_id: actor.into(),
            company_id,
            company_name,
            can_create_dossier: roles.contains(&Role::Requester),
            legacy_word_upload: roles.contains(&Role::Requester)
                && legacy_word_upload_available(&state).await,
            roles: [
                (Role::OrgAdmin, "ORG_ADMIN"),
                (Role::Requester, "REQUESTER"),
                (Role::Accountant, "ACCOUNTANT"),
                (Role::Auditor, "AUDITOR"),
                (Role::FinanceApprover, "FINANCE_APPROVER"),
                (Role::PolicyAdmin, "POLICY_ADMIN"),
            ]
            .into_iter()
            .filter_map(|(role, name)| roles.contains(&role).then_some(name))
            .collect(),
        })
    }
    .await;
    match result {
        Ok(scope) => {
            let mut response = Json(scope).into_response();
            response
                .headers_mut()
                .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            response
        }
        Err(status) => error(status, correlation),
    }
}
