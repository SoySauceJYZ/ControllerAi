# Orbit · Todo With Agent — Design QA

final result: passed

## Scope and source

- User direction: desktop todo and Agent execution demo; the user changed the requested visual style from Codex to ChatGPT.
- Visual truth: `docs/chatgpt-reference.jpg`, captured from `https://chatgpt.com/` in the in-app browser.
- Implementation: `http://127.0.0.1:4173/`.
- Final implementation capture: `docs/demo-light.jpg`.
- This is a ChatGPT-inspired task workspace, not a pixel-for-pixel reproduction of the ChatGPT chat screen. The three-column task layout, project navigation, execution panel, Orbit name, and task-specific copy are intentional adaptations to the requested feature.

## Comparison evidence

- Full view: `docs/comparison-full.jpg` places the actual source and final implementation in the same image.
- Focused view: `docs/comparison-focused.jpg` compares navigation typography, spacing, icons, and rounded composer treatments.
- Source and implementation: 1280 × 720 pixels, matching 1280 × 720 CSS-pixel viewport. Browser DPR is 1.25; browser screenshot export already normalizes to CSS-pixel dimensions. No additional resampling was applied to the full-view comparison.
- Focused navigation crops are retained at their native scale. Composer crops are reduced to a common comparison width and used to compare shape and treatment, not absolute font size.
- State: light appearance, initial eight demo tasks, first running Codex task selected, activity tab open, no modal or toast. The reference is ChatGPT's signed-out home screen; its content and application state deliberately differ because it supplies visual style rather than task content.
- Additional evidence: `docs/demo-desktop.jpg` (1440 × 900), `docs/demo-narrow.jpg` (900 × 720), `docs/demo-dark.jpg`, and `docs/demo-new-task.jpg`.

## Findings and iteration history

### Resolved P2 — Sidebar account controls below the viewport

- Initial evidence: `docs/implementation-initial.jpg`; sidebar content height was 778px at a 720px viewport, placing the profile at y=720.
- Fix: reduced short-window navigation heights, section margins, and top spacing while retaining the Agent team and profile.
- Final evidence: `docs/demo-light.jpg`; sidebar fits in 720px and profile bottom is 720px. No horizontal document overflow.

### Resolved P2 — Task metadata crowded execution activity

- Initial evidence: `docs/implementation-initial.jpg`; task summary occupied 370px and left too little room for activity above the pinned composer.
- Fix: arrange task properties into two columns; reduce summary margins at short window heights.
- Final evidence: `docs/demo-light.jpg`; summary is approximately 292px, with additional activity visible and both composers retained.

### Resolved P2 — Navigation label wrapping in a narrower window

- Evidence: initial 900px responsive check wrapped the feature title to two lines inside a fixed-height navigation row.
- Fix: keep navigation labels on one line with ellipsis and a flexible minimum width.
- Final evidence: `docs/demo-narrow.jpg`; no label overlap, drawer close control is visible, and document width does not overflow the viewport.

### Resolved P2 — Muted task information was too faint

- Initial tokens used #969696 for tertiary text, with smaller task titles and metadata.
- Fix: change light-theme secondary text to #666666 and tertiary text to #767676; increase task titles to 13px and metadata to 10px.
- Final evidence: `docs/demo-light.jpg` and the combined comparisons. Essential titles and controls remain dark, with readable subordinate labels.

## Required fidelity surfaces

- **Fonts and typography:** local system sans-serif stack, matching the reference's neutral sans-serif direction. 27px workspace heading, 13px task titles, and smaller metadata establish hierarchy. Compact task navigation intentionally differs in density from chat navigation. Titles truncate within rows and remain available in detail. No remote font dependency.
- **Spacing and layout rhythm:** pale sidebar, thin dividers, restrained radii, and generous main workspace padding follow the reference. A rounded pinned quick-capture input translates the ChatGPT composer into task creation. Task list and detail activity scroll independently; persistent controls remain visible.
- **Colors and tokens:** white content, #f8f8f8 sidebar, black primary actions, and gray inactive surfaces. Muted green and amber communicate execution and confirmation states. Dark appearance uses separate background, text, and semantic tokens.
- **Images and icons:** no raster product imagery is required. Phosphor library icons are bundled locally; the Orbit symbol is a library Planet icon. Agent symbols are generic identifying UI icons, not reproductions of official logos. No fabricated decorative image assets or remote image dependencies.
- **Copy and content:** Chinese product copy supports task creation, assignment, execution records, confirmation, and outputs. Demo mode and connection boundaries are explicit. Task examples and usage values are simulated; adding instructions stores a record without calling a real Agent.

## Browser and functional verification

Verified in the in-app browser:

- Create a task, choose Claude Code, and start simulated execution.
- Reassign to Codex and change priority.
- Pause and resume execution.
- Add an instruction to the activity log.
- Add and complete a checklist item.
- Move to review and confirm completion.
- Reload and verify task persistence.
- Search with no matches and clear filters.
- Filter by Agent and switch between list and board views.
- Allow the sample login-test confirmation without executing a local command.
- Expand a task output.
- Switch between light and dark appearance.
- Open Agent management and inspect the simulated-connection notice.
- Quickly create a manual task and delete it through the confirmation dialog.
- Open global search with Ctrl+K.
- Reset to the original eight tasks.
- Advance a simulated task from 68% to 88%, then review, then done.
- At 900 × 720, open and close the detail drawer with no document overflow.
- At 1440 × 900, verify three-column layout, sidebar fit, and composer placement.

Captured browser console warnings/errors: none at final verification.

`npm run build`: passed after the final implementation changes.

## Open questions and follow-up

- No unresolved P0/P1/P2 visual issues within this frontend demo scope.
- Native desktop packaging, real Agent connections, actual token/time accounting, and local database integration remain future implementation work. These are explicitly outside this first UI demo.
- A broader accessibility audit and additional operating-system testing have not been performed.

## Implementation checklist

- [x] Capture and inspect the selected style reference.
- [x] Build the primary task workflow with realistic demo data.
- [x] Compare source and implementation together, including focused regions.
- [x] Fix short-window navigation, execution spacing, text contrast, and responsive label wrapping.
- [x] Verify primary interactions in the browser.
- [x] Build the final client successfully.
- [x] Keep the local server running and preserve the interactive preview tab.
