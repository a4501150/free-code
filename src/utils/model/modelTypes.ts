export type ModelName = string
export type ModelSetting = string | null
export const MODEL_ROLES = [
  'model',
  'utilityModel',
  'subagentModel',
  'advisorModel',
] as const
export type ModelRole = (typeof MODEL_ROLES)[number]
export type RequiredModelRole = Exclude<ModelRole, 'advisorModel'>
export type AgentModelRole = Extract<
  ModelRole,
  'subagentModel' | 'advisorModel'
>
