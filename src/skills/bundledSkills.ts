import type { DomainUserContentBlock } from '../types/domain.js'
import { constants as fsConstants } from 'fs'
import { mkdir, open, rm } from 'fs/promises'
import { dirname, isAbsolute, join, normalize } from 'path'
import type { ToolUseContext } from '../Tool.js'
import type { Command } from '../types/command.js'
import { registerCleanup } from '../utils/cleanupRegistry.js'
import { logForDebugging } from '../utils/debug.js'
import { parseFrontmatter } from '../utils/frontmatterParser.js'
import { containsPathTraversal } from '../utils/path.js'
import { getBundledSkillsRoot } from '../utils/permissions/filesystem.js'
import type { HooksSettings } from '../utils/settings/types.js'
import { substitutePlaceholders } from '../utils/templatePlaceholders.js'
import {
  createSkillCommand,
  parseSkillFrontmatterFields,
} from './loadSkillsDir.js'

/**
 * Legacy programmatic skill definition used by the built-in plugin API
 * (`BuiltinPluginDefinition.skills`). Bundled skills in `src/skills/bundled/`
 * are directory-based and use `registerBundledSkillDir` instead.
 */
export type BundledSkillDefinition = {
  name: string
  description: string
  aliases?: string[]
  whenToUse?: string
  argumentHint?: string
  allowedTools?: string[]
  disableModelInvocation?: boolean
  userInvocable?: boolean
  isEnabled?: () => boolean
  hooks?: HooksSettings
  context?: 'inline' | 'fork'
  agent?: string
  getPromptForCommand: (
    args: string,
    context: ToolUseContext,
  ) => Promise<DomainUserContentBlock[]>
}

/**
 * Definition for a bundled skill directory that ships with the CLI.
 *
 * A bundled skill is a directory of files — `SKILL.md` (markdown + frontmatter,
 * same schema as disk skills) plus any reference files — that is compiled into
 * the binary and lazily extracted to a per-process temp dir on first
 * invocation. It goes through the same `parseSkillFrontmatterFields` +
 * `createSkillCommand` pipeline as disk/plugin skills, so argument
 * substitution, `${CLAUDE_SKILL_DIR}`, inline shell (`!`cmd``), hooks, and
 * prompt execution all behave identically.
 */
export type BundledSkillDirDefinition = {
  /** Skill name (matches the folder name). */
  name: string
  /** Contents of the skill's SKILL.md (markdown + frontmatter). */
  skillMd: string
  /** Additional directory files keyed by relative path. */
  files?: Record<string, string>
  /** Overrides the frontmatter description when it must be computed at runtime. */
  description?: string
  /** Availability gate; frontmatter has no equivalent. */
  isEnabled?: () => boolean
  /** Side effect run once per invocation before prompt assembly. */
  onInvoke?: () => void
  /**
   * Return alternate prompt text to short-circuit assembly (usage/errors), or
   * null to continue with the normal pipeline.
   */
  shortCircuit?: (
    args: string,
    context: ToolUseContext,
  ) => Promise<string | null> | string | null
  /**
   * Dynamic values for `{{placeholder}}` tokens, applied after the shared
   * pipeline (arg substitution, CLAUDE_SKILL_DIR, inline shell) so prepared
   * content is never re-interpreted as shell or arguments.
   */
  prepare?: (
    args: string,
    context: ToolUseContext,
  ) => Promise<Record<string, string>> | Record<string, string>
  /**
   * Append `ARGUMENTS: …` when the prompt has no $ARGUMENTS placeholder.
   * Defaults to true, matching disk skills. Set false when a prepare hook
   * consumes args itself.
   */
  appendArguments?: boolean
}

const bundledSkills: Command[] = []
let cleanupRegistered = false

/**
 * Register a bundled skill directory. Call from `initBundledSkills()`.
 */
export function registerBundledSkillDir(
  definition: BundledSkillDirDefinition,
): void {
  if (bundledSkills.some(skill => skill.name === definition.name)) {
    return
  }

  const { frontmatter, content } = parseFrontmatter(
    definition.skillMd,
    `bundled:${definition.name}/SKILL.md`,
  )
  const parsed = parseSkillFrontmatterFields(
    definition.description !== undefined
      ? { ...frontmatter, description: definition.description }
      : frontmatter,
    content,
    definition.name,
  )
  const files: Record<string, string> = {
    ...definition.files,
    'SKILL.md': definition.skillMd,
  }

  // Resolve the temp dir lazily: getBundledSkillsRoot() generates a nonce and
  // stats the temp dir, and registration runs on the startup hot path.
  const getExtractDir = () => getBundledSkillExtractDir(definition.name)

  // Closure-local memoization: extract once per process. Memoize the promise
  // (not the result) so concurrent callers await the same extraction instead
  // of racing into separate writes. Clear on failure so a transient error can
  // be retried.
  let extractionPromise: Promise<string | null> | undefined
  const ensureExtracted = async (): Promise<string | null> => {
    extractionPromise ??= extractBundledSkillFiles(definition.name, files)
    const dir = await extractionPromise
    if (dir === null) {
      extractionPromise = undefined
      return null
    }
    if (!cleanupRegistered) {
      cleanupRegistered = true
      registerCleanup(async () => {
        await rm(getBundledSkillsRoot(), {
          recursive: true,
          force: true,
        }).catch(() => {})
      })
    }
    return dir
  }

  const base = createSkillCommand({
    ...parsed,
    skillName: definition.name,
    markdownContent: content,
    source: 'bundled',
    baseDir: getExtractDir,
    loadedFrom: 'bundled',
    appendArguments: definition.appendArguments,
  })

  const baseGetPrompt = base.getPromptForCommand.bind(base)

  const command: Command = {
    ...base,
    ...(definition.isEnabled ? { isEnabled: definition.isEnabled } : {}),
    async getPromptForCommand(args, context) {
      definition.onInvoke?.()

      const shortCircuit = await definition.shortCircuit?.(args, context)
      if (shortCircuit !== null && shortCircuit !== undefined) {
        return [{ type: 'text', text: shortCircuit }]
      }

      const extractedDir = await ensureExtracted()
      const blocks = await baseGetPrompt(args, context)
      const usableBlocks = extractedDir
        ? blocks
        : stripBaseDirPrefix(blocks, getExtractDir())
      if (!definition.prepare) {
        return usableBlocks
      }

      const prepared = await definition.prepare(args, context)
      return applyPreparedValues(usableBlocks, prepared)
    },
  }

  bundledSkills.push(command)
}

