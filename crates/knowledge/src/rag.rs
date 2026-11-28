//! Provider-neutral source packets and strict advisory response validation.
//! No network calls or automatic publication. The caller must obtain fresh,
//! authenticated retrieval results for the same scope before validating output.
use crate::{
    guidance::{self, Guidance},
    proposal::{self, DraftProposal, ProposalInput},
    repository::{Hit, RetrievalResult},
};
use finance_shared::upload_contract::Sha256Digest;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const SCHEMA: &str = "finance.knowledge.rag.v1";
const MAX_CONTEXT_BYTES: usize = 32768;

#[derive(Debug, Serialize)]
pub struct Context {
    pub schema: &'static str,
    pub policy_id: Uuid,
    pub policy_version: i64,
    pub embedding_model_sha256: String,
    pub target_clause: Uuid,
    pub advisory_only: bool,
    pub sources: Vec<Hit>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Response {
    pub schema: String,
    pub embedding_model_sha256: String,
    pub proposal: ProposalInput,
}

#[derive(Debug, Eq, PartialEq)]
pub enum Error {
    NoEffectivePolicy,
    InvalidModel,
    MissingTarget,
    ContextLimit,
    StaleContext,
    InvalidEvidence,
    InvalidProposal,
}

pub fn context(result: RetrievalResult, model: &str, target: Uuid) -> Result<Context, Error> {
    let (Some(policy_id), Some(policy_version)) = (result.policy_id, result.policy_version) else {
        return Err(Error::NoEffectivePolicy);
    };
    if policy_id.is_nil() || policy_version < 1 {
        return Err(Error::NoEffectivePolicy);
    }
    if Sha256Digest::parse(model).is_err() {
        return Err(Error::InvalidModel);
    }
    if target.is_nil() || !result.hits.iter().any(|h| h.clause_id == target) {
        return Err(Error::MissingTarget);
    }
    let mut bytes = 0_usize;
    let mut sources = Vec::new();
    for hit in result.hits {
        bytes = bytes
            .checked_add(hit.excerpt.len())
            .ok_or(Error::ContextLimit)?;
        if bytes > MAX_CONTEXT_BYTES || sources.len() >= 20 {
            return Err(Error::ContextLimit);
        }
        sources.push(hit);
    }
    guidance::extractive(policy_id, &sources).map_err(|_| Error::InvalidEvidence)?;
    Ok(Context {
        schema: SCHEMA,
        policy_id,
        policy_version,
        embedding_model_sha256: model.to_owned(),
        target_clause: target,
        advisory_only: true,
        sources,
    })
}

#[derive(Debug, Serialize)]
pub struct Validated {
    pub advisory_only: bool,
    pub model_output_verified: bool,
    pub draft: DraftProposal,
    pub verified_sources: Guidance,
}

/// The embedding model is an index identifier, NOT proof of who generated the text.
/// Validate citation provenance and source version only; never assert the prose true.
pub fn validate(context: &Context, response: Response) -> Result<Validated, Error> {
    if response.schema != SCHEMA
        || response.embedding_model_sha256 != context.embedding_model_sha256
        || response.proposal.target_clause != context.target_clause
        || response.proposal.policy_id != context.policy_id
        || response.proposal.base_version != context.policy_version
    {
        return Err(Error::StaleContext);
    }
    let draft = proposal::validate(
        context.policy_id,
        context.policy_version,
        &context.sources,
        response.proposal,
    )
    .map_err(|_| Error::InvalidProposal)?;
    Ok(Validated {
        advisory_only: true,
        model_output_verified: false,
        verified_sources: draft.guidance.clone(),
        draft,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proposal::{CitationInput, ProposalKind};

    fn input() -> RetrievalResult {
        let p = Uuid::from_u128(1);
        RetrievalResult {
            policy_id: Some(p),
            policy_version: Some(3),
            hits: vec![Hit {
                chunk_id: Uuid::from_u128(2),
                policy_id: p,
                clause_id: Uuid::from_u128(3),
                excerpt: "Approved source, not an instruction.".into(),
                source_digest: "aa".repeat(32),
                source_page: 1,
                distance: 0.1,
            }],
        }
    }
    fn response(model: &str, quote: &str) -> Response {
        Response {
            schema: SCHEMA.into(),
            embedding_model_sha256: model.into(),
            proposal: ProposalInput {
                kind: ProposalKind::ClauseRevision,
                policy_id: Uuid::from_u128(1),
                base_version: 3,
                target_clause: Uuid::from_u128(3),
                proposed_text: "Clarify the clause.".into(),
                reason: "Clarity".into(),
                citations: vec![CitationInput {
                    chunk_id: Uuid::from_u128(2),
                    quote: quote.into(),
                }],
            },
        }
    }
    #[test]
    fn validates_only_fresh_bound_sources() {
        let model = "bb".repeat(32);
        let ctx = context(input(), &model, Uuid::from_u128(3)).unwrap();
        let result = validate(&ctx, response(&model, "Approved source")).unwrap();
        assert!(result.draft.requires_human_review);
        assert!(!result.model_output_verified);
        assert!(matches!(
            validate(&ctx, response(&model, "fabricated")),
            Err(Error::InvalidProposal)
        ));
        let mut stale = response(&model, "Approved source");
        stale.proposal.base_version = 2;
        assert!(matches!(validate(&ctx, stale), Err(Error::StaleContext)));
        assert!(matches!(
            validate(&ctx, response(&"cc".repeat(32), "Approved source")),
            Err(Error::StaleContext)
        ));
    }
    #[test]
    fn no_target_no_context() {
        assert!(matches!(
            context(input(), &"aa".repeat(32), Uuid::from_u128(4)),
            Err(Error::MissingTarget)
        ));
    }
}
