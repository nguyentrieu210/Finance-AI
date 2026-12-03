//! Structural validation and deterministic join decisions for the existing workflow core.
//! No persistence, authorization, side effects or financial transitions are performed here.
use std::collections::{BTreeMap, BTreeSet, VecDeque};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Start,
    End,
    Task,
    Condition,
    Fork { join: u32 },
    Join { fork: u32 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Node {
    pub id: u32,
    pub kind: Kind,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GraphError {
    InvalidSize,
    DuplicateNode,
    InvalidEdge,
    InvalidBoundary,
    InvalidArity,
    InvalidForkJoin,
    Cycle,
    Unreachable,
}

/// The initial graph profile is acyclic and structured. Conditions, actor
/// resolution and side effects must be separately validated before publication.
pub fn validate(nodes: &[Node], edges: &[(u32, u32)]) -> Result<(), GraphError> {
    if nodes.len() < 2 || nodes.len() > 256 || edges.len() > 1024 {
        return Err(GraphError::InvalidSize);
    }
    let mut kinds = BTreeMap::new();
    for n in nodes {
        if n.id == 0 || kinds.insert(n.id, n.kind).is_some() {
            return Err(GraphError::DuplicateNode);
        }
    }
    let mut incoming: BTreeMap<u32, usize> = kinds.keys().map(|&id| (id, 0)).collect();
    let mut outgoing: BTreeMap<u32, Vec<u32>> = kinds.keys().map(|&id| (id, Vec::new())).collect();
    let mut unique = BTreeSet::new();
    for &(a, b) in edges {
        if a == b || !kinds.contains_key(&a) || !kinds.contains_key(&b) || !unique.insert((a, b)) {
            return Err(GraphError::InvalidEdge);
        }
        outgoing.get_mut(&a).unwrap().push(b);
        *incoming.get_mut(&b).unwrap() += 1;
    }
    let mut start = None;
    let mut end = None;
    for (&id, &kind) in &kinds {
        let (i, o) = (incoming[&id], outgoing[&id].len());
        match kind {
            Kind::Start if i == 0 && o == 1 && start.is_none() => start = Some(id),
            Kind::End if i >= 1 && o == 0 && end.is_none() => end = Some(id),
            Kind::Start | Kind::End => return Err(GraphError::InvalidBoundary),
            Kind::Fork { join } if i == 1 && o >= 2 => {
                if kinds.get(&join) != Some(&Kind::Join { fork: id }) {
                    return Err(GraphError::InvalidForkJoin);
                }
            }
            Kind::Join { fork } if i >= 2 && o == 1 => {
                if kinds.get(&fork) != Some(&Kind::Fork { join: id }) {
                    return Err(GraphError::InvalidForkJoin);
                }
            }
            Kind::Condition if i == 1 && o >= 2 => {}
            Kind::Task if i >= 1 && o == 1 => {}
            _ => return Err(GraphError::InvalidArity),
        }
    }
    let start = start.ok_or(GraphError::InvalidBoundary)?;
    let end = end.ok_or(GraphError::InvalidBoundary)?;
    let mut queue = VecDeque::from([start]);
    let mut visited = BTreeSet::new();
    while let Some(id) = queue.pop_front() {
        if !visited.insert(id) {
            continue;
        }
        queue.extend(outgoing[&id].iter().copied());
    }
    if visited.len() != kinds.len() || !visited.contains(&end) {
        return Err(GraphError::Unreachable);
    }
    let mut queue = VecDeque::from([start]);
    let mut sorted = Vec::new();
    while let Some(id) = queue.pop_front() {
        sorted.push(id);
        for next in &outgoing[&id] {
            let count = incoming.get_mut(next).unwrap();
            *count -= 1;
            if *count == 0 {
                queue.push_back(*next);
            }
        }
    }
    if sorted.len() != kinds.len() {
        return Err(GraphError::Cycle);
    }
    // Every branch of a fork must reach its own join on every path, and
    // no branch may merge with another before that join.
    for (&fork, &kind) in &kinds {
        if let Kind::Fork { join } = kind {
            let mut region = BTreeSet::new();
            for &first in &outgoing[&fork] {
                let mut branch = BTreeSet::new();
                let mut queue = VecDeque::from([first]);
                while let Some(id) = queue.pop_front() {
                    if id == join || !branch.insert(id) {
                        continue;
                    }
                    if outgoing[&id].is_empty() {
                        return Err(GraphError::InvalidForkJoin);
                    }
                    queue.extend(outgoing[&id].iter().copied());
                }
                if branch.iter().any(|id| region.contains(id)) {
                    return Err(GraphError::InvalidForkJoin);
                }
                region.extend(branch);
            }
            for &(a, b) in edges {
                if (region.contains(&b) || b == join) && a != fork && !region.contains(&a) {
                    return Err(GraphError::InvalidForkJoin);
                }
            }
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Branch {
    Waiting,
    Approved,
    Rejected,
    Returned,
    Cancelled,
    UnknownSignature,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JoinOutcome {
    Waiting,
    Satisfied,
    Rejected,
    Returned,
    ReconciliationRequired,
}

/// Input contains only the unique actors/branches activated and pinned by the
/// trusted runtime. Mandatory obligations are evaluated separately from quorum.
pub fn evaluate_join(
    threshold: usize,
    veto: bool,
    branches: &[Branch],
    mandatory_signatures_complete: bool,
    unresolved_signature: bool,
) -> Option<JoinOutcome> {
    if threshold == 0 || threshold > branches.len() || branches.len() > 256 {
        return None;
    }
    if unresolved_signature || branches.contains(&Branch::UnknownSignature) {
        return Some(JoinOutcome::ReconciliationRequired);
    }
    if branches.contains(&Branch::Returned) {
        return Some(JoinOutcome::Returned);
    }
    if veto && branches.contains(&Branch::Rejected) {
        return Some(JoinOutcome::Rejected);
    }
    let approved = branches.iter().filter(|&&b| b == Branch::Approved).count();
    let waiting = branches.iter().filter(|&&b| b == Branch::Waiting).count();
    if approved + waiting < threshold {
        return Some(JoinOutcome::Rejected);
    }
    if approved >= threshold && mandatory_signatures_complete {
        return Some(JoinOutcome::Satisfied);
    }
    Some(JoinOutcome::Waiting)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn structured_parallel_graph() {
        let nodes = [
            Node {
                id: 1,
                kind: Kind::Start,
            },
            Node {
                id: 2,
                kind: Kind::Fork { join: 5 },
            },
            Node {
                id: 3,
                kind: Kind::Task,
            },
            Node {
                id: 4,
                kind: Kind::Task,
            },
            Node {
                id: 5,
                kind: Kind::Join { fork: 2 },
            },
            Node {
                id: 6,
                kind: Kind::End,
            },
        ];
        let edges = [(1, 2), (2, 3), (2, 4), (3, 5), (4, 5), (5, 6)];
        assert_eq!(validate(&nodes, &edges), Ok(()));
        let wrong = [(1, 2), (2, 3), (2, 4), (3, 5), (4, 6), (5, 6)];
        assert!(validate(&nodes, &wrong).is_err());
    }

    #[test]
    fn quorum_cannot_hide_unknown_signature_or_mandatory_obligation() {
        let b = [Branch::Approved, Branch::Waiting, Branch::Approved];
        assert_eq!(
            evaluate_join(2, false, &b, true, false),
            Some(JoinOutcome::Satisfied)
        );
        assert_eq!(
            evaluate_join(2, false, &b, false, false),
            Some(JoinOutcome::Waiting)
        );
        assert_eq!(
            evaluate_join(2, false, &b, true, true),
            Some(JoinOutcome::ReconciliationRequired)
        );
        assert_eq!(evaluate_join(0, false, &b, true, false), None);
    }

    #[test]
    fn veto_return_and_impossible_quorum() {
        let b = [Branch::Approved, Branch::Rejected];
        assert_eq!(
            evaluate_join(1, true, &b, true, false),
            Some(JoinOutcome::Rejected)
        );
        assert_eq!(
            evaluate_join(2, false, &b, true, false),
            Some(JoinOutcome::Rejected)
        );
        assert_eq!(
            evaluate_join(1, false, &[Branch::Returned], true, false),
            Some(JoinOutcome::Returned)
        );
    }
}
