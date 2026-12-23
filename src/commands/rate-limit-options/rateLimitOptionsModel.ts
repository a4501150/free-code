import type { OptionWithDescription } from '../../components/CustomSelect/select.js'
import { getInitialSettings } from '../../utils/settings/settings.js'
import {
  getOauthAccountInfo,
  getRateLimitTier,
  getSubscriptionType,
} from '../../utils/auth.js'
import { hasClaudeAiBillingAccess } from '../../utils/billing.js'
import { extraUsage } from '../extra-usage/index.js'
import upgrade from '../upgrade/index.js'

export type RateLimitOptionsMenuOptionType =
  | 'upgrade'
  | 'extra-usage'
  | 'cancel'

export function buildRateLimitOptions(claudeAiLimits: {
  overageStatus?: string
  overageDisabledReason?: string
}): OptionWithDescription<RateLimitOptionsMenuOptionType>[] {
  const subscriptionType = getSubscriptionType()
  const rateLimitTier = getRateLimitTier()
  const hasExtraUsageEnabled =
    getOauthAccountInfo()?.hasExtraUsageEnabled === true
  const isMax = subscriptionType === 'max'
  const isMax20x = isMax && rateLimitTier === 'default_claude_max_20x'
  const isTeamOrEnterprise =
    subscriptionType === 'team' || subscriptionType === 'enterprise'
  const buyFirst = getInitialSettings()?.rateLimitBuyFirst ?? false

  const actionOptions: OptionWithDescription<RateLimitOptionsMenuOptionType>[] =
    []

  if (extraUsage.isEnabled()) {
    const hasBillingAccess = hasClaudeAiBillingAccess()
    const needsToRequestFromAdmin = isTeamOrEnterprise && !hasBillingAccess
    // Org spend cap depleted - non-admins can't request more since there's nothing to allocate
    // - out_of_credits: wallet empty
    // - org_level_disabled_until: org spend cap hit for the month
    // - org_service_zero_credit_limit: org service has zero credit limit
    const isOrgSpendCapDepleted =
      claudeAiLimits.overageDisabledReason === 'out_of_credits' ||
      claudeAiLimits.overageDisabledReason === 'org_level_disabled_until' ||
      claudeAiLimits.overageDisabledReason === 'org_service_zero_credit_limit'

    // Hide for non-admin Team/Enterprise users when org spend cap is depleted
    if (needsToRequestFromAdmin && isOrgSpendCapDepleted) {
    } else {
      const isOverageState =
        claudeAiLimits.overageStatus === 'rejected' ||
        claudeAiLimits.overageStatus === 'allowed_warning'

      let label: string
      if (needsToRequestFromAdmin) {
        label = isOverageState ? 'Request more' : 'Request extra usage'
      } else {
        label = hasExtraUsageEnabled
          ? 'Add funds to continue with extra usage'
          : 'Switch to extra usage'
      }

      actionOptions.push({
        label,
        value: 'extra-usage',
      })
    }
  }

  if (!isMax20x && !isTeamOrEnterprise && upgrade.isEnabled()) {
    actionOptions.push({
      label: 'Upgrade your plan',
      value: 'upgrade',
    })
  }

  const cancelOption: OptionWithDescription<RateLimitOptionsMenuOptionType> = {
    label: 'Stop and wait for limit to reset',
    value: 'cancel',
  }

  if (buyFirst) {
    return [...actionOptions, cancelOption]
  }
  return [cancelOption, ...actionOptions]
}
