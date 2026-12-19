# Raw source files

Download the yearly match-data CSVs from [Oracle's Elixir](https://oracleselixir.com/tools/downloads) into this folder, keeping their names (for example `2025_LoL_esports_match_data_from_OraclesElixir.csv`). They are gitignored; record checksums before generating a seed:

```sh
seeder/oracle-manifest.sh      # writes data/raw/MANIFEST.json
cd seeder && go run . gen --seed 42 --out /data/seed \
  --oracle "$(ls ../data/raw/*_LoL_esports_match_data_from_OraclesElixir.csv | paste -sd, -)"
```

The seeder keeps games from 2024-01-01 to 2026-12-01 with exactly five players per side and one winning side; it prints how many games it kept and skipped. Then load with `seeder/load.sh` as for the synthetic seed. Credits: [../ATTRIBUTION.md](../ATTRIBUTION.md).

The committed [MANIFEST.json](MANIFEST.json) records Aidan's separate 2024/2025
and partial 2026 mirror inputs, including source commits, SHA-256 and the
27 February 2026 coverage limit. Those files differ from JC's cache below;
preserve the matching manifest with every generation/load result.

JC's independently validated 19 December candidate used a separately pinned
[Oracle/Leaguepedia cache](../../results/jc-pipeline-2026-12-19/SOURCE_MANIFEST.json).
Its full [evidence bundle](../../results/jc-pipeline-2026-12-19/README.md) is
historical to PR #79. It does not establish counts or hashes for `gen --oracle`
in PR #81. The Oracle file was renamed `oracle-2024.csv` in that independent
cache; its bytes, source URL and checksum are recorded in the source manifest.
Its Leaguepedia player/tournament/roster exports are bounded 500-row snapshots,
not a complete dump. The importer in PR #81 does not consume Leaguepedia.
