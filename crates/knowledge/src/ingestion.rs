//! Source-bound chunk planning before an approved embedding provider is called.
//! No indexing authority is granted here. The persistence adapter must recheck
//! the published policy and clause in its transaction.
use finance_shared::{ids::CompanyScope, upload_contract::Sha256Digest};
use uuid::Uuid;

pub struct ApprovedClause<'a> {
    pub scope: CompanyScope,
    pub policy_id: Uuid,
    pub clause_id: Uuid,
    pub source_digest: &'a str,
    pub source_page: i32,
    pub published: bool,
    pub text: &'a str,
}

#[derive(Debug, Eq, PartialEq)]
pub struct Chunk<'a> {
    pub ordinal: u32,
    /// PostgreSQL substring offsets count Unicode characters, not UTF-8 bytes.
    pub first_char: usize,
    pub end_char: usize,
    pub excerpt: &'a str,
}

#[derive(Debug, Eq, PartialEq)]
pub enum Error {
    InvalidScope,
    InvalidSource,
    NotPublished,
    Limit,
}

pub fn plan_chunks<'a>(
    scope: CompanyScope,
    effective_policy: Uuid,
    clause: &ApprovedClause<'a>,
    max_chars: usize,
) -> Result<Vec<Chunk<'a>>, Error> {
    if scope != clause.scope || effective_policy != clause.policy_id {
        return Err(Error::InvalidScope);
    }
    if !clause.published {
        return Err(Error::NotPublished);
    }
    if clause.policy_id.is_nil()
        || clause.clause_id.is_nil()
        || clause.source_page < 1
        || Sha256Digest::parse(clause.source_digest).is_err()
        || clause.text.trim().is_empty()
        || clause.text.contains('\0')
    {
        return Err(Error::InvalidSource);
    }
    if !(1..=2048).contains(&max_chars) || clause.text.len() > 262_144 {
        return Err(Error::Limit);
    }
    let mut offsets: Vec<_> = clause.text.char_indices().map(|(i, _)| i).collect();
    offsets.push(clause.text.len());
    let len = offsets.len() - 1;
    let count = len.div_ceil(max_chars);
    if count > 128 {
        return Err(Error::Limit);
    }
    let mut chunks = Vec::with_capacity(count);
    for (ordinal, first) in (0..len).step_by(max_chars).enumerate() {
        let end = (first + max_chars).min(len);
        let excerpt = &clause.text[offsets[first]..offsets[end]];
        if excerpt.trim().is_empty() {
            continue;
        }
        chunks.push(Chunk {
            ordinal: ordinal as u32,
            first_char: first,
            end_char: end,
            excerpt,
        });
    }
    Ok(chunks)
}
