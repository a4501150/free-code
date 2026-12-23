import * as React from 'react'
import {
  createCompanionPetUpdate,
  getBuddyCompanion,
  getBuddyInfoText,
  rollBuddyHatch,
  setCompanionMuted,
} from '../../buddy/buddyModel.js'
import { BuddyHatchDialog } from '../../buddy/BuddyHatchDialog.js'
import { BuddyMenu } from '../../buddy/BuddyMenu.js'
import type { LocalJSXCommandCall } from '../../types/command.js'

export const call: LocalJSXCommandCall = async (onDone, context, args) => {
  const sub = (args || '').trim().toLowerCase()

  switch (sub) {
    case 'mute': {
      setCompanionMuted(true)
      onDone('Companion muted.')
      return null
    }

    case 'unmute': {
      setCompanionMuted(false)
      onDone('Companion unmuted.')
      return null
    }

    case 'pet': {
      const companion = getBuddyCompanion()
      if (!companion) {
        onDone('No companion yet. Run /buddy to see your egg!', {
          display: 'system',
        })
        return null
      }
      // Fires the hearts burst on the ambient sprite; AppState is the only
      // channel from command code to the footer.
      context.setAppState(createCompanionPetUpdate())
      onDone(`You pet ${companion.name}. ${companion.name} seems happy!`)
      return null
    }

    case 'info': {
      onDone(getBuddyInfoText())
      return null
    }

    default: {
      const companion = getBuddyCompanion()
      if (!companion) {
        const { bones, inspirationSeed } = rollBuddyHatch()
        return (
          <BuddyHatchDialog
            onDone={onDone}
            bones={bones}
            seed={inspirationSeed}
          />
        )
      }
      return <BuddyMenu onDone={onDone} />
    }
  }
}
