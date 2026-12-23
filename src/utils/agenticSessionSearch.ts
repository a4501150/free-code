import { readdir, stat } from 'fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'path'
import { getOriginalCwd, getSessionId } from '../bootstrap/state.js'
import { getWorktreePaths } from './getWorktreePaths.js'
import { query } from '../query.js'
import type { AppState } from '../state/AppStateStore.js'
import type { CanUseToolFn, ToolUseContext } from '../Tool.js'
import { BashTool } from '../tools/BashTool/BashTool.js'
import { FileReadTool } from '../tools/FileReadTool/FileReadTool.js'
import type { LogOption } from '../types/logs.js'
import { logForDebugging } from './debug.js'
import { createFileStateCacheWithSizeLimit } from './fileStateCache.js'
import { logError } from './log.js'
import { createUserMessage } from './messages.js'
import { getUtilityModel } from './model/model.js'
import { expandPath, sanitizePath } from './path.js'
import {
  getProjectDir,
  getProjectsDir,
  loadLogFromPath,
} from './sessionStorage.js'
import { jsonParse } from './slowOperations.js'
import { asSystemPrompt } from './systemPromptType.js'
import { validateUuid } from './uuid.js'

export type SessionSearchScope = {
  allProjects: boolean
  allWorktrees: boolean
  branch: string | null
  currentCwd: string
}

export type SessionSearchRunContext = {
  getAppState: () => AppState
  setAppState: (updater: (prev: AppState) => AppState) => void
}

const SESSION_SEARCH_SYSTEM_PROMPT = `You help the user find their past Free Code conversations. Session transcripts are stored as JSONL files on disk. Use the available tools to search them and return the matching transcripts in the requested JSON format.`

async function resolveScopeDirs(scope: SessionSearchScope): Promise<string[]> {
  const projectsDir = getProjectsDir()
  if (scope.allProjects) {
    return [projectsDir]
  }

  const cwd = scope.currentCwd || getOriginalCwd()
  if (!scope.allWorktrees) {
    return [getProjectDir(cwd)]
  }

  let worktreePaths: string[] = []
  try {
    worktreePaths = await getWorktreePaths(getOriginalCwd())
  } catch (e) {
    logForDebugging(`Session search: getWorktreePaths failed: ${e}`)
  }
  if (worktreePaths.length <= 1) {
    return [getProjectDir(cwd)]
  }

  // Mirror getStatOnlyLogsForWorktrees directory matching: exact sanitized
  // worktree prefix or a subdirectory prefix of it.
  const caseInsensitive = process.platform === 'win32'
  const indexed = worktreePaths
    .map(wt => {
      const sanitized = sanitizePath(wt)
      return {
        prefix: caseInsensitive ? sanitized.toLowerCase() : sanitized,
      }
    })
    .sort((a, b) => b.prefix.length - a.prefix.length)

  const dirs = new Set<string>()
  try {
    const entries = await readdir(projectsDir, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const name = caseInsensitive ? entry.name.toLowerCase() : entry.name
      if (indexed.some(({ prefix }) => name === prefix)) {
        dirs.add(join(projectsDir, entry.name))
      } else if (indexed.some(({ prefix }) => name.startsWith(prefix + '-'))) {
        dirs.add(join(projectsDir, entry.name))
      }
    }
  } catch (e) {
    logForDebugging(`Session search: readdir projects dir failed: ${e}`)
  }

  if (dirs.size === 0) {
    dirs.add(getProjectDir(cwd))
  }
  return [...dirs]
}

function buildSearchPrompt(
  queryText: string,
  dirs: string[],
  scope: SessionSearchScope,
): string {
  const branchLine = scope.branch
    ? `\nOnly include sessions from git branch "${scope.branch}".\n`
    : ''
  return `Find past sessions relevant to this query: ${queryText}

Session transcripts are under:
${dirs.join('\n')}
${branchLine}
Each transcript file is a .jsonl file named <sessionId>.jsonl.

Return only JSON in this format:
{"sessions": ["<absolute path to matching .jsonl transcript>", ...]}`
}

