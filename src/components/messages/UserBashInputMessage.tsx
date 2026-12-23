import type { DomainUserTextBlock } from '../../types/domain.js'
import * as React from 'react'
import { Box, Text } from '../../ink.js'
import { RawAnsi } from '../../ink/components/RawAnsi.js'
import { extractTag } from '../../utils/messages.js'
import { PTY_PANEL_MARGIN } from '../../utils/shell/ptyScreen.js'
import { ptyPanelFrame } from '../shell/ptyPanelFrame.js'

type Props = {
  addMargin: boolean
  param: DomainUserTextBlock
  /**
   * Frozen final VT frame from an interactive (`!`) run: the row renders as
   * the run's boxed panel, kept read-only (no focus, no key forwarding),
   * instead of the bare command bar.
   */
  screen?: { cols: number; lines: string[] }
}

export function UserBashInputMessage({
  param: { text },
  addMargin,
  screen,
}: Props): React.ReactNode {
  const input = extractTag(text, 'bash-input')
  if (!input) {
    return null
  }
  if (screen) {
    return (
      <Box
        flexDirection="column"
        marginLeft={PTY_PANEL_MARGIN}
        marginTop={addMargin ? 1 : 0}
      >
        <RawAnsi
          lines={ptyPanelFrame({
            cols: screen.cols,
            lines: screen.lines,
            topLabel: `! ${input}`,
            // Neutral label: the frame freezes on interrupt and Ctrl+B
            // backgrounding too; the exit status lives in the row below.
            bottomLabel: 'read-only',
          })}
          width={screen.cols + 2}
        />
      </Box>
    )
  }
  return (
    <Box
      flexDirection="row"
      marginTop={addMargin ? 1 : 0}
      backgroundColor="bashMessageBackgroundColor"
      paddingRight={1}
    >
      <Text color="bashBorder">! </Text>
      <Text color="text">{input}</Text>
    </Box>
  )
}
