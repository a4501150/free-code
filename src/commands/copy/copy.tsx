import React, { useRef } from 'react'
import type { CommandResultDisplay } from '../../commands.js'
import type { OptionWithDescription } from '../../components/CustomSelect/select.js'
import { Select } from '../../components/CustomSelect/select.js'
import { Byline } from '../../components/design-system/Byline.js'
import { KeyboardShortcutHint } from '../../components/design-system/KeyboardShortcutHint.js'
import { Pane } from '../../components/design-system/Pane.js'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import { stringWidth } from '../../ink/stringWidth.js'
import { Box, Text } from '../../ink.js'

import type { LocalJSXCommandCall } from '../../types/command.js'
import { countCharInString } from '../../utils/stringUtils.js'
import {
  type CodeBlock,
  type CopySelection,
  RESPONSE_FILENAME,
  copyOrWriteToFile,
  getCopySelectionContent,
  isCopyFullResponseEnabled,
  resolveCopyRequest,
  saveCopyFullResponsePreference,
  writeToFile,
} from './copyModel.js'

export { collectRecentAssistantTexts, fileExtension } from './copyModel.js'

function truncateLine(text: string, maxLen: number): string {
  const firstLine = text.split('\n')[0] ?? ''
  if (stringWidth(firstLine) <= maxLen) {
    return firstLine
  }
  let result = ''
  let width = 0
  const targetWidth = maxLen - 1
  for (const char of firstLine) {
    const charWidth = stringWidth(char)
    if (width + charWidth > targetWidth) break
    result += char
    width += charWidth
  }
  return result + '\u2026'
}

type PickerProps = {
  fullText: string
  codeBlocks: CodeBlock[]
  messageAge: number
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}

function CopyPicker({
  fullText,
  codeBlocks,
  messageAge,
  onDone,
}: PickerProps): React.ReactNode {
  const focusedRef = useRef<CopySelection>('full')

  const options: OptionWithDescription<CopySelection>[] = [
    {
      label: 'Full response',
      value: 'full' as const,
      description: `${fullText.length} chars, ${countCharInString(fullText, '\n') + 1} lines`,
    },
    ...codeBlocks.map((block, index) => {
      const blockLines = countCharInString(block.code, '\n') + 1
      return {
        label: truncateLine(block.code, 60),
        value: index,
        description:
          [block.lang, blockLines > 1 ? `${blockLines} lines` : undefined]
            .filter(Boolean)
            .join(', ') || undefined,
      }
    }),
    {
      label: 'Always copy full response',
      value: 'always' as const,
      description: 'Skip this picker in the future (revert via /config)',
    },
  ]

  async function handleSelect(selected: CopySelection): Promise<void> {
    const content = getCopySelectionContent(selected, fullText, codeBlocks)
    if (selected === 'always') {
      saveCopyFullResponsePreference()
      const result = await copyOrWriteToFile(content.text, content.filename)
      onDone(
        `${result}\nPreference saved. Use /config to change copyFullResponse`,
      )
      return
    }
    const result = await copyOrWriteToFile(content.text, content.filename)
    onDone(result)
  }

  async function handleWrite(selected: CopySelection): Promise<void> {
    const content = getCopySelectionContent(selected, fullText, codeBlocks)
    try {
      const filePath = await writeToFile(content.text, content.filename)
      onDone(`Written to ${filePath}`)
    } catch (e) {
      onDone(`Failed to write file: ${e instanceof Error ? e.message : e}`)
    }
  }

  function handleKeyDown(e: KeyboardEvent): void {
    if (e.key === 'w') {
      e.preventDefault()
      void handleWrite(focusedRef.current)
    }
  }

  return (
    <Pane>
      <Box
        flexDirection="column"
        gap={1}
        tabIndex={0}
        autoFocus
        onKeyDown={handleKeyDown}
      >
        <Text dimColor>Select content to copy:</Text>
        <Select<CopySelection>
          options={options}
          hideIndexes={false}
          onFocus={value => {
            focusedRef.current = value
          }}
          onChange={selected => {
            void handleSelect(selected)
          }}
          onCancel={() => {
            onDone('Copy cancelled', { display: 'system' })
          }}
        />
        <Text dimColor>
          <Byline>
            <KeyboardShortcutHint shortcut="enter" action="copy" />
            <KeyboardShortcutHint shortcut="w" action="write to file" />
            <KeyboardShortcutHint shortcut="esc" action="cancel" />
          </Byline>
        </Text>
      </Box>
    </Pane>
  )
}

export const call: LocalJSXCommandCall = async (onDone, context, args) => {
  const resolution = resolveCopyRequest(context.messages, args)
  if (!resolution.ok) {
    onDone(resolution.message)
    return null
  }

  const { text, codeBlocks, age } = resolution

  if (codeBlocks.length === 0 || isCopyFullResponseEnabled()) {
    const result = await copyOrWriteToFile(text, RESPONSE_FILENAME)
    onDone(result)
    return null
  }

  return (
    <CopyPicker
      fullText={text}
      codeBlocks={codeBlocks}
      messageAge={age}
      onDone={onDone}
    />
  )
}
