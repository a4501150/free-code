import { getAllowedChannels } from '../../../bootstrap/state.js'
import { AGENT_TOOL_NAME } from '../../../tools/AgentTool/constants.js'
import { ASK_USER_QUESTION_TOOL_NAME } from '../../../tools/AskUserQuestionTool/prompt.js'
import { ENTER_PLAN_MODE_TOOL_NAME } from '../../../tools/EnterPlanModeTool/constants.js'
import { EXIT_PLAN_MODE_TOOL_NAME } from '../../../tools/ExitPlanModeTool/constants.js'
import { SKILL_TOOL_NAME } from '../../../tools/SkillTool/constants.js'
import { isBackgroundTasksEnabled } from '../../../utils/backgroundTasks.js'
import { getIsGit } from '../../../utils/git.js'
import { substitutePlaceholders } from '../../../utils/templatePlaceholders.js'
import { registerBundledSkillDir } from '../../bundledSkills.js'
import skillMd from './SKILL.md' with { type: 'text' }
import workerInstructionsMd from './WORKER_INSTRUCTIONS.md' with { type: 'text' }

const MIN_AGENTS = 5
const MAX_AGENTS = 30
const WORKER_INSTRUCTIONS = substitutePlaceholders(workerInstructionsMd, {
  skillTool: SKILL_TOOL_NAME,
})
const STATIC_PLACEHOLDERS: Record<string, string> = {
  minAgents: String(MIN_AGENTS),
  maxAgents: String(MAX_AGENTS),
  enterPlanModeTool: ENTER_PLAN_MODE_TOOL_NAME,
  exitPlanModeTool: EXIT_PLAN_MODE_TOOL_NAME,
  askUserQuestionTool: ASK_USER_QUESTION_TOOL_NAME,
  agentTool: AGENT_TOOL_NAME,
  workerInstructions: WORKER_INSTRUCTIONS,
}

const NOT_A_GIT_REPO_MESSAGE = `This is not a git repository. The \`/batch\` command requires a git repo because it spawns agents in isolated git worktrees and creates PRs from each. Initialize a repo first, or run this from inside an existing one.`

const BACKGROUND_TASKS_DISABLED_MESSAGE = `The \`/batch\` command requires background tasks, but background tasks are disabled by the backgroundTasksEnabled setting. Enable it and try again — \`/batch\` spawns each work unit as a background agent so they run in parallel.`

const CHANNEL_MODE_ACTIVE_MESSAGE = `The \`/batch\` command relies on plan-mode and AskUserQuestion tools, which are disabled while a channel is active. Disconnect from any active channels (e.g., via \`/channels\`) and try again.`

const MISSING_INSTRUCTION_MESSAGE = `Provide an instruction describing the batch change you want to make.

Examples:
  /batch migrate from react to vue
  /batch replace all uses of lodash with native equivalents
  /batch add type annotations to all untyped function parameters`

export function registerBatchSkill(): void {
  registerBundledSkillDir({
    name: 'batch',
    skillMd,
    files: { 'WORKER_INSTRUCTIONS.md': workerInstructionsMd },
    appendArguments: false,
    async shortCircuit(args) {
      if (!args.trim()) {
        return MISSING_INSTRUCTION_MESSAGE
      }
      if (!(await getIsGit())) {
        return NOT_A_GIT_REPO_MESSAGE
      }
      if (!isBackgroundTasksEnabled()) {
        return BACKGROUND_TASKS_DISABLED_MESSAGE
      }
      if (getAllowedChannels().length > 0) {
        return CHANNEL_MODE_ACTIVE_MESSAGE
      }
      return null
    },
    prepare(args) {
      return { ...STATIC_PLACEHOLDERS, instruction: args.trim() }
    },
  })
}
