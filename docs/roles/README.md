---
owner: Joshua
status: Accepted
spec_version: 2
last_updated: 2026-12-14
---

# Role specs

Each role file is that person's low-level plan: what they build, how, in which phase, and what they hand to others. Read it with [`00-high-level-spec.md`](../00-high-level-spec.md) and nothing else.

> **Host A rule for everyone:** Host A is a paid DigitalOcean droplet that runs continuously from Monday until delivery. Don't power it off or delete it. Deploy changes by pulling (see [Host A on DigitalOcean](../00-high-level-spec.md#host-a-on-digitalocean) in the high-level spec). Joshua deletes it right after delivery on Saturday.
>
> **Hard gate rule:** architect first, then build. No low-level application code is merged before its architecture, interfaces and low-level design are written and approved. See [Architecture-first gate](../00-high-level-spec.md#architecture-first-gate).

Every role file uses the same sections:

1. **Mission:** one or two sentences.
2. **Reads first:** the high-level sections this role depends on.
3. **Deliverables:** what is built, in which phase, and when it counts as done.
4. **Interfaces:** what this role needs from others and what it provides.
5. **Low-level design:** the specifics that only this role decides.
6. **Tasks by phase:** a checklist.
7. **Risks and open questions.**

A change to a role file that makes it disagree with the high-level spec needs an ADR (see the [ADR log](../adr/README.md)).

| File | Person | Focus |
| --- | --- | --- |
| [01](01-project-lead-joshua.md) | Joshua | Project lead, frontend, integration |
| [02](02-system-architect-aidan.md) | Aidan | Infrastructure, monitoring, benchmark harness |
| [03](03-sql-architect-jc.md) | JC | Schemas, indexes, rank SQL, ablation migrations |
| [04](04-data-pipeline-ethan.md) | Ethan | League of Legends data pipeline and seeder |
| [05](05-messaging-api-james-russel.md) | James Russel | Messaging API |
| [06](06-leaderboard-qa-daniel.md) | Daniel | Leaderboard API and QA |
| [07](07-platform-security-xian.md) | Xian | Platform middleware and security |
| [08](08-docs-presentation-jerico.md) | Jerico | Documentation, report and presentation |