function createSearchCanUseTool(): CanUseToolFn {
  return async (tool, input) => {
    if (tool.name === FileReadTool.name) {
      return { behavior: 'allow', updatedInput: input }
    }
    if (tool.name === BashTool.name) {
      const readOnly = BashTool.isReadOnly(input as never) ?? false
      if (readOnly) {
        return { behavior: 'allow', updatedInput: input }
      }
      return {
        behavior: 'deny',
        message: 'Session search only allows read-only shell commands.',
        decisionReason: {
          type: 'other',
          reason: 'session search is read-only',
        },
      }
    }
    return {
      behavior: 'deny',
      message: `Tool ${tool.name} is not available for session search.`,
      decisionReason: {
        type: 'other',
        reason: 'not allowed in session search',
      },
    }
  }
}

function createSearchToolUseContext({
  signal,
  runContext,
}: {
  signal: AbortSignal | undefined
  runContext: SessionSearchRunContext
}): ToolUseContext {
  const abortController = new AbortController()
  if (signal) {
    if (signal.aborted) {
      abortController.abort(signal.reason)
    } else {
      signal.addEventListener(
        'abort',
        () => abortController.abort(signal.reason),
        {
          once: true,
        },
      )
    }
  }

  const tools = [BashTool, FileReadTool]
  return {
    abortController,
    options: {
      commands: [],
      debug: false,
      mainLoopModel: getUtilityModel(),
      tools,
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: true,
      agentDefinitions: { activeAgents: [], allAgents: [] },
    },
    readFileState: createFileStateCacheWithSizeLimit(200),
    getAppState: runContext.getAppState,
    setAppState: () => {},
    setAppStateForTasks: () => {},
    messages: [],
    setInProgressToolUseIDs: () => {},
    setResponseLength: () => {},
    updateFileHistoryState: () => {},
    loadedNestedMemoryPaths: new Set(),
    nestedMemoryAttachmentTriggers: new Set(),
    dynamicSkillDirTriggers: new Set(),
    preserveToolUseResults: false,
  } as unknown as ToolUseContext
}

async function runSearchQuery({
  prompt,
  signal,
  runContext,
}: {
  prompt: string
  signal: AbortSignal | undefined
  runContext: SessionSearchRunContext
}): Promise<string> {
  const toolUseContext = createSearchToolUseContext({ signal, runContext })
  let finalText = ''

  for await (const message of query({
    messages: [createUserMessage({ content: prompt })],
    systemPrompt: asSystemPrompt([SESSION_SEARCH_SYSTEM_PROMPT]),
    userContext: {},
    systemContext: {},
    canUseTool: createSearchCanUseTool(),
    toolUseContext,
    querySource: 'session_search',
    maxTurns: 50,
    skipStopHooks: true,
  })) {
    if (message.type !== 'assistant') continue
    const content = message.message.content
    if (!Array.isArray(content)) continue
    const text = content
      .map(block =>
        block.type === 'text' && 'text' in block ? block.text : '',
      )
      .filter(Boolean)
      .join('\n')
    if (text.trim()) {
      finalText = text
    }
  }
  return finalText
}

