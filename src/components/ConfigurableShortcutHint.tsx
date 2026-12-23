import * as React from 'react'
import type {
  KeybindingAction,
  KeybindingContextName,
} from '../keybindings/types.js'
import { useShortcutDisplay } from '../keybindings/useShortcutDisplay.js'
import { KeyboardShortcutHint } from './design-system/KeyboardShortcutHint.js'

type Props = {
  action: KeybindingAction
  context: KeybindingContextName
  description: string
  parens?: boolean
  bold?: boolean
}

/**
 * KeyboardShortcutHint that displays the user-configured shortcut,
 * falling back to the action's shipped default binding.
 */
export function ConfigurableShortcutHint({
  action,
  context,
  description,
  parens,
  bold,
}: Props): React.ReactNode {
  const shortcut = useShortcutDisplay(action, context)
  return (
    <KeyboardShortcutHint
      shortcut={shortcut}
      action={description}
      parens={parens}
      bold={bold}
    />
  )
}
