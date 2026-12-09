# Visual Agent Map 2.0

A clean-room architectural rebuild of [Visual Agent Map](https://github.com/kevcltsai/visual-agent-map), an Obsidian desktop plugin.

**Status:** early foundation; not feature-equivalent or ready for production vaults.

## Principles
- Markdown remains user-owned and editable.
- Domain logic has no Obsidian, DOM, network, or AI dependency.
- Mutations are validated commands, not arbitrary view-side edits.
- UI, persistence, and AI adapters depend inward on the domain.
- Compatibility is measured against VAM 1.x fixtures before migration is offered.

## Development

```sh
npm install
npm test
npm run build
```

Copy `main.js`, `manifest.json`, and `styles.css` into an Obsidian test vault plugin directory to smoke-test the minimal view. Do **not** point this experimental build at your production VAM workspace.

See [architecture](docs/ARCHITECTURE.md) and [parity plan](docs/PARITY.md).