function parseSessionPaths(text: string): string[] {
  const trimmed = text.trim()
  const noFences = trimmed
    .replace(/^```[a-zA-Z]*\s*/, '')
    .replace(/```\s*$/, '')
    .trim()

  const candidates = [noFences]
  const objectMatch = noFences.match(/\{[\s\S]*\}/)
  if (objectMatch) candidates.push(objectMatch[0])
  const arrayMatch = noFences.match(/\[[\s\S]*\]/)
  if (arrayMatch) candidates.push(arrayMatch[0])

  for (const candidate of candidates) {
    try {
      const parsed = jsonParse(candidate)
      if (Array.isArray(parsed)) {
        return parsed.filter((v): v is string => typeof v === 'string')
      }
      if (
        parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { sessions?: unknown }).sessions)
      ) {
        return (parsed as { sessions: unknown[] }).sessions.filter(
          (v): v is string => typeof v === 'string',
        )
      }
    } catch {
      // try next candidate
    }
  }

  // Fallback: bare absolute .jsonl paths mentioned in prose.
  const matches = noFences.match(/\/[^\s"']+\.jsonl/g)
  return matches ?? []
}

function isInsideDir(filePath: string, dir: string): boolean {
  const rel = relative(dir, filePath)
  return !rel.startsWith('..') && !isAbsolute(rel)
}

function isAllowedTranscriptPath(
  filePath: string,
  scopeDirs: string[],
): boolean {
  if (!filePath.toLowerCase().endsWith('.jsonl')) return false
  const sessionId = basename(filePath).replace(/\.jsonl$/i, '')
  if (!validateUuid(sessionId)) return false
  return scopeDirs.some(dir => isInsideDir(filePath, dir))
}

async function resolveTranscriptPath(
  raw: string,
  scopeDirs: string[],
  allProjects: boolean,
): Promise<string | null> {
  if (!raw || !raw.trim()) return null
  let candidate = raw.trim().replace(/^["']|["']$/g, '')
  if (candidate.startsWith('~')) {
    candidate = expandPath(candidate)
  }

  if (!isAbsolute(candidate)) {
    // Model may return session IDs or relative paths instead of absolute paths.
    const baseNames = candidate.endsWith('.jsonl')
      ? [candidate]
      : [`${candidate}.jsonl`]
    for (const dir of scopeDirs) {
      for (const base of baseNames) {
        const p = resolve(dir, base)
        if (isAllowedTranscriptPath(p, scopeDirs)) {
          try {
            const st = await stat(p)
            if (st.isFile()) return p
          } catch {
            // keep looking
          }
        }
      }
    }
    return null
  }

  candidate = resolve(candidate)
  if (!isAllowedTranscriptPath(candidate, scopeDirs)) return null
  // All-projects sessions live one project-dir level below the root.
  if (allProjects) {
    const projectsRoot = scopeDirs[0]
    if (projectsRoot && dirname(dirname(candidate)) !== projectsRoot) {
      return null
    }
  } else if (!scopeDirs.includes(dirname(candidate))) {
    return null
  }
  try {
    const st = await stat(candidate)
    return st.isFile() ? candidate : null
  } catch {
    return null
  }
}

export async function agenticSessionSearch(
  queryText: string,
  _logs: LogOption[],
  signal: AbortSignal | undefined,
  scope: SessionSearchScope,
  runContext: SessionSearchRunContext,
): Promise<LogOption[]> {
  if (!queryText.trim()) {
    return []
  }

  try {
    const scopeDirs = await resolveScopeDirs(scope)
    const prompt = buildSearchPrompt(queryText, scopeDirs, scope)
    logForDebugging(
      `Session search: dirs=${scopeDirs.join(', ')}, query="${queryText}"`,
    )

    const finalText = await runSearchQuery({ prompt, signal, runContext })
    logForDebugging(`Session search response: ${finalText.slice(0, 500)}`)

    const paths = parseSessionPaths(finalText)
    const currentSessionId = getSessionId()
    const results: LogOption[] = []
    const seen = new Set<string>()

    for (const raw of paths) {
      const transcriptPath = await resolveTranscriptPath(
        raw,
        scopeDirs,
        scope.allProjects,
      )
      if (!transcriptPath || seen.has(transcriptPath)) continue
      seen.add(transcriptPath)

      const log = await loadLogFromPath(transcriptPath)
      if (!log) continue
      if (log.sessionId && log.sessionId === currentSessionId) continue
      if (scope.branch && log.gitBranch !== scope.branch) continue
      results.push(log)
    }

    logForDebugging(
      `Session search: ${paths.length} paths returned, ${results.length} loaded`,
    )
    return results
  } catch (error) {
    if (signal?.aborted) {
      return []
    }
    logError(error as Error)
    logForDebugging(`Session search error: ${error}`)
    return []
  }
}
