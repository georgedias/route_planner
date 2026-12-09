# Contributing to ERP

Use [GitHub Issues](https://github.com/georgedias/route_planner/issues) for bugs, enhancements, documentation and operational incidents. Check for duplicates and consult [production status](https://stats.uptimerobot.com/Jokvybmb5b) first. Security reports belong in the private process described in [SECURITY.md](SECURITY.md).

## Issue lifecycle

Submit a form, triage impact and component, assign an ERP identifier after checking existing records, accept or defer, investigate, implement on a separate branch, verify targeted changes, and close with resolution and release or commit reference. Preserve GitHub issue numbers separately. Do not publish sensitive information. Review open issues weekly and as reports arrive.

Identifiers: ERP-DEF (defect), ERP-ENH (enhancement), ERP-PERF (performance), ERP-SEC (security), ERP-DEP (deployment), ERP-UI (interface), ERP-DOC (documentation), ERP-OPS (operations), ERP-QA (quality); append a unique three-digit sequence.

| Severity | Impact | Internal response target |
|---|---|---|
| P1 | Outage, data loss or security compromise | Immediate upon discovery |
| P2 | Major functionality unavailable | Within 24 hours |
| P3 | Partial degradation | Within 7 days |
| P4 | Minor or cosmetic | Next planned maintenance cycle |

Targets are not contractual SLAs. Use private security reporting for sensitive incidents.

## Changes

Use a feature or maintenance branch from main. Keep changes scoped; do not commit secrets. For application changes use the repository's targeted tests and `npm run verify` before release acceptance. Documentation-only changes require review of links and rendered content, not application builds. Production deployment remains separately controlled through deployment/render. Do not modify the v1.0.0 tag.

## Existing Phase V backlog

| ID | Description | Planning status |
|---|---|---|
| ERP-PERF-001 | Frontend bundle optimization | Open |
| ERP-ENH-001 | Configurable OSM/MapTiler provider | Open |
| ERP-ENH-002 | Server-side route persistence | Open |
| ERP-ENH-003 | Cross-device synchronization | Future |
| ERP-ENH-004 | Duplicate route prevention | Open |
| ERP-ENH-005 | Rate-limit refinement and proxy identification | Open |
| ERP-ENH-006 | Automated availability notifications | Closed |

These are planning records, not GitHub issue numbers. Do not create duplicates or reopen accepted work.
