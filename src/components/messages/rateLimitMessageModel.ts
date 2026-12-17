import { extraUsage } from 'src/commands/extra-usage/index.js'
import { shouldProcessMockLimits } from 'src/services/rateLimits/mocking.js'
import {
  getRateLimitTier,
  getSubscriptionType,
  isClaudeAISubscriber,
} from 'src/utils/auth.js'
import { hasClaudeAiBillingAccess } from 'src/utils/billing.js'

type UpsellParams = {
  shouldShowUpsell: boolean
  isMax20x: boolean
  isExtraUsageCommandEnabled: boolean
  shouldAutoOpenRateLimitOptionsMenu: boolean
  isTeamOrEnterprise: boolean
  hasBillingAccess: boolean
}

export function getUpsellMessage({
  shouldShowUpsell,
  isMax20x,
  isExtraUsageCommandEnabled,
  shouldAutoOpenRateLimitOptionsMenu,
  isTeamOrEnterprise,
  hasBillingAccess,
}: UpsellParams): string | null {
  if (!shouldShowUpsell) return null

  if (isMax20x) {
    if (isExtraUsageCommandEnabled) {
      return '/extra-usage to finish what you\u2019re working on.'
    }
    return '/login to switch to an API usage-billed account.'
  }

  if (shouldAutoOpenRateLimitOptionsMenu) {
    return 'Opening your options\u2026'
  }

  if (!isTeamOrEnterprise && !isExtraUsageCommandEnabled) {
    return '/upgrade to increase your usage limit.'
  }

  if (isTeamOrEnterprise) {
    if (!isExtraUsageCommandEnabled) return null

    if (hasBillingAccess) {
      return '/extra-usage to finish what you\u2019re working on.'
    }

    return '/extra-usage to request more usage from your admin.'
  }

  return '/upgrade or /extra-usage to finish what you\u2019re working on.'
}

export type RateLimitMessageModel = {
  upsellMessage: string | null
  shouldAutoOpenRateLimitOptionsMenu: boolean
}

export function buildRateLimitMessageModel({
  claudeAiLimits,
  hasOpenedInteractiveMenu,
  canOpenOptions,
}: {
  claudeAiLimits: {
    status: string
    resetsAt?: unknown
    isUsingOverage?: boolean
  }
  hasOpenedInteractiveMenu: boolean
  canOpenOptions: boolean
}): RateLimitMessageModel {
  const subscriptionType = getSubscriptionType()
  const rateLimitTier = getRateLimitTier()
  const isTeamOrEnterprise =
    subscriptionType === 'team' || subscriptionType === 'enterprise'
  const isMax20x = rateLimitTier === 'default_claude_max_20x'
  const shouldShowUpsell = shouldProcessMockLimits() || isClaudeAISubscriber()

  const canSeeRateLimitOptionsUpsell = shouldShowUpsell && !isMax20x

  // Check actual rate limit status - only auto-open if user is currently rate limited
  // AND we've verified this with the API (resetsAt is only set after API response).
  // This prevents false alerts when resuming sessions with old rate limit messages.
  const isCurrentlyRateLimited =
    claudeAiLimits.status === 'rejected' &&
    claudeAiLimits.resetsAt !== undefined &&
    !claudeAiLimits.isUsingOverage

  const shouldAutoOpenRateLimitOptionsMenu =
    canSeeRateLimitOptionsUpsell &&
    !hasOpenedInteractiveMenu &&
    isCurrentlyRateLimited &&
    canOpenOptions

  const upsellMessage = getUpsellMessage({
    shouldShowUpsell,
    isMax20x,
    isExtraUsageCommandEnabled: extraUsage.isEnabled(),
    shouldAutoOpenRateLimitOptionsMenu,
    isTeamOrEnterprise,
    hasBillingAccess: hasClaudeAiBillingAccess(),
  })

  return { upsellMessage, shouldAutoOpenRateLimitOptionsMenu }
}
