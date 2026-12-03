//! Read adapter for the proposed signing inbox. The SQL function remains
//! private until contract/registry approval. No fabricated session or task.
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, lock_roles};
use finance_shared::{contracts::Principal, ids::ResourceScope};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Cursor {
    pub envelope: Uuid,
    pub revision: Uuid,
    pub obligation: Uuid,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Task {
    pub envelope_id: Uuid,
    pub revision_id: Uuid,
    pub obligation_id: Uuid,
    pub title: String,
    pub kind: String,
    pub task_state: String,
    pub due_at: Option<String>,
}

pub async fn inbox(
    pool: &PgPool,
    proof: &AuthenticatedCommand,
    after: Option<Cursor>,
    limit: u16,
) -> Result<Vec<Task>, Error> {
    if !(1..=100).contains(&limit) {
        return Err(Error::InvalidInput);
    }
    let ResourceScope::Company(scope) = proof.context().scope else {
        return Err(Error::Forbidden);
    };
    let Principal::User(actor) = proof.context().actor else {
        return Err(Error::Forbidden);
    };
    let cursor = after.unwrap_or(Cursor {
        envelope: Uuid::nil(),
        revision: Uuid::nil(),
        obligation: Uuid::nil(),
    });
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    let roles = lock_roles(&mut tx, proof.context())
        .await
        .map_err(|error| match error {
            GrantError::Forbidden => Error::Forbidden,
            GrantError::Database(error) => Error::Database(error),
        })?;
    if roles.is_empty() {
        return Err(Error::Forbidden);
    }
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let rows = sqlx::query_as::<_, Task>(
        r#"SELECT envelope_id,revision_id,obligation_id,title,kind,task_state,
           to_char(due_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS due_at
           FROM finance.signing_inbox_candidate($1,$2,$3,$4,$5,$6,$7)"#,
    )
    .bind(Uuid::from(scope.tenant))
    .bind(Uuid::from(scope.company))
    .bind(Uuid::from(actor))
    .bind(cursor.envelope)
    .bind(cursor.revision)
    .bind(cursor.obligation)
    .bind(i32::from(limit))
    .fetch_all(&mut *tx)
    .await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(rows)
}
