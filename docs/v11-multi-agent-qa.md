# Orbit 0.3.0 · Client monitor sources and footer

Interactive acceptance remains with the user; no UI automation or new acceptance screenshots were taken.

The footer places refresh information and update time on one nonwrapping row. Clients without recorded positive usage in the current date/project/status range disappear from the list and footer. Unknown peers within a visible client retain unknown/lower-bound indicators. Codex, Claude, DSH, Antigravity, WorkBuddy and Kimi use actual locally bundled brand assets; Codex supplies light/dark variants.

Added DSH multi-frame compressed transcripts, WorkBuddy project transcripts and read-only SQLite metadata, Kimi legacy wire records and native v2 message/child-agent records. Antigravity reads its local summary index; its observed schema does not supply verifiable token usage, so usage stays unknown and the no-usage visibility rule applies. Todo remains independent.

Checks: 45 backend/period/additional-adapter tests, 13 monitor data/layout tests, 7 desktop tests and 4 Sites tests passed (69 unique). The 13 added adapter tests also passed under Electron 45.3.3 / Node 24.22.3. Production packaging, resource integrity and the packaged real-source probe passed and are recorded in docs/v11-multi-agent-checks.json.

Deliverable: release/0.3.0/Orbit-0.3.0-win-x64.exe. Exit the running old version before opening the new executable. Previous releases and the stable Orbit profile are preserved.

See docs/client-adapters.md for collection formats, observed evidence and limits. The previous report is archived in docs/v10-windows-path-qa.md.
