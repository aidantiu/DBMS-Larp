---
owner: Joshua
status: Proposed
spec_version: 2
last_updated: 2026-12-16
id: ADR-0028
title: "Frontend-only branch work against the draft contracts"
date: 2026-12-15
author: Joshua
approver: Aidan
spec_section: docs/00-high-level-spec.md#architecture-first-gate
---

# ADR-0028: Frontend-only branch work against the draft contracts

## Planned

[ADR-0018](0018-architecture-first-gate.md) gates application implementation and generated frontend mocks on approved interfaces. James Russel approved messaging and discovery in [#40](https://github.com/aidantiu/DBMS-Larp/issues/40#issuecomment-7732644729). Daniel's match/rank sign-off and Xian's identity/security sign-off remain pending in [#11](https://github.com/aidantiu/DBMS-Larp/issues/11), [#41](https://github.com/aidantiu/DBMS-Larp/issues/41) and [#42](https://github.com/aidantiu/DBMS-Larp/issues/42).

## Actual

Joshua requested frontend-only branch development of `/admin` and `/app` against explicitly labelled draft-contract mocks. [PR #44](https://github.com/aidantiu/DBMS-Larp/pull/44) contains that work as an unmerged draft. Aidan requested this separate docs-only review; his review of the code does not approve this exception.

## Why it drifted

Frontend interactions were developed for browser review while endpoint owners reviewed the contracts. That work preceded completion of the architecture-first gate and requires an explicit decision rather than implied approval from a code review or passing checks.

## Proposed decision

Aidan may approve frontend-only development on the isolated branch under these conditions. This ADR remains Proposed until his explicit decision; it does not itself authorize further gated implementation or retroactively approve the existing work.

- Use the versioned OpenAPI drafts for types and mock response shapes.
- Enable mocks only through an explicit development mode. Never silently replace a failed real API with mock data or present synthetic runs/plans as benchmark evidence.
- Keep the branch unmerged and undeployed until the required contract-owner approvals and architecture/security approvals are recorded. Approval of this workflow exception alone does not open that gate.
- Do not implement the unapproved operator gateway, session security or runner signing protocol. No real HMAC key enters the browser or the frontend environment.
- Keep real API integration, security acceptance, benchmark gates, feature freeze and rehearsals incomplete until their actual evidence exists.
- Contract changes during review may require frontend rework. Development progress is not reviewer sign-off.

## Consequences

If approved, the team can review working browser interactions while endpoint owners review the contract. The branch remains an unmerged frontend implementation, not a production delivery or authorization to weaken the security boundary. Until that approval, ADR-0018 remains unchanged.

## Evidence

- [Draft frontend and Aidan's review](https://github.com/aidantiu/DBMS-Larp/pull/44)
- [Frontend coordination task](https://github.com/aidantiu/DBMS-Larp/issues/11)
- [Admin task](https://github.com/aidantiu/DBMS-Larp/issues/22)
- [App task](https://github.com/aidantiu/DBMS-Larp/issues/23)
- [Proposed operator gateway architecture](0027-frontend-operator-gateway.md)
