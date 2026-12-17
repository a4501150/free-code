import * as React from 'react'
import { useCallback, useEffect, useState } from 'react'
import type { CommandResultDisplay } from '../../commands.js'
import { Select } from '../../components/CustomSelect/select.js'
import { Dialog } from '../../components/design-system/Dialog.js'
import { Spinner } from '../../components/Spinner.js'
import { Box, Text } from '../../ink.js'
import { logForDebugging } from '../../utils/debug.js'
import {
  checkThinkbackGenerated,
  ensureThinkbackInstalled,
  getThinkbackGenerativeActionPrompt,
  getThinkbackSkillDir,
  playAnimation,
  type ThinkbackGenerativeAction,
  type ThinkbackInstallPhase,
} from './thinkbackService.js'

export { playAnimation } from './thinkbackService.js'

type InstallState =
  | { phase: ThinkbackInstallPhase }
  | { phase: 'error'; message: string }

function ThinkbackInstaller({
  onReady,
  onError,
}: {
  onReady: () => void
  onError: (message: string) => void
}): React.ReactNode {
  const [state, setState] = useState<InstallState>({ phase: 'checking' })
  const [progressMessage, setProgressMessage] = useState('')

  useEffect(() => {
    let cancelled = false
    void ensureThinkbackInstalled({
      onPhase: phase => {
        if (!cancelled) setState({ phase })
      },
      onProgress: message => {
        if (!cancelled) setProgressMessage(message)
      },
    }).then(result => {
      if (cancelled) return
      if (result.ok) {
        onReady()
      } else {
        setState({ phase: 'error', message: result.message })
        onError(result.message)
      }
    })
    return () => {
      cancelled = true
    }
  }, [onReady, onError])

  if (state.phase === 'error') {
    return (
      <Box flexDirection="column">
        <Text color="error">Error: {state.message}</Text>
      </Box>
    )
  }

  if (state.phase === 'ready') {
    return null
  }

  const statusMessage =
    state.phase === 'checking'
      ? 'Checking thinkback installation…'
      : state.phase === 'installing-marketplace'
        ? 'Installing marketplace…'
        : state.phase === 'enabling-plugin'
          ? 'Enabling thinkback plugin…'
          : 'Installing thinkback plugin…'

  return (
    <Box flexDirection="column">
      <Box>
        <Spinner />
        <Text>{progressMessage || statusMessage}</Text>
      </Box>
    </Box>
  )
}

type MenuAction = 'play' | 'edit' | 'fix' | 'regenerate'
type GenerativeAction = ThinkbackGenerativeAction

function ThinkbackMenu({
  onDone,
  onAction,
  skillDir,
  hasGenerated,
}: {
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay; shouldQuery?: boolean },
  ) => void
  onAction: (action: GenerativeAction) => void
  skillDir: string
  hasGenerated: boolean
}): React.ReactNode {
  const [hasSelected, setHasSelected] = useState(false)

  const options = hasGenerated
    ? [
        {
          label: 'Play animation',
          value: 'play' as const,
          description: 'Watch your year in review',
        },
        {
          label: 'Edit content',
          value: 'edit' as const,
          description: 'Modify the animation',
        },
        {
          label: 'Fix errors',
          value: 'fix' as const,
          description: 'Fix validation or rendering issues',
        },
        {
          label: 'Regenerate',
          value: 'regenerate' as const,
          description: 'Create a new animation from scratch',
        },
      ]
    : [
        {
          label: "Let's go!",
          value: 'regenerate' as const,
          description: 'Generate your personalized animation',
        },
      ]

  function handleSelect(value: MenuAction): void {
    setHasSelected(true)
    if (value === 'play') {
      // Play runs the terminal-takeover animation, then signal done with skip
      void playAnimation(skillDir).then(() => {
        onDone(undefined, { display: 'skip' })
      })
    } else {
      onAction(value)
    }
  }

  function handleCancel(): void {
    onDone(undefined, { display: 'skip' })
  }

  if (hasSelected) {
    return null
  }

  return (
    <Dialog
      title="Think Back on 2025 with Claude Code"
      subtitle="Generate your 2025 Claude Code Think Back (takes a few minutes to run)"
      onCancel={handleCancel}
      color="claude"
    >
      <Box flexDirection="column" gap={1}>
        {!hasGenerated && (
          <Box flexDirection="column">
            <Text>Relive your year of coding with Claude.</Text>
            <Text dimColor>
              {
                "We'll create a personalized ASCII animation celebrating your journey."
              }
            </Text>
          </Box>
        )}

        <Select
          options={options}
          onChange={handleSelect}
          visibleOptionCount={5}
        />
      </Box>
    </Dialog>
  )
}

function ThinkbackFlow({
  onDone,
}: {
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay; shouldQuery?: boolean },
  ) => void
}): React.ReactNode {
  const [installComplete, setInstallComplete] = useState(false)
  const [installError, setInstallError] = useState<string | null>(null)
  const [skillDir, setSkillDir] = useState<string | null>(null)
  const [hasGenerated, setHasGenerated] = useState<boolean | null>(null)

  function handleReady(): void {
    setInstallComplete(true)
  }

  const handleError = useCallback(
    (message: string): void => {
      setInstallError(message)
      // Call onDone with the error message so the model can continue
      onDone(
        `Error with thinkback: ${message}. Try running /plugin to manually install the think-back plugin.`,
        { display: 'system' },
      )
    },
    [onDone],
  )

  useEffect(() => {
    if (installComplete && !skillDir && !installError) {
      void getThinkbackSkillDir().then(dir => {
        if (dir) {
          logForDebugging(`Thinkback skill directory: ${dir}`)
          setSkillDir(dir)
        } else {
          handleError('Could not find thinkback skill directory')
        }
      })
    }
  }, [installComplete, skillDir, installError, handleError])

  useEffect(() => {
    if (!skillDir) {
      return
    }

    let cancelled = false
    void checkThinkbackGenerated(skillDir).then(exists => {
      if (!cancelled) {
        setHasGenerated(exists)
      }
    })
    return () => {
      cancelled = true
    }
  }, [skillDir])

  function handleAction(action: GenerativeAction): void {
    onDone(getThinkbackGenerativeActionPrompt(action), {
      display: 'user',
      shouldQuery: true,
    })
  }

  if (installError) {
    return (
      <Box flexDirection="column">
        <Text color="error">Error: {installError}</Text>
        <Text dimColor>
          Try running /plugin to manually install the think-back plugin.
        </Text>
      </Box>
    )
  }

  if (!installComplete) {
    return <ThinkbackInstaller onReady={handleReady} onError={handleError} />
  }

  if (!skillDir || hasGenerated === null) {
    return (
      <Box>
        <Spinner />
        <Text>Loading thinkback skill…</Text>
      </Box>
    )
  }

  return (
    <ThinkbackMenu
      onDone={onDone}
      onAction={handleAction}
      skillDir={skillDir}
      hasGenerated={hasGenerated}
    />
  )
}

export async function call(
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay; shouldQuery?: boolean },
  ) => void,
): Promise<React.ReactNode> {
  return <ThinkbackFlow onDone={onDone} />
}
