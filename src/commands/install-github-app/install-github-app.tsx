import React, { useCallback, useState } from 'react'
import { WorkflowMultiselectDialog } from '../../components/WorkflowMultiselectDialog.js'
import { useExitOnCtrlCDWithKeybindings } from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { getAnthropicApiKey, isAnthropicAuthEnabled } from '../../utils/auth.js'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import { Box } from '../../ink.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import { ApiKeyStep } from './ApiKeyStep.js'
import { CheckExistingSecretStep } from './CheckExistingSecretStep.js'
import { CheckGitHubStep } from './CheckGitHubStep.js'
import { ChooseRepoStep } from './ChooseRepoStep.js'
import { CreatingStep } from './CreatingStep.js'
import { ErrorStep } from './ErrorStep.js'
import { ExistingWorkflowStep } from './ExistingWorkflowStep.js'
import {
  checkGitHubCLI as checkGitHubCLIEnvironment,
  checkRepoAnthropicApiKeySecret,
  classifyGitHubActionsSetupError,
  getGitHubAppDismissMessage,
  initializeGitHubAppState,
  openGitHubAppInstallation,
  validateRepositorySelection,
} from './githubAppInstallService.js'
import { InstallAppStep } from './InstallAppStep.js'
import { OAuthFlowStep } from './OAuthFlowStep.js'
import { SuccessStep } from './SuccessStep.js'
import { setupGitHubActions } from './setupGitHubActions.js'
import { WarningsStep } from './WarningsStep.js'

