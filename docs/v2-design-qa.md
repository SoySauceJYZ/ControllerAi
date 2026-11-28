# Todo With Agent · V2 Design QA

final result: passed

## Accepted direction

The user confirmed one sidebar entry, Todo in the upper center, independently recorded ideas below, and existing Agent session monitoring at right. The monitoring surface is read-only; dispatch and execution controls are removed. ChatGPT visual style is retained, with layout adjustments explicitly authorized.

## Visual evidence

- Style reference: `docs/chatgpt-reference.jpg`, captured from https://chatgpt.com/.
- Current implementation: http://127.0.0.1:4173/.
- Main matching-size capture: `docs/v2-light.jpg`.
- Full combined comparison: `docs/v2-comparison-full.jpg`.
- Focused combined comparison: `docs/v2-comparison-focused.jpg`.
- Desktop: `docs/v2-desktop.jpg` (1440 × 900).
- Narrow monitor drawer: `docs/v2-narrow-monitor.jpg` (900 × 720).
- Read-only session details: `docs/v2-session.jpg`.
- Dark appearance: `docs/v2-dark.jpg`.
- Previous revision retained in `docs/v1-desktop.jpg` and `docs/v1-design-qa.md`.

The source and main implementation captures are both 1280 × 720 pixels for a 1280 × 720 CSS viewport. Browser screenshot export supplies CSS-pixel-normalized output; the full comparison does not rescale either image. Focused navigation crops remain at native scale, while composer crops are resized to a common width for shape comparison.

The reference is the signed-out ChatGPT home screen; the implementation is a Todo/ideas/monitor workspace with eight migrated Todos and three idea examples. Content and layout differ intentionally. This is style adaptation, not a claim of pixel-identical chat-screen reproduction.

## Required visual surfaces

- **Typography:** neutral local system sans-serif; dark primary labels, restrained weights, compact metadata. Todo, ideas, and monitoring have separate readable headings. Forms have explicit accessible labels. Task titles truncate in rows and remain editable in the dialog.
- **Spacing and layout:** narrow pale navigation, white content, thin dividers, quiet rounded controls and a ChatGPT-inspired rounded ideas composer. Todo and monitoring lists scroll independently. The ideas region can be resized or collapsed. Save inputs, footer and drawer close control stay inside tested viewports.
- **Colors and tokens:** #f8f8f8 sidebar, white primary background, black primary actions, gray subordinate text. Green, amber and muted red indicate monitor states. Separate dark-theme tokens retain hierarchy.
- **Icons/assets:** locally bundled Phosphor icons; the existing Orbit Planet symbol is preserved. Generic Agent identifiers are UI icons rather than claimed official logos. No raster imagery or generated assets are required.
- **Copy/content:** the only navigation item is Todo With Agent. The ideas area says “仅记录” and “与 Todo 分开保存.” Monitoring says “只读” and “演示快照 · 未接入真实客户端.” Waiting/error details direct execution decisions to the original client.

## Findings and corrections

### Resolved P2 — Ambiguous Todo select labels

During browser interaction checks, implicit labels included the select option text. Added explicit accessible names for Todo status, project, and priority. Creating and editing Todos now passes direct label-based browser interaction.

### Resolved P2 — Keyboard containment for the narrow monitor drawer

The drawer now exposes dialog semantics, moves focus inside, constrains Tab navigation, marks the underlying workspace inert, and restores focus when closed. Escape closes the drawer. Resizing to desktop width clears drawer mode.

Post-fix evidence: `docs/v2-narrow-monitor.jpg` and passing keyboard checks in `docs/v2-interaction-checks.json`.

### Height-control check correction

The user's browser window grew during verification, so the initial height changed from the short-window default (230) to the large-window default (264). The keyboard resize test was corrected to compare the measured before/after delta rather than assume a fixed starting height. Re-test confirmed a 20px increase and restoration. This was a test-expectation issue, not a layout fix.

## Functional verification

`docs/v2-interaction-checks.json` contains 19 passing browser checks covering:

- Create, edit, quickly add, search, complete and delete a personal Todo.
- Independently save, edit and delete ideas; saving an idea does not create a Todo.
- Refresh and retain both types of record.
- Complete a Todo without changing the monitor cards or session states.
- Open read-only logs with no input fields or execution controls.
- Show the original-client confirmation notice.
- Filter sessions needing attention.
- Collapse/reopen ideas and adjust their height by keyboard.
- Preserve the original records after removing only test-created content.
- Open/close the narrow monitor drawer; keep keyboard focus inside it; close with Escape.
- Desktop layout: exactly one feature navigation item, visible ideas and monitoring, and no horizontal overflow.

Additional validation:

- Legacy-data checks preserve title/description and convert task state without carrying dispatch fields into the new Todo model.
- Intentionally empty Todo and ideas storage remains empty instead of restoring examples automatically.
- Final production build passed (`npm run build`).
- Final captured browser warnings/errors: none.

## Final assessment

No unresolved P0/P1/P2 findings within this frontend demo scope. Broader accessibility and operating-system integration testing remain outside this visual/interaction pass. Real session collection and desktop packaging are not implemented or presented as working.

## Implementation checklist

- [x] Keep exactly one feature navigation entry.
- [x] Separate Todo and ideas in both UI and storage.
- [x] Replace task execution detail with grouped read-only Agent monitoring.
- [x] Remove assignment, dispatch, execution and chat controls.
- [x] Compare the selected style reference and implementation together.
- [x] Verify primary flows, persistence and size adaptation in the browser.
- [x] Preserve previous Todo data and remove only test-created records.
- [x] Pass the production build and retain the live local preview.
