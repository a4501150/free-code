import React, { useEffect, useState } from 'react'
import type { CommandResultDisplay } from 'src/commands.js'

import { Box, Text } from '../ink.js'
import { Select } from './CustomSelect/select.js'
import { Dialog } from './design-system/Dialog.js'
import { Spinner } from './Spinner.js'
import {
  getActiveWorktreeSession,
  getWorktreeExitOptions,
  getWorktreeExitSubtitle,
  getWorktreeKeptMessage,
  getWorktreeRemovedMessage,
  keepWorktreeSession,
  loadWorktreeChanges,
  removeWorktreeSession,
} from './WorktreeExitDialogModel.js'

type Props = {
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  onCancel?: () => void
}

export function WorktreeExitDialog({
  onDone,
  onCancel,
}: Props): React.ReactNode {
  const [status, setStatus] = useState<
    'loading' | 'asking' | 'keeping' | 'removing' | 'done'
  >('loading')
  const [changes, setChanges] = useState<string[]>([])
  const [commitCount, setCommitCount] = useState<number>(0)
  const [resultMessage, setResultMessage] = useState<string | undefined>()
  const worktreeSession = getActiveWorktreeSession()

  useEffect(() => {
    async function loadChanges() {
      const { changes: changeLines, commitCount: count } =
        await loadWorktreeChanges(worktreeSession)
      setChanges(changeLines)
      setCommitCount(count)

      if (worktreeSession) {
        if (changeLines.length === 0 && count === 0) {
          setStatus('removing')
          void removeWorktreeSession(worktreeSession)
            .then(outcome => {
              setResultMessage(
                outcome.ok
                  ? 'Worktree removed (no changes)'
                  : 'Worktree cleanup failed, exiting anyway',
              )
            })
            .then(() => {
              setStatus('done')
            })
          return
        } else {
          setStatus('asking')
        }
      }
    }
    void loadChanges()
    // eslint-disable-next-line react-hooks/exhaustive-deps
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentional
  }, [worktreeSession])

  useEffect(() => {
    if (status === 'done') {
      onDone(resultMessage)
    }
  }, [status, onDone, resultMessage])

  if (!worktreeSession) {
    onDone('No active worktree session found', { display: 'system' })
    return null
  }

  if (status === 'loading' || status === 'done') {
    return null
  }

  async function handleSelect(value: string) {
    if (!worktreeSession) return

    if (value === 'keep' || value === 'keep-with-tmux') {
      setStatus('keeping')
      await keepWorktreeSession(worktreeSession)
      setResultMessage(
        getWorktreeKeptMessage(worktreeSession, { killTmux: false }),
      )
      setStatus('done')
    } else if (value === 'keep-kill-tmux') {
      setStatus('keeping')
      await keepWorktreeSession(worktreeSession, { killTmux: true })
      setResultMessage(
        getWorktreeKeptMessage(worktreeSession, { killTmux: true }),
      )
      setStatus('done')
    } else if (value === 'remove' || value === 'remove-with-tmux') {
      setStatus('removing')
      const outcome = await removeWorktreeSession(worktreeSession, {
        killTmux: true,
      })
      if (!outcome.ok) {
        setResultMessage('Worktree cleanup failed, exiting anyway')
        setStatus('done')
        return
      }
      setResultMessage(
        getWorktreeRemovedMessage(worktreeSession, {
          commitCount,
          changeCount: changes.length,
          hasTmux: Boolean(worktreeSession.tmuxSessionName),
        }),
      )
      setStatus('done')
    }
  }

  if (status === 'keeping') {
    return (
      <Box flexDirection="row" marginY={1}>
        <Spinner />
        <Text>Keeping worktree…</Text>
      </Box>
    )
  }

  if (status === 'removing') {
    return (
      <Box flexDirection="row" marginY={1}>
        <Spinner />
        <Text>Removing worktree…</Text>
      </Box>
    )
  }

  const hasUncommitted = changes.length > 0
  const hasCommits = commitCount > 0

  const subtitle = getWorktreeExitSubtitle(worktreeSession, {
    changeCount: changes.length,
    commitCount,
  })

  function handleCancel() {
    if (onCancel) {
      onCancel()
      return
    }
    void handleSelect('keep')
  }

  const { options, defaultValue } = getWorktreeExitOptions(worktreeSession, {
    hasUncommitted,
    hasCommits,
  })

  return (
    <Dialog
      title="Exiting worktree session"
      subtitle={subtitle}
      onCancel={handleCancel}
    >
      <Select
        defaultFocusValue={defaultValue}
        options={options}
        onChange={handleSelect}
      />
    </Dialog>
  )
}
