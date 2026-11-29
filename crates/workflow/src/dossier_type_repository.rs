//! Immutable administrative dossier-type metadata; not a policy selector.
use finance_core::prototype::{Error, recheck_authenticated, scoped_transaction};
use finance_identity::AuthenticatedCommand;
use finance_permissions::{GrantError, Role, require_role};
use finance_shared::{contracts::Principal, http_contract::IdempotencyKey, ids::{CompanyScope, ResourceScope}};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Clone, Debug, Serialize, Deserialize, Eq, PartialEq, sqlx::FromRow)]
pub struct Entry {
    pub id: Uuid,
    pub code: String,
    pub version: i64,
    pub name: String,
    pub description: String,
    pub kind: String,
    pub policy_id: Uuid,
    pub archived: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub code: String,
    pub expected_version: i64,
    pub name: String,
    pub description: String,
    pub kind: String,
    pub policy_id: Uuid,
    pub archived: bool,
}
impl Change {
    fn valid(&self) -> bool {
        let code = self.code.as_bytes();
        !code.is_empty() && code.len() <= 64 && code[0].is_ascii_uppercase()
            && code.iter().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || b"._-".contains(b))
            && (0..9_007_199_254_740_991).contains(&self.expected_version)
            && !self.name.trim().is_empty() && self.name.len() <= 200 && !self.name.chars().any(char::is_control)
            && self.description.len() <= 2048 && !self.description.chars().any(char::is_control)
            && matches!(self.kind.as_str(), "PAYMENT" | "ADVANCE" | "SETTLEMENT")
            && !self.policy_id.is_nil() && (!self.archived || self.expected_version > 0)
    }
}
const PROJECTION: &str = "id,code,version,name,description,kind,policy_id,archived";
fn binding(proof: &AuthenticatedCommand) -> Result<(Uuid, Uuid, Uuid), Error> {
    let ResourceScope::Company(CompanyScope { tenant, company }) = proof.context().scope else { return Err(Error::Forbidden); };
    let Principal::User(actor) = proof.context().actor else { return Err(Error::Forbidden); };
    Ok((tenant.into(), company.into(), actor.into()))
}
fn grant(error: GrantError) -> Error {
    match error {
        GrantError::Forbidden => Error::Forbidden,
        GrantError::Database(e) => Error::Database(e),
    }
}
pub async fn list(pool: &PgPool, proof: &AuthenticatedCommand, after: &str, limit: i64) -> Result<Vec<Entry>, Error> {
    if after.len() > 64 || !(1..=100).contains(&limit) { return Err(Error::InvalidInput); }
    let (t,c,_) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin).await.map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let entries = sqlx::query_as::<_,Entry>(&format!("SELECT DISTINCT ON (code) {PROJECTION} FROM finance.dossier_type_version WHERE tenant_id=$1 AND company_id=$2 AND code>$3 ORDER BY code,version DESC LIMIT $4"))
        .bind(t).bind(c).bind(after).bind(limit).fetch_all(&mut *tx).await?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    tx.commit().await?;
    Ok(entries)
}

pub async fn save(pool: &PgPool, proof: &AuthenticatedCommand, key: &IdempotencyKey, id: Uuid, change: &Change) -> Result<Entry, Error> {
    if id.is_nil() || !change.valid() { return Err(Error::InvalidInput); }
    let (t,c,a) = binding(proof)?;
    let mut tx = scoped_transaction(pool, proof.context()).await?;
    require_role(&mut tx, proof.context(), Role::PolicyAdmin).await.map_err(grant)?;
    recheck_authenticated(&mut tx, Some(proof)).await?;
    let payload = serde_json::to_vec(change).map_err(|_| Error::InvalidInput)?;
    let hash = Sha256::digest(payload).to_vec();
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("finance.dossier-type.request/{t}/{c}/{a}/{}",key.as_str())).execute(&mut *tx).await?;
    let prior: Option<(Uuid,Vec<u8>)> = sqlx::query_as("SELECT id,request_hash FROM finance.dossier_type_version WHERE tenant_id=$1 AND company_id=$2 AND author_id=$3 AND request_key=$4")
        .bind(t).bind(c).bind(a).bind(key.as_str()).fetch_optional(&mut *tx).await?;
    if let Some((id, old_hash)) = prior {
        if old_hash != hash { return Err(Error::Conflict); }
        let receipt=sqlx::query_as::<_,Entry>(&format!("SELECT {PROJECTION} FROM finance.dossier_type_version WHERE tenant_id=$1 AND company_id=$2 AND id=$3"))
            .bind(t).bind(c).bind(id).fetch_one(&mut *tx).await?;
        recheck_authenticated(&mut tx,Some(proof)).await?;
        tx.commit().await?;
        return Ok(receipt);
    }
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(format!("finance.dossier-type.code/{t}/{c}/{}",change.code)).execute(&mut *tx).await?;
    let current=sqlx::query_as::<_,Entry>(&format!("SELECT {PROJECTION} FROM finance.dossier_type_version WHERE tenant_id=$1 AND company_id=$2 AND code=$3 ORDER BY version DESC LIMIT 1"))
        .bind(t).bind(c).bind(&change.code).fetch_optional(&mut *tx).await?;
    if current.as_ref().map_or(0,|v|v.version)!=change.expected_version
        || current.as_ref().is_some_and(|v|v.kind!=change.kind) {
        return Err(Error::Conflict);
    }
    let allowed: bool=sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM finance.policy_version WHERE tenant_id=$1 AND company_id=$2 AND id=$3 AND dossier_kind=$4 AND author_id=$5 AND state='DRAFT')")
        .bind(t).bind(c).bind(change.policy_id).bind(&change.kind).bind(a).fetch_one(&mut *tx).await?;
    if !allowed { return Err(Error::Conflict); }
    let next=change.expected_version+1;
    let receipt=sqlx::query_as::<_,Entry>(&format!("INSERT INTO finance.dossier_type_version(tenant_id,company_id,id,code,version,name,description,kind,policy_id,archived,author_id,request_key,request_hash) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING {PROJECTION}"))
        .bind(t).bind(c).bind(id).bind(&change.code).bind(next).bind(&change.name).bind(&change.description).bind(&change.kind).bind(change.policy_id).bind(change.archived).bind(a).bind(key.as_str()).bind(hash).fetch_one(&mut *tx).await?;
    let command: Uuid=proof.context().command.into();
    let correlation: Uuid=proof.context().correlation.into();
    sqlx::query("INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES($1,$2,$3,$4,$3,$5,$6,'DOSSIER_TYPE_VERSION_CREATED')")
        .bind(t).bind(c).bind(command).bind(a).bind(correlation).bind(id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES($1,$2,$3,$3,$4,'DOSSIER_TYPE_VERSION_CREATED')")
        .bind(t).bind(c).bind(command).bind(id).execute(&mut *tx).await?;
    recheck_authenticated(&mut tx,Some(proof)).await?;
    tx.commit().await?;
    Ok(receipt)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_invalid_codes_and_implicit_archive() {
        let mut c=Change{code:"TRAVEL-01".into(),expected_version:0,name:"Travel".into(),description:"".into(),kind:"ADVANCE".into(),policy_id:Uuid::from_u128(1),archived:false};
        assert!(c.valid());
        c.archived=true; assert!(!c.valid());
        c.expected_version=1; assert!(c.valid());
        c.code="travel".into(); assert!(!c.valid());
    }
}
