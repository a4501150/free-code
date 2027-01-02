import { feature } from 'bun:bundle'
import { registerBatchSkill } from './batch/index.js'
import { registerCleanAgentDocsSkill } from './clean-agent-docs/index.js'
import { registerDebugSkill } from './debug/index.js'
import { registerFrontendDesignSkill } from './frontend-design/index.js'
import { registerInitSkill } from './init/index.js'
import { registerKeybindingsSkill } from './keybindings-help/index.js'
import { registerLoremIpsumSkill } from './lorem-ipsum/index.js'
import { registerRememberSkill } from './remember/index.js'
import { registerRustAntiSlopSkill } from './rust-anti-slop/index.js'
import { registerSimplifySkill } from './simplify/index.js'
import { registerSkillifySkill } from './skillify/index.js'
import * as verifyNs from './verify/index.js'
import * as dreamNs from './dream/index.js'
import * as loopNs from './loop/index.js'

/**
 * Initialize all bundled skills.
 * Called at startup to register skills that ship with the CLI.
 *
 * To add a new bundled skill:
 * 1. Create a folder in src/skills/bundled/<skill-name>/ with SKILL.md
 *    (markdown + frontmatter, same schema as disk skills) plus any
 *    reference files or scripts
 * 2. For static skills nothing else is needed besides its index.ts
 *    registration entry pointing at the folder's files; dynamic skills
 *    add prepare/shortCircuit hooks in that index.ts
 * 3. Import and call that registration function here
 */
export function initBundledSkills(): void {
  registerKeybindingsSkill()
  registerInitSkill()
  registerCleanAgentDocsSkill()
  registerFrontendDesignSkill()
  if (feature('VERIFY_PLAN')) {
    verifyNs.registerVerifySkill()
  }
  registerDebugSkill()
  registerLoremIpsumSkill()
  registerSkillifySkill()
  registerRememberSkill()
  registerRustAntiSlopSkill()
  registerSimplifySkill()
  registerBatchSkill()
  dreamNs.registerDreamSkill()
  // /loop's isEnabled delegates to isAssistantCronEnabled() — same lazy
  // per-invocation pattern as the cron tools. Registered unconditionally;
  // the skill's own isEnabled callback decides visibility.
  loopNs.registerLoopSkill()
}
