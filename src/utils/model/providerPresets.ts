import type { ProviderModelConfig } from '../settings/types.js'

// ── Default Claude models ────────────────────────────────────────────

// Shared capability presets for Claude models (1P / Foundry)
export const CLAUDE_46_CAPS = {
  thinking: true,
  adaptiveThinking: true,
  interleavedThinking: true,
  serverContextManagement: true,
  structuredOutputs: true,
} as const

export const CLAUDE_4X_CAPS = {
  thinking: true,
  adaptiveThinking: false,
  interleavedThinking: true,
  serverContextManagement: true,
  structuredOutputs: true,
} as const

// 3P (Bedrock/Vertex) — no server context management or structured outputs betas
export const CLAUDE_46_3P_CAPS = {
  thinking: true,
  adaptiveThinking: true,
  interleavedThinking: true,
  serverContextManagement: false,
  structuredOutputs: false,
} as const

export const CLAUDE_4X_3P_CAPS = {
  thinking: true,
  adaptiveThinking: false,
  interleavedThinking: true,
  serverContextManagement: false,
  structuredOutputs: false,
} as const

// ── Pricing presets (per Mtok, USD) ──────────────────────────────────
// @see https://platform.claude.com/docs/en/about-claude/pricing

export const OPUS_46_PRICING = {
  input: 5,
  output: 25,
  cacheWrite: 6.25,
  cacheRead: 0.5,
  webSearch: 0.01,
} as const

export const HAIKU_45_PRICING = {
  input: 1,
  output: 5,
  cacheWrite: 1.25,
  cacheRead: 0.1,
  webSearch: 0.01,
} as const

export const OPUS_55_PRICING = {
  input: 4,
  output: 20,
  cacheWrite: 5,
  cacheRead: 0.2,
  webSearch: 0.01,
} as const

// Opus 5 shares the Opus 4.6 rate card.
export const OPUS_5_PRICING = OPUS_46_PRICING

export const SONNET_5_PRICING = {
  input: 2,
  output: 10,
  cacheWrite: 2.5,
  cacheRead: 0.2,
  webSearch: 0.01,
} as const

// Fable 5.1 cache reads bill at 0.025x input; Fable 5 at the standard 0.1x.
export const FABLE_51_PRICING = {
  input: 10,
  output: 50,
  cacheWrite: 12.5,
  cacheRead: 0.25,
  webSearch: 0.01,
} as const

export const FABLE_5_PRICING = {
  input: 10,
  output: 50,
  cacheWrite: 12.5,
  cacheRead: 1,
  webSearch: 0.01,
} as const

// Verified against the live /v1/models catalog and platform.claude.com pricing.
export const DEFAULT_ANTHROPIC_MODELS: ProviderModelConfig[] = [
  {
    id: 'claude-opus-5-5',
    label: 'Opus 5.5',

    description: 'Most capable',
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    pricing: OPUS_55_PRICING,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'xhigh',
    ...CLAUDE_46_CAPS,
  },
  {
    id: 'claude-fable-5-1',
    label: 'Fable 5.1',

    description: 'Frontier reasoning for demanding work',
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    pricing: FABLE_51_PRICING,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'xhigh',
    ...CLAUDE_46_CAPS,
  },
  {
    id: 'claude-opus-5',
    label: 'Opus 5',

    description: 'Previous flagship',
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    pricing: OPUS_5_PRICING,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    ...CLAUDE_46_CAPS,
  },
  {
    id: 'claude-sonnet-5',
    label: 'Sonnet 5',

    description: 'Fast and capable',
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    pricing: SONNET_5_PRICING,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    ...CLAUDE_46_CAPS,
  },
  {
    id: 'claude-fable-5',
    label: 'Fable 5',

    description: 'Previous frontier model',
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    pricing: FABLE_5_PRICING,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    ...CLAUDE_46_CAPS,
  },
  {
    id: 'claude-haiku-4-5-20251001',
    label: 'Haiku 4.5',

    description: 'Fastest',
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    pricing: HAIKU_45_PRICING,
    ...CLAUDE_4X_CAPS,
  },
]

// 3P model ids follow the existing id conventions but are unverified against
// the Bedrock/Vertex catalogs.
export const DEFAULT_BEDROCK_MODELS: ProviderModelConfig[] = [
  {
    id: 'us.anthropic.claude-opus-5-5',
    label: 'Opus 5.5',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'xhigh',
    ...CLAUDE_46_3P_CAPS,
  },
  {
    id: 'us.anthropic.claude-fable-5-1',
    label: 'Fable 5.1',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'xhigh',
    ...CLAUDE_46_3P_CAPS,
  },
  {
    id: 'us.anthropic.claude-opus-5',
    label: 'Opus 5',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    ...CLAUDE_46_3P_CAPS,
  },
  {
    id: 'us.anthropic.claude-sonnet-5',
    label: 'Sonnet 5',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    ...CLAUDE_46_3P_CAPS,
  },
  {
    id: 'us.anthropic.claude-haiku-4-5-20251001-v1:0',
    label: 'Haiku 4.5',

    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    ...CLAUDE_4X_3P_CAPS,
  },
]

export const DEFAULT_VERTEX_MODELS: ProviderModelConfig[] = [
  {
    id: 'claude-opus-5-5',
    label: 'Opus 5.5',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'xhigh',
    ...CLAUDE_46_3P_CAPS,
  },
  {
    id: 'claude-fable-5-1',
    label: 'Fable 5.1',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'xhigh',
    ...CLAUDE_46_3P_CAPS,
  },
  {
    id: 'claude-opus-5',
    label: 'Opus 5',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    ...CLAUDE_46_3P_CAPS,
  },
  {
    id: 'claude-sonnet-5',
    label: 'Sonnet 5',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    ...CLAUDE_46_3P_CAPS,
  },
  {
    id: 'claude-haiku-4-5@20251001',
    label: 'Haiku 4.5',

    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    ...CLAUDE_4X_3P_CAPS,
  },
]