function InstallGitHubApp(props: {
  onDone: (message: string) => void
}): React.ReactNode {
  const [existingApiKey] = useState(() => getAnthropicApiKey())
  const [state, setState] = useState(() =>
    initializeGitHubAppState(existingApiKey),
  )
  useExitOnCtrlCDWithKeybindings()

  React.useEffect(() => {}, [])

  const checkGitHubCLI = useCallback(async () => {
    const outcome = await checkGitHubCLIEnvironment()
    if (outcome.kind === 'missing-scopes') {
      setState(prev => ({
        ...prev,
        step: 'error',
        error: outcome.error,
        errorReason: 'Missing required scopes',
        errorInstructions: outcome.errorInstructions,
      }))
      return
    }

    setState(prev => ({
      ...prev,
      warnings: outcome.warnings,
      currentRepo: outcome.currentRepo,
      selectedRepoName: outcome.currentRepo,
      useCurrentRepo: !!outcome.currentRepo, // Set to false if no repo detected
      step: outcome.warnings.length > 0 ? 'warnings' : 'choose-repo',
    }))
  }, [])

  React.useEffect(() => {
    if (state.step === 'check-gh') {
      void checkGitHubCLI()
    }
  }, [state.step, checkGitHubCLI])

  const runSetupGitHubActions = useCallback(
    async (apiKeyOrOAuthToken: string | null, secretName: string) => {
      setState(prev => ({
        ...prev,
        step: 'creating',
        currentWorkflowInstallStep: 0,
      }))

      try {
        await setupGitHubActions(
          state.selectedRepoName,
          apiKeyOrOAuthToken,
          secretName,
          () => {
            setState(prev => ({
              ...prev,
              currentWorkflowInstallStep: prev.currentWorkflowInstallStep + 1,
            }))
          },
          state.workflowAction === 'skip',
          state.selectedWorkflows,
          state.authType as 'api_key' | 'oauth_token',
          {
            useCurrentRepo: state.useCurrentRepo,
            workflowExists: state.workflowExists,
            secretExists: state.secretExists,
          },
        )
        setState(prev => ({ ...prev, step: 'success' }))
      } catch (error) {
        setState(prev => ({
          ...prev,
          step: 'error',
          ...classifyGitHubActionsSetupError(error),
        }))
      }
    },
    [
      state.selectedRepoName,
      state.workflowAction,
      state.selectedWorkflows,
      state.useCurrentRepo,
      state.workflowExists,
      state.secretExists,
      state.authType,
    ],
  )

  async function checkExistingSecret() {
    const check = await checkRepoAnthropicApiKeySecret(state.selectedRepoName)

    if (check.commandOk && check.hasAnthropicKey) {
      setState(prev => ({
        ...prev,
        secretExists: true,
        step: 'check-existing-secret',
      }))
      return
    }

    if (existingApiKey) {
      setState(prev => ({
        ...prev,
        apiKeyOrOAuthToken: existingApiKey,
        useExistingKey: true,
      }))
      await runSetupGitHubActions(existingApiKey, state.secretName)
    } else {
      setState(prev => ({ ...prev, step: 'api-key' }))
    }
  }

  const handleSubmit = async () => {
    if (state.step === 'warnings') {
      setState(prev => ({ ...prev, step: 'install-app' }))
      setTimeout(openGitHubAppInstallation, 0)
    } else if (state.step === 'choose-repo') {
      const inputRepo = state.useCurrentRepo
        ? state.currentRepo
        : state.selectedRepoName

      if (!inputRepo.trim()) {
        return
      }

      const {
        repoName,
        warnings: repoWarnings,
        workflowExists,
      } = await validateRepositorySelection(inputRepo)

      if (repoWarnings.length > 0) {
        const allWarnings = [...state.warnings, ...repoWarnings]
        setState(prev => ({
          ...prev,
          selectedRepoName: repoName,
          workflowExists,
          warnings: allWarnings,
          step: 'warnings',
        }))
      } else {
        setState(prev => ({
          ...prev,
          selectedRepoName: repoName,
          workflowExists,
          step: 'install-app',
        }))
        setTimeout(openGitHubAppInstallation, 0)
      }
    } else if (state.step === 'install-app') {
      if (state.workflowExists) {
        setState(prev => ({ ...prev, step: 'check-existing-workflow' }))
      } else {
        setState(prev => ({ ...prev, step: 'select-workflows' }))
      }
    } else if (state.step === 'check-existing-workflow') {
      return
    } else if (state.step === 'select-workflows') {
      return
    } else if (state.step === 'check-existing-secret') {
      if (state.useExistingSecret) {
        await runSetupGitHubActions(null, state.secretName)
      } else {
        await runSetupGitHubActions(state.apiKeyOrOAuthToken, state.secretName)
      }
    } else if (state.step === 'api-key') {
      if (state.selectedApiKeyOption === 'oauth') {
        return
      }

      const apiKeyToUse =
        state.selectedApiKeyOption === 'existing'
          ? existingApiKey
          : state.apiKeyOrOAuthToken

      if (!apiKeyToUse) {
        setState(prev => ({
          ...prev,
          step: 'error',
          error: 'API key is required',
        }))
        return
      }

      setState(prev => ({
        ...prev,
        apiKeyOrOAuthToken: apiKeyToUse,
        useExistingKey: state.selectedApiKeyOption === 'existing',
      }))

      const check = await checkRepoAnthropicApiKeySecret(state.selectedRepoName)

      if (check.commandOk && check.hasAnthropicKey) {
        setState(prev => ({
          ...prev,
          secretExists: true,
          step: 'check-existing-secret',
        }))
      } else {
        await runSetupGitHubActions(apiKeyToUse, state.secretName)
      }
    }
  }

  const handleRepoUrlChange = (value: string) => {
    setState(prev => ({ ...prev, selectedRepoName: value }))
  }

  const handleApiKeyChange = (value: string) => {
    setState(prev => ({ ...prev, apiKeyOrOAuthToken: value }))
  }

  const handleApiKeyOptionChange = (option: 'existing' | 'new' | 'oauth') => {
    setState(prev => ({ ...prev, selectedApiKeyOption: option }))
  }

  const handleCreateOAuthToken = useCallback(() => {
    setState(prev => ({ ...prev, step: 'oauth-flow' }))
  }, [])

  const handleOAuthSuccess = useCallback(
    (token: string) => {
      setState(prev => ({
        ...prev,
        apiKeyOrOAuthToken: token,
        useExistingKey: false,
        secretName: 'CLAUDE_CODE_OAUTH_TOKEN',
        authType: 'oauth_token',
      }))
      void runSetupGitHubActions(token, 'CLAUDE_CODE_OAUTH_TOKEN')
    },
    [runSetupGitHubActions],
  )

  const handleOAuthCancel = useCallback(() => {
    setState(prev => ({ ...prev, step: 'api-key' }))
  }, [])

  const handleSecretNameChange = (value: string) => {
    if (value && !/^[a-zA-Z0-9_]+$/.test(value)) return
    setState(prev => ({ ...prev, secretName: value }))
  }

  const handleToggleUseCurrentRepo = (useCurrentRepo: boolean) => {
    setState(prev => ({
      ...prev,
      useCurrentRepo,
      selectedRepoName: useCurrentRepo ? prev.currentRepo : '',
    }))
  }

  const handleToggleUseExistingKey = (useExistingKey: boolean) => {
    setState(prev => ({ ...prev, useExistingKey }))
  }

  const handleToggleUseExistingSecret = (useExistingSecret: boolean) => {
    setState(prev => ({
      ...prev,
      useExistingSecret,
      secretName: useExistingSecret ? 'ANTHROPIC_API_KEY' : '',
    }))
  }

  const handleWorkflowAction = async (action: 'update' | 'skip' | 'exit') => {
    if (action === 'exit') {
      props.onDone('Installation cancelled by user')
      return
    }

    setState(prev => ({ ...prev, workflowAction: action }))

    if (action === 'skip' || action === 'update') {
      if (existingApiKey) {
        await checkExistingSecret()
      } else {
        setState(prev => ({ ...prev, step: 'api-key' }))
      }
    }
  }

  function handleDismissKeyDown(e: KeyboardEvent): void {
    e.preventDefault()
    props.onDone(getGitHubAppDismissMessage(state))
  }

  switch (state.step) {
    case 'check-gh':
      return <CheckGitHubStep />
    case 'warnings':
      return (
        <WarningsStep warnings={state.warnings} onContinue={handleSubmit} />
      )
    case 'choose-repo':
      return (
        <ChooseRepoStep
          currentRepo={state.currentRepo}
          useCurrentRepo={state.useCurrentRepo}
          repoUrl={state.selectedRepoName}
          onRepoUrlChange={handleRepoUrlChange}
          onToggleUseCurrentRepo={handleToggleUseCurrentRepo}
          onSubmit={handleSubmit}
        />
      )
    case 'install-app':
      return (
        <InstallAppStep
          repoUrl={state.selectedRepoName}
          onSubmit={handleSubmit}
        />
      )
    case 'check-existing-workflow':
      return (
        <ExistingWorkflowStep
          repoName={state.selectedRepoName}
          onSelectAction={handleWorkflowAction}
        />
      )
    case 'check-existing-secret':
      return (
        <CheckExistingSecretStep
          useExistingSecret={state.useExistingSecret}
          secretName={state.secretName}
          onToggleUseExistingSecret={handleToggleUseExistingSecret}
          onSecretNameChange={handleSecretNameChange}
          onSubmit={handleSubmit}
        />
      )
    case 'api-key':
      return (
        <ApiKeyStep
          existingApiKey={existingApiKey}
          useExistingKey={state.useExistingKey}
          apiKeyOrOAuthToken={state.apiKeyOrOAuthToken}
          onApiKeyChange={handleApiKeyChange}
          onToggleUseExistingKey={handleToggleUseExistingKey}
          onSubmit={handleSubmit}
          onCreateOAuthToken={
            isAnthropicAuthEnabled() ? handleCreateOAuthToken : undefined
          }
          selectedOption={state.selectedApiKeyOption}
          onSelectOption={handleApiKeyOptionChange}
        />
      )
    case 'creating':
      return (
        <CreatingStep
          currentWorkflowInstallStep={state.currentWorkflowInstallStep}
          secretExists={state.secretExists}
          useExistingSecret={state.useExistingSecret}
          secretName={state.secretName}
          skipWorkflow={state.workflowAction === 'skip'}
          selectedWorkflows={state.selectedWorkflows}
        />
      )
    case 'success':
      return (
        <Box tabIndex={0} autoFocus onKeyDown={handleDismissKeyDown}>
          <SuccessStep
            secretExists={state.secretExists}
            useExistingSecret={state.useExistingSecret}
            secretName={state.secretName}
            skipWorkflow={state.workflowAction === 'skip'}
          />
        </Box>
      )
    case 'error':
      return (
        <Box tabIndex={0} autoFocus onKeyDown={handleDismissKeyDown}>
          <ErrorStep
            error={state.error}
            errorReason={state.errorReason}
            errorInstructions={state.errorInstructions}
          />
        </Box>
      )
    case 'select-workflows':
      return (
        <WorkflowMultiselectDialog
          defaultSelections={state.selectedWorkflows}
          onSubmit={selectedWorkflows => {
            setState(prev => ({
              ...prev,
              selectedWorkflows,
            }))
            if (existingApiKey) {
              void checkExistingSecret()
            } else {
              setState(prev => ({ ...prev, step: 'api-key' }))
            }
          }}
        />
      )
    case 'oauth-flow':
      return (
        <OAuthFlowStep
          onSuccess={handleOAuthSuccess}
          onCancel={handleOAuthCancel}
        />
      )
  }
}

export async function call(
  onDone: LocalJSXCommandOnDone,
): Promise<React.ReactNode> {
  return <InstallGitHubApp onDone={onDone} />
}
