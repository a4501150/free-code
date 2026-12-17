import * as React from 'react'
import { useState } from 'react'
import { Box, Text } from '../../ink.js'
import { formatChannelEntry } from '../../utils/channelFormatting.js'
import { buildChannelsNoticeModel } from './channelsNoticeModel.js'

export function ChannelsNotice(): React.ReactNode {
  // Snapshot all reads at mount. This notice enters scrollback immediately
  // after the logo; any re-render past that point forces a full terminal
  // reset, so these must be captured once so a later re-render cannot flip
  // branches.
  const [model] = useState(buildChannelsNoticeModel)
  if (model.channels.length === 0) return null

  // "Listening for" not "active" — at this point we only know the allowlist
  // was set. Server connection, capability declaration, and whether the name
  // even matches a configured MCP server are all still unknown.
  return (
    <Box paddingLeft={2} flexDirection="column">
      <Text color="error">
        Listening for channel messages from: {model.list}
      </Text>
      <Text dimColor>
        Experimental · inbound messages will be pushed into this session, this
        carries prompt injection risks. Restart Claude Code without {model.flag}{' '}
        to disable.
      </Text>
      {model.unmatched.map(u => (
        <Text key={`${formatChannelEntry(u.entry)}:${u.why}`} color="warning">
          {formatChannelEntry(u.entry)} · {u.why}
        </Text>
      ))}
    </Box>
  )
}
