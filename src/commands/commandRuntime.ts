import type { Command } from '../types/command.js'

type CommandRuntime = {
  getCommands(cwd: string): Promise<Command[]>
  getSkillToolCommands(cwd: string): Promise<Command[]>
  getSlashCommandToolSkills(cwd: string): Promise<Command[]>
  clearCommandsCache(): void
  clearCommandMemoizationCaches(): void
  builtInCommandNames(): Set<string>
}

let runtime: CommandRuntime | undefined

export function registerCommandRuntime(value: CommandRuntime): void {
  runtime = value
}

function requireRuntime(): CommandRuntime {
  if (!runtime) {
    throw new Error('Command registry accessed before initialization')
  }
  return runtime
}

export function getCommands(cwd: string): Promise<Command[]> {
  return requireRuntime().getCommands(cwd)
}

export function getSkillToolCommands(cwd: string): Promise<Command[]> {
  return requireRuntime().getSkillToolCommands(cwd)
}

export function getSlashCommandToolSkills(cwd: string): Promise<Command[]> {
  return requireRuntime().getSlashCommandToolSkills(cwd)
}

export function clearCommandsCache(): void {
  requireRuntime().clearCommandsCache()
}

export function clearCommandMemoizationCaches(): void {
  requireRuntime().clearCommandMemoizationCaches()
}

export function builtInCommandNames(): Set<string> {
  return runtime?.builtInCommandNames() ?? new Set<string>()
}
