# Product parity ledger

Source baseline: VAM 1.x `main`, observed README/manifest/package version 0.37.2 on 2026-12-09. This is a **preliminary** inventory, not an exhaustive code audit.

| Capability | VAM 1.x | VAM 2.0 | Evidence |
|---|---|---|---|
| Obsidian desktop plugin entry point | yes | minimal shell | `src/main.ts`; build passes. **Manual Obsidian check: unverified** |
| Topic map / editable Markdown | yes | partial: guarded move/collapse/reparent/rename/add-existing-note/remove edits to legacy Map.md | `src/adapters/legacy-edit.ts`, `tests/legacy-edit.test.mjs`. Manual: unverified |
| Undo/redo of map edits | yes (1.x behavior not inspected) | partial: session-scoped; compare-before-write plus atomic `Vault.process` compare-and-swap; external modify of the open Map.md reloads it and clears history (undo cannot resurrect pre-conflict text); failed save re-syncs from disk; invalid external text blocks edits; delete closes preview; rename follows path. No keyboard shortcuts; history lost on reload | `src/application/legacy-history.ts` (`compareAndSwap`, `reconcileExternal`), `tests/legacy-history.test.mjs` (11 tests incl. mid-write conflict). View wiring in `src/main.ts` is **not** unit-tested; manual: unverified |
| Tree editing / canvas | yes | partial: pan/zoom, drag & arrow-key move (undoable), collapse, edges, add existing note | `src/features/canvas/canvas-model.ts`, `tests/canvas-model.test.mjs`. Manual: unverified |
| AI topic expansion and research | yes | domain logic only (prompts, parsing, retry, cancellable research-all with source sanitising) against `FakeProvider`; **no real provider, not wired into UI** | `src/features/research/research.ts`, `src/features/agents/provider.ts`, `tests/research-workflows.test.mjs` |
| Build issue tree / Research all | yes | domain logic only, not wired | same as above |
| Picture-book generation | yes | Markdown rendering from TopicMap only; no AI, not wired | `src/features/writing/picture-book.ts`, `tests/writing-picture-book.test.mjs` |
| Image anchors | yes | data model only (parse/serialize/attach/prune); not persisted in Map.md, not wired | `src/features/images/image-anchors.ts`, `tests/images-anchors.test.mjs` |
| HTML sharing/export | yes | partial: "Export HTML" button in legacy preview writes `<map>.html` (or `<map> N.html`) via create-only, never overwriting; topic titles from note basenames; no images, no note content, no sharing | `src/features/export/html-export.ts`, `src/adapters/legacy-topic-map.ts`, `tests/export-html.test.mjs`, `tests/legacy-topic-map.test.mjs`. Manual: unverified |
| Multilingual UI | yes | catalog (en, zh-TW) + translator; **view strings not yet localized** | `src/features/i18n/index.ts`, `tests/i18n-catalog.test.mjs` |
| Legacy workspace and Map.md compatibility | yes | partial: fixture parser (3 upstream fixtures), preview, guarded edits, unknown fields preserved; migration unverified | `tests/legacy-map.test.mjs`, `tests/fixtures/` |

**Overall status: incomplete.** No workflow has been manually validated in Obsidian, and several lane features exist only as tested domain modules. Verified parity is well below 90%.

Before claiming parity: capture fixtures, edge cases, failure semantics, user workflows, and automated end-to-end Obsidian checks. Preserve original files and ensure rollback.
