# Todo With Agent · V5 Independent Monitoring QA

final result: passed

## Scope and visual source

The user requested independent monitoring of projects and conversations from Codex, Claude Code and similar clients. Todo projects must not determine monitoring structure or filtering. This remains a frontend design/demo; native client readers are not implemented.

- Source: user-attached monitor screenshot and the existing ChatGPT-style app.
- Before capture: `docs/v4-concise.jpg`.
- Final local preview: http://127.0.0.1:4173/.
- Final desktop capture: `docs/v5-independent.jpg`.
- Combined comparison: `docs/v5-comparison.jpg`.
- Read-only detail: `docs/v5-monitor-dialog.jpg`.
- Narrow drawer: `docs/v5-monitor-drawer.jpg`.
- Previous report: `docs/v4-design-qa.md`.

Before and after desktop images are both 1440 × 900 pixels, placed side by side without rescaling. The current session's resizable ideas panel is 264px tall; the older capture uses its prior panel setting. Current personal records were checked against a DOM baseline and preserved. The hierarchy change is intentional: client → native project/work directory → conversation. Paths distinguish same-named projects without adding decorative explanatory copy.

## Visual review

- Typography and colors retain the existing restrained ChatGPT-style theme, semantic state colors and bundled icon system.
- Client headers form the primary hierarchy. Indented project headers show native names, directories and conversation counts. Conversation cards retain execution state, recent activity, elapsed time, token count and log access.
- The monitor owns a compact project dropdown. It no longer displays the selected Todo project or any Todo-following instruction.
- Todo rows show personal Todo status; Agent association badges are removed. Todo project management displays only Todo counts.
- Detail views identify the native client project and directory. Logs remain read-only, with original-client guidance for pending actions.
- The sidebar retains exactly one navigation item. The Todo and ideas layout and concise copy remain in place. Demo provenance remains visible.
- The monitor list scrolls independently when the client/project hierarchy exceeds available height. No horizontal viewport overflow at 1440 × 900 or 900 × 780.

No actionable P0/P1/P2 visual findings remain for this change.

## Verification

- `npm run build`: passed; existing Sites runtime packaging remains intact.
- `npm run test:monitor`: 5 tests passed for native project identity, Windows paths, client project IDs, unknown project isolation and preservation of old Todo records while dropping obsolete conversation links.
- 16 browser checks passed; details in `docs/v5-interaction-checks.json`.
- Verified both directions of independent filtering, Todo project create/delete, Todo create/complete, client and native-project collapse, same-named projects across clients, state tabs, read-only native conversation details and narrow drawer keyboard/Escape behavior.
- Removed only test-created project/Todo records through the UI. Original eight Todos and three ideas match the pre-test DOM baseline; four demonstration conversations remain.
- Captured browser warnings/errors: none.

## Current limitation

Projects, conversations, logs, timing and usage in monitoring are illustrative client snapshots. No real local client logs are read, no Agent commands are sent, and no task dispatch or permission approval is provided.
