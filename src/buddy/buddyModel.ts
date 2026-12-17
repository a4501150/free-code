import type { AppState } from '../state/AppStateStore.js'
import { getGlobalConfig, saveGlobalConfig } from '../utils/config.js'
import { getInitialSettings } from '../utils/settings/settings.js'
import { companionUserId, getCompanion, roll, type Roll } from './companion.js'
import { generateSoul } from './soul.js'
import {
  type Companion,
  type CompanionBones,
  type CompanionSoul,
  RARITY_STARS,
} from './types.js'

export function isBuddyTeaserWindow(): boolean {
  return true
}

export function getBuddyCompanion(): Companion | undefined {
  return getCompanion()
}

export function hasBuddyCompanion(): boolean {
  return Boolean(getGlobalConfig().companion)
}

export function isCompanionMuted(): boolean {
  return getGlobalConfig().companionMuted ?? false
}

export function setCompanionMuted(muted: boolean): void {
  saveGlobalConfig(prev => ({ ...prev, companionMuted: muted }))
}

export function createCompanionPetUpdate(): (prev: AppState) => AppState {
  return prev => ({ ...prev, companionPetAt: Date.now() })
}

export function rollBuddyHatch(): Roll {
  return roll(companionUserId())
}

export function generateCompanionSoul(
  bones: CompanionBones,
  seed: number,
  note: string | undefined,
  signal: AbortSignal,
): Promise<CompanionSoul> {
  return generateSoul(bones, seed, note, signal)
}

export function saveHatchedCompanion(soul: CompanionSoul): void {
  saveGlobalConfig(prev => ({
    ...prev,
    companion: {
      name: soul.name,
      personality: soul.personality,
      hatchedAt: Date.now(),
    },
  }))
}

export function isReducedMotionPreferred(): boolean {
  return getInitialSettings().prefersReducedMotion ?? false
}

export function getBuddyInfoText(): string {
  const companion = getCompanion()
  if (!companion) {
    const userId = companionUserId()
    const { bones } = roll(userId)
    const lines = [
      'You have an unhatched egg!',
      `Species: ${bones.species}`,
      `Rarity: ${bones.rarity} ${RARITY_STARS[bones.rarity]}`,
      '',
      'Your companion will hatch when given a name and personality.',
      'Run /buddy to hatch it.',
    ]
    return lines.join('\n')
  }

  const statLines = Object.entries(companion.stats)
    .map(([name, value]) => `  ${name}: ${value}`)
    .join('\n')

  const lines = [
    `${companion.name} the ${companion.species}`,
    `Rarity: ${companion.rarity} ${RARITY_STARS[companion.rarity]}`,
    `Eye: ${companion.eye}  Hat: ${companion.hat}${companion.shiny ? '  ✨ SHINY' : ''}`,
    `Personality: ${companion.personality}`,
    getGlobalConfig().companionMuted ? 'Companion is muted.' : '',
    '',
    'Stats:',
    statLines,
  ]
  return lines.join('\n')
}
