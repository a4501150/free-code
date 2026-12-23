import { getMainLoopModel, getPublicModelDisplayName } from './model/model.js'
import { getInitialSettings } from './settings/settings.js'

export type AttributionTexts = {
  commit: string
  pr: string
}

export function getAttributionTexts(): AttributionTexts {
  const attribution = getInitialSettings().attribution
  const commit = attribution?.commit ?? ''
  const pr = attribution?.pr ?? ''

  if (!commit.includes('{model}') && !pr.includes('{model}')) {
    return { commit, pr }
  }

  const model = getMainLoopModel()
  const modelName = getPublicModelDisplayName(model)
  if (modelName === null) {
    throw new Error(
      `Cannot expand {model} attribution: no public model name for ${model}`,
    )
  }
  const expand = (text: string) => text.split('{model}').join(modelName)

  return { commit: expand(commit), pr: expand(pr) }
}
