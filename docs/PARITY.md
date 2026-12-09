# Product parity ledger

Source baseline: VAM 1.x 0.37.2 README/manifest, plus the 2026-12-09 documentation audit of VAM 1.x `main` @ `95992a00`. This is a **preliminary** inventory. The VAM 1.x source audit (command registrations, settings, view actions, persistence schemas) has **not** been done, so the denominator is provisional (41 rows, none removed).

**Overall status: incomplete. Verified rows: 0 / 41.** Every row still needs a manual Obsidian desktop check, and none has been done. Unit tests run in Node (esbuild + vm). They don't exercise the `src/main.ts` view wiring.

Candidate verification (wave integration, working tree on top of `ef3c647`): `npm run check` ✅, `npm test` ✅ (103 tests, 0 failing), `npm run build` ✅. Re-run on the final commit SHA before review.

Status key: **impl** = implemented and wired into the view · **domain** = tested module, not wired into the UI · **missing** = nothing yet. Manual = Obsidian desktop check.

| ID | Status | Implementation / regression evidence | Manual |
|---|---|---|---|
| MAP-01 | partial (impl) | Open existing Map.md, reload, reopen. `src/main.ts` `openLegacy`; `tests/legacy-map.test.mjs`. Creating a new map: missing | unverified |
| MAP-02 | partial (impl) | Cards, edges, pan/zoom, drag. `canvas-model.ts`; `tests/canvas-model.test.mjs` | unverified |
| MAP-03 | partial (impl) | **New this wave:** "Create topic note" (title + parent picker). `planNewTopicNote` is create-only: it sanitises the name, suffixes collisions and never picks an existing note. The note is created first, then the `add-node` edit runs; if linking fails the note is kept and reported. Open note: button and Enter key. Remove: button and Delete key, with confirm; this never deletes notes. `tests/canvas-map-actions.test.mjs`, `tests/legacy-edit.test.mjs`. Renaming a note: missing | unverified |
| MAP-04 | partial (impl) | Reparent, collapse, undo/redo (buttons, plus **new** Ctrl/Cmd+Z, Ctrl+Shift+Z and Ctrl+Y via `mapKeyAction`, ignored while typing). Undo/redo uses compare-before-write plus `Vault.process(compareAndSwap)`. An external modify reloads the map and clears history. A failed save re-syncs from disk. `tests/legacy-history.test.mjs`, `tests/canvas-map-actions.test.mjs`. History does not survive a plugin reload | unverified |
| MAP-05 | missing | No chat editing | unverified |
| MAP-06 | missing | — | unverified |
| MAP-07 | partial (impl) | Arrow nudge, Delete, Enter and undo/redo keys. No command palette entries for map actions, no hover preview, no large-map tests | unverified |
| CHAT-01..04 | missing | — | unverified |
| AI-01 | domain | `src/features/agents/cli-provider.ts`, `settings.ts`: argv array (no shell), consent defaults off, timeout → `ProviderError`, abort. `tests/agents-cli-provider.test.mjs`. **Not wired:** no settings tab, no Node runner, no subprocess kill on unload | unverified |
| AI-02 | domain | `planLegacyExpansion` (`src/features/research/apply-expansion.ts`) skips duplicates and places nodes with `placeNewNode`. `applyLegacyEdits` gives one undo entry per batch. `tests/research-apply-expansion.test.mjs`, `tests/legacy-batch-backup.test.mjs`. **No expand command or confirm modal yet** | unverified |
| AI-03, AI-04 | domain | `research.ts`, `tests/research-workflows.test.mjs` (FakeProvider only), not wired | unverified |
| AI-05..AI-10 | missing | — | unverified |
| NOTE-01, NOTE-02 | missing | — | unverified |
| BOOK-01 | domain | `src/features/writing/outline.ts` (prompt, parse that drops unknown topic IDs, generate). `tests/writing-outline.test.mjs`. Not wired | unverified |
| BOOK-02 | domain (partial) | Markdown rendering only. `tests/writing-picture-book.test.mjs` | unverified |
| BOOK-03 | domain (partial) | Outline generation doesn't mutate the map (`tests/writing-outline.test.mjs`) | unverified |
| BOOK-04, BOOK-05 | missing | — | unverified |
| IMG-01 | domain | `image-anchors.ts`, plus Map.md persistence via `src/adapters/legacy-anchors.ts` (extension key only; other bytes preserved). `tests/images-anchors.test.mjs`, `tests/legacy-anchors.test.mjs`. No UI | unverified |
| IMG-02 | missing | — | unverified |
| SHARE-01 | partial (impl) | "Export HTML" (create-only, escaped). `tests/export-html.test.mjs`. No note content or images | unverified |
| SHARE-02 | domain | `src/features/export/ebook-export.ts`: single file, escaped, inline page-turn script, keyboard navigation. `tests/export-ebook.test.mjs`. No export button yet | unverified |
| SHARE-03 | missing | — | unverified |
| DATA-01 | partial | 3 upstream fixtures. Unknown fields are preserved byte-for-byte. `tests/legacy-map.test.mjs`, `tests/legacy-edit.test.mjs` | unverified |
| DATA-02 | partial (impl) | **New this wave:** before the first write of each session (and again after an external reload), the view writes a create-only backup `<Map>.vam-backup-<iso>.md` with `ensureBackup` and checks the read-back. If the backup fails, the map is not written. **"Restore latest backup"** runs `planRestore`, which refuses an invalid backup or a disk that has moved on. The restore writes through CAS and is undoable. `tests/legacy-batch-backup.test.mjs`. External read-only references: missing | unverified |
| DATA-03 | partial | Batch all-or-nothing (`patchLegacyMapBatch`). Rename during the session follows the path and the next write is backed up again. Workspace discovery/repair: missing | unverified |
| DATA-04 | partial | AIM extension fields are preserved: `tests/legacy-map.test.mjs` "preserve AIM extension fields" and `tests/legacy-batch-backup.test.mjs` "batch preserves unknown legacy fields on legacy AIM fixture". There's no hidden-hypothesis fixture, and opening those maps isn't wired | unverified |
| UX-01 | partial | **New this wave:** zh-CN catalog. `resolveLocale` maps `zh`, `zh-CN`, `zh-Hans` and `zh-SG` to zh-CN. `tests/i18n-catalog.test.mjs` checks that every locale has every key with the same placeholders. **View strings are still English literals** (not routed through `createTranslator`). No AI language setting | unverified |
| UX-02 | missing | — | unverified |
| REL-01 | partial | `npm run build` → `main.js`. Install, load and unload: unverified | unverified |
| REL-02 | partial | No telemetry, no stored keys (by construction). No subprocess yet, so there's nothing to kill. The kill-on-unload wiring is still to do | unverified |

## Known gaps / risks (integration review)
- `src/main.ts` has no automated tests. Backup, restore, new topic and keyboard wiring are checked only by typecheck.
- Each new session's first write creates a backup note in the vault next to Map.md. These are visible Markdown files. A retention/cleanup policy hasn't been designed; we never delete them automatically.
- Restore picks the newest backup by lexical (ISO timestamp) order. There's no picker yet.
- Undo history is lost on plugin reload or view close. That's the safe behaviour, but it differs from 1.x (1.x behaviour isn't inspected).
