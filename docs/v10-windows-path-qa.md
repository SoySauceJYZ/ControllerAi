# Orbit 0.2.2 · Windows path presentation

Interactive acceptance remains with the user. No UI automation was performed.

Work directories, client project paths, source logs and source-root tooltips now use familiar Windows drive/backslash notation. Extended drive and UNC prefixes are hidden only when there is an equivalent conventional address. UNC shares, non-Windows paths and device/volume namespaces retain their address semantics. Collection continues using the original native paths. Equivalent namespace, separator and case variants share one client project identity.

Automated checks: 13 monitor data/layout tests, 32 backend/period tests, 7 desktop policy tests and 4 Sites tests passed (56 total). Windows portable production packaging and source/resource integrity checks passed and are recorded in docs/v10-windows-path-checks.json.

Deliverable: release/0.2.2/Orbit-0.2.2-win-x64.exe. Exit the old Orbit before opening the new executable. The previous release and stable application profile are preserved.

The previous report is archived at docs/v9-today-monitor-qa.md.
