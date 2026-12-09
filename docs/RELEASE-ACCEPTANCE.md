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

## Baseline audit supplement (2026-12-09)
Read-only documentation audit pinned to VAM 1.x main commit `95992a00f53f5a6abb7ea18cf5622f3a71e212d0` (includes unreleased behavior; distinguish released 0.37.2 and main in subsequent source audit). Sources: README.md, INSTALL.md, CHANGELOG.md. These are additional acceptance rows, all unverified; retain the original 20. This is not yet an exhaustive source audit.

| ID | Workflow | Required evidence |
|---|---|---|
| MAP-06 | Multi-select, merge, bulk color/size, focus branch, outline reorder, global map search | UI and persistence tests |
| MAP-07 | Keyboard shortcuts, command palette, hover previews, progressive note loading | desktop interaction and large-map tests |
| CHAT-01 | Map chat plan confirmation, prompt completion, suggested next steps, source attribution | action thresholds and fixture/UI tests |
| CHAT-02 | Reply-scoped undo, intervening edits, saved chat notes, interrupted plan resume | concurrency and persistence tests |
| CHAT-03 | Topic chat scoped edits, queued instructions, stop, tabs, per-task model | scope and cancellation tests |
| CHAT-04 | Cross-map read-only context, selected/open/dropped notes, ranking and note edits | context and privacy boundaries |
| AI-06 | Provider consent, independent model/reasoning settings, per-run provider pinning | settings and CLI integration |
| AI-07 | Knowledge versus issue tree ordering, tree selection, shared figures and dependencies | scheduling and consistency fixtures |
| AI-08 | Stale dependent cards, Proofread all diff review and atomic undo, table/chart consistency | persistence and regression fixtures |
| AI-09 | Research quality controls, image/video/chart search, call estimates and limits, source proofreading failure | bounded orchestration and recovery |
| AI-10 | Synthesis, merge, note styles and living-card update | content preservation and UI tests |
| NOTE-01 | AI annotations on selections, batch apply and editor undo | note safety and desktop tests |
| NOTE-02 | Image translation replace/add, preserve original, opt-out | provider and attachment tests |
| BOOK-04 | Book settings chat, per-turn undo, restart/resume, rerun chapter, picture replacement | recovery and UI tests |
| BOOK-05 | Book validation blockers/hints, chapter covers, nested contents and reading position | export and navigation tests |
| IMG-02 | Anchor drag/edit/delete, linked topic visibility and preview before apply | geometry and persistence tests |
| SHARE-03 | Share options, translations, embedded notes/attachments/math/media, privacy scan and user-selected destination | offline and leak-prevention tests |
| DATA-03 | Workspace discovery/repair, checked backups and restore, rename/move during writes | real vault recovery tests |
| DATA-04 | Legacy AIM and hidden hypothesis maps open; retired features preserve existing notes | historical fixtures |
| UX-02 | Persistent interface language independent of content, debug log, opt-in exchange logs and clear | settings/privacy tests |
| REL-02 | Stop CLI subprocesses on quit, no telemetry or stored API keys | lifecycle and privacy verification |

Next priority: audit actual source command registrations, settings, view actions and persistence schemas against this inventory; map each row to exact source and candidate evidence. Then deliver usable vertical slices, starting with safe map lifecycle and provider/UI wiring. Do not treat these 41 rows as a final denominator until source audit is complete.


## Source-level audit supplement (command registrations and product contract)

Read-only audit of VAM 1.x pinned main `95992a00f53f5a6abb7ea18cf5622f3a71e212d0`. Evidence: `main.ts` command registrations (lines 837–915, 1576–1585, 1727–1845), `ui/settings-tab.ts` (lines 579–617, 856–1205), `PRODUCT.md`, and tree paths `ai/runtime/claude-code-cli.ts`, `ai/runtime/codex-app-server.ts`. This is a source-level sample, not a completed baseline audit. Verify release-vs-main behavior and the dynamic CARD_COMMANDS inventory before freezing the denominator.

| ID | Workflow | Required evidence |
|---|---|---|
| MAP-08 | Import an outline and outline exchange; preserve hierarchy and note contents | authentic format fixtures, preview/apply, cancel and error recovery |
| MAP-09 | Add free text nodes and summary brackets; open topic outline | persistence, selection constraints, layout and desktop interaction |
| DATA-05 | Rebuild references and normalize generated note filenames | reference integrity, conflict handling and no user-note loss |
| NOTE-03 | Manage reusable note style files and structure/voice/reference settings | settings migration, editing, preservation and actual AI application |
| UX-03 | Theme-aware native Obsidian UI, keyboard/screen-reader controls and Traditional Chinese IME input | light/dark, focus/ARIA and IME desktop tests |
| AI-11 | Provider-specific readiness, discovery, repair and localized command refresh | Claude CLI and Codex App Server contract tests, live readiness and failure evidence |

Existing rows remain mandatory. AI-01/AI-06 must distinguish Claude CLI from the upstream Codex App Server behavior; AI-09 must cover research timeout, short-research policy, automatic-call limit, image/video/diagram options; BOOK-04 must cover per-stage model settings and picture refind/deduplication. CHAT-01/02 must satisfy the product contract: map remains visible during chat, large changes require confirmation, result lines identify what changed, restricted Markdown rendering treats model output as untrusted. Do not duplicate these requirements as separate counted rows.

## Next planning checkpoint
Use the acceptance IDs to plan complete vertical slices rather than isolated modules. First close existing partially implemented flows where shared dependencies are ready. For every wave, state the exact remaining acceptance gap and what a user can newly do after integration. Finish or explicitly justify any deferred wiring before starting another disconnected component. Keep PARITY.md current rather than appending contradictory historical status. Keep implementation progress, automated verification, and desktop/real-provider acceptance separate. Do not spend additional reservations solely to increase unit-test count or reorganize management files. Preserve the existing event-driven workflow and authorized budget.
