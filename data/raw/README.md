# Cached source snapshot

Raw files are intentionally ignored. [MANIFEST.json](MANIFEST.json) records exact
SHA-256, bytes, official source URL and registration time. Acquire the named bytes
once, verify the hash, and retain the cache: upstream URLs can change their content.
The seed/import commands never fetch from the network.

The 2024 Oracle file was obtained from the public Drive folder linked by the
official downloads page. Provider file ID: `1IjIEhLc9n8eLKeY-yh_YigKVWbhgGBsN`.
Provider filename: `2024_LoL_esports_match_data_from_OraclesElixir.csv`.
Provider modified time: `2026-12-17T21:59:44.726Z`.
Provider MD5 `93b54c74d7c8d8fbe7983771c41b758f` matched the downloaded bytes.
SHA-256 is recorded independently in the manifest.

Leaguepedia Players, 2024 Tournaments and TournamentRosters snapshots each contain
500 rows. These are bounded query results, potentially truncated. They are not a
complete metadata dump. The roster filter matches `2024` in the page name;
`IsComplete=0` rows are retained as contextual metadata, not imported game evidence.
`leaguepedia-api.json` records siteinfo including observed rights information.
The importer only uses public player handles and page identity from Players;
it does not copy the raw personal-name field into application rows or Git.

See [attribution](../ATTRIBUTION.md) and the [pipeline commands](../../seeder/README.md).
Source/licensing acceptance remains with the designated reviewers.
