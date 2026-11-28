# Orbit 0.4.0 · Todo deadlines and custom tags

Interactive acceptance remains with the user. No manual browser/desktop acceptance automation or new screenshots were taken.

Ideas start collapsed on every launch, keeping existing notes and drafts. Personal Todo tasks and projects each have optional independent date-only deadlines and reusable custom tags. Project rows include an edit action; default-project metadata is editable while its reserved identity/name remain fixed. Create/edit forms support the same custom calendar and tag chips. Lists display compact date/tag badges, with today/overdue indicators and no overdue warning for completed tasks. Search also matches task/project tags.

Date values use validated YYYY-MM-DD calendar dates and UTC+8 day boundaries. Custom calendar navigation handles leap years, month ends, year changes, keyboard arrows, PageUp/PageDown, Home/End, Enter, Escape and clearing. The popup is portalled and viewport-aware. Tags trim whitespace, accept Chinese/English separators and deduplicate names without changing saved project/task relationships.

Existing storage keys and Orbit profile are retained. Missing old metadata normalizes to no deadline/no tags. Deleting a project keeps each task's own metadata when moving it to the default project. Editing a project does not overwrite task dates/tags; monitoring and ideas remain separate.

76 automated checks passed: 7 Todo metadata, 13 monitor data/layout, 45 backend/period/adapter, 7 desktop policy and 4 Sites runtime. Production compilation, Windows packaging and packaged-source integrity passed and are recorded in docs/v12-todo-metadata-checks.json.

Deliverable: release/0.4.0/Orbit-0.4.0-win-x64.exe. Exit the old running Orbit before opening the new executable. Previous releases are preserved. The previous QA report is archived as docs/v11-multi-agent-qa.md.
