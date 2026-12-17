import chalk from 'chalk'
import type { UUID } from 'crypto'
import * as React from 'react'
import type { CommandResultDisplay } from '../../commands.js'
import { Select } from '../../components/CustomSelect/select.js'
import { Dialog } from '../../components/design-system/Dialog.js'
import { COMMON_HELP_ARGS, COMMON_INFO_ARGS } from '../../constants/xml.js'
import { Box, Text } from '../../ink.js'

import type { LocalJSXCommandOnDone } from '../../types/command.js'
import {
  applySessionTag,
  planSessionTagToggle,
  removeSessionTag,
} from './sessionTagModel.js'

function ConfirmRemoveTag({
  tagName,
  onConfirm,
  onCancel,
}: {
  tagName: string
  onConfirm: () => void
  onCancel: () => void
}): React.ReactNode {
  return (
    <Dialog
      title="Remove tag?"
      subtitle={`Current tag: #${tagName}`}
      onCancel={onCancel}
      color="warning"
    >
      <Box flexDirection="column" gap={1}>
        <Text>This will remove the tag from the current session.</Text>
        <Select<'yes' | 'no'>
          onChange={value => (value === 'yes' ? onConfirm() : onCancel())}
          options={[
            { label: 'Yes, remove tag', value: 'yes' },
            { label: 'No, keep tag', value: 'no' },
          ]}
        />
      </Box>
    </Dialog>
  )
}

function ToggleTagAndClose({
  tagName,
  onDone,
}: {
  tagName: string
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}): React.ReactNode {
  const [showConfirm, setShowConfirm] = React.useState(false)
  const [sessionId, setSessionId] = React.useState<UUID | null>(null)
  const [normalizedTag, setNormalizedTag] = React.useState('')

  React.useEffect(() => {
    const plan = planSessionTagToggle(tagName)

    if (plan.kind === 'error') {
      onDone(plan.message, { display: 'system' })
      return
    }

    setNormalizedTag(plan.normalizedTag)
    setSessionId(plan.sessionId)

    if (plan.kind === 'confirm-remove') {
      setShowConfirm(true)
    } else {
      void (async () => {
        const message = await applySessionTag(
          plan.sessionId,
          plan.normalizedTag,
        )
        onDone(message, { display: 'system' })
      })()
    }
  }, [tagName, onDone])

  if (showConfirm && sessionId) {
    return (
      <ConfirmRemoveTag
        tagName={normalizedTag}
        onConfirm={async () => {
          const message = await removeSessionTag(sessionId, normalizedTag)
          onDone(message, { display: 'system' })
        }}
        onCancel={() => {
          onDone(`Kept tag ${chalk.cyan(`#${normalizedTag}`)}`, {
            display: 'system',
          })
        }}
      />
    )
  }

  return null
}

function ShowHelp({
  onDone,
}: {
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}): React.ReactNode {
  React.useEffect(() => {
    onDone(
      `Usage: /tag <tag-name>

Toggle a searchable tag on the current session.
Run the same command again to remove the tag.
Tags are displayed after the branch name in /resume and can be searched with /.

Examples:
  /tag bugfix        # Add tag
  /tag bugfix        # Remove tag (toggle)
  /tag feature-auth
  /tag wip`,
      { display: 'system' },
    )
  }, [onDone])

  return null
}

export async function call(
  onDone: LocalJSXCommandOnDone,
  _context: unknown,
  args?: string,
): Promise<React.ReactNode> {
  args = args?.trim() || ''

  if (COMMON_INFO_ARGS.includes(args) || COMMON_HELP_ARGS.includes(args)) {
    return <ShowHelp onDone={onDone} />
  }

  if (!args) {
    return <ShowHelp onDone={onDone} />
  }

  return <ToggleTagAndClose tagName={args} onDone={onDone} />
}
