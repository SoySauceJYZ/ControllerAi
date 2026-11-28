# Orbit 0.2.1 · Compact today monitoring

Automated checks passed. Interactive acceptance remains with the user.

## Changes

- Client and native-project groups start collapsed, including projects discovered during background refreshes.
- The default time range is Today. A shared custom Today / All time dropdown controls the project options, conversations, client/project subtotals, detail usage/events and source counts.
- Activity and attention counts, Tokens and input/output now share one compact summary instead of stacked summary blocks. Existing themes, resizing and Todo independence remain.
- UTC+8 event dates define today. Codex uses cumulative increments; older/missing/forked baselines remain unknown or partial. Legacy and response counter formats share a nondecreasing baseline, so delayed snapshots cannot repeatedly charge the same increment. Claude usage remains deduplicated by message across parent and child logs.
- Lifetime tokens are never substituted for missing daily tokens. Indexed conversations can enter today's list using native metadata dates while their usage remains unknown.
- The collector recomputes the date on every scan, including after midnight with no file writes.

## Checks

- 32 backend and daily-period tests passed, including mixed-format delayed snapshots, legacy-client continuation, counter regressions, missing baselines, UTC+8 midnight, cross-day conversations, cache/subagent deduplication and unknown daily usage.
- 12 monitor identity/usage/resizing tests passed.
- 7 desktop policy tests and 4 Sites runtime tests passed.
- Production frontend compilation passed.
- Windows portable packaging, packaged-resource hash comparison and a read-only packaged backend probe passed and are recorded in `docs/v9-monitor-today-checks.json`.

No browser or desktop UI acceptance automation was performed. The previous 0.2.0 report is preserved in `docs/v8-real-monitor-qa.md`. The old release is preserved.

## Delivery

`release/0.2.1/Orbit-0.2.1-win-x64.exe`. Exit the old Orbit before opening the new executable. The stable application profile continues to hold the user's existing Todo, ideas and preferences.

Missing, damaged or unavailable local records still prevent complete usage accounting; `—` and `≥` preserve those limits. Details retain the latest 24 brief source events, filtered to today in the Today view.
