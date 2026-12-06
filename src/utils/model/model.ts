// Any model codenames introduced here must also be added to
// scripts/excluded-strings.txt to avoid leaking them.

export type { ModelName, ModelSetting } from './modelTypes.js'
export {
  getUtilityModel,
  getUserSpecifiedModelSetting,
  getMainLoopModel,
  getRuntimeMainLoopModel,
  getDefaultMainLoopModelSetting,
  getDefaultMainLoopModel,
  parseUserSpecifiedModel,
  normalizeModelStringForAPI,
} from './modelResolution.js'
export {
  getClaudeAiUserDefaultModelDescription,
  renderModelSetting,
  renderDefaultModelSetting,
  getPublicModelDisplayName,
  renderModelName,
  getPublicModelName,
  modelDisplayString,
} from './modelDisplay.js'
