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
