# Todo With Agent · V6 Custom Dropdown QA

final result: passed

## Scope and visual source

The user supplied a screenshot of the native project selector and requested improved styling for every dropdown, without native components. All five controls now share one custom Select: Todo status, project and priority fields; Todo priority filter; Agent native-project filter.

- Visual source: the user-attached native dropdown screenshot and the existing ChatGPT-style app.
- Local preview: http://127.0.0.1:4173/.
- Before: `docs/v6-before.jpg` (native form fields, closed).
- After: `docs/v6-after-closed.jpg` and `docs/v6-dropdown-light.jpg` (custom project menu open).
- Combined before/after: `docs/v6-comparison.jpg`.
- Additional evidence: `docs/v6-dropdown-dark.jpg`, `docs/v6-monitor-dropdown.jpg`, `docs/v6-popup-up.jpg`.
- Previous report: `docs/v5-design-qa.md`.

The comparison uses unscaled 1440 × 900 browser captures of the same empty new-Todo form. The after image intentionally opens the menu to show the replacement surface. The user's attached image supplies the original native open-menu reference.

## Visual review

- Rounded menu surface, subtle border and shadow, muted icons, soft hover/selection backgrounds and a selected-value checkmark replace the system popup.
- Field controls retain the three-column form layout. Toolbar and monitor filters use a compact variant of the same component.
- Client-project options retain client names and native directories. Todo and monitoring still own separate values and data.
- Light and dark themes were visually inspected. Both use the app's existing tokens and bundled icon system.
- Menus render above panel/dialog clipping and reposition upward when there is insufficient space below. A 900 × 600 check confirmed that the open menu remains fully within the viewport after resizing.
- No extra explanatory text or navigation items were added.

No actionable P0/P1/P2 visual findings remain for this change.

## Verification

- `npm run build`: passed. No new package dependency or changes to the hosting runtime.
- No native `select` or `option` elements remain in the application UI. Five custom comboboxes appear when the Todo form is open.
- 16 interaction/visual checks passed, recorded in `docs/v6-dropdown-checks.json`.
- Verified pointer selection, current-value marker, single open menu, outside dismissal, arrows, Enter, Space, Home/End, typeahead, Tab order and Escape priority inside both dialogs and the monitor drawer.
- A temporary Todo confirmed the chosen status/project/priority were saved correctly. Only that test-created record was deleted; original eight Todos, three ideas and four demonstration conversations match the pre-test DOM baseline.
- Verified Todo priority filtering and independent native-project filtering.
- Captured browser warnings/errors: none.
- Tested 1440 × 900 desktop and 900 × 600 narrow-window behavior; temporary viewport override is reset before delivery.

Monitoring remains a read-only frontend snapshot. This dropdown change does not add real client integration or Agent task dispatch.