export const DEFAULT_FOUNDRY_MODELS: ProviderModelConfig[] = [
  {
    id: 'claude-opus-5-5',
    label: 'Opus 5.5',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'xhigh',
    ...CLAUDE_46_CAPS,
  },
  {
    id: 'claude-fable-5-1',
    label: 'Fable 5.1',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'xhigh',
    ...CLAUDE_46_CAPS,
  },
  {
    id: 'claude-opus-5',
    label: 'Opus 5',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    ...CLAUDE_46_CAPS,
  },
  {
    id: 'claude-sonnet-5',
    label: 'Sonnet 5',

    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,

    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'high',
    ...CLAUDE_46_CAPS,
  },
  {
    id: 'claude-haiku-4-5',
    label: 'Haiku 4.5',

    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    ...CLAUDE_4X_CAPS,
  },
]

// OpenAI models: thinking translated to reasoning_effort by adapter
export const OPENAI_CAPS = {
  thinking: true,
  adaptiveThinking: false,
  interleavedThinking: false,
  serverContextManagement: false,
  structuredOutputs: false,
} as const

// Windows, descriptions and default efforts mirror codex-rs models-manager/models.json
// (ultra effort is not in freecode's EFFORT_LEVELS and is dropped).
export const DEFAULT_CODEX_MODELS: ProviderModelConfig[] = [
  {
    id: 'gpt-6-astra',
    label: 'GPT-6 Astra',

    description: 'Frontier intelligence for the most demanding work',
    contextWindow: 272_000,
    maxOutputTokens: 128_000,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'low',
    ...OPENAI_CAPS,
  },
  {
    id: 'gpt-6-sol',
    label: 'GPT-6 Sol',

    description: 'Workhorse model for coding and everyday work',
    contextWindow: 272_000,
    maxOutputTokens: 128_000,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    ...OPENAI_CAPS,
  },
  {
    id: 'gpt-6-luna',
    label: 'GPT-6 Luna',

    description: 'Fast and affordable model for easier tasks',
    contextWindow: 272_000,
    maxOutputTokens: 128_000,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    ...OPENAI_CAPS,
  },
  {
    id: 'gpt-5.6-sol',
    label: 'GPT-5.6 Sol',

    description: 'Older coding model for complex work',
    contextWindow: 272_000,
    maxOutputTokens: 128_000,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'low',
    ...OPENAI_CAPS,
  },
  {
    id: 'gpt-5.6-terra',
    label: 'GPT-5.6 Terra',

    description: 'Older balanced model for straightforward work',
    contextWindow: 272_000,
    maxOutputTokens: 128_000,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    ...OPENAI_CAPS,
  },
  {
    id: 'gpt-5.6-luna',
    label: 'GPT-5.6 Luna',

    description: 'Older fast and efficient model',
    contextWindow: 272_000,
    maxOutputTokens: 128_000,
    effortLevels: ['low', 'medium', 'high', 'xhigh', 'max'],
    defaultEffort: 'medium',
    ...OPENAI_CAPS,
  },
  {
    id: 'gpt-5.5',
    label: 'GPT-5.5',

    description: 'Legacy coding model',
    contextWindow: 272_000,
    maxOutputTokens: 128_000,
    effortLevels: ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: 'medium',
    ...OPENAI_CAPS,
  },
  {
    id: 'gpt-5.4',
    label: 'GPT-5.4',

    description: 'Strong model for everyday coding',
    contextWindow: 272_000,
    maxOutputTokens: 128_000,
    effortLevels: ['low', 'medium', 'high', 'xhigh'],
    defaultEffort: 'medium',
    ...OPENAI_CAPS,
  },
]

// ── Default Antigravity models ───────────────────────────────────────

// Antigravity capability preset (cloudcode-pa wire). Thinking-level based,
// like Gemini — no server context management / structured outputs betas.
export const ANTIGRAVITY_CAPS = {
  thinking: true,
  adaptiveThinking: true,
  interleavedThinking: false,
  serverContextManagement: false,
  structuredOutputs: false,
} as const

// Starter catalog from the Antigravity Hub's static model list; the account's
// real entitlements come from v1internal:fetchAvailableModels (direct mode)
// or llm-proxy's GET /antigravity/models (proxied mode).
export const DEFAULT_ANTIGRAVITY_MODELS: ProviderModelConfig[] = [
  {
    id: 'gemini-3-flash',
    label: 'Gemini 3 Flash',
    description: 'Fast Gemini model via the Antigravity channel',
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    ...ANTIGRAVITY_CAPS,
  },
  {
    id: 'gemini-3.8-flash-high',
    label: 'Gemini 3.8 Flash (high)',
    description: 'Long-horizon software engineering Flash model',
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    ...ANTIGRAVITY_CAPS,
  },
  {
    id: 'gemini-4-argon-high',
    label: 'Gemini 4 Argon (high)',
    description: 'Antigravity flagship Gemini model',
    contextWindow: 1_000_000,
    maxOutputTokens: 64_000,
    ...ANTIGRAVITY_CAPS,
  },
  {
    id: 'claude-sonnet-5-5-high',
    label: 'Claude Sonnet 5.5 (high)',
    description: 'Claude model served through the Antigravity subscription',
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    ...ANTIGRAVITY_CAPS,
  },
  {
    id: 'claude-opus-5-5-high',
    label: 'Claude Opus 5.5 (high)',
    description: 'Claude model served through the Antigravity subscription',
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    ...ANTIGRAVITY_CAPS,
  },
]
