import { getDestructiveCommandWarning } from '../../../tools/PowerShellTool/destructiveCommandWarning.js'
import { PowerShellTool } from '../../../tools/PowerShellTool/PowerShellTool.js'
import { isAllowlistedCommand } from '../../../tools/PowerShellTool/readOnlyValidation.js'
import type { PermissionUpdate } from '../../../utils/permissions/PermissionUpdateSchema.js'
import { getCompoundCommandPrefixesStatic } from '../../../utils/powershell/staticPrefix.js'
import { getInitialSettings } from '../../../utils/settings/settings.js'

export function parsePowerShellInput(input: unknown): {
  command: string
  description?: string
} {
  return PowerShellTool.inputSchema.parse(input)
}

export function getPowerShellDestructiveWarning(
  command: string,
): string | null {
  return (getInitialSettings()?.destructiveCommandWarning ?? true)
    ? getDestructiveCommandWarning(command)
    : null
}

export function getInitialEditablePrefix(command: string): string | undefined {
  return command.includes('\n') ? undefined : command
}

export async function loadPowerShellPrefixSuggestion(
  command: string,
): Promise<string | undefined> {
  // Filter receives ParsedCommandElement — isAllowlistedCommand works from
  // element.name/nameType/args directly. isReadOnlyCommand(text) would need
  // to reparse (pwsh.exe spawn per subcommand) and returns false without the
  // full parsed AST, making the filter a no-op.
  const prefixes = await getCompoundCommandPrefixesStatic(command, element =>
    isAllowlistedCommand(element, element.text),
  )
  return prefixes.length > 0 ? `${prefixes[0]}:*` : undefined
}

export function buildPowerShellPrefixUpdates(
  trimmedPrefix: string,
): PermissionUpdate[] | null {
  if (!trimmedPrefix) return null
  return [
    {
      type: 'addRules',
      rules: [
        {
          toolName: PowerShellTool.name,
          ruleContent: trimmedPrefix,
        },
      ],
      behavior: 'allow',
      destination: 'localSettings',
    },
  ]
}
