# Orbit 0.2.0 · Real local Agent monitoring

Automated result: passed. Interactive acceptance remains with the user, as requested.

## Scope

Codex and Claude Code now supply actual local projects/work directories, native conversation titles, lifecycle/activity records and token usage. Monitoring stays independent of Todo and remains read-only. Existing workspace layout, themes, custom dropdowns and monitor resizing remain; source labels and empty/unknown/partial states reflect real data rather than demo snapshots.

## Implementation boundaries

- Main-process IPC validates the owning renderer and local app page. The sandboxed preload exposes only snapshot, subscription, refresh and cached conversation lookup.
- A packaged background worker reads allowlisted client transcript locations and optional read-only native indexes. It does not read credentials, modify client settings/logs, install hooks, run agents or dispatch tasks.
- JSONL state is incremental and survives appended partial UTF-8 records. Replaced/truncated files reset their parser. Damaged and oversized records are flagged rather than silently billed as zero.
- Codex cumulative counters are not repeatedly summed. Claude fragments and subagent records are deduplicated by message identity; cache subtotals are not added twice.
- Explicit lifecycle state, recent activity and unknown/stale state are separate. Record timestamps, not filesystem modification timestamps, determine freshness.
- Index-only conversations retain their native metadata but have unknown execution/usage. Mixed known/unknown usage is presented as a lower bound.
- Synthetic sample sessions now exist only in test fixtures. The web preview cannot access desktop logs and does not substitute sample conversations.

## Completed checks

- Production frontend build and Windows x64 portable packaging passed.
- 16 real-monitor parser/reader/collector/worker tests passed.
- 12 monitor identity, usage and responsive-layout tests passed.
- 7 desktop resource/window policy tests passed.
- 4 existing Sites runtime tests passed.
- A read-only probe against both actual local clients succeeded. It processed approximately 1GB of local records in the background; unchanged follow-up reads consumed no transcript bytes in the Node diagnostic.
- The packaged worker modules also passed a read-only probe under Electron 45.3.3 / Node 24.22.3. Initial scan took approximately six seconds; the incremental scan took approximately 0.15 seconds. Counts/timings were inspected without persisting conversation text into repository fixtures.
- Packaged preload, worker resources and renderer assets are checked against the final source during artifact verification.

No manual UI actions or new acceptance screenshots were taken for this change. Prior visual evidence remains in `docs/`; the previous UI report is archived as `docs/v7-design-qa.md`.

## Delivery and limits

`release/0.2.0/Orbit-0.2.0-win-x64.exe` is the new portable build. Exit the running old version before opening it because Orbit uses a shared stable profile and single-instance lock. The old executable is preserved.

Some native conversation history has only a local index and no synchronized transcript. Those conversations cannot provide execution state or token details. Claude Code transcripts do not always distinguish model activity, tool execution and permission waits; unsupported distinctions stay unknown/recent-activity. This is monitoring data, not a billing reconciliation system.

See `docs/real-monitor.md` for source formats, counting rules and supported boundaries.
