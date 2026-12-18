# Data attribution and source terms

Professional match results: **Oracle's Elixir**, aggregated and released by
**Tim Sevenhuysen**, via the [official downloads page](https://oracleselixir.com/tools/downloads)
and its linked public **OE Public Match Data** Drive folder.
The chosen 2024 CSV is identified in [the source manifest](../results/jc-pipeline-2026-12-19/SOURCE_MANIFEST.json).
The observed downloads text offers data free to analysts, commentators and fans;
no broader redistribution licence was verified. This project limits use to
non-commercial research and credits the source, as required by its accepted spec.
The raw CSV is excluded from Git. An owner must review source terms before release;
this note does not assert a Creative Commons licence for Oracle's Elixir.

Player, tournament and roster metadata: **Leaguepedia contributors**,
[Leaguepedia](https://lol.fandom.com/), through its public Cargo API.
The cached siteinfo response identifies **CC BY-SA 3.0** and links
[Fandom licensing](https://www.fandom.com/licensing).
Credit contributors and comply with the applicable attribution and share-alike
terms when sharing adapted source content. Cached exports are excluded from Git;
each query URL, hash and scope is recorded in the manifest.
These Leaguepedia snapshots originated in JC's independent PR #79 source audit.
The hardening follow-up to PR #81 can consume the cached Players JSON for
unambiguous public-page identity fallback. No fallback was needed by the 8,619
accepted games in the validated full-size candidate.

Normalization maps public handles and stable source IDs to app entities, excludes
invalid/incomplete games and derives project Elo ratings. All chat is generated.
Bounded Leaguepedia exports are not exhaustive and do not establish identities for
every Oracle player. No Riot API, credentials, logos or game artwork are used.
