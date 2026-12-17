import * as React from 'react'
import { useMainLoopModel } from '../../hooks/useMainLoopModel.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import {
  EFFORT_COMMON_HELP_ARGS,
  EFFORT_HELP_TEXT,
  executeEffort,
  showCurrentEffort,
} from './effortModel.js'

export { executeEffort, showCurrentEffort } from './effortModel.js'

function ShowCurrentEffort({
  onDone,
}: {
  onDone: (result: string) => void
}): React.ReactNode {
  const model = useMainLoopModel()
  const { message } = showCurrentEffort(model)
  onDone(message)
  return null
}

function ApplyEffortAndClose({
  args,
  onDone,
}: {
  args: string
  onDone: (result: string) => void
}): React.ReactNode {
  const model = useMainLoopModel()
  React.useEffect(() => {
    onDone(executeEffort(args, model).message)
  }, [args, model, onDone])
  return null
}

export async function call(
  onDone: LocalJSXCommandOnDone,
  _context: unknown,
  args?: string,
): Promise<React.ReactNode> {
  args = args?.trim() || ''

  if (EFFORT_COMMON_HELP_ARGS.includes(args)) {
    onDone(EFFORT_HELP_TEXT)
    return
  }

  if (!args || args === 'current' || args === 'status') {
    return <ShowCurrentEffort onDone={onDone} />
  }

  return <ApplyEffortAndClose args={args} onDone={onDone} />
}
