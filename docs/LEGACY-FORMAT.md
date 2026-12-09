# Legacy map compatibility: read-only slice

Observed upstream tree: 95992a00f53f5a6abb7ea18cf5622f3a71e212d0 (2,973 tree entries, not a count of source files).

VAM 1.x stores map structure as JSON inside an agent-map fenced block in Markdown. Nodes have IDs, note paths, parent IDs, positions and collapsed state. Viewport and extension fields (including AIM convergence metadata) are separate from note contents.

The first reader validates version 1 and basic graph integrity, retains unknown fields and the exact original Markdown, and performs no writes. This is deliberately stricter than a recovery/migration parser. Relative and vault-relative paths are retained without resolving them yet.

Reference fixtures copied from VAM 1.x main under AGPL-3.0-only:
- tests/fixtures/sharing/Map.md → sharing.md
- tests/fixtures/taiwan-travel-regression/Map.md → taiwan-travel.md
- tests/fixtures/legacy-aim-map/old-aim-map/Agent Workspace/AIM/Old AIM map/Map.md → legacy-aim.md

Source: https://github.com/kevcltsai/visual-agent-map

Remaining: inspect production parser and all legacy variants; resolve note paths safely; read notes; expose read-only map in Obsidian; preserve unknown metadata on edits; implement conflict-aware writes and rollback. No production migration is authorized by this slice.

## Undo / redo (`src/adapters/legacy-history.ts`)

Each opened map keeps an in-memory list of full-document snapshots. A guarded edit records the new snapshot and clears redo. Undo/redo write a stored snapshot back only if the vault file still equals the current snapshot; otherwise nothing is written and the user must reload. Restoring whole snapshots means front matter, prose and unknown JSON fields come back exactly. The history resets on reload or close and holds at most 50 entries. Undo only changes Map.md: removing a node never deleted a note, so undoing it does not need to restore one.
