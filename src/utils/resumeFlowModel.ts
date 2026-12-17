import { getOriginalCwd } from '../bootstrap/state.js'
import { setClipboard } from '../ink/termio/osc.js'
import type { LogOption } from '../types/logs.js'
import { getWorktreePaths } from './getWorktreePaths.js'
import { logError } from './log.js'
import { getSessionIdFromLog, isCustomTitleEnabled } from './sessionStorage.js'

export function parsePrIdentifier(value: string): number | null {
  const directNumber = parseInt(value, 10)
  if (!isNaN(directNumber) && directNumber > 0) {
    return directNumber
  }
  const urlMatch = value.match(/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)/)
  if (urlMatch?.[1]) {
    return parseInt(urlMatch[1], 10)
  }
  return null
}

export function filterResumeConversationLogs(
  logs: LogOption[],
  filterByPr: boolean | number | string | undefined,
): LogOption[] {
  let result = logs.filter(l => !l.isSidechain)
  if (filterByPr !== undefined) {
    if (filterByPr === true) {
      result = result.filter(l => l.prNumber !== undefined)
    } else if (typeof filterByPr === 'number') {
      result = result.filter(l => l.prNumber === filterByPr)
    } else if (typeof filterByPr === 'string') {
      const prNumber = parsePrIdentifier(filterByPr)
      if (prNumber !== null) {
        result = result.filter(l => l.prNumber === prNumber)
      }
    }
  }
  return result
}

export function filterResumableSessions(
  logs: LogOption[],
  currentSessionId: string,
): LogOption[] {
  return logs.filter(
    l => !l.isSidechain && getSessionIdFromLog(l) !== currentSessionId,
  )
}

export async function copyCrossProjectCommand(command: string): Promise<void> {
  const raw = await setClipboard(command)
  if (raw) process.stdout.write(raw)
}

export function buildCrossProjectResumeMessage(command: string): string {
  return [
    '',
    'This conversation is from a different directory.',
    '',
    'To resume, run:',
    `  ${command}`,
    '',
    '(Command copied to clipboard)',
    '',
  ].join('\n')
}

export function exitResumeProcess(code: number): void {
  // eslint-disable-next-line custom-rules/no-process-exit
  process.exit(code)
}

export async function loadResumeWorktreePaths(): Promise<string[]> {
  try {
    return await getWorktreePaths(getOriginalCwd())
  } catch (error) {
    logError(error)
    return []
  }
}
