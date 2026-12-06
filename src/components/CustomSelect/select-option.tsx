import React, { type ReactNode } from 'react'
import { ListItem } from '../design-system/ListItem.js'

export type SelectOptionProps = {
  readonly isFocused: boolean

  readonly isSelected: boolean

  readonly children: ReactNode

  readonly description?: string

  readonly shouldShowDownArrow?: boolean

  readonly shouldShowUpArrow?: boolean

  /**
   * Whether ListItem should declare the terminal cursor position.
   * Set false when a child declares its own cursor (e.g. BaseTextInput).
   */
  readonly declareCursor?: boolean
}

export function SelectOption({
  isFocused,
  isSelected,
  children,
  description,
  shouldShowDownArrow,
  shouldShowUpArrow,
  declareCursor,
}: SelectOptionProps): React.ReactNode {
  return (
    <ListItem
      isFocused={isFocused}
      isSelected={isSelected}
      description={description}
      showScrollDown={shouldShowDownArrow}
      showScrollUp={shouldShowUpArrow}
      styled={false}
      declareCursor={declareCursor}
    >
      {children}
    </ListItem>
  )
}
