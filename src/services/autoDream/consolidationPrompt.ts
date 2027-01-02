// Extracted from dream.ts so auto-dream ships independently of assistant-mode
// feature flags (dream.ts is behind a feature()-gated require).
// The prompt body lives in the bundled dream skill's SKILL.md so both paths
// share one source of truth.

import {
  DIR_EXISTS_GUIDANCE,
  ENTRYPOINT_NAME,
  getMaxEntrypointLines,
} from '../../memdir/memdir.js'
import dreamSkillMd from '../../skills/bundled/dream/SKILL.md' with { type: 'text' }
import { parseFrontmatter } from '../../utils/frontmatterParser.js'
import { substitutePlaceholders } from '../../utils/templatePlaceholders.js'

let dreamTemplate: string | undefined
function getDreamTemplate(): string {
  dreamTemplate ??= parseFrontmatter(dreamSkillMd).content
  return dreamTemplate
}

export function buildConsolidationPromptValues(
  memoryRoot: string,
  transcriptDir: string,
  extra: string,
): Record<string, string> {
  return {
    memoryRoot,
    dirExistsGuidance: DIR_EXISTS_GUIDANCE,
    transcriptDir,
    entrypointName: ENTRYPOINT_NAME,
    maxEntrypointLines: String(getMaxEntrypointLines()),
    additionalContext: extra ? `\n\n## Additional context\n\n${extra}` : '',
  }
}

export function buildConsolidationPrompt(
  memoryRoot: string,
  transcriptDir: string,
  extra: string,
): string {
  return substitutePlaceholders(
    getDreamTemplate(),
    buildConsolidationPromptValues(memoryRoot, transcriptDir, extra),
  )
}
