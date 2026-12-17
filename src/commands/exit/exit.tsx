import * as React from 'react'
import { ExitFlow } from '../../components/ExitFlow.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import {
  getRandomGoodbyeMessage,
  shutdownForPromptExit,
} from '../../utils/exitFlow.js'
import { getCurrentWorktreeSession } from '../../utils/worktree.js'

export async function call(
  onDone: LocalJSXCommandOnDone,
): Promise<React.ReactNode> {
  const showWorktree = getCurrentWorktreeSession() !== null

  if (showWorktree) {
    return (
      <ExitFlow
        showWorktree={showWorktree}
        onDone={onDone}
        onCancel={() => onDone()}
      />
    )
  }

  onDone(getRandomGoodbyeMessage())
  await shutdownForPromptExit()
  return null
}
