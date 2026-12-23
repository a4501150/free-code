/** Process entrypoint (cli, sdk-cli, mcp) — set once by main initialization. */
let entrypoint: string | undefined

export function setEntrypoint(value: string | undefined): void {
  entrypoint = value
}

export function getEntrypoint(): string | undefined {
  return entrypoint
}
