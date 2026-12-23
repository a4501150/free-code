import { logForDebugging } from '../utils/debug.js'
import { execFileNoThrow } from '../utils/execFileNoThrow.js'
import { getPlansDirectory } from '../utils/plans.js'
import { saveWorktreeState } from '../utils/sessionStorage.js'
import { setCwd } from '../utils/Shell.js'
import {
  cleanupWorktree,
  getCurrentWorktreeSession,
  keepWorktree,
  killTmuxSession,
} from '../utils/worktree.js'

export type WorktreeSession = NonNullable<
  ReturnType<typeof getCurrentWorktreeSession>
>

export function getActiveWorktreeSession(): WorktreeSession | null {
  return getCurrentWorktreeSession()
}

export async function loadWorktreeChanges(
  worktreeSession: WorktreeSession | null,
): Promise<{ changes: string[]; commitCount: number }> {
  let changeLines: string[] = []
  const gitStatus = await execFileNoThrow('git', ['status', '--porcelain'])
  if (gitStatus.stdout) {
    changeLines = gitStatus.stdout.split('\n').filter(_ => _.trim() !== '')
  }

  let commitCount = 0
  if (worktreeSession) {
    const { stdout: commitsStr } = await execFileNoThrow('git', [
      'rev-list',
      '--count',
      `${worktreeSession.originalHeadCommit}..HEAD`,
    ])
    commitCount = parseInt(commitsStr.trim()) || 0
  }

  return { changes: changeLines, commitCount }
}

async function switchBackToOriginalCwd(
  worktreeSession: WorktreeSession,
): Promise<void> {
  process.chdir(worktreeSession.originalCwd)
  setCwd(worktreeSession.originalCwd)
  saveWorktreeState(null)
  getPlansDirectory.cache.clear?.()
}

export async function keepWorktreeSession(
  worktreeSession: WorktreeSession,
  { killTmux = false }: { killTmux?: boolean } = {},
): Promise<void> {
  if (killTmux && worktreeSession.tmuxSessionName) {
    await killTmuxSession(worktreeSession.tmuxSessionName)
  }
  await keepWorktree()
  await switchBackToOriginalCwd(worktreeSession)
}

export async function removeWorktreeSession(
  worktreeSession: WorktreeSession,
  { killTmux = false }: { killTmux?: boolean } = {},
): Promise<{ ok: boolean }> {
  if (killTmux && worktreeSession.tmuxSessionName) {
    await killTmuxSession(worktreeSession.tmuxSessionName)
  }
  try {
    await cleanupWorktree()
    await switchBackToOriginalCwd(worktreeSession)
    return { ok: true }
  } catch (error) {
    logForDebugging(`Failed to clean up worktree: ${error}`, {
      level: 'error',
    })
    return { ok: false }
  }
}

export function getWorktreeKeptMessage(
  worktreeSession: WorktreeSession,
  { killTmux }: { killTmux: boolean },
): string {
  if (killTmux) {
    return `Worktree kept at ${worktreeSession.worktreePath} on branch ${worktreeSession.worktreeBranch}. Tmux session terminated.`
  }
  if (worktreeSession.tmuxSessionName) {
    return `Worktree kept. Your work is saved at ${worktreeSession.worktreePath} on branch ${worktreeSession.worktreeBranch}. Reattach to tmux session with: tmux attach -t ${worktreeSession.tmuxSessionName}`
  }
  return `Worktree kept. Your work is saved at ${worktreeSession.worktreePath} on branch ${worktreeSession.worktreeBranch}`
}

export function getWorktreeRemovedMessage(
  worktreeSession: WorktreeSession,
  {
    commitCount,
    changeCount,
    hasTmux,
  }: { commitCount: number; changeCount: number; hasTmux: boolean },
): string {
  const tmuxNote = hasTmux ? ' Tmux session terminated.' : ''
  if (commitCount > 0 && changeCount > 0) {
    return `Worktree removed. ${commitCount} ${commitCount === 1 ? 'commit' : 'commits'} and uncommitted changes were discarded.${tmuxNote}`
  } else if (commitCount > 0) {
    return `Worktree removed. ${commitCount} ${commitCount === 1 ? 'commit' : 'commits'} on ${worktreeSession.worktreeBranch} ${commitCount === 1 ? 'was' : 'were'} discarded.${tmuxNote}`
  } else if (changeCount > 0) {
    return `Worktree removed. Uncommitted changes were discarded.${tmuxNote}`
  }
  return `Worktree removed.${tmuxNote}`
}

export function getWorktreeExitSubtitle(
  worktreeSession: WorktreeSession,
  { changeCount, commitCount }: { changeCount: number; commitCount: number },
): string {
  const branchName = worktreeSession.worktreeBranch
  const hasUncommitted = changeCount > 0
  const hasCommits = commitCount > 0

  if (hasUncommitted && hasCommits) {
    return `You have ${changeCount} uncommitted ${changeCount === 1 ? 'file' : 'files'} and ${commitCount} ${commitCount === 1 ? 'commit' : 'commits'} on ${branchName}. All will be lost if you remove.`
  } else if (hasUncommitted) {
    return `You have ${changeCount} uncommitted ${changeCount === 1 ? 'file' : 'files'}. These will be lost if you remove the worktree.`
  } else if (hasCommits) {
    return `You have ${commitCount} ${commitCount === 1 ? 'commit' : 'commits'} on ${branchName}. The branch will be deleted if you remove the worktree.`
  }
  return 'You are working in a worktree. Keep it to continue working there, or remove it to clean up.'
}

export type WorktreeExitOption = {
  label: string
  value: string
  description: string
}

export function getWorktreeExitOptions(
  worktreeSession: WorktreeSession,
  {
    hasUncommitted,
    hasCommits,
  }: { hasUncommitted: boolean; hasCommits: boolean },
): { options: WorktreeExitOption[]; defaultValue: string } {
  const removeDescription =
    hasUncommitted || hasCommits
      ? 'All changes and commits will be lost.'
      : 'Clean up the worktree directory.'

  if (worktreeSession.tmuxSessionName) {
    return {
      options: [
        {
          label: 'Keep worktree and tmux session',
          value: 'keep-with-tmux',
          description: `Stays at ${worktreeSession.worktreePath}. Reattach with: tmux attach -t ${worktreeSession.tmuxSessionName}`,
        },
        {
          label: 'Keep worktree, kill tmux session',
          value: 'keep-kill-tmux',
          description: `Keeps worktree at ${worktreeSession.worktreePath}, terminates tmux session.`,
        },
        {
          label: 'Remove worktree and tmux session',
          value: 'remove-with-tmux',
          description: removeDescription,
        },
      ],
      defaultValue: 'keep-with-tmux',
    }
  }

  return {
    options: [
      {
        label: 'Keep worktree',
        value: 'keep',
        description: `Stays at ${worktreeSession.worktreePath}`,
      },
      {
        label: 'Remove worktree',
        value: 'remove',
        description: removeDescription,
      },
    ],
    defaultValue: 'keep',
  }
}
