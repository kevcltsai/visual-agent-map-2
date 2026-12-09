# Product parity ledger

Source baseline: VAM 1.x `main`, observed README/manifest/package version 0.37.2 on 2026-12-09. This is a **preliminary** inventory, not an exhaustive code audit.

| Capability | VAM 1.x | VAM 2.0 |
|---|---|---|
| Obsidian desktop plugin entry point | yes | minimal shell (unverified in Obsidian) |
| Topic map / editable Markdown | yes | partial: in-memory domain plus guarded move/collapse edits to legacy Map.md |
| Tree editing / canvas | yes | partial: read-only graph, confirmed move/collapse; no drag, node creation, or full editing |
| AI topic expansion and research | yes | not implemented |
| Build issue tree / Research all | yes | not implemented |
| Picture-book generation | yes | not implemented |
| Image anchors | yes | not implemented |
| HTML sharing/export | yes | not implemented |
| Multilingual UI | yes | not implemented |
| Legacy workspace and Map.md compatibility | yes | partial: fixture parser, preview, guarded edits; migration and full compatibility unverified |

Before claiming parity: capture fixtures, edge cases, failure semantics, user workflows, and automated end-to-end Obsidian checks. Preserve original files and ensure rollback.
