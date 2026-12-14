# Discord-Lite and Leaderboard DBMS Project

An ablation study of PostgreSQL tuning: a self-hosted Postgres container (4 vCPU, 512 MB) must hold 1,000 RPS of mixed chat and leaderboard traffic at under 50 ms p95.

![High-level architecture](docs/assets/high-level-architecture-light.svg)

New here? Start with [docs/onboarding/](docs/onboarding/README.md). Then read [docs/00-high-level-spec.md](docs/00-high-level-spec.md), then read your own file in [docs/roles/](docs/roles/README.md). Decisions that change the spec go in [docs/adr/](docs/adr/README.md).

Leaderboard data: [Oracle's Elixir](https://oracleselixir.com) (non-commercial use) and [Leaguepedia](https://lol.fandom.com) (CC BY-SA).
