import React, { useMemo, useState } from 'react'
import type {
  CommandResultDisplay,
  LocalJSXCommandContext,
} from '../../commands.js'
import { Select } from '../../components/CustomSelect/select.js'
import { Dialog } from '../../components/design-system/Dialog.js'

import { useClaudeAiLimits } from '../../services/claudeAiLimitsHook.js'
import type { ToolUseContext } from '../../Tool.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import { call as extraUsageCall } from '../extra-usage/extra-usage.js'
import { call as upgradeCall } from '../upgrade/upgrade.js'
import {
  buildRateLimitOptions,
  type RateLimitOptionsMenuOptionType,
} from './rateLimitOptionsModel.js'

type RateLimitOptionsMenuProps = {
  onDone: (
    result?: string,
    options?:
      | {
          display?: CommandResultDisplay | undefined
        }
      | undefined,
  ) => void
  context: ToolUseContext & LocalJSXCommandContext
}

function RateLimitOptionsMenu({
  onDone,
  context,
}: RateLimitOptionsMenuProps): React.ReactNode {
  const [subCommandJSX, setSubCommandJSX] = useState<React.ReactNode>(null)
  const claudeAiLimits = useClaudeAiLimits()

  const options = useMemo(
    () =>
      buildRateLimitOptions({
        overageStatus: claudeAiLimits.overageStatus,
        overageDisabledReason: claudeAiLimits.overageDisabledReason,
      }),
    [claudeAiLimits.overageStatus, claudeAiLimits.overageDisabledReason],
  )

  function handleCancel(): void {
    onDone(undefined, { display: 'skip' })
  }

  function handleSelect(value: RateLimitOptionsMenuOptionType): void {
    if (value === 'upgrade') {
      void upgradeCall(onDone, context).then(jsx => {
        if (jsx) {
          setSubCommandJSX(jsx)
        }
      })
    } else if (value === 'extra-usage') {
      void extraUsageCall(onDone, context).then(jsx => {
        if (jsx) {
          setSubCommandJSX(jsx)
        }
      })
    } else if (value === 'cancel') {
      handleCancel()
    }
  }

  if (subCommandJSX) {
    return subCommandJSX
  }

  return (
    <Dialog
      title="What do you want to do?"
      onCancel={handleCancel}
      color="suggestion"
    >
      <Select<RateLimitOptionsMenuOptionType>
        options={options}
        onChange={handleSelect}
        visibleOptionCount={options.length}
      />
    </Dialog>
  )
}

export async function call(
  onDone: LocalJSXCommandOnDone,
  context: ToolUseContext & LocalJSXCommandContext,
): Promise<React.ReactNode> {
  return <RateLimitOptionsMenu onDone={onDone} context={context} />
}
