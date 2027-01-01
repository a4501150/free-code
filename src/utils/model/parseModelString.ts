// Model strings are provider-qualified `provider:modelId`. Bedrock model IDs
// contain colons (e.g. "v1:0"), so the parser only splits on the first colon
// when the prefix matches a registered provider name.

export interface ParsedModelString {
  provider: string
  modelId: string
  /** The original untouched (untrimmed) input. */
  raw: string
}

export function parseModelString(
  input: string,
  knownProviders: ReadonlySet<string>,
  defaultProvider: string,
): ParsedModelString {
  const raw = input
  const working = input.trim()

  const colonIdx = working.indexOf(':')
  if (colonIdx > 0) {
    const candidate = working.slice(0, colonIdx).toLowerCase()
    if (knownProviders.has(candidate)) {
      return {
        provider: candidate,
        modelId: working.slice(colonIdx + 1),
        raw,
      }
    }
  }

  return {
    provider: defaultProvider,
    modelId: working,
    raw,
  }
}

export function qualifyModel(provider: string, modelId: string): string {
  return `${provider}:${modelId}`
}

/**
 * Strip a legacy `[Nm]` context-window suffix from a model string (e.g.
 * `claude-opus-4-6[1m]` → `claude-opus-4-6`). Context window is now config-driven,
 * so any residual suffix in env vars or old settings must be normalized before
 * it reaches model resolution or the HTTP request body.
 */
export function stripContextSuffix(model: string): string {
  return model.replace(/\[\d+m\]$/i, '')
}

export function normalizeModelSettingString(
  value: unknown,
): string | undefined {
  if (typeof value !== 'string') return undefined
  const normalized = stripContextSuffix(value).trim()
  return normalized.length > 0 ? normalized : undefined
}
