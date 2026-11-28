# Todo With Agent · V3 Project Hierarchy QA

final result: passed

## Scope

Add one project layer to Todo and Agent monitoring. Missing assignments fall back to the reserved default project. Preserve the single-entry sidebar, independent ideas notebook, ChatGPT visual style, and read-only monitoring boundary.

## Visual evidence

- Style reference: `docs/chatgpt-reference.jpg`, captured from https://chatgpt.com/.
- Implementation: http://127.0.0.1:4173/.
- Matching-size implementation capture: `docs/v3-light.jpg` (1280 × 720).
- Combined full comparison: `docs/v3-comparison-full.jpg`.
- Combined focused navigation/composer comparison: `docs/v3-comparison-focused.jpg`.
- Desktop capture: `docs/v3-desktop.jpg` (1440 × 900).
- Compact desktop: `docs/v3-compact.jpg` (1024 × 768).
- Project management: `docs/v3-projects-dialog.jpg`.
- Session project metadata: `docs/v3-session.jpg`.
- Dark appearance: `docs/v3-dark.jpg`.
- Prior QA reports remain in `docs/v1-design-qa.md` and `docs/v2-design-qa.md`.

The source and primary implementation captures share 1280 × 720 CSS/pixel dimensions. Browser screenshot export is already normalized to CSS pixels. The full comparison is not resampled. Focused navigation crops retain native scale; composer crops are reduced to a common width for treatment comparison.

The source is ChatGPT's signed-out home screen; the prototype is the user's approved task workspace. Project groups, monitoring, and ideas are intentional content/layout adaptations, not a pixel-identical chat-screen clone. The tested prototype state has all projects selected, eight existing Todos, three ideas, four monitored demo sessions, and no test-created records left over.

## Required visual surfaces

- **Typography:** existing neutral local system sans-serif and restrained weights remain. Project tabs use compact metadata styling; project headings are stronger than their indented Todo/Agent children. Long names truncate in tabs and remain available in the management dialog.
- **Spacing/layout:** project controls stay inside the Todo workspace. Folder headings, thin tree rules and indentation communicate Project → Todo and Project → Agent → Session. The ideas area retains its independent lower region and resize/collapse controls. Narrow desktop project tabs scroll horizontally without expanding the document.
- **Colors/tokens:** existing white/pale-gray ChatGPT-inspired palette, black primary actions, subtle borders, and semantic green/amber/red states remain. Dark-theme project surfaces use the same existing tokens.
- **Icons/assets:** bundled Phosphor Folder and caret icons communicate hierarchy; existing Orbit and Agent UI icons are retained. No new raster assets, generated artwork, or remote font/image dependencies.
- **Copy/content:** “默认项目,” “跟随 Todo 项目,” current project counts, safe project removal text, and a read-only project field make ownership visible. Monitored execution status remains independent of Todo changes.

## Functional checks

`docs/v3-interaction-checks.json` contains 19 passing browser checks covering:

1. Selecting a project scopes Todo and monitoring together while ideas remain unchanged.
2. New Todo forms inherit the current project's assignment.
3. New Todos from the all-project view default to the reserved default project.
4. Default-project Todo/empty-monitor states display correctly.
5. Project selection and default assignment survive reload.
6. Creating a project works.
7. Duplicate project names are rejected.
8. Quick entry inherits the selected custom project.
9. Custom projects and their Todos survive reload.
10. Deleting a project retains its Todos.
11. Those Todos move into the default project.
12. Todo project groups fold independently.
13. Monitoring project groups contain the correct Agent/session children and fold independently.
14. Session details show project ownership with no input or execution controls.
15. Removing test-created data preserves the original eight Todos, three ideas, four sessions and one sidebar entry.
16. The default project offers no delete action.
17. Compact desktop layout retains three columns without overflow.
18. The narrow monitor drawer follows the current project.
19. Monitoring contains no dispatch or execution controls.

Additional Node assertions passed for missing/unknown Todo fallback, custom project preservation, known Windows/POSIX session directory grouping, unknown/missing session project fallback, reserved-default de-duplication, and registry reload.

Final `npm run build`: passed. Captured browser warnings/errors: none.

## Findings

No actionable P0/P1/P2 visual or interaction findings remained in the final comparison. The additional hierarchy intentionally reduces the number of rows visible at short window heights; the Todo and monitor lists scroll independently and the ideas region can be resized or collapsed. The sidebar still has one navigation entry.

Real Agent log collection and project-directory configuration remain outside this frontend demo. The displayed sessions and ownership mapping are simulated; no local Agent is launched or changed.

## Implementation checklist

- [x] Add a permanent default project and preserve existing project assignments.
- [x] Persist custom project registry and selected project.
- [x] Render collapsible Todo project groups.
- [x] Group monitoring by project, Agent and session.
- [x] Scope Todo and monitoring from the same project selector.
- [x] Keep ideas independent and monitoring read-only.
- [x] Verify safe project removal without losing Todos.
- [x] Compare matched-size source and implementation, including focused regions.
- [x] Pass browser checks, data assertions and production build.
- [x] Preserve the running local preview for handoff.
