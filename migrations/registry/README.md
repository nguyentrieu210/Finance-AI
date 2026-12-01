# Migration registry — G01 technical draft
SQLx root: `migrations/`. A00 allocates globally unique monotonically increasing UTC-style numeric IDs. Do not rewrite a migration once applied in a shared environment.

| ID | Owner | Change | Dependencies | Recovery |
|---|---|---|---|---|
| 20261127000100 | A00 | Private finance schema + vector extension | PostgreSQL 17 with pgvector available | Transaction rollback on failure; fresh dev DB discard only; shared environments use reviewed forward recovery |
| 20261127000200 | A00, A01/A02/A03/A04/A22 | Synthetic-only restricted role and 8 foundation tables | 20261127000100 | Transaction rollback; isolated test database only |
| 20261127000300 | A00/A01 | Synthetic-only durable job/attempt/inbox and worker scope | 20261127000200 | Transaction rollback; isolated test database only |
| 20261127000400 | A00/A22 | Synthetic-only audit hash chain, backfill, scoped read | 20261127000300 | Transaction rollback; isolated test DB only |
| 20261127000500 | A00/A02 | Synthetic-only read-only identity lookup role and RLS | 20261127000400 | Transaction rollback; isolated test DB only |
| 20261127000600 | A00/A03 | Synthetic scoped current-grant row locks | 20261127000500 | Transaction rollback; isolated test DB only |
| 20261127000700 | A00/A04 | Synthetic organization version, tree invariants and receipts | 20261127000600 | Transaction rollback; isolated test DB only |
| 20261127000800 | A00/A05 | Isolated upload intent/grant schema, owner-only reservation/fence functions | 20261127000700 | Transaction rollback; isolated test DB only |
| 20261127000900 | A00/A05 | Synthetic-only immutable blob/ref transaction and finalized quota | 20261127000800 | Transaction rollback; isolated test DB only |

| 20261128030900 | A02/A03 | Tenant-scoped staff invitation outbox, Resend dispatch claims, retries and delivery status | 20261128030800 | Apply after database backup; forward recovery after shared deployment |

| 20261128032900 | A00/A11 | Qualify resource-kind column in bound finance material; preserve existing migration hashes | 20261128032800 | Transaction rollback; forward recovery only |

| 20261128033000 | A00/A16 | Scope-bound policy impact inventory | 20261128032900 | Transaction rollback; forward recovery only |
| 20261128033100 | A00/A16/A17 | Fenced policy event processing, local text index | 20261128033000 | Transaction rollback; forward recovery only |
| 20261128033200 | A00/A16 | Revision-pinned recheck work items | 20261128033100 | Transaction rollback; forward recovery only |
| 20261128033300 | A00/A17 | Source-bound advisory proposal and independent review | 20261128033200 | Transaction rollback; forward recovery only |

| 20261128033400 | A00/A17 | Local lexical vector v1 (256 dimensions), no model egress | 20261128033300 | Transaction rollback; forward recovery only |

| 20261128033500 | A00/A16 | Owner-scoped actionable recheck projection | 20261128033400 | Transaction rollback; forward recovery only |

| 20261128033600 | A00/A16 | Worker automatic structural policy reassessment and owner evidence | 20261128033500 | Transaction rollback; forward recovery only |
| 20261128033700 | A00/A17 | Bounded resumable published source index backfill | 20261128033600 | Transaction rollback; forward recovery only |

| 20261128033800 | A00/A16/A15 | Automatic read-only verified-fact rule preview | 20261128033700 | Transaction rollback; forward recovery only |
| 20261128033900 | A00/A16 | Owner-scoped historical rule preview | 20261128033800 | Transaction rollback; forward recovery only |
| 20261128034000 | A00/A17 | Model approval gate, immutable precomputed semantic vector import | 20261128033900 | Transaction rollback; forward recovery only |

| 20261128034100 | A00/A17 | Bounded offline corpus batch and vector import | 20261128034000 | Transaction rollback; forward recovery only |
| 20261128034200 | A00/A17 | Explicit RAG draft submission with all citation provenance | 20261128034100 | Transaction rollback; forward recovery only |
| 20261128034300 | A00/A17 | Independent acceptance gate and citation read | 20261128034200 | Transaction rollback; forward recovery only |

