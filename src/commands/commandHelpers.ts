import type { Command } from '../types/command.js'
import { getCommandName } from '../types/command.js'
import type { WebSlashCommand } from '../webui/protocol/attachSchemas.js'
import { getSettingSourceName } from '../utils/settings/constants.js'

export function findCommand(
  commandName: string,
  commands: Command[],
): Command | undefined {
  return commands.find(
    _ =>
      _.name === commandName ||
      getCommandName(_) === commandName ||
      _.aliases?.includes(commandName),
  )
}

export function hasCommand(commandName: string, commands: Command[]): boolean {
  return findCommand(commandName, commands) !== undefined
}

export function getCommand(commandName: string, commands: Command[]): Command {
  const command = findCommand(commandName, commands)
  if (!command) {
    throw ReferenceError(
      `Command ${commandName} not found. Available commands: ${commands
        .map(_ => {
          const name = getCommandName(_)
          return _.aliases ? `${name} (aliases: ${_.aliases.join(', ')})` : name
        })
        .sort((a, b) => a.localeCompare(b))
        .join(', ')}`,
    )
  }

  return command
}

/**
 * Formats a command's description with its source annotation for user-facing UI.
 * Use this in typeahead, help screens, and other places where users need to see
 * where a command comes from.
 *
 * For model-facing prompts (like SkillTool), use cmd.description directly.
 */
export function formatDescriptionWithSource(cmd: Command): string {
  if (cmd.type !== 'prompt') {
    return cmd.description
  }

  if (cmd.kind === 'workflow') {
    return `${cmd.description} (workflow)`
  }

  if (cmd.source === 'plugin') {
    const pluginName = cmd.pluginInfo?.pluginManifest.name
    if (pluginName) {
      return `(${pluginName}) ${cmd.description}`
    }
    return `${cmd.description} (plugin)`
  }

  if (cmd.source === 'builtin' || cmd.source === 'mcp') {
    return cmd.description
  }

  if (cmd.source === 'bundled') {
    return `${cmd.description} (bundled)`
  }

  return `${cmd.description} (${getSettingSourceName(cmd.source)})`
}

/**
 * The slash-command completion list for attached WebUI clients: the same
 * hidden-filtered, alias-flattened, first-name-wins set the TUI typeahead
 * shows, each entry carrying its annotated description. Both attach
 * producers (REPL bridge, headless bridge) build it here so the two
 * sessions present one list shape.
 */
export function buildWebSlashCommands(cmds: Command[]): WebSlashCommand[] {
  const byName = new Map<string, WebSlashCommand>()
  for (const cmd of cmds) {
    if (cmd.isHidden) continue
    const description = formatDescriptionWithSource(cmd)
    for (const name of [getCommandName(cmd), ...(cmd.aliases ?? [])]) {
      if (!byName.has(name)) byName.set(name, { name, description })
    }
  }
  return [...byName.values()]
}
