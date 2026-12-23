import { getProviderRegistry } from '../../utils/model/providerRegistry.js'

export type AgentModelOption = {
  value: string
  label: string
  description: string
}

export function buildAgentModelOptions(
  initialModel?: string,
): AgentModelOption[] {
  const registry = getProviderRegistry()
  const allModels = registry.getAllModels()
  const options: AgentModelOption[] = allModels.map(
    ({ providerName, model }) => ({
      value: `${providerName}:${model.id}`,
      label: model.label || model.id,
      description: model.description || model.id,
    }),
  )
  options.push({
    value: 'inherit',
    label: 'Inherit from parent',
    description: 'Use the same model as the main conversation',
  })
  if (initialModel && !options.some(o => o.value === initialModel)) {
    options.unshift({
      value: initialModel,
      label: initialModel,
      description: 'Current model (custom ID)',
    })
  }
  return options
}
