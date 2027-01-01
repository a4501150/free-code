// Any model codenames introduced here must also be added to
// scripts/excluded-strings.txt to avoid leaking them.

export type {
  AgentModelRole,
  ModelName,
  ModelRole,
  ModelSetting,
  RequiredModelRole,
} from './modelTypes.js'
export {
  getModel,
  getModelOrNull,
  getModelSetting,
  getUtilityModel,
  getMainLoopModel,
  parseUserSpecifiedModel,
  normalizeModelStringForAPI,
} from './modelResolution.js'
export {
  renderModelSetting,
  renderDefaultModelSetting,
  getPublicModelDisplayName,
  renderModelName,
  getPublicModelName,
  modelDisplayString,
} from './modelDisplay.js'
