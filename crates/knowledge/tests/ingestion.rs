use finance_knowledge::ingestion::{ApprovedClause, Error, plan_chunks};
use finance_shared::ids::{CompanyId, CompanyScope, TenantId};
use uuid::Uuid;

fn scope(n: u128) -> CompanyScope {
    CompanyScope {
        tenant: TenantId::try_from(Uuid::from_u128(1)).unwrap(),
        company: CompanyId::try_from(Uuid::from_u128(n)).unwrap(),
    }
}

#[test]
fn vietnamese_source_offsets_are_character_not_byte_offsets() {
    let digest = "a".repeat(64);
    let clause = ApprovedClause {
        scope: scope(2),
        policy_id: Uuid::from_u128(3),
        clause_id: Uuid::from_u128(4),
        source_digest: &digest,
        source_page: 1,
        published: true,
        text: "Hóa đơn",
    };
    let chunks = plan_chunks(clause.scope, clause.policy_id, &clause, 3).unwrap();
    assert_eq!(chunks[0].excerpt, "Hóa");
    assert_eq!(chunks[0].end_char, 3);
    assert_eq!(chunks[1].excerpt, " đơ");
    assert_eq!(chunks[1].first_char, 3);
    assert_eq!(chunks[2].excerpt, "n");
}

#[test]
fn draft_scope_and_chunk_bounds_fail_closed() {
    let digest = "a".repeat(64);
    let mut clause = ApprovedClause {
        scope: scope(2),
        policy_id: Uuid::from_u128(3),
        clause_id: Uuid::from_u128(4),
        source_digest: &digest,
        source_page: 1,
        published: false,
        text: "Synthetic clause",
    };
    assert_eq!(
        plan_chunks(clause.scope, clause.policy_id, &clause, 8),
        Err(Error::NotPublished)
    );
    clause.published = true;
    assert_eq!(
        plan_chunks(scope(9), clause.policy_id, &clause, 8),
        Err(Error::InvalidScope)
    );
    assert_eq!(
        plan_chunks(clause.scope, clause.policy_id, &clause, 0),
        Err(Error::Limit)
    );
}
