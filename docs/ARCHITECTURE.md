# VAM 2.0 architecture (initial decision record)

## Dependency rule
`UI → application → domain ← adapters`. The domain must not import Obsidian, DOM, AI SDKs, filesystem, or HTTP.

## Planned boundaries
- **domain**: topic maps, relationships, invariants, pure commands.
- **application**: use cases, transaction orchestration, authorization and undo history.
- **adapters/obsidian**: vault I/O, workspace integration, plugin lifecycle.
- **features/canvas**: visual layout and interaction; does not own persisted domain state.
- **features/research**: sources, evidence and research jobs through application commands.
- **features/writing**: documents and book generation through application commands.
- **features/agents**: model/CLI execution behind a provider port; no direct vault mutation.

## Non-goals of the first slice
No compatibility claims, persistent storage, AI calls, migration, canvas rendering, or existing VAM feature parity. The first slice demonstrates a pure command model and an Obsidian host shell only.

## Next vertical slice
Read-only legacy Map.md fixture parser, golden compatibility tests, and explicit schema evolution. Never write to a legacy workspace until migration is reversible and verified.

## Undo/redo (application layer)
`src/application/legacy-history.ts` keeps an in-memory stack of full Map.md snapshots written by this session. Every edit, undo and redo is a compare-before-write: the vault text must equal the current snapshot, otherwise the transition is refused and nothing is written. Undo therefore never reverts edits made elsewhere (other devices, the Markdown editor, other plugins). Snapshots are validated with the legacy reader before writing. History is bounded (default 100) and discarded when the map is reopened or reloaded. Removing a node and undoing restores its descendants; note files are never touched.

In Obsidian the write itself goes through `Vault.process` with `compareAndSwap(expected, next)`, so the comparison happens again inside the vault's write lock, closing the read→write race. The view listens to vault `modify`: its own writes equal the current snapshot and are ignored; any other change to the open Map.md is applied via `reconcileExternal`, which resets history to the disk text (the undo stack is dropped so it cannot resurrect overwritten content). Invalid external text keeps the old history, whose guarded writes then refuse. After a failed (conflicting) save the view re-syncs from disk, because modify events are ignored while a save is in flight. `delete` closes the preview; `rename` follows the new path.

Domain-only features (export, research, picture book, images) consume `TopicMap`; `src/adapters/legacy-topic-map.ts` provides a read-only projection of a legacy Map.md. HTML export writes are create-only (`freeExportPath`) and never overwrite existing files.

## Backups, batches and provider ports (wave integration)
- `application/backup.ts`: `BackupStore` is a create-only port. The view adapts it to `Vault.create`/`read`. `ensureBackup` must succeed (verified read-back) before the first write of a session to a given Map.md path. It runs again after an external reload or a rename. `planRestore` is pure; the restore write goes through `compareAndSwap` and is recorded as a normal undo step.
- `application/legacy-history.ts` `applyLegacyEdits`: one all-or-nothing undo entry for a multi-node batch (e.g. AI expansion), built on `patchLegacyMapBatch`.
- `features/canvas/map-actions.ts`: pure planning for new topic notes (create-only paths) and key bindings. The view creates the note before linking it, and never deletes it on failure.
- `features/agents/cli-provider.ts`: `ProcessRunner` port (argv array, abort signal). The Node `child_process` adapter belongs in `src/adapters/obsidian/` and isn't written yet.

## Single Map.md write path (2026-12-09 wave)
`MapSession` (`src/application/map-session.ts`), wrapped by `createViewController` (`src/features/canvas/view-controller.ts`), is now the **only** write path for an open map: verified backup before the first write → compare-and-swap → undo history. `src/main.ts` no longer contains its own backup/compare-before-write logic; edits, undo/redo, restore and rename-follow all go through the controller. External modifications drop undo history; a conflict refuses the write and resyncs from disk.

Maps that are **not** open are repaired on vault rename by `repairClosedMaps` (`src/application/rename-repair.ts`), invoked from `Vam2Plugin` through a serialized queue. It also takes a verified backup first and writes via `vault.process` with a compare-and-swap check; open maps are skipped (handled by their view). Neither path ever writes or deletes note files.
