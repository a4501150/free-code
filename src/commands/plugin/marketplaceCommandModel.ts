import { toError } from '../../utils/errors.js'
import { logError } from '../../utils/log.js'
import { clearAllCaches } from '../../utils/plugins/cacheUtils.js'
import {
  addMarketplaceSource,
  saveMarketplaceToSettings,
} from '../../utils/plugins/marketplaceManager.js'
import { parseMarketplaceInput } from '../../utils/plugins/parseMarketplaceInput.js'

export type AddMarketplaceOutcome =
  | { ok: true; name: string }
  | { ok: false; message: string }

export async function addMarketplaceFromInput(
  input: string,
  onProgress?: (message: string) => void,
): Promise<AddMarketplaceOutcome> {
  const parsed = await parseMarketplaceInput(input)
  if (!parsed) {
    return {
      ok: false,
      message:
        'Invalid marketplace source format. Try: owner/repo, https://..., or ./path',
    }
  }

  if ('error' in parsed) {
    return { ok: false, message: parsed.error }
  }

  try {
    const { name, resolvedSource } = await addMarketplaceSource(
      parsed,
      message => {
        onProgress?.(message)
      },
    )
    saveMarketplaceToSettings(name, { source: resolvedSource })
    clearAllCaches()
    return { ok: true, name }
  } catch (err) {
    const error = toError(err)
    logError(error)
    return { ok: false, message: error.message }
  }
}
