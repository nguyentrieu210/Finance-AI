import type {components} from '../generated/api';
export const requiredTransitions:components['schemas']['Transition'][]=[
  {
    "command": "PROCESS",
    "from": "DRAFT",
    "to": "PROCESSING",
    "role": "REQUESTER",
    "guard_refs": [
      "authorized",
      "current_revision",
      "clean_docs"
    ]
  },
  {
    "command": "PROCESS",
    "from": "NEEDS_INPUT",
    "to": "PROCESSING",
    "role": "REQUESTER",
    "guard_refs": [
      "authorized",
      "current_revision",
      "clean_docs"
    ]
  },
  {
    "command": "PROCESS_COMPLETE",
    "from": "PROCESSING",
    "to": "REVIEWABLE",
    "role": "SYSTEM",
    "guard_refs": [
      "authorized",
      "current_revision",
      "worker_fenced",
      "complete"
    ]
  },
  {
    "command": "PROCESS_COMPLETE",
    "from": "PROCESSING",
    "to": "NEEDS_INPUT",
    "role": "SYSTEM",
    "guard_refs": [
      "authorized",
      "current_revision",
      "worker_fenced",
      "incomplete"
    ]
  },
  {
    "command": "READY",
    "from": "REVIEWABLE",
    "to": "READY",
    "role": "REQUESTER",
    "guard_refs": [
      "authorized",
      "current_revision",
      "complete",
      "verified",
      "rules_pass",
      "reserved",
      "snapshot_current"
    ]
  },
  {
    "command": "EXPORT",
    "from": "READY",
    "to": "EXPORTED",
    "role": "SYSTEM",
    "guard_refs": [
      "authorized",
      "current_revision",
      "artifact_verified",
      "snapshot_current"
    ]
  },
  {
    "command": "HANDOFF",
    "from": "EXPORTED",
    "to": "HANDED_OFF",
    "role": "REQUESTER",
    "guard_refs": [
      "authorized",
      "current_revision",
      "external_receipt",
      "reserved",
      "snapshot_current",
      "rules_pass"
    ]
  },
  {
    "command": "BEGIN_REVIEW",
    "from": "HANDED_OFF",
    "to": "ACCOUNTING_REVIEW",
    "role": "REQUESTER",
    "guard_refs": [
      "authorized",
      "current_revision",
      "independent_accountant"
    ]
  },
  {
    "command": "ACCEPT",
    "from": "ACCOUNTING_REVIEW",
    "to": "ACCEPTED",
    "role": "ACCOUNTANT",
    "guard_refs": [
      "authorized",
      "current_revision",
      "independent_accountant",
      "critical_confirmed",
      "required_external_evidence",
      "snapshot_current",
      "rules_pass"
    ]
  },
  {
    "command": "RETURN",
    "from": "ACCOUNTING_REVIEW",
    "to": "RETURNED",
    "role": "ACCOUNTANT",
    "guard_refs": [
      "authorized",
      "current_revision",
      "independent_accountant",
      "return_reason",
      "reconciled"
    ]
  },
  {
    "command": "REOPEN",
    "from": "RETURNED",
    "to": "DRAFT",
    "role": "REQUESTER",
    "guard_refs": [
      "authorized",
      "current_revision",
      "reconciled"
    ]
  }
];
