import { feature } from 'bun:bundle'
import { GENERAL_PURPOSE_AGENT } from './built-in/generalPurposeAgent.js'
import { ADVISOR_AGENT } from './built-in/advisorAgent.js'
import { FORK_AGENT, isForkAgentEnabled } from './built-in/forkAgent.js'
import { getAdvisorModel } from '../../utils/advisor.js'
import { VERIFICATION_AGENT } from './built-in/verificationAgent.js'
import { parseUserSpecifiedModel } from '../../utils/model/modelResolution.js'
import type { AgentDefinition } from './loadAgentsDir.js'

export function getBuiltInAgents(): AgentDefinition[] {
  // One built-in by default. Helper personas (Explore, statusline-setup,
  // claude-code-guide) are absent: general-purpose carries their guidance.
  const agents: AgentDefinition[] = [GENERAL_PURPOSE_AGENT]

  if (isForkAgentEnabled()) {
    agents.push(FORK_AGENT)
  }

  if (feature('VERIFY_PLAN')) {
    agents.push(VERIFICATION_AGENT)
  }

  const advisorModel = getAdvisorModel()
  if (advisorModel) {
    agents.push({
      ...ADVISOR_AGENT,
      model: parseUserSpecifiedModel(advisorModel),
      roleConfiguredModel: true,
    })
  }

  return agents
}
