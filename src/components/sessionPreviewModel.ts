import type { UUID } from 'crypto'
import { getAllBaseTools } from '../tools.js'
import type { LogOption } from '../types/logs.js'
import {
  getSessionIdFromLog,
  isLiteLog,
  loadFullLog,
} from '../utils/sessionStorage.js'

export function needsFullLog(log: LogOption): boolean {
  return isLiteLog(log)
}

export async function loadPreviewFullLog(
  log: LogOption,
): Promise<LogOption | null> {
  return isLiteLog(log) ? loadFullLog(log) : null
}

export function buildSessionPreviewModel(
  log: LogOption,
  fullLog: LogOption | null,
) {
  const displayLog = fullLog ?? log
  return {
    isLoading: isLiteLog(log) && fullLog === null,
    displayLog,
    conversationId: getSessionIdFromLog(displayLog) || ('' as UUID),
    // No permissions needed for the read-only view.
    tools: getAllBaseTools(),
  }
}
