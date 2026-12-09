# VAM 2.0 release gate — backward plan
Baseline: VAM 1.x 0.37.2, README and actual implementation. Expand this preliminary inventory by auditing original behavior read-only; no claim of exhaustive parity until audited.

## Final deliverable
A buildable Obsidian desktop plugin, installable from its packaged manifest, main.js and styles.css, with a documented migration/rollback path, user-visible workflows, and independently checked acceptance evidence. Never release or merge automatically.

## Acceptance inventory
Each row is a user workflow, not a file or scaffold. Evidence must name implementation, regression test, run and manual status. Unknown or partial counts as unverified.
| ID | Workflow | Required evidence |
|---|---|---|
| MAP-01 | Create/open/reopen a map in a real vault | persisted round trip and desktop smoke test |
| MAP-02 | Render cards and relations; pan/zoom and drag | layout and interactive verification |
| MAP-03 | Create/link/open/rename/remove notes without deleting notes | regression and vault safety |
| MAP-04 | Reparent, expand/collapse, undo/redo | state and conflict regression |
| MAP-05 | Edit map through chat and manual commands | validated edits and user-visible workflow |
| AI-01 | CLI provider settings, health checks, Codex/Claude execution | fake-provider tests and manual CLI test |
| AI-02 | Expand question to topic tree and confirm | deterministic provider fixture and UI |
| AI-03 | Research a branch using map context, sources and quality settings | fixture, citation and cancellation checks |
| AI-04 | Build issue tree, review/create, Research All existing or web mode | orchestration, cancellation and recovery |
| AI-05 | Proofread standard/deep research against sources | fixture and non-destructive failure handling |
| BOOK-01 | Generate and confirm book outline | fixture and UI |
| BOOK-02 | Author chapters, illustrations/diagrams and proofread | ordered workflow and recovery |
| BOOK-03 | Stop or abandon book without losing map | preservation regression |
| IMG-01 | Start from picture, create anchors and linked topics | coordinate, link and persistence tests |
| SHARE-01 | Export map as offline HTML | escaping, links and offline open |
| SHARE-02 | Export single-file page-turn ebook | offline open and navigation |
| DATA-01 | Legacy Map.md compatibility and preserve unknown data | fixtures and byte-preservation |
| DATA-02 | External read-only references, safe migration/rollback | path and failure tests |
| UX-01 | English, Traditional and Simplified Chinese; AI language | translation completeness and smoke test |
| REL-01 | Plugin packaging, install, load/unload, error recovery | build and desktop validation |

## Hard gates
- No known critical data-loss, credential exposure, unsafe HTML or concurrency defect.
- Passing typecheck, full tests and build on the exact candidate SHA.
- Each verified workflow has explicit test evidence; manual desktop checks cannot be substituted with unit tests.
- 100% of audited baseline workflows verified, with denominator fixed after a complete baseline audit; any newly discovered baseline workflow must be added, and none may be removed merely to reach the target. Product owner approval is required for genuine scope changes. Core map, safe writes, rollback and installation are mandatory regardless of score.
- Release candidate and known gaps reviewed by product owner; no automatic main merge or public release.

## Work backward
1. Final audit and package: exact SHA, checks, install instructions, unresolved issues and manual acceptance.
2. Integration: one cumulative candidate branch; review APIs, wire features into actual UI and record evidence.
3. Parallel execution: canvas, research, writing, compatibility; distinct file scopes and regression tests.
4. Planner: read current candidate and this gate, produce one shared technical spec with measurable slices and interfaces before each wave.
5. Product manager: update priority only when evidence warrants, monitor run/PR state and blockers; no human approvals for ordinary implementation choices.
6. Budget: no unlimited paid reruns. Continue only inside explicitly authorized spending envelope; stop for missing permissions, unsafe behavior, exhausted budget, or validated completion.

## 100% completion rule
Every audited VAM 1.x workflow and supported user-visible behavior must have passing acceptance evidence on the same candidate SHA. No missing or partial workflow, unverified integration, or unresolved known blocking regression qualifies as complete. Implementation and architecture may differ from VAM 1.x; observable functional compatibility is required. Do not reduce the denominator to satisfy the gate. Manual Obsidian and real provider checks remain mandatory where applicable. Continue only within authorized cumulative budget.
