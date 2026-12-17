import { execa } from 'execa'
import { GITHUB_ACTION_SETUP_DOCS_URL } from '../../constants/github-app.js'
import { getAnthropicApiKey, isAnthropicAuthEnabled } from '../../utils/auth.js'
import { openBrowser } from '../../utils/browser.js'
import { execFileNoThrow } from '../../utils/execFileNoThrow.js'
import { getGithubRepo } from '../../utils/git.js'
import { plural } from '../../utils/stringUtils.js'
import type { State, Warning, Workflow } from './types.js'

const INITIAL_STATE: State = {
  step: 'check-gh',
  selectedRepoName: '',
  currentRepo: '',
  useCurrentRepo: false,
  apiKeyOrOAuthToken: '',
  useExistingKey: true,
  currentWorkflowInstallStep: 0,
  warnings: [],
  secretExists: false,
  secretName: 'ANTHROPIC_API_KEY',
  useExistingSecret: true,
  workflowExists: false,
  selectedWorkflows: ['claude', 'claude-review'] as Workflow[],
  selectedApiKeyOption: 'new' as 'existing' | 'new' | 'oauth',
  authType: 'api_key',
}

export function initializeGitHubAppState(existingApiKey: string | null): State {
  return {
    ...INITIAL_STATE,
    useExistingKey: !!existingApiKey,
    selectedApiKeyOption: (existingApiKey
      ? 'existing'
      : isAnthropicAuthEnabled()
        ? 'oauth'
        : 'new') as 'existing' | 'new' | 'oauth',
  }
}

export type CheckGitHubCliOutcome =
  | {
      kind: 'missing-scopes'
      error: string
      errorInstructions: string[]
    }
  | { kind: 'ok'; warnings: Warning[]; currentRepo: string }

export async function checkGitHubCLI(): Promise<CheckGitHubCliOutcome> {
  const warnings: Warning[] = []

  const ghVersionResult = await execa('gh --version', {
    shell: true,
    reject: false,
  })
  if (ghVersionResult.exitCode !== 0) {
    warnings.push({
      title: 'GitHub CLI not found',
      message: 'GitHub CLI (gh) does not appear to be installed or accessible.',
      instructions: [
        'Install GitHub CLI from https://cli.github.com/',
        'macOS: brew install gh',
        'Windows: winget install --id GitHub.cli',
        'Linux: See installation instructions at https://github.com/cli/cli#installation',
      ],
    })
  }

  const authResult = await execa('gh auth status -a', {
    shell: true,
    reject: false,
  })
  if (authResult.exitCode !== 0) {
    warnings.push({
      title: 'GitHub CLI not authenticated',
      message: 'GitHub CLI does not appear to be authenticated.',
      instructions: [
        'Run: gh auth login',
        'Follow the prompts to authenticate with GitHub',
        'Or set up authentication using environment variables or other methods',
      ],
    })
  } else {
    const tokenScopesMatch = authResult.stdout.match(/Token scopes:.*$/m)
    if (tokenScopesMatch) {
      const scopes = tokenScopesMatch[0]
      const missingScopes: string[] = []

      if (!scopes.includes('repo')) {
        missingScopes.push('repo')
      }
      if (!scopes.includes('workflow')) {
        missingScopes.push('workflow')
      }

      if (missingScopes.length > 0) {
        return {
          kind: 'missing-scopes',
          error: `GitHub CLI is missing required permissions: ${missingScopes.join(', ')}.`,
          errorInstructions: [
            `Your GitHub CLI authentication is missing the "${missingScopes.join('" and "')}" ${plural(missingScopes.length, 'scope')} needed to manage GitHub Actions and secrets.`,
            '',
            'To fix this, run:',
            '  gh auth refresh -h github.com -s repo,workflow',
            '',
            'This will add the necessary permissions to manage workflows and secrets.',
          ],
        }
      }
    }
  }

  const currentRepo = (await getGithubRepo()) ?? ''
  return { kind: 'ok', warnings, currentRepo }
}

export async function openGitHubAppInstallation(): Promise<void> {
  const installUrl = 'https://github.com/apps/claude'
  await openBrowser(installUrl)
}

export async function checkRepositoryPermissions(
  repoName: string,
): Promise<{ hasAccess: boolean; error?: string }> {
  try {
    const result = await execFileNoThrow('gh', [
      'api',
      `repos/${repoName}`,
      '--jq',
      '.permissions.admin',
    ])

    if (result.code === 0) {
      const hasAdmin = result.stdout.trim() === 'true'
      return { hasAccess: hasAdmin }
    }

    if (result.stderr.includes('404') || result.stderr.includes('Not Found')) {
      return {
        hasAccess: false,
        error: 'repository_not_found',
      }
    }

    return { hasAccess: false }
  } catch {
    return { hasAccess: false }
  }
}

