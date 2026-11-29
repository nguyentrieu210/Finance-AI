//! E17 advisory change proposals. This module has no mutation, tools, or provider egress.
//! Callers must supply authenticated, current, policy-scoped retrieval hits.
use crate::guidance::{self, Guidance, ProposedCitation};
use crate::repository::Hit;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ProposalKind {
    ClauseRevision,
    RuleDraft,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CitationInput {
    pub chunk_id: Uuid,
    pub quote: String,
}

/// Untrusted model output. There is deliberately no publish, execute, approve
/// or command variant, and unknown fields are rejected at deserialization.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProposalInput {
    pub kind: ProposalKind,
    pub policy_id: Uuid,
    pub base_version: i64,
    pub target_clause: Uuid,
    pub proposed_text: String,
    pub reason: String,
    pub citations: Vec<CitationInput>,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct DraftProposal {
    pub kind: ProposalKind,
    pub policy_id: Uuid,
    pub base_version: i64,
    pub target_clause: Uuid,
    pub proposed_text: String,
    pub reason: String,
    pub guidance: Guidance,
    pub requires_human_review: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Error {
    StaleVersion,
    InvalidText,
    MissingTargetEvidence,
    Citation(guidance::Error),
}

fn valid_text(text: &str, max: usize) -> bool {
    !text.trim().is_empty()
        && text.len() <= max
        && !text
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
}

/// Validate only a draft against the currently resolved policy and version.
/// Proposed text is unverified plain text, never a compiled rule.
pub fn validate(
    effective_policy: Uuid,
    effective_version: i64,
    hits: &[Hit],
    input: ProposalInput,
) -> Result<DraftProposal, Error> {
    if effective_policy.is_nil()
        || effective_version < 0
        || input.policy_id != effective_policy
        || input.base_version != effective_version
    {
        return Err(Error::StaleVersion);
    }
    if !valid_text(&input.proposed_text, 8192) || !valid_text(&input.reason, 2048) {
        return Err(Error::InvalidText);
    }
    if input.target_clause.is_nil() || input.citations.is_empty() {
        return Err(Error::MissingTargetEvidence);
    }
    let proposed: Vec<_> = input
        .citations
        .iter()
        .map(|c| ProposedCitation {
            chunk_id: c.chunk_id,
            quote: &c.quote,
        })
        .collect();
    let guidance =
        guidance::validate_citations(effective_policy, hits, &proposed).map_err(Error::Citation)?;
    if !guidance
        .citations
        .iter()
        .any(|c| c.clause_id == input.target_clause)
    {
        return Err(Error::MissingTargetEvidence);
    }
    Ok(DraftProposal {
        kind: input.kind,
        policy_id: effective_policy,
        base_version: effective_version,
        target_clause: input.target_clause,
        proposed_text: input.proposed_text,
        reason: input.reason,
        guidance,
        requires_human_review: true,
    })
}
