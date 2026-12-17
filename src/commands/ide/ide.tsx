import React, { useCallback, useEffect, useState } from 'react'

import type {
  CommandResultDisplay,
  LocalJSXCommandContext,
} from '../../commands.js'
import { Select } from '../../components/CustomSelect/index.js'
import { Dialog } from '../../components/design-system/Dialog.js'
import {
  IDECommandFlow as IDECommandFlowPanel,
  type IDECommandFlowProps as PanelIDECommandFlowProps,
} from '../../components/panels/IdeDialog/IDECommandFlow.js'
import { useAppState, useSetAppState } from '../../state/AppState.js'
import { detectIDEs, detectRunningIDEs } from '../../utils/ide.js'
import type { DetectedIDEInfo, IdeType } from '../../utils/ide.js'
import {
  buildIDEOpenSelectionOptions,
  buildRunningIDEOptions,
  canInstallExtensionOnRunningIdes,
  findCurrentIDE,
  findIDEOpenSelection,
  getIDEInstallSuccessMessage,
  getIDEOpenDefaultValue,
  getIdeOpenTarget,
  getRunningIDEDefaultValue,
  openProjectInIDE,
  splitAvailableIDEs,
} from './ideCommandModel.js'

export { formatWorkspaceFolders } from '../../components/panels/IdeDialog/IDECommandFlow.js'

type IDEOpenSelectionProps = {
  availableIDEs: DetectedIDEInfo[]
  onSelectIDE: (ide?: DetectedIDEInfo) => void
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}

function IDEOpenSelection({
  availableIDEs,
  onSelectIDE,
  onDone,
}: IDEOpenSelectionProps): React.ReactNode {
  const [selectedValue, setSelectedValue] = useState(() =>
    getIDEOpenDefaultValue(availableIDEs),
  )

  const handleSelectIDE = useCallback(
    (value: string) => {
      onSelectIDE(findIDEOpenSelection(availableIDEs, value))
    },
    [availableIDEs, onSelectIDE],
  )

  const options = buildIDEOpenSelectionOptions(availableIDEs)

  function handleCancel(): void {
    onDone('IDE selection cancelled', { display: 'system' })
  }

  return (
    <Dialog
      title="Select an IDE to open the project"
      onCancel={handleCancel}
      color="ide"
    >
      <Select
        defaultValue={selectedValue}
        defaultFocusValue={selectedValue}
        options={options}
        onChange={value => {
          setSelectedValue(value)
          handleSelectIDE(value)
        }}
      />
    </Dialog>
  )
}

function RunningIDESelector({
  runningIDEs,
  onSelectIDE,
  onDone,
}: {
  runningIDEs: IdeType[]
  onSelectIDE: (ide: IdeType) => void
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}): React.ReactNode {
  const [selectedValue, setSelectedValue] = useState<IdeType | ''>(() =>
    getRunningIDEDefaultValue(runningIDEs),
  )

  const handleSelectIDE = useCallback(
    (value: string) => {
      onSelectIDE(value as IdeType)
    },
    [onSelectIDE],
  )

  const options = buildRunningIDEOptions(runningIDEs)

  function handleCancel(): void {
    onDone('IDE selection cancelled', { display: 'system' })
  }

  return (
    <Dialog
      title="Select IDE to install extension"
      onCancel={handleCancel}
      color="ide"
    >
      <Select
        defaultFocusValue={selectedValue}
        options={options}
        onChange={value => {
          setSelectedValue(value)
          handleSelectIDE(value)
        }}
      />
    </Dialog>
  )
}

function InstallOnMount({
  ide,
  onInstall,
}: {
  ide: IdeType
  onInstall: (ide: IdeType) => void
}): React.ReactNode {
  useEffect(() => {
    onInstall(ide)
  }, [ide, onInstall])
  return null
}

export async function call(
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void,
  context: LocalJSXCommandContext,
  args: string,
): Promise<React.ReactNode | null> {
  const {
    options: { dynamicMcpConfig },
    onChangeDynamicMcpConfig,
  } = context

  if (args?.trim() === 'open') {
    const { targetPath, hasWorktreeSession } = getIdeOpenTarget()

    const detectedIDEs = await detectIDEs(true)
    const { availableIDEs } = splitAvailableIDEs(detectedIDEs)

    if (availableIDEs.length === 0) {
      onDone('No IDEs with Claude Code extension detected.')
      return null
    }

    return (
      <IDEOpenSelection
        availableIDEs={availableIDEs}
        onSelectIDE={async (selectedIDE?: DetectedIDEInfo) => {
          if (!selectedIDE) {
            onDone('No IDE selected.')
            return
          }

          onDone(
            await openProjectInIDE({
              selectedIDE,
              targetPath,
              hasWorktreeSession,
            }),
          )
        }}
        onDone={() => {
          onDone('Exited without opening IDE', { display: 'system' })
        }}
      />
    )
  }

  const detectedIDEs = await detectIDEs(true)

  if (
    canInstallExtensionOnRunningIdes({
      detectedCount: detectedIDEs.length,
      hasInstallHandler: !!context.onInstallIDEExtension,
    })
  ) {
    const runningIDEs = await detectRunningIDEs()

    const onInstall = (ide: IdeType) => {
      if (context.onInstallIDEExtension) {
        context.onInstallIDEExtension(ide)
        // The completion message will be shown after installation
        onDone(getIDEInstallSuccessMessage(ide))
      }
    }

    if (runningIDEs.length > 1) {
      return (
        <RunningIDESelector
          runningIDEs={runningIDEs}
          onSelectIDE={onInstall}
          onDone={() => {
            onDone('No IDE selected.', { display: 'system' })
          }}
        />
      )
    } else if (runningIDEs.length === 1) {
      return <InstallOnMount ide={runningIDEs[0]!} onInstall={onInstall} />
    }
  }

  const { availableIDEs, unavailableIDEs } = splitAvailableIDEs(detectedIDEs)

  const currentIDE = await findCurrentIDE(availableIDEs, dynamicMcpConfig)

  return (
    <IDECommandFlow
      availableIDEs={availableIDEs}
      unavailableIDEs={unavailableIDEs}
      currentIDE={currentIDE}
      dynamicMcpConfig={dynamicMcpConfig}
      onChangeDynamicMcpConfig={onChangeDynamicMcpConfig}
      onDone={onDone}
    />
  )
}

type IDECommandFlowHostProps = Omit<
  PanelIDECommandFlowProps,
  'ideClient' | 'onRemoveIdeClient'
>

/**
 * REPL host adapter for the IDE command flow: reads the 'ide' MCP client
 * from the app store and wires the client-removal store write behind a typed
 * callback for the host-agnostic panel.
 */
function IDECommandFlow(props: IDECommandFlowHostProps): React.ReactNode {
  const ideClient = useAppState(s => s.mcp.clients.find(c => c.name === 'ide'))
  const setAppState = useSetAppState()
  const onRemoveIdeClient = useCallback(
    () =>
      setAppState(prev => ({
        ...prev,
        mcp: {
          ...prev.mcp,
          clients: prev.mcp.clients.filter(c => c.name !== 'ide'),
          tools: prev.mcp.tools.filter(t => !t.name?.startsWith('mcp__ide__')),
          commands: prev.mcp.commands.filter(
            c => !c.name?.startsWith('mcp__ide__'),
          ),
        },
      })),
    [setAppState],
  )
  return (
    <IDECommandFlowPanel
      {...props}
      ideClient={ideClient}
      onRemoveIdeClient={onRemoveIdeClient}
    />
  )
}
