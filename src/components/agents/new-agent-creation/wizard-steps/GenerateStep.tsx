import React, { type ReactNode, useCallback, useRef, useState } from 'react'
import { useMainLoopModel } from '../../../../hooks/useMainLoopModel.js'
import { Box, Text } from '../../../../ink.js'
import { useKeybinding } from '../../../../keybindings/useKeybinding.js'
import { createAbortController } from '../../../../utils/abortController.js'
import { ConfigurableShortcutHint } from '../../../ConfigurableShortcutHint.js'
import { Byline } from '../../../design-system/Byline.js'
import { Spinner } from '../../../Spinner.js'
import TextInput from '../../../TextInput.js'
import { useWizard } from '../../../wizard/index.js'
import { WizardDialogLayout } from '../../../wizard/WizardDialogLayout.js'
import { generateAgent } from '../../generateAgent.js'
import type { AgentWizardData } from '../types.js'
import {
  editWizardTextInEditor,
  getAgentGenerationErrorMessage,
  getAgentWizardResetData,
  validateGenerationPromptInput,
} from '../agentWizardModel.js'

export function GenerateStep(): ReactNode {
  const { updateWizardData, goBack, goToStep, wizardData } =
    useWizard<AgentWizardData>()
  const [prompt, setPrompt] = useState(wizardData.generationPrompt || '')
  const [isGenerating, setIsGenerating] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [cursorOffset, setCursorOffset] = useState(prompt.length)
  const model = useMainLoopModel()
  const abortControllerRef = useRef<AbortController | null>(null)

  const handleCancelGeneration = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort()
      abortControllerRef.current = null
      setIsGenerating(false)
      setError('Generation cancelled')
    }
  }, [])

  // Use Settings context so 'n' key doesn't cancel (allows typing 'n' in prompt input)
  useKeybinding('confirm:no', handleCancelGeneration, {
    context: 'Settings',
    isActive: isGenerating,
  })

  const handleExternalEditor = useCallback(async () => {
    const content = await editWizardTextInEditor(prompt)
    if (content !== null) {
      setPrompt(content)
      setCursorOffset(content.length)
    }
  }, [prompt])

  useKeybinding('chat:externalEditor', handleExternalEditor, {
    context: 'Chat',
    isActive: !isGenerating,
  })

  const handleGoBack = useCallback(() => {
    updateWizardData(getAgentWizardResetData())
    setPrompt('')
    setError(null)
    goBack()
  }, [updateWizardData, goBack])

  // Use Settings context so 'n' key doesn't cancel (allows typing 'n' in prompt input)
  useKeybinding('confirm:no', handleGoBack, {
    context: 'Settings',
    isActive: !isGenerating,
  })

  const handleGenerate = async (): Promise<void> => {
    const validationError = validateGenerationPromptInput(prompt)
    if (validationError) {
      setError(validationError)
      return
    }
    const trimmedPrompt = prompt.trim()

    setError(null)
    setIsGenerating(true)
    updateWizardData({
      generationPrompt: trimmedPrompt,
      isGenerating: true,
    })

    const controller = createAbortController()
    abortControllerRef.current = controller

    try {
      const generated = await generateAgent(
        trimmedPrompt,
        model,
        [],
        controller.signal,
      )

      updateWizardData({
        agentType: generated.identifier,
        whenToUse: generated.whenToUse,
        systemPrompt: generated.systemPrompt,
        generatedAgent: generated,
        isGenerating: false,
        wasGenerated: true,
      })

      goToStep(6)
    } catch (err) {
      // Don't show error if it was cancelled (already set in escape handler)
      const message = getAgentGenerationErrorMessage(err)
      if (message) {
        setError(message)
      }
      updateWizardData({ isGenerating: false })
    } finally {
      setIsGenerating(false)
      abortControllerRef.current = null
    }
  }

  const subtitle =
    'Describe what this agent should do and when it should be used (be comprehensive for best results)'

  if (isGenerating) {
    return (
      <WizardDialogLayout
        subtitle={subtitle}
        footerText={
          <ConfigurableShortcutHint
            action="confirm:no"
            context="Settings"
            description="cancel"
          />
        }
      >
        <Box flexDirection="row" alignItems="center">
          <Spinner />
          <Text color="suggestion"> Generating agent from description...</Text>
        </Box>
      </WizardDialogLayout>
    )
  }

  return (
    <WizardDialogLayout
      subtitle={subtitle}
      footerText={
        <Byline>
          <ConfigurableShortcutHint
            action="confirm:yes"
            context="Confirmation"
            description="submit"
          />
          <ConfigurableShortcutHint
            action="chat:externalEditor"
            context="Chat"
            description="open in editor"
          />
          <ConfigurableShortcutHint
            action="confirm:no"
            context="Settings"
            description="go back"
          />
        </Byline>
      }
    >
      <Box flexDirection="column">
        {error && (
          <Box marginBottom={1}>
            <Text color="error">{error}</Text>
          </Box>
        )}
        <TextInput
          value={prompt}
          onChange={setPrompt}
          onSubmit={handleGenerate}
          placeholder="e.g., Help me write unit tests for my code..."
          columns={80}
          cursorOffset={cursorOffset}
          onChangeCursorOffset={setCursorOffset}
          focus
          showCursor
        />
      </Box>
    </WizardDialogLayout>
  )
}
