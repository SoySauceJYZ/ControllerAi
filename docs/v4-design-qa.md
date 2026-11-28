# Todo With Agent · V4 Copy Cleanup QA

final result: passed

## Scope and visual source

The user supplied an annotated screenshot and asked to remove explanatory text while retaining the existing visual style. The three marked targets were the sidebar introduction, Todo subtitle, and monitor headline/description. Related decorative ideas/footer copy was also simplified.

- Source visual truth: user-attached annotated screenshot, plus matching pre-change capture `docs/v4-before.jpg`.
- Final implementation: http://127.0.0.1:4173/.
- Final screenshot: `docs/v4-concise.jpg`.
- Same-input before/after comparison: `docs/v4-comparison.jpg`.
- Previous project-hierarchy QA: `docs/v3-design-qa.md`.

Both browser captures are 1440 × 900 pixels at a matching 1440 × 900 CSS viewport, using the same light theme and project/list state. Browser export is CSS-pixel normalized; neither comparison image was rescaled. No additional focused crop was needed for this small copy-removal change: original-size screenshots and DOM text checks verified the marked regions, and no typography or asset replacement occurred.

## Review

- **Typography:** titles, task labels, counts, status text and existing font styles remain. Decorative copy and redundant explanatory labels were removed.
- **Spacing/layout:** Todo project controls move up after removing the subtitle. The monitor summary now contains its counters directly, without an empty headline area. Sidebar and ideas headers are cleaner, with existing navigation and controls retained.
- **Colors/tokens:** existing ChatGPT-inspired theme and semantic state colors are preserved.
- **Images/icons:** existing bundled icons remain; the unused ideas lock badge/import was removed. No new image assets.
- **Copy/content:** all three annotated copy blocks are absent. Ideas subtitle and footer slogan are absent; the save status is shortened to “已保存.” Project-following help is available on hover. Errors, form labels, shortcuts, demo/read-only indicators and actual user records remain.

## Verification

- Browser text checks confirm all targeted decorative copy is absent.
- Records remain unchanged: eight Todos, three ideas, four monitored demo sessions.
- No horizontal viewport overflow.
- Captured browser warnings/errors: none.
- `npm run build`: passed.
- No data mutations or new interaction tests were introduced for this reversible copy/layout cleanup. Previous functional checks remain documented in the archived V3 report.

No actionable P0/P1/P2 visual findings remain for this change. The local preview stays available for review.
