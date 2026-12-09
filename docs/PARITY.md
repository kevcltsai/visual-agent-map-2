# Product parity ledger

Source baseline: VAM 1.x 0.37.2 README/manifest, plus the 2026-12-09 documentation audit of VAM 1.x `main` @ `95992a00`. This is a **preliminary** inventory. The VAM 1.x source audit (command registrations, settings, view actions, persistence schemas) has **not** been done, so the denominator is provisional (41 rows, none removed).

**Overall status: incomplete. Verified rows: 0 / 41.** Every row still needs a manual Obsidian desktop check, and none has been done. Unit tests run in Node (esbuild + vm). They don't exercise the `src/main.ts` view wiring.

Candidate verification (wave integration, working tree on top of `ded585a`): `npm run check` ✅, `npm test` ✅ (142 tests, 0 failing), `npm run build` ✅. Re-run on the final commit SHA before review.

Status key: **impl** = implemented and wired into the view · **domain** = tested module, not wired into the UI · **missing** = nothing yet. Manual = Obsidian desktop check.

| ID | Status | Implementation / regression evidence | Manual |
|---|---|---|---|
| MAP-01 | partial (impl) | Open existing Map.md, reload, reopen. `src/main.ts` `openLegacy`; `tests/legacy-map.test.mjs`. **New:** palette command "Create new map" (`Vault.create` only, collision-suffixed via `planNewMap` in `src/features/canvas/new-map.ts`, then opened). `tests/canvas-new-map-rename.test.mjs` (round-trips through `readLegacyMap`, never an existing path). Desktop smoke test: not done | unverified |
| MAP-02 | partial (impl) | Cards, edges, pan/zoom, drag. `canvas-model.ts`; `tests/canvas-model.test.mjs` | unverified |
| MAP-03 | partial (impl) | **New this wave:** "Create topic note" (title + parent picker). `planNewTopicNote` is create-only: it sanitises the name, suffixes collisions and never picks an existing note. The note is created first, then the `add-node` edit runs; if linking fails the note is kept and reported. Open note: button and Enter key. Remove: button and Delete key, with confirm; this never deletes notes. `tests/canvas-map-actions.test.mjs`, `tests/legacy-edit.test.mjs`. **New:** renaming a referenced note or folder retargets node paths through `retargetMapForRename` (`src/features/canvas/rename-follow.ts`) as one guarded, undoable write (backup + compare-before-write + CAS); unreferenced renames do nothing. `tests/canvas-new-map-rename.test.mjs`. In-map rename UI: missing | unverified |
| MAP-04 | partial (impl) | Reparent, collapse, undo/redo (buttons, plus **new** Ctrl/Cmd+Z, Ctrl+Shift+Z and Ctrl+Y via `mapKeyAction`, ignored while typing). Undo/redo uses compare-before-write plus `Vault.process(compareAndSwap)`. An external modify reloads the map and clears history. A failed save re-syncs from disk. `tests/legacy-history.test.mjs`, `tests/canvas-map-actions.test.mjs`. History does not survive a plugin reload | unverified |
| MAP-05 | missing | No chat editing | unverified |
| MAP-06 | missing | — | unverified |
| MAP-07 | partial (impl) | Arrow nudge, Delete, Enter and undo/redo keys. Palette: open map, create map, undo, redo (`src/main.ts`). No palette entries for fit/create topic yet, no hover preview, no large-map tests | unverified |
| CHAT-01..04 | missing | — | unverified |
| AI-01 | domain | `src/features/agents/cli-provider.ts`, `settings.ts`: argv array (no shell), consent defaults off, timeout → `ProviderError`, abort. `tests/agents-cli-provider.test.mjs`. **New (domain):** `src/features/agents/managed-runner.ts` (argv-only spawn wrapper, abort → SIGTERM then SIGKILL after grace, output cap, `killAll`). `tests/agents-managed-runner.test.mjs`. **Not wired:** no Node `child_process` adapter, no settings tab, no provider in the view | unverified |
| AI-02 | domain | `planLegacyExpansion` (`src/features/research/apply-expansion.ts`) skips duplicates and places nodes with `placeNewNode`. `applyLegacyEdits` gives one undo entry per batch. `tests/research-apply-expansion.test.mjs`, `tests/legacy-batch-backup.test.mjs`. **New (domain):** `src/features/research/expand-session.ts` review state machine (request, toggle selection, confirmed edits; cancel/failure apply nothing). `tests/research-expand-session.test.mjs`. **No expand command or confirm modal yet** (needs the provider wiring of AI-01) | unverified |
| AI-03, AI-04 | domain | `research.ts`, `tests/research-workflows.test.mjs` (FakeProvider only), not wired | unverified |
| AI-05..AI-10 | missing | — | unverified |
| NOTE-01, NOTE-02 | missing | — | unverified |
| BOOK-01 | domain | `src/features/writing/outline.ts` (prompt, parse that drops unknown topic IDs, generate). `src/features/writing/book-session.ts` review state machine (fallback outline, reorder/rename/remove chapters, abandon). `tests/writing-outline.test.mjs`, `tests/writing-book-session.test.mjs`. Not wired: no outline modal or provider in the view | unverified |
| BOOK-02 | domain (partial) | Markdown rendering only. `tests/writing-picture-book.test.mjs` | unverified |
| BOOK-03 | domain (partial) | Outline generation and book sessions don't mutate the map (`tests/writing-outline.test.mjs`, `tests/writing-book-session.test.mjs`); "Export ebook" leaves Map.md and the parsed map untouched (`tests/integration-ebook-restore.test.mjs`) | unverified |
| BOOK-04, BOOK-05 | missing | — | unverified |
| IMG-01 | domain | `image-anchors.ts`, plus Map.md persistence via `src/adapters/legacy-anchors.ts` (extension key only; other bytes preserved). `tests/images-anchors.test.mjs`, `tests/legacy-anchors.test.mjs`. No UI | unverified |
| IMG-02 | missing | — | unverified |
| SHARE-01 | partial (impl) | "Export HTML" (create-only, escaped). `tests/export-html.test.mjs`. No note content or images | unverified |
| SHARE-02 | partial (impl) | `src/features/export/ebook-export.ts`: single file, escaped, inline page-turn script, keyboard navigation. `tests/export-ebook.test.mjs`. **New (impl):** "Export ebook" button writes `<Map> ebook.html` create-only from the default outline (`MapView.exportEbook`, `renderBook`); offline checks on all 3 fixtures in `tests/integration-ebook-restore.test.mjs`. Outline confirmation before export and offline-open check in a browser: not done | unverified |
| SHARE-03 | missing | — | unverified |
| DATA-01 | partial | 3 upstream fixtures. Unknown fields are preserved byte-for-byte. `tests/legacy-map.test.mjs`, `tests/legacy-edit.test.mjs` | unverified |
| DATA-02 | partial (impl) | **New this wave:** before the first write of each session (and again after an external reload), the view writes a create-only backup `<Map>.vam-backup-<iso>.md` with `ensureBackup` and checks the read-back. If the backup fails, the map is not written. **"Restore latest backup"** runs `planRestore`, which refuses an invalid backup or a disk that has moved on. The restore writes through CAS and is undoable. `tests/legacy-batch-backup.test.mjs`. Restore now selects the newest backup with strict `listBackups` (ignores lookalikes; fixes the earlier lexical sort that ranked `…Z.md` above its later `…Z-2.md` collision). `tests/compatibility-map-session.test.mjs`, `tests/integration-ebook-restore.test.mjs`. `src/application/map-session.ts` (tested session controller, `tests/compatibility-map-session.test.mjs`) is **not yet adopted** by `MapView`. External read-only references: missing | unverified |
| DATA-03 | partial | Batch all-or-nothing (`patchLegacyMapBatch`). Rename during the session follows the path and the next write is backed up again. Workspace discovery/repair: missing | unverified |
| DATA-04 | partial | AIM extension fields are preserved: `tests/legacy-map.test.mjs` "preserve AIM extension fields" and `tests/legacy-batch-backup.test.mjs` "batch preserves unknown legacy fields on legacy AIM fixture". There's no hidden-hypothesis fixture, and opening those maps isn't wired | unverified |
| UX-01 | partial | **New this wave:** zh-CN catalog. `resolveLocale` maps `zh`, `zh-CN`, `zh-Hans` and `zh-SG` to zh-CN. `tests/i18n-catalog.test.mjs` checks that every locale has every key with the same placeholders. **View strings are still English literals** (not routed through `createTranslator`). No AI language setting | unverified |
| UX-02 | missing | — | unverified |
| REL-01 | partial | `npm run build` → `main.js`. Install, load and unload: unverified | unverified |
| REL-02 | partial | No telemetry, no stored keys (by construction). `ManagedRunner.killAll` exists and is tested with fake spawn (`tests/agents-managed-runner.test.mjs`), but no subprocess is started by the plugin yet, so `onunload` has nothing to kill. Wiring is still to do together with AI-01 | unverified |

## Known gaps / risks (integration review)
- `src/main.ts` has no automated tests. Backup, restore, new topic and keyboard wiring are checked only by typecheck.
- Each new session's first write creates a backup note in the vault next to Map.md. These are visible Markdown files. A retention/cleanup policy hasn't been designed; we never delete them automatically.
- Restore picks the newest backup via `listBackups` (strict name match). There's no picker yet.
- Rename-follow fires only while the referencing map is open in the view; renames while the map is closed leave stale paths (no vault-wide repair yet).
- Rename-follow during a concurrent external edit fails the CAS and reports a conflict; the map then keeps the old path until the user reloads and renames again.
- Kill-on-unload is not wired: no CLI provider is reachable from the UI yet, so there is no running subprocess to stop.
- Ebook export uses the deterministic default outline; there is no outline review/confirm UI yet (BOOK-01).
- View strings in `src/main.ts` added this wave (create map, ebook, undo/redo commands) are English literals, not translator keys (UX-01 gap).
- Undo history is lost on plugin reload or view close. That's the safe behaviour, but it differs from 1.x (1.x behaviour isn't inspected).
