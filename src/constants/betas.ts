export const CLAUDE_CODE_20250219_BETA_HEADER = 'claude-code-20250219'
export const INTERLEAVED_THINKING_BETA_HEADER =
  'interleaved-thinking-2025-05-14'
export const CONTEXT_MANAGEMENT_BETA_HEADER = 'context-management-2025-06-27'
export const TASK_BUDGETS_BETA_HEADER = 'task-budgets-2026-03-13'
export const FAST_MODE_BETA_HEADER = 'fast-mode-2026-02-01'
export const REDACT_THINKING_BETA_HEADER = 'redact-thinking-2026-02-12'
export const THINKING_BINDING_CONTROLS_BETA_HEADER =
  'thinking-binding-controls-2026-08-01'

/**
 * Beta headers that must be delivered in the request body (via extraBodyParams)
 * rather than as HTTP headers, for providers with betasInBody capability.
 */
export const BODY_ONLY_BETAS = new Set([INTERLEAVED_THINKING_BETA_HEADER])

/**
 * Betas allowed on Vertex countTokens API.
 * Other betas will cause 400 errors.
 */
export const VERTEX_COUNT_TOKENS_ALLOWED_BETAS = new Set([
  CLAUDE_CODE_20250219_BETA_HEADER,
  INTERLEAVED_THINKING_BETA_HEADER,
  CONTEXT_MANAGEMENT_BETA_HEADER,
])
