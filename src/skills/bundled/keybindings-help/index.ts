import { DEFAULT_BINDINGS } from '../../../keybindings/defaultBindings.js'
import {
  MACOS_RESERVED,
  NON_REBINDABLE,
  TERMINAL_RESERVED,
} from '../../../keybindings/reservedShortcuts.js'
import {
  KEYBINDING_ACTIONS,
  KEYBINDING_CONTEXT_DESCRIPTIONS,
  KEYBINDING_CONTEXTS,
} from '../../../keybindings/schema.js'
import { globalConfigDir } from '../../../utils/envUtils.js'
import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }

function generateContextsTable(): string {
  return markdownTable(
    ['Context', 'Description'],
    KEYBINDING_CONTEXTS.map(ctx => [
      `\`${ctx}\``,
      KEYBINDING_CONTEXT_DESCRIPTIONS[ctx],
    ]),
  )
}

function generateActionsTable(): string {
  const actionInfo: Record<string, { keys: string[]; context: string }> = {}
  for (const block of DEFAULT_BINDINGS) {
    for (const [key, action] of Object.entries(block.bindings)) {
      if (action) {
        if (!actionInfo[action]) {
          actionInfo[action] = { keys: [], context: block.context }
        }
        actionInfo[action].keys.push(key)
      }
    }
  }

  return markdownTable(
    ['Action', 'Default Key(s)', 'Context'],
    KEYBINDING_ACTIONS.map(action => {
      const info = actionInfo[action]
      const keys = info ? info.keys.map(k => `\`${k}\``).join(', ') : '(none)'
      const context = info ? info.context : inferContextFromAction(action)
      return [`\`${action}\``, keys, context]
    }),
  )
}

const PREFIX_TO_CONTEXT: Record<string, string> = {
  app: 'Global',
  history: 'Global or Chat',
  chat: 'Chat',
  autocomplete: 'Autocomplete',
  confirm: 'Confirmation',
  tabs: 'Tabs',
  transcript: 'Transcript',
  historySearch: 'HistorySearch',
  task: 'Task',
  theme: 'ThemePicker',
  help: 'Help',
  attachments: 'Attachments',
  footer: 'Footer',
  messageSelector: 'MessageSelector',
  diff: 'DiffDialog',
  modelPicker: 'ModelPicker',
  select: 'Select',
  permission: 'Confirmation',
}

function inferContextFromAction(action: string): string {
  const prefix = action.split(':')[0]
  return PREFIX_TO_CONTEXT[prefix ?? ''] ?? 'Unknown'
}

function generateReservedShortcuts(): string {
  const lines: string[] = []

  lines.push('### Non-rebindable (errors)')
  for (const s of NON_REBINDABLE) {
    lines.push(`- \`${s.key}\` — ${s.reason}`)
  }

  lines.push('')
  lines.push('### Terminal reserved (errors/warnings)')
  for (const s of TERMINAL_RESERVED) {
    lines.push(
      `- \`${s.key}\` — ${s.reason} (${s.severity === 'error' ? 'will not work' : 'may conflict'})`,
    )
  }

  lines.push('')
  lines.push('### macOS reserved (errors)')
  for (const s of MACOS_RESERVED) {
    lines.push(`- \`${s.key}\` — ${s.reason}`)
  }

  return lines.join('\n')
}

export function registerKeybindingsSkill(): void {
  let staticSections:
    | {
        reservedShortcuts: string
        contextsTable: string
        actionsTable: string
      }
    | undefined

  registerBundledSkillDir({
    name: 'keybindings-help',
    skillMd,
    description: `Use when the user wants to customize keyboard shortcuts, rebind keys, add chord bindings, or modify ${globalConfigDir()}/keybindings.json. Examples: "rebind ctrl+s", "add a chord shortcut", "change the submit key", "customize keybindings".`,
    appendArguments: false,
    prepare(args) {
      const kbPath = `${globalConfigDir()}/keybindings.json`
      staticSections ??= {
        reservedShortcuts: generateReservedShortcuts(),
        contextsTable: generateContextsTable(),
        actionsTable: generateActionsTable(),
      }
      return {
        kbPath,
        ...staticSections,
        userRequestSection: args ? `## User Request\n\n${args}` : '',
      }
    },
  })
}

function markdownTable(headers: string[], rows: string[][]): string {
  const separator = headers.map(() => '---')
  return [
    `| ${headers.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...rows.map(row => `| ${row.join(' | ')} |`),
  ].join('\n')
}