| 20261128034400 | A00/A17 | Scoped published knowledge access for existing governance roles | 20261128034300 | Transaction rollback; forward recovery only |
| 20261128034500 | A00/A16 | Persist deterministic rule preview error without workflow mutation | 20261128034400 | Transaction rollback; forward recovery only |

| 20261128034600 | A00/A18/A19 | Immutable revision form pin and snapshot guard | 20261128034500 | Transaction rollback; forward recovery only |
| 20261128034700 | A00/A20 | Lease-fenced sealed original document projection | 20261128034600 | Transaction rollback; forward recovery only |

| 20261128034800 | A00/A19 | Immutable version-bound form assertions and typed save command | 20261128034700 | Transaction rollback; forward recovery only |
| 20261128034900 | A00/A18/A19 | Bind saved form assertions in canonical READY manifest | 20261128034800 | Transaction rollback; forward recovery only |

| 20261128035000 | A00/A18/A19 | Blocking preflight form assertion result | 20261128034900 | Transaction rollback; forward recovery only |
| 20261128035100 | A00/A18 | Assigned accountant review readiness | 20261128035000 | Transaction rollback; forward recovery only |
| 20261128035200 | A00/A18 | Reconciliation and latest critical confirmation guards | 20261128035100 | Transaction rollback; forward recovery only |

| 20261128035300 | A00/A20 | Failed export fence cleanup authorization | 20261128035200 | Transaction rollback; forward recovery only |

| 20261128035400 | A00/A18/A21 | Exact-finding waiver approval binding | 20261128035300 | Transaction rollback; forward recovery only |
| 20261128035500 | A00/A18/A19/A21 | Effective waiver consumption and sealed audit binding | 20261128035400 | Transaction rollback; forward recovery only |
| 20261128035600 | A00/A18 | Receipt-bound state transitions and expiry guards | 20261128035500 | Transaction rollback; forward recovery only |
| 20261128035700 | A00/A20 | Scoped export janitor keyset scan | 20261128035600 | Transaction rollback; forward recovery only |

| 20261128035800 | A00/A18/A21 | Append-only waiver revocation command and immediate validity exclusion | 20261128035700 | Transaction rollback; forward recovery only |

| 20261128035900 | A00/A21 | Sealed document advisory risk detection | 20261128035800 | Transaction rollback; forward recovery only |
| 20261128036000 | A00/A21 | Evidence-bound explicit case decisions | 20261128035900 | Transaction rollback; forward recovery only |
| 20261128036100 | A00/A23 | Scoped durable bridge observation inbox | 20261128036000 | Transaction rollback; forward recovery only |

| 20261128036200 | A00/A22 | Redacted audit CSV export receipt | 20261128036100 | Transaction rollback; forward recovery only |
| 20261128036300 | A00/A22 | Immutable preservation request | 20261128036200 | Transaction rollback; forward recovery only |
| 20261128036400 | A00/A18/A24 | Company review-period aggregate | 20261128036300 | Transaction rollback; forward recovery only |

| 20261128036500 | A00/A18/A21 | Pre-READY invoice byte reuse warning | 20261128036400 | Transaction rollback; forward recovery only |
| 20261128036600 | A00/A23 | Durable bridge observation triage | 20261128036500 | Transaction rollback; forward recovery only |
| 20261128036700 | A00/A21 | Independent escalation review receipt | 20261128036600 | Transaction rollback; forward recovery only |

| 20261128036800 | A00/A18/A21 | Confirmed invoice identity and overdue advance advisory findings | 20261128036700 | Transaction rollback; forward recovery only |
| 20261128036900 | A00/A21 | Independent finance escalation queue | 20261128036800 | Transaction rollback; forward recovery only |

| 20261128037000 | A00/A18/A21 | Confirmed exact-money near-invoice projection | 20261128036900 | Transaction rollback; forward recovery only |
| 20261128037100 | A00/A18/A21 | READY risk evidence recheck | 20261128037000 | Transaction rollback; forward recovery only |
| 20261128037200 | A00/A21 | Persist risk cases bound to immutable findings | 20261128037100 | Transaction rollback; forward recovery only |

| 20261128037300 | A00/A23 | Immutable ERP staging snapshot | 20261128037200 | Transaction rollback; forward recovery only |
| 20261128037400 | A00/A23 | Auditor metadata-only ERP staging receipts | 20261128037300 | Transaction rollback; forward recovery only |

