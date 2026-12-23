import { BashTool } from '../../../tools/BashTool/BashTool.js'
import {
  getFirstWordPrefix,
  getSimpleCommandPrefix,
} from '../../../tools/BashTool/bashPermissions.js'
import { getDestructiveCommandWarning } from '../../../tools/BashTool/destructiveCommandWarning.js'
import {
  parseSedEditCommand,
  type SedEditInfo,
} from '../../../tools/BashTool/sedEditParser.js'
import { getCompoundCommandPrefixesStatic } from '../../../utils/bash/prefix.js'
import { extractRules } from '../../../utils/permissions/PermissionUpdate.js'
import type { PermissionUpdate } from '../../../utils/permissions/PermissionUpdateSchema.js'
import { getInitialSettings } from '../../../utils/settings/settings.js'

export function parseBashInput(input: unknown): {
  command: string
  description?: string
} {
  return BashTool.inputSchema.parse(input)
}

export function detectSedEdit(command: string): SedEditInfo | null {
  // Detect sed in-place edit commands and delegate to SedEditPermissionRequest
  // This renders sed edits like file edits with a diff view
  return parseSedEditCommand(command)
}

export function isCompoundCommandPermission(permissionResult: {
  decisionReason?: { type?: string }
}): boolean {
  // For compound commands (cd src && git status && npm test), the
  // backend already computed correct per-subcommand suggestions via tree-sitter
  // split + per-subcommand permission checks. decisionReason.type ===
  // 'subcommandResults' marks this path.
  return permissionResult.decisionReason?.type === 'subcommandResults'
}

export function computeInitialEditablePrefix(
  command: string,
  permissionResult: {
    decisionReason?: { type?: string }
    suggestions?: PermissionUpdate[]
  },
): string | undefined {
  if (isCompoundCommandPermission(permissionResult)) {
    // Backend suggestion is the source of truth for compound commands.
    // Single rule → seed the editable input so the user can refine it.
    // Multiple/zero rules → undefined → yes-apply-suggestions handles it.
    const backendBashRules = extractRules(
      'suggestions' in permissionResult
        ? permissionResult.suggestions
        : undefined,
    ).filter(r => r.toolName === BashTool.name && r.ruleContent)
    return backendBashRules.length === 1
      ? backendBashRules[0]!.ruleContent
      : undefined
  }
  const two = getSimpleCommandPrefix(command)
  if (two) return `${two}:*`
  const one = getFirstWordPrefix(command)
  if (one) return `${one}:*`
  return command
}

export async function loadBashPrefixSuggestion(
  command: string,
): Promise<string | undefined> {
  const prefixes = await getCompoundCommandPrefixesStatic(command, subcmd =>
    BashTool.isReadOnly({ command: subcmd }),
  )
  return prefixes.length > 0 ? `${prefixes[0]}:*` : undefined
}

export function getBashDestructiveWarning(command: string): string | null {
  return (getInitialSettings()?.destructiveCommandWarning ?? true)
    ? getDestructiveCommandWarning(command)
    : null
}

export function buildBashPrefixUpdates(
  trimmedPrefix: string,
): PermissionUpdate[] | null {
  if (!trimmedPrefix) return null
  return [
    {
      type: 'addRules',
      rules: [
        {
          toolName: BashTool.name,
          ruleContent: trimmedPrefix,
        },
      ],
      behavior: 'allow',
      destination: 'localSettings',
    },
  ]
}
