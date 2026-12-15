---
owner: Joshua
status: Proposed
spec_version: 2
last_updated: 2026-12-15
id: ADR-0028
title: "Frontend-only branch work against the draft contracts"
date: 2026-12-15
author: Joshua
approver: Aidan
spec_section: docs/00-high-level-spec.md#architecture-first-gate
---

# ADR-0028: Frontend-only branch work against the draft contracts

## Planned

[ADR-0018](0018-architecture-first-gate.md) gates application implementation and generated frontend mocks on approved interfaces. James Russel, Daniel and Xian's reviews remain pending in [#40](https://github.com/aidantiu/DBMS-Larp/issues/40), [#41](https://github.com/aidantiu/DBMS-Larp/issues/41) and [#42](https://github.com/aidantiu/DBMS-Larp/issues/42).

## Branch exception

Joshua, as scope owner, authorizes frontend-only branch development of `/admin` and `/app` against explicitly labelled draft-contract mocks. This does not change the merge or deployment gate: the branch must not merge or deploy before the required owner approvals. Aidan reviews this workflow exception; its status is not Accepted here.

- Use the versioned OpenAPI drafts for types and mock response shapes.
- Enable mocks only through an explicit development mode. Never silently replace a failed real API with mock data or present synthetic runs/plans as benchmark evidence.
- Do not implement the unapproved operator gateway, session security or runner signing protocol. No real HMAC key enters the browser or the frontend environment.
- Keep real API integration, security acceptance, benchmark gates, feature freeze and rehearsals incomplete until their actual evidence exists.
- Contract changes during review may require frontend rework. Development progress is not reviewer sign-off.

## Consequences

The team can review working browser interactions while endpoint owners review the contract. The branch remains an unmerged frontend implementation, not a production delivery or authorization to weaken the security boundary.

## Evidence

- [Frontend coordination task](https://github.com/aidantiu/DBMS-Larp/issues/11)
- [Admin task](https://github.com/aidantiu/DBMS-Larp/issues/22)
- [App task](https://github.com/aidantiu/DBMS-Larp/issues/23)
- [Proposed operator gateway architecture](0027-frontend-operator-gateway.md)
