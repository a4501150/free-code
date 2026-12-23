import React from 'react'
import {
  getRandomGoodbyeMessage,
  shutdownForPromptExit,
} from '../utils/exitFlow.js'
import { WorktreeExitDialog } from './WorktreeExitDialog.js'

type Props = {
  onDone: (message?: string) => void
  onCancel?: () => void
  showWorktree: boolean
}

export function ExitFlow({
  showWorktree,
  onDone,
  onCancel,
}: Props): React.ReactNode {
  async function onExit(resultMessage?: string) {
    onDone(resultMessage ?? getRandomGoodbyeMessage())
    await shutdownForPromptExit()
  }

  if (showWorktree) {
    return <WorktreeExitDialog onDone={onExit} onCancel={onCancel} />
  }

  return null
}
