# panels/ — host-agnostic TUI panels

Components in this module render the classic TUI's panels from **neutral
props** (data in, callbacks out) so any host can mount them. The classic
REPL is one host; its adapters keep the old import paths and export
signatures, so existing mounts are unchanged (e.g. `components/mcp/` mirrors
`panels/MCPDialog/`, `components/agents/AgentsMenu.tsx` mounts
`panels/AgentsMenuDialog/`).

## Panel contract

- **Neutral props only.** No reads of the AppState store (`useAppState`,
  `useAppStateStore`, `useSetAppState`, `getAppState`) and no imports from
  `src/screens/`, `src/hooks/repl/`, `src/components/repl/`. Everything the
  panel knows arrives as props; everything it wants to change leaves as a
  typed callback. Enforced by `tests/unit/repoHygiene.test.ts`.
- **Optional-context degradation, never requirements.** Panels may use
  hooks that no-op outside their providers — `useKeybinding(s)` without a
  keybinding provider, `useRegisterOverlay` / `useSetPromptOverlay`
  without the overlay provider, `useAppStateMaybeOutsideOfProvider`. A panel
  must render (degraded, not throw) with no provider mounted.
- **Terminal-generic hooks are fine** (`useTerminalSize`, Theme, settings
  via context). Hosts are other surfaces in this binary, not other
  processes.
- **Panels import panels, never adapters.** If a panel mounts another
  previously-extracted dialog, it imports the panel version and threads the
  props from its own (see `SettingsDialog/Config.tsx` mounting the
  MCP/Theme/Model picker panels). Host adapters are the only place store
  reads are allowed.
- **State that must re-render the host lives in an external store the host
  subscribes to.** See `commandPalette/paletteStore.ts` — a `createStore`
  store keeps palette updates and the host's suggestion-dependent input
  rendering in the same commit.

## Adding a host

Mount the provider tree you need (keybindings, overlay, prompt-overlay),
read your own state, and render the panels with props. Where a panel needs
data the classic host keeps in AppState, define the slice as a prop — see
`commandPalette/dataSources.ts` for the injectable-data-source pattern used
by the palette.
