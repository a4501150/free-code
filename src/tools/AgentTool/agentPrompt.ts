// Subagent-only prompt pieces: the default agent prompt, the per-run env
// block, and the run-mechanics notes appended to every agent system prompt.
// Kept out of src/constants/prompts.ts, which builds the generic/main-loop
// system prompt; env primitives live in src/utils/systemInfo.ts.
import { getCwd } from '../../utils/cwd.js'
import { env } from '../../utils/env.js'
import { getIsGit } from '../../utils/git.js'
import { getPublicModelDisplayName } from '../../utils/model/model.js'
import { getShellInfoLine, getUnameSR } from '../../utils/systemInfo.js'

export const DEFAULT_AGENT_PROMPT = `You are an agent for Free Code, Anthropic's official CLI for Free Code. Use the tools available to complete the task from the user's message. Complete the task fully. Do not add features beyond the task, and do not leave the task partly done. When you complete the task, end your message with a concise report covering what was done and any key findings and no tool calls — that completes your run and the report is delivered to the caller, so it only needs the essentials. (The FinishRun tool is only for ending immediately while abandoning background tasks you own — you do not need it to finish.)`

export async function computeEnvInfo(
  modelId: string,
  additionalWorkingDirectories?: string[],
): Promise<string> {
  const [isGit, unameSR] = await Promise.all([getIsGit(), getUnameSR()])

  const displayName = getPublicModelDisplayName(modelId)
  const modelDescription = displayName
    ? `You are powered by the model named ${displayName}. The exact model ID is ${modelId}.`
    : `You are powered by the model ${modelId}.`

  const additionalDirsInfo =
    additionalWorkingDirectories && additionalWorkingDirectories.length > 0
      ? `Additional working directories: ${additionalWorkingDirectories.join(', ')}\n`
      : ''

  // No catalog facts here: they ride the `deferred_tools_delta` /
  // `mcp_tools_delta` attachments (src/utils/attachments.ts), which
  // re-arm after compaction.
  return `Here is useful information about the environment you are running in:
<env>
Working directory: ${getCwd()}
Is directory a git repo: ${isGit ? 'Yes' : 'No'}
${additionalDirsInfo}Platform: ${env.platform}
${getShellInfoLine()}
OS Version: ${unameSR}
</env>
${modelDescription}`
}

export async function enhanceSystemPromptWithEnvDetails(
  existingSystemPrompt: string[],
  model: string,
  additionalWorkingDirectories?: string[],
): Promise<string[]> {
  const notes = `Notes:
- IMPORTANT: You are in an agentic tool-use loop. When your work is done, reply with your final report as plain text with no tool calls — that ends your run and delivers the report to your caller.
- A text-only end while you own running background tasks does not end the run: it parks it, and their completion notifications wake you. To end the run and abandon those tasks, write your final report and call FinishRun in the same message.
- Agent runs always have their cwd reset between bash calls, as a result please only use absolute file paths.
- In your final response, share file paths (always absolute, never relative) that are relevant to the task. Include code snippets only when the exact text matters (for example, a bug you found, a function signature the caller asked for) — do not recap code you merely read.`
  // No git guidance appended here: it rides the git_instructions attachment,
  // seeded turn-0 in runAgent.ts (a prompt append would duplicate the
  // agent's own pipeline announce — see the MCP instructions note there).
  const envInfo = await computeEnvInfo(model, additionalWorkingDirectories)
  return [...existingSystemPrompt, notes, envInfo]
}
