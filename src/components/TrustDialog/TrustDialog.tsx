import React from 'react'

import type { Command } from '../../commands.js'
import { useExitOnCtrlCDWithKeybindings } from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box, Link, Text } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import { Select } from '../CustomSelect/index.js'
import { PermissionDialog } from '../permissions/PermissionDialog.js'
import {
  acceptWorkspaceTrust,
  buildTrustDialogModel,
  shutdownTrustDialog,
} from './trustDialogModel.js'

type Props = {
  onDone(): void
  commands?: Command[]
}

export function TrustDialog({ onDone, commands }: Props): React.ReactNode {
  const model = buildTrustDialogModel(commands)

  function onChange(value: 'enable_all' | 'exit') {
    if (value === 'exit') {
      shutdownTrustDialog(1)
      return
    }

    acceptWorkspaceTrust()
    onDone()
  }

  // Default onExit is useApp().exit() → Ink.unmount(), which tears down the
  // React tree but never calls onDone(). showSetupScreens() in
  // interactiveHelpers.tsx awaits a Promise that only resolves via onDone,
  // so the default would hang the await forever. With keybinding
  // customization enabled, the chokidar watcher (persistent: true) keeps the
  // event loop alive and the process freezes. Explicitly exit 1 like "No".
  const exitState = useExitOnCtrlCDWithKeybindings(() => {
    shutdownTrustDialog(1)
  })

  useKeybinding(
    'confirm:no',
    () => {
      shutdownTrustDialog(0)
    },
    { context: 'Confirmation' },
  )

  if (model.hasTrustDialogAccepted) {
    setTimeout(onDone)
    return null
  }

  return (
    <PermissionDialog
      color="warning"
      titleColor="warning"
      title="Accessing workspace:"
    >
      <Box flexDirection="column" gap={1} paddingTop={1}>
        <Text bold>{model.cwd}</Text>

        <Text>
          Quick safety check: Is this a project you created or one you trust?
          (Like your own code, a well-known open source project, or work from
          your team). If not, take a moment to review what{"'"}s in this folder
          first.
        </Text>
        <Text>
          Claude Code{"'"}ll be able to read, edit, and execute files here.
        </Text>

        <Text dimColor>
          <Link url="https://code.claude.com/docs/en/security">
            Security guide
          </Link>
        </Text>

        <Select
          options={[
            { label: 'Yes, I trust this folder', value: 'enable_all' },
            { label: 'No, exit', value: 'exit' },
          ]}
          onChange={value => onChange(value as 'enable_all' | 'exit')}
          onCancel={() => onChange('exit')}
        />

        <Text dimColor>
          {exitState.pending ? (
            <>Press {exitState.keyName} again to exit</>
          ) : (
            <>Enter to confirm · Esc to cancel</>
          )}
        </Text>
      </Box>
    </PermissionDialog>
  )
}
