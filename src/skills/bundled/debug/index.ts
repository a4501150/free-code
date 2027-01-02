import { enableDebugLogging, getDebugLogPath } from '../../../utils/debug.js'
import { errorMessage, isENOENT } from '../../../utils/errors.js'
import { formatFileSize } from '../../../utils/format.js'
import { tailFile } from '../../../utils/fsOperations.js'
import { getSettingsFilePathForSource } from '../../../utils/settings/settings.js'
import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }

const DEFAULT_DEBUG_LINES_READ = 20
const TAIL_READ_BYTES = 64 * 1024

export function registerDebugSkill(): void {
  registerBundledSkillDir({
    name: 'debug',
    skillMd,
    appendArguments: false,
    async prepare(args) {
      // Non-ants don't write debug logs by default — turn logging on now so
      // subsequent activity in this session is captured.
      const wasAlreadyLogging = enableDebugLogging()
      const debugLogPath = getDebugLogPath()

      let logInfo: string
      try {
        // Tail the log without reading the whole thing - debug logs grow
        // unbounded in long sessions and reading them in full spikes RSS.
        const { content, bytesTotal } = await tailFile(
          debugLogPath,
          TAIL_READ_BYTES,
        )
        const tail = content
          .split('\n')
          .slice(-DEFAULT_DEBUG_LINES_READ)
          .join('\n')
        logInfo = `Log size: ${formatFileSize(bytesTotal)}\n\n### Last ${DEFAULT_DEBUG_LINES_READ} lines\n\n\`\`\`\n${tail}\n\`\`\``
      } catch (e) {
        logInfo = isENOENT(e)
          ? 'No debug log exists yet — logging was just enabled.'
          : `Failed to read last ${DEFAULT_DEBUG_LINES_READ} lines of debug log: ${errorMessage(e)}`
      }

      const justEnabledSection = wasAlreadyLogging
        ? ''
        : `
## Debug Logging Just Enabled

Debug logging was OFF for this session until now. Nothing prior to this /debug invocation was captured.

Tell the user that debug logging is now active at \`${debugLogPath}\`, ask them to reproduce the issue, then re-read the log. If they can't reproduce, they can also restart with \`claude --debug\` to capture logs from startup.
`

      return {
        justEnabledSection,
        debugLogPath,
        logInfo,
        issueDescription:
          args ||
          'The user did not describe a specific issue. Read the debug log and summarize any errors, warnings, or notable issues.',
        userSettingsPath: getSettingsFilePathForSource('userSettings') ?? '',
        projectSettingsPath:
          getSettingsFilePathForSource('projectSettings') ?? '',
        localSettingsPath: getSettingsFilePathForSource('localSettings') ?? '',
        debugLinesRead: String(DEFAULT_DEBUG_LINES_READ),
      }
    },
  })
}