export async function checkExistingWorkflowFile(
  repoName: string,
): Promise<boolean> {
  const checkFileResult = await execFileNoThrow('gh', [
    'api',
    `repos/${repoName}/contents/.github/workflows/claude.yml`,
    '--jq',
    '.sha',
  ])

  return checkFileResult.code === 0
}

export async function checkRepoAnthropicApiKeySecret(
  repoName: string,
): Promise<{
  commandOk: boolean
  hasAnthropicKey: boolean
}> {
  const checkSecretsResult = await execFileNoThrow('gh', [
    'secret',
    'list',
    '--app',
    'actions',
    '--repo',
    repoName,
  ])

  if (checkSecretsResult.code !== 0) {
    return { commandOk: false, hasAnthropicKey: false }
  }

  const lines = checkSecretsResult.stdout.split('\n')
  const hasAnthropicKey = lines.some((line: string) => {
    return /^ANTHROPIC_API_KEY\s+/.test(line)
  })
  return { commandOk: true, hasAnthropicKey }
}

export async function validateRepositorySelection(input: string): Promise<{
  repoName: string
  warnings: Warning[]
  workflowExists: boolean
}> {
  let repoName = input
  const repoWarnings: Warning[] = []

  if (repoName.includes('github.com')) {
    const match = repoName.match(/github\.com[:/]([^/]+\/[^/]+)(\.git)?$/)
    if (!match) {
      repoWarnings.push({
        title: 'Invalid GitHub URL format',
        message: 'The repository URL format appears to be invalid.',
        instructions: [
          'Use format: owner/repo or https://github.com/owner/repo',
          'Example: anthropics/claude-cli',
        ],
      })
    } else {
      repoName = match[1]?.replace(/\.git$/, '') || ''
    }
  }

  if (!repoName.includes('/')) {
    repoWarnings.push({
      title: 'Repository format warning',
      message: 'Repository should be in format "owner/repo"',
      instructions: [
        'Use format: owner/repo',
        'Example: anthropics/claude-cli',
      ],
    })
  }

  const permissionCheck = await checkRepositoryPermissions(repoName)

  if (permissionCheck.error === 'repository_not_found') {
    repoWarnings.push({
      title: 'Repository not found',
      message: `Repository ${repoName} was not found or you don't have access.`,
      instructions: [
        `Check that the repository name is correct: ${repoName}`,
        'Ensure you have access to this repository',
        'For private repositories, make sure your GitHub token has the "repo" scope',
        'You can add the repo scope with: gh auth refresh -h github.com -s repo,workflow',
      ],
    })
  } else if (!permissionCheck.hasAccess) {
    repoWarnings.push({
      title: 'Admin permissions required',
      message: `You might need admin permissions on ${repoName} to set up GitHub Actions.`,
      instructions: [
        'Repository admins can install GitHub Apps and set secrets',
        'Ask a repository admin to run this command if setup fails',
        'Alternatively, you can use the manual setup instructions',
      ],
    })
  }

  const workflowExists = await checkExistingWorkflowFile(repoName)

  return { repoName, warnings: repoWarnings, workflowExists }
}

export function classifyGitHubActionsSetupError(error: unknown): {
  error: string
  errorReason: string
  errorInstructions: string[]
} {
  const errorMessage =
    error instanceof Error ? error.message : 'Failed to set up GitHub Actions'

  if (errorMessage.includes('workflow file already exists')) {
    return {
      error: 'A Claude workflow file already exists in this repository.',
      errorReason: 'Workflow file conflict',
      errorInstructions: [
        'The file .github/workflows/claude.yml already exists',
        'You can either:',
        '  1. Delete the existing file and run this command again',
        '  2. Update the existing file manually using the template from:',
        `     ${GITHUB_ACTION_SETUP_DOCS_URL}`,
      ],
    }
  }

  return {
    error: errorMessage,
    errorReason: 'GitHub Actions setup failed',
    errorInstructions: [],
  }
}

export function getGitHubAppDismissMessage(
  state: Pick<State, 'step' | 'error'>,
): string {
  return state.step === 'success'
    ? 'GitHub Actions setup complete!'
    : state.error
      ? `Couldn't install GitHub App: ${state.error}\nFor manual setup instructions, see: ${GITHUB_ACTION_SETUP_DOCS_URL}`
      : `GitHub App installation failed\nFor manual setup instructions, see: ${GITHUB_ACTION_SETUP_DOCS_URL}`
}
