# Todo With Agent · V7 Tokens and Resizable Monitor QA

final result: passed

## Scope and evidence

The user requested token consumption in Agent monitoring and a draggable monitor width. The existing independent client → native project → conversation structure and ChatGPT-style UI remain.

- Local preview: http://127.0.0.1:4173/.
- Final light preview, 1440 × 900 with a 500px monitor: `docs/v7-monitor-tokens.jpg`.
- Dark preview: `docs/v7-monitor-dark.jpg`.
- Native conversation detail: `docs/v7-tokens-detail.jpg`.
- Narrow drawer, 900 × 780 with a 320px monitor: `docs/v7-monitor-drawer.jpg`.
- Combined comparison: `docs/v7-comparison.jpg` (unscaled 1440 × 900 captures).
- Before image: `docs/v5-independent.jpg`, the most recent clean full-workspace capture before token summaries. V6's intervening custom dropdowns are preserved in the final app; its captures focus on open menus/dialogs.
- Previous report: `docs/v6-design-qa.md`.

## Visual and behavioral review

- A compact summary below the running/attention counters shows current-filter total Tokens plus input/output amounts. The demonstration totals are 42.3k overall, 33k input and 9.3k output.
- Client and native-project headers show subtotals even when collapsed. Conversation cards retain their token amount with stronger numeric emphasis; details show the exact total and input/output breakdown.
- Numeric source counts replace formatted string amounts. Unknown usage renders “—” rather than an invented zero; an explicitly empty result has zero matched usage.
- The left monitor boundary includes a subtle grip and hover/focus feedback. It can be dragged, resized with arrow keys or Home/End, and reset with a double-click.
- Preferred width is saved separately from personal records. Actual docked width is constrained to 300–640px while preserving at least 460px for the Todo workspace. Temporary viewport/sidebar constraints do not overwrite the preferred width.
- The narrow monitor drawer also resizes. Its separator participates in the drawer's keyboard focus order.
- Existing light/dark tokens, custom dropdowns, single sidebar entry and concise copy are preserved. No horizontal overflow or card overflow was found in the tested layouts.

No actionable P0/P1/P2 visual findings remain for this change.

## Verification

- `npm run build`: passed; existing hosting runtime packaging remains intact.
- `npm run test:monitor`: 11 tests passed, covering existing project/data isolation, numeric usage aggregation, unknown values, compact-format boundaries, width constraints and responsive preference behavior.
- 16 browser/visual checks passed, recorded in `docs/v7-monitor-checks.json`.
- Actual pointer drags changed width from 342px to 500px and from 320px to 500px. Pointer capture and resizing cursor state ended cleanly.
- Reload retained the chosen width. Keyboard min/max, reset, viewport narrowing/restoration, navigation collapse and narrow-drawer resizing were checked.
- Usage was checked for all records, running, attention, native-project and empty-result filters. Todo project changes left usage and monitored conversations unchanged.
- Original eight Todos and three ideas match the pre-test DOM baseline. Four demonstration conversations remain; no personal records were created, deleted or reset in this round.
- Captured browser warnings/errors: none.
- Responsive checks included 1440 × 900, 1280 × 720, 1024 × 780 and 900 × 780. Temporary browser viewport overrides are reset before delivery.

## Current limitation

Token totals and input/output counts are demonstration snapshots, not live client usage or billing data. Native client log collection remains a later phase; monitoring stays read-only with no Agent task dispatch.
