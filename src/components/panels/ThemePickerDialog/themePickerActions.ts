import type { ThemeName, ThemeSetting } from '../../../utils/theme.js'
import {
  getColorModuleUnavailableReason,
  getSyntaxTheme,
} from '../../StructuredDiff/colorDiff.js'

export type ThemePickerOption = { label: string; value: ThemeSetting }

export function getThemePickerOptions(): ThemePickerOption[] {
  return [
    { label: 'Dark mode', value: 'dark' },
    { label: 'Light mode', value: 'light' },
    {
      label: 'Dark mode (colorblind-friendly)',
      value: 'dark-daltonized',
    },
    {
      label: 'Light mode (colorblind-friendly)',
      value: 'light-daltonized',
    },
    {
      label: 'Dark mode (ANSI colors only)',
      value: 'dark-ansi',
    },
    {
      label: 'Light mode (ANSI colors only)',
      value: 'light-ansi',
    },
  ]
}

export function getThemeSyntaxState(theme: ThemeName): {
  colorModuleUnavailableReason: ReturnType<
    typeof getColorModuleUnavailableReason
  >
  syntaxTheme: ReturnType<typeof getSyntaxTheme>
  canToggleSyntaxHighlighting: boolean
} {
  const colorModuleUnavailableReason = getColorModuleUnavailableReason()
  const syntaxTheme =
    colorModuleUnavailableReason === null ? getSyntaxTheme(theme) : null
  return {
    colorModuleUnavailableReason,
    syntaxTheme,
    canToggleSyntaxHighlighting: colorModuleUnavailableReason === null,
  }
}

export function getSyntaxHighlightingStatusText({
  colorModuleUnavailableReason,
  syntaxHighlightingDisabled,
  syntaxTheme,
  syntaxToggleShortcut,
}: {
  colorModuleUnavailableReason: ReturnType<
    typeof getColorModuleUnavailableReason
  >
  syntaxHighlightingDisabled: boolean
  syntaxTheme: ReturnType<typeof getSyntaxTheme>
  syntaxToggleShortcut: string
}): string {
  return colorModuleUnavailableReason === 'settings'
    ? 'Syntax highlighting disabled (syntaxHighlightingDisabled: true in settings)'
    : syntaxHighlightingDisabled
      ? `Syntax highlighting disabled (${syntaxToggleShortcut} to enable)`
      : syntaxTheme
        ? `Syntax theme: ${syntaxTheme.theme}${syntaxTheme.source ? ` (from ${syntaxTheme.source})` : ''} (${syntaxToggleShortcut} to disable)`
        : `Syntax highlighting enabled (${syntaxToggleShortcut} to disable)`
}