| 20261128037500 | A00/A18/A24 | Company operational metrics and alarms | 20261128037400 | Transaction rollback; forward recovery only |
| 20261128037600 | A00/A22/A24 | Immutable KPI export receipt | 20261128037500 | Transaction rollback; forward recovery only |

| 20261128037700 | A00/A18/A24 | Historical review department attribution | 20261128037600 | Transaction rollback; forward recovery only |
| 20261128037800 | A00/A01/A24 | Observed Worker/OCR period metrics | 20261128037700 | Transaction rollback; forward recovery only |
| 20261128037900 | A00/A18/A22/A24 | Explicit return reason classification | 20261128037800 | Transaction rollback; forward recovery only |

| 20261128038000 | A00/A18/A22/A24 | Explicit review work interval receipts | 20261128037900 | Transaction rollback; forward recovery only |
| 20261128038100 | A00/A18/A24 | Observed rule outcomes and work period | 20261128038000 | Transaction rollback; forward recovery only |

| 20261128038800 | A00/A19 | Bounded repeatable form rows; preserves scalar validation and immutable revision pins | 20261128038700 | Transaction rollback; forward recovery only |

| 20261128038900 | A00/A19 | Validate pinned decimal table formulas in the database | 20261128038800 | Transaction rollback; forward recovery only |

| 20261128039000 | A00/A18 | Immutable administrative dossier type catalog | 20261128038900 | Transaction rollback; forward recovery only |

| 20261128039100 | A00/A18 | Exact component pins for administrative dossier type drafts | 20261128039000 | Transaction rollback; forward recovery only |

| 20261128039200 | A00/A18 | Versioned supplemental document requirements | 20261128039100 | Transaction rollback; forward recovery only |

| 20261128039300 | A00/A18/A20 | Seal approved export template sets and leased source readback | 20261128039200 | Transaction rollback; forward recovery only |

| 20261128039400 | A00/A18 | Versioned supplemental approval stages and scoped directory | 20261128039300 | Transaction rollback; forward recovery only |

| 20261128039500 | A00/A18 | Independent type activation and immutable runtime pins | 20261128039400 | Transaction rollback; forward recovery only |

| 20261128039600 | A00/A18 | Ordered scoped approval decisions and READY receipt gate | 20261128039500 | Transaction rollback; forward recovery only |

| 20261128039700 | A00/A18 | Evaluate supplemental document requirements at Preflight and READY | 20261128039600 | Transaction rollback; forward recovery only |

| 20261128039800 | A00/A18 | Verified calculation material in Preflight and READY | 20261128039700 | Transaction rollback; forward recovery only |

| 20261128039900 | A00/A18 | Select exact published form and ordered template set per dossier type | 20261128039800 | Transaction rollback; forward recovery only |

A synthetic-only G02 prototype adds restricted runtime role, company-scoped RLS and eight initial tables. Production login provisioning, full financial/job schema and audit chain remain unimplemented. Run only against a new test database until engineering and security review. Application roles must not own schema/tables, inherit admin, or possess BYPASSRLS. The separate finance-migrate binary embeds SQLx migrations and requires explicit --apply plus FINANCE_MIGRATION_DATABASE_URL. Never run it automatically from API/worker. The isolated integration script verifies SQLx ledger replay and checksum drift rejection. G02 is partial; see docs/g02-prototype.md.

Planned entity ownership and invariants: table-ownership.json; validated against the logical data model. Only the explicitly authorized synthetic prototype migration below is allocated; production schema remains subject to owner review. Decision register: architecture/g01-decisions.md.

| 20261129038800 | A00/A01/A11/A18 | Minimal scoped workspace context and actor-owned job list | 20261128038700 | Transaction rollback; forward recovery only |

| 20261130038900 | A00/A05 | Correct S3 version validation and fenced processing-version receipts | 20261129038800 | Transaction rollback; forward recovery only |

| 20261130039000 | A00/A03 | Versioned membership role editing and effective role projection | 20261130038900 | Forward recovery only |

| 20261130039100 | A00/A03/A05/A18/A20/A22/A23 | Finance Sign additive storage, audit event kinds and direct-assignee read projection; mutation functions remain private | 20261130039000 | Transaction rollback; forward recovery only; independent review before deployment |

| 20261201039200 | A00/A05/A18 | Legacy Word originals, exact-byte storage and export suffix; server pipeline disabled for DOC | 20261130039100 | Transaction rollback; forward recovery only |
