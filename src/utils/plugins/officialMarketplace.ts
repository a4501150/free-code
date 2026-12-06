import type { MarketplaceSource } from './schemas.js'

export const OFFICIAL_MARKETPLACE_SOURCE = {
  source: 'github',
  repo: 'anthropics/claude-plugins-official',
} as const satisfies MarketplaceSource

/**
 * Registered name in known_marketplaces.json.
 */
export const OFFICIAL_MARKETPLACE_NAME = 'claude-plugins-official'
