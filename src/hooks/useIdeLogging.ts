import { useEffect } from 'react'

import { z } from 'zod/v4'
import type { MCPServerConnection } from '../services/mcp/types.js'
import { getConnectedIdeClient } from '../utils/ide.js'
const LogEventParamsSchema = z.object({
  eventName: z.string(),
  eventData: z.object({}).passthrough(),
})

export function useIdeLogging(mcpClients: MCPServerConnection[]): void {
  useEffect(() => {
    if (!mcpClients.length) {
      return
    }

    const ideClient = getConnectedIdeClient(mcpClients)
    if (ideClient) {
      ideClient.client.setNotificationHandler(
        'log_event',
        { params: LogEventParamsSchema },
        params => {
          const { eventName, eventData } = params
        },
      )
    }
  }, [mcpClients])
}
