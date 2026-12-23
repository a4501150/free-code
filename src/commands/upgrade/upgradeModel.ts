import { getOauthProfileFromOauthToken } from '../../services/oauth/getOauthProfile.js'
import {
  getClaudeAIOAuthTokens,
  isClaudeAISubscriber,
} from '../../utils/auth.js'
import { openBrowser } from '../../utils/browser.js'

export const UPGRADE_URL = 'https://claude.ai/upgrade/max'

export async function isAlreadyOnHighestMaxPlan(): Promise<boolean> {
  if (!isClaudeAISubscriber()) {
    return false
  }

  const tokens = getClaudeAIOAuthTokens()
  let isMax20x = false

  if (tokens?.subscriptionType && tokens?.rateLimitTier) {
    isMax20x =
      tokens.subscriptionType === 'max' &&
      tokens.rateLimitTier === 'default_claude_max_20x'
  } else if (tokens?.accessToken) {
    const profile = await getOauthProfileFromOauthToken(tokens.accessToken)
    isMax20x =
      profile?.organization?.organization_type === 'claude_max' &&
      profile?.organization?.rate_limit_tier === 'default_claude_max_20x'
  }

  return isMax20x
}

export async function openUpgradePage(): Promise<void> {
  await openBrowser(UPGRADE_URL)
}
