# Orbit 0.4.1 · T3 Code Antigravity monitoring

The previous adapter read only the standalone Antigravity summary database. T3 Code stores its provider sessions in a separate managed profile, and actual token usage lives in per-conversation databases rather than summaries. The combination omitted those sessions and left Antigravity hidden by the existing no-recorded-usage rule.

The monitor now discovers T3-managed Antigravity profiles alongside standalone/custom data directories, reads allowlisted native summaries and model metadata using read-only SQLite connections, and labels managed sessions as `T3 Code · Antigravity`. Native workspace grouping remains independent of Todo. Native idle state is shown as idle; stale running states retain the existing unknown-state policy.

Usage deduplication spans step, generation, retry and copied-profile records. Copies of the same conversation retain all unique requests in one row. Input includes cache read/write once; reasoning/text output stays inside output. Today's usage uses exact model-event timestamps in UTC+8. Missing identities, dates, malformed or oversized metadata remain unknown/partial rather than fabricated zero. Filesystem dates only invalidate caches, including WAL changes. Empty setup/catalog sessions are omitted. Credentials, settings, prompts and tool payloads are not decoded as collection data.

The current page layout, Todo metadata/storage, default-collapsed groups and Today filter are retained. The only visible addition is source provenance in conversation details. Interactive UI acceptance was not performed and remains with the user.

89 unique automated checks passed, including 13 new Antigravity tests. Those 13 also passed under Electron 45.3.3's embedded Node 24.22.3. Production compilation, Windows portable packaging and byte/hash verification of 25 packaged resources passed. Evidence is recorded in `docs/v13-t3-antigravity-checks.json`.

The packaged read-only backend probe identified four T3-managed Antigravity conversations across three workspaces, with one conversation and 4,834,260 recorded tokens for 2026-11-18 (UTC+8). Antigravity had no parse/source errors. The full six-client initial scan took 20.79 seconds during packaging, with the next refresh taking 0.29 seconds. Counts and token totals reflect that probe, not a billing statement.

Deliverable: `release/0.4.1/Orbit-0.4.1-win-x64.exe`. Exit the old running Orbit before opening the new executable. The stable personal profile and previous releases are preserved. The previous QA report is archived as `docs/v12-todo-metadata-qa.md`.
