import * as React from 'react'
import { useEffect } from 'react'
import { Box, Text } from '../../ink.js'
import {
  validatePluginAndFormat,
  VALIDATE_PLUGIN_USAGE_TEXT,
} from './pluginValidationModel.js'

type Props = {
  onComplete: (result?: string) => void
  path?: string
}

export function ValidatePlugin({ onComplete, path }: Props): React.ReactNode {
  useEffect(() => {
    async function runValidation() {
      if (!path) {
        onComplete(VALIDATE_PLUGIN_USAGE_TEXT)
        return
      }

      onComplete(await validatePluginAndFormat(path))
    }

    void runValidation()
  }, [onComplete, path])

  return (
    <Box flexDirection="column">
      <Text>Running validation...</Text>
    </Box>
  )
}
