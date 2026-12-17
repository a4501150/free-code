import * as React from 'react'
import { Box, Text, color } from '../../ink.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
import { stringWidth } from '../../ink/stringWidth.js'
import {
  getLayoutMode,
  calculateLayoutDimensions,
  calculateOptimalLeftWidth,
  formatWelcomeMessage,
  truncatePath,
} from '../../utils/logoV2Utils.js'
import { Clawd } from './Clawd.js'
import { FeedColumn } from './FeedColumn.js'
import {
  createRecentActivityFeed,
  createWhatsNewFeed,
  createProjectOnboardingFeed,
} from './feedConfigs.js'
import { useEffect, useState } from 'react'
import { CondensedLogo } from './CondensedLogo.js'
import { OffscreenFreeze } from '../OffscreenFreeze.js'
import { EmergencyTip } from './EmergencyTip.js'
import { ChannelsNotice } from './ChannelsNotice.js'
import { useAppState } from '../../state/AppState.js'
import { useMainLoopModel } from '../../hooks/useMainLoopModel.js'
import {
  buildLogoViewModel,
  markProjectOnboardingSeen,
  pickCompanyAnnouncement,
} from './logoViewModel.js'

const LEFT_PANEL_MAX_WIDTH = 50

export function LogoV2(): React.ReactNode {
  const username = ''

  const { columns } = useTerminalSize()
  const agent = useAppState(s => s.agent)
  const model = useMainLoopModel()
  const vm = buildLogoViewModel({ model, agent })

  const [announcement] = useState(pickCompanyAnnouncement)

  useEffect(() => {
    if (vm.showOnboarding) {
      markProjectOnboardingSeen()
    }
  }, [vm.showOnboarding])

  if (vm.isCondensed) {
    return (
      <>
        <CondensedLogo />
        <ChannelsNotice />
        {vm.debug && (
          <Box paddingLeft={2} flexDirection="column">
            <Text color="warning">Debug mode enabled</Text>
            <Text dimColor>Logging to: {vm.debug.logTarget}</Text>
          </Box>
        )}
        <EmergencyTip />
        {vm.tmux && (
          <Box paddingLeft={2} flexDirection="column">
            <Text dimColor>tmux session: {vm.tmux.session}</Text>
            <Text dimColor>{vm.tmux.detachHint}</Text>
          </Box>
        )}
        {announcement && (
          <Box paddingLeft={2} flexDirection="column">
            <Text>{announcement}</Text>
          </Box>
        )}
      </>
    )
  }

  const layoutMode = getLayoutMode(columns)

  const userTheme = vm.userTheme
  const borderTitle = ` ${color('claude', userTheme)('Claude Code')} ${color('inactive', userTheme)(`v${vm.version}`)} `
  const compactBorderTitle = color('claude', userTheme)(' Claude Code ')

  if (layoutMode === 'compact') {
    const layoutWidth = 4 // border + padding
    let welcomeMessage = formatWelcomeMessage(username)
    if (stringWidth(welcomeMessage) > columns - layoutWidth) {
      welcomeMessage = formatWelcomeMessage(null)
    }

    const separator = ' · '
    const atPrefix = '@'
    const cwdAvailableWidth = vm.agentName
      ? columns -
        layoutWidth -
        atPrefix.length -
        stringWidth(vm.agentName) -
        separator.length
      : columns - layoutWidth
    const truncatedCwd = truncatePath(vm.cwd, Math.max(cwdAvailableWidth, 10))
    // OffscreenFreeze: logo is the first thing to enter scrollback; useMainLoopModel()
    // subscribes to model changes and getLogoDisplayData() reads cwd/subscription —
    // any change while in scrollback forces a full reset.
    return (
      <>
        <OffscreenFreeze>
          <Box
            flexDirection="column"
            borderStyle="round"
            borderColor="claude"
            borderText={{
              content: compactBorderTitle,
              position: 'top',
              align: 'start',
              offset: 1,
            }}
            paddingX={1}
            paddingY={1}
            alignItems="center"
            width={columns}
          >
            <Text bold>{welcomeMessage}</Text>
            <Box marginY={1}>
              <Clawd />
            </Box>
            <Text dimColor>{vm.modelDisplayName}</Text>
            <Text dimColor>{vm.billingType}</Text>
            <Text dimColor>
              {vm.agentName
                ? `@${vm.agentName} · ${truncatedCwd}`
                : truncatedCwd}
            </Text>
          </Box>
        </OffscreenFreeze>
        <ChannelsNotice />
      </>
    )
  }

  const welcomeMessage = formatWelcomeMessage(username)
  const modelLine = `${vm.modelDisplayName} · ${vm.billingType}`
  const cwdSeparator = ' · '
  const cwdAtPrefix = '@'
  const cwdAvailableWidth = vm.agentName
    ? LEFT_PANEL_MAX_WIDTH -
      cwdAtPrefix.length -
      stringWidth(vm.agentName) -
      cwdSeparator.length
    : LEFT_PANEL_MAX_WIDTH
  const truncatedCwd = truncatePath(vm.cwd, Math.max(cwdAvailableWidth, 10))
  const cwdLine = vm.agentName
    ? `@${vm.agentName} · ${truncatedCwd}`
    : truncatedCwd
  const optimalLeftWidth = calculateOptimalLeftWidth(
    welcomeMessage,
    cwdLine,
    modelLine,
  )

  const { leftWidth, rightWidth } = calculateLayoutDimensions(
    columns,
    layoutMode,
    optimalLeftWidth,
  )

  return (
    <>
      <OffscreenFreeze>
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor="claude"
          borderText={{
            content: borderTitle,
            position: 'top',
            align: 'start',
            offset: 3,
          }}
        >
          <Box
            flexDirection={layoutMode === 'horizontal' ? 'row' : 'column'}
            paddingX={1}
          >
            <Box
              flexDirection="column"
              width={leftWidth}
              flexShrink={0}
              justifyContent="space-between"
              alignItems="center"
              minHeight={9}
            >
              <Box marginTop={1}>
                <Text bold>{welcomeMessage}</Text>
              </Box>

              <Clawd />

              <Box flexDirection="column" alignItems="center">
                <Text dimColor>{modelLine}</Text>
                <Text dimColor>{cwdLine}</Text>
              </Box>
            </Box>

            {/* The vertical divider is this panel's left border: its height comes
                from the feed content, so it can't come up short the way a
                zero-width stretched node does after ScrollBox culling. */}
            {layoutMode === 'horizontal' && (
              <Box
                flexShrink={0}
                minHeight={9}
                paddingLeft={1}
                borderStyle="single"
                borderColor="claude"
                borderDimColor
                borderTop={false}
                borderBottom={false}
                borderRight={false}
              >
                <FeedColumn
                  feeds={
                    vm.showOnboarding
                      ? [
                          createProjectOnboardingFeed(vm.onboardingSteps),
                          createRecentActivityFeed(vm.activities),
                        ]
                      : [
                          createRecentActivityFeed(vm.activities),
                          createWhatsNewFeed(vm.changelog),
                        ]
                  }
                  maxWidth={rightWidth}
                />
              </Box>
            )}
          </Box>
        </Box>
      </OffscreenFreeze>
      <ChannelsNotice />
      {vm.debug && (
        <Box paddingLeft={2} flexDirection="column">
          <Text color="warning">Debug mode enabled</Text>
          <Text dimColor>Logging to: {vm.debug.logTarget}</Text>
        </Box>
      )}
      <EmergencyTip />
      {vm.tmux && (
        <Box paddingLeft={2} flexDirection="column">
          <Text dimColor>tmux session: {vm.tmux.session}</Text>
          <Text dimColor>{vm.tmux.detachHint}</Text>
        </Box>
      )}
      {announcement && (
        <Box paddingLeft={2} flexDirection="column">
          <Text>{announcement}</Text>
        </Box>
      )}
    </>
  )
}