function stripBaseDirPrefix(
  blocks: DomainUserContentBlock[],
  baseDir: string,
): DomainUserContentBlock[] {
  const prefix = `Base directory for this skill: ${baseDir}\n\n`
  return blocks.map(block =>
    block.type === 'text' && block.text.startsWith(prefix)
      ? { ...block, text: block.text.slice(prefix.length) }
      : block,
  )
}

function applyPreparedValues(
  blocks: DomainUserContentBlock[],
  prepared: Record<string, string>,
): DomainUserContentBlock[] {
  return blocks.map(block => {
    if (block.type !== 'text') return block
    const text = substitutePlaceholders(block.text, prepared)
    return text === block.text ? block : { ...block, text }
  })
}

/**
 * Get all registered bundled skills.
 * Returns a copy to prevent external mutation.
 */
export function getBundledSkills(): Command[] {
  return [...bundledSkills]
}

export function getBundledSkillExtractDir(skillName: string): string {
  return join(getBundledSkillsRoot(), skillName)
}

/**
 * Extract a bundled skill's files to disk so the model can Read/Grep them,
 * reference `${CLAUDE_SKILL_DIR}`, and run scripts. Called lazily on first
 * invocation.
 *
 * Returns the directory written to, or null if write failed (skill
 * continues to work, just without the base-directory files).
 */
async function extractBundledSkillFiles(
  skillName: string,
  files: Record<string, string>,
): Promise<string | null> {
  const dir = getBundledSkillExtractDir(skillName)
  try {
    await writeSkillFiles(dir, files)
    return dir
  } catch (e) {
    logForDebugging(
      `Failed to extract bundled skill '${skillName}' to ${dir}: ${e instanceof Error ? e.message : String(e)}`,
    )
    return null
  }
}

async function writeSkillFiles(
  dir: string,
  files: Record<string, string>,
): Promise<void> {
  // Group by parent dir so we mkdir each subtree once, then write.
  const byParent = new Map<string, [string, string][]>()
  for (const [relPath, content] of Object.entries(files)) {
    const target = resolveSkillFilePath(dir, relPath)
    const parent = dirname(target)
    const entry: [string, string] = [target, content]
    const group = byParent.get(parent)
    if (group) group.push(entry)
    else byParent.set(parent, [entry])
  }
  await Promise.all(
    [...byParent].map(async ([parent, entries]) => {
      await mkdir(parent, { recursive: true, mode: 0o700 })
      await Promise.all(entries.map(([p, c]) => safeWriteFile(p, c)))
    }),
  )
}

// The per-process nonce in getBundledSkillsRoot() is the primary defense
// against pre-created symlinks/dirs. Explicit 0o700/0o600 modes keep the
// nonce subtree owner-only even on umask=0, so an attacker who learns the
// nonce via inotify on the predictable parent still can't write into it.
// O_NOFOLLOW|O_EXCL is belt-and-suspenders (O_NOFOLLOW only protects the
// final component); we deliberately do NOT unlink+retry on EEXIST — unlink()
// follows intermediate symlinks too.
const O_NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0
// On Windows, use string flags — numeric O_EXCL can produce EINVAL through libuv.
const SAFE_WRITE_FLAGS =
  process.platform === 'win32'
    ? 'wx'
    : fsConstants.O_WRONLY |
      fsConstants.O_CREAT |
      fsConstants.O_EXCL |
      O_NOFOLLOW

async function safeWriteFile(p: string, content: string): Promise<void> {
  const fh = await open(p, SAFE_WRITE_FLAGS, 0o600)
  try {
    await fh.writeFile(content, 'utf8')
  } finally {
    await fh.close()
  }
}

/** Normalize and validate a skill-relative path; throws on traversal. */
function resolveSkillFilePath(baseDir: string, relPath: string): string {
  const normalized = normalize(relPath)
  if (isAbsolute(normalized) || containsPathTraversal(normalized)) {
    throw new Error(`bundled skill file path escapes skill dir: ${relPath}`)
  }
  return join(baseDir, normalized)
}
