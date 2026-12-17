import React, { Suspense, use, useState } from 'react'
import { Box, Text } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'

import {
  isPermissionExplainerEnabled,
  type PermissionExplanation as PermissionExplanationType,
} from '../../utils/permissions/permissionExplainer.js'
import { ShimmerChar } from '../Spinner/ShimmerChar.js'
import { useShimmerAnimation } from '../Spinner/useShimmerAnimation.js'
import {
  createExplanationPromise,
  getRiskColor,
  getRiskLabel,
  type PermissionExplanationRequest,
} from './PermissionExplanationModel.js'

const LOADING_MESSAGE = 'Loading explanation…'

function ShimmerLoadingText(): React.ReactNode {
  const [ref, glimmerIndex] = useShimmerAnimation(
    'responding',
    LOADING_MESSAGE,
    false,
  )

  return (
    <Box ref={ref}>
      <Text>
        {LOADING_MESSAGE.split('').map((char, index) => (
          <ShimmerChar
            key={index}
            char={char}
            index={index}
            glimmerIndex={glimmerIndex}
            messageColor="inactive"
            shimmerColor="text"
          />
        ))}
      </Text>
    </Box>
  )
}

type ExplainerState = {
  visible: boolean
  enabled: boolean
  promise: Promise<PermissionExplanationType | null> | null
}

/**
 * Hook that manages the permission explainer state.
 * Creates the fetch promise lazily (only when user hits Ctrl+E)
 * to avoid consuming tokens for explanations users never view.
 */
export function usePermissionExplainerUI(
  props: PermissionExplanationRequest,
): ExplainerState {
  const enabled = isPermissionExplainerEnabled()
  const [visible, setVisible] = useState(false)
  const [promise, setPromise] =
    useState<Promise<PermissionExplanationType | null> | null>(null)

  useKeybinding(
    'confirm:toggleExplanation',
    () => {
      if (!visible) {
        if (!promise) {
          setPromise(createExplanationPromise(props))
        }
      }
      setVisible(v => !v)
    },
    { context: 'Confirmation', isActive: enabled },
  )

  return { visible, enabled, promise }
}

/**
 * Inner component that uses React 19's use() to read the promise.
 * Suspends while loading, returns null on error.
 */
function ExplanationResult({
  promise,
}: {
  promise: Promise<PermissionExplanationType | null>
}): React.ReactNode {
  const explanation = use(promise)

  if (!explanation) {
    return (
      <Box marginTop={1}>
        <Text dimColor>Explanation unavailable</Text>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" marginTop={1}>
      <Text>{explanation.explanation}</Text>
      <Box marginTop={1}>
        <Text>{explanation.reasoning}</Text>
      </Box>
      <Box marginTop={1}>
        <Text>
          <Text color={getRiskColor(explanation.riskLevel)}>
            {getRiskLabel(explanation.riskLevel)}:
          </Text>
          <Text> {explanation.risk}</Text>
        </Text>
      </Box>
    </Box>
  )
}

export function PermissionExplainerContent({
  visible,
  promise,
}: {
  visible: boolean
  promise: Promise<PermissionExplanationType | null> | null
}): React.ReactNode {
  if (!visible || !promise) {
    return null
  }

  return (
    <Suspense
      fallback={
        <Box marginTop={1}>
          <ShimmerLoadingText />
        </Box>
      }
    >
      <ExplanationResult promise={promise} />
    </Suspense>
  )
}
