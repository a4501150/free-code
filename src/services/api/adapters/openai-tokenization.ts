import type { TokenCountMessageParam, TokenCountToolParam } from '../adapter.js'

/**
 * OpenAI-family token counting uses the Responses API input_tokens endpoint
 * (`POST {baseUrl}/responses/input_tokens`) for both the responses adapter and
 * the chat-completions adapter. This builds the Responses-shaped request body
 * from the provider-neutral count params.
 */
export function buildOpenAIResponsesInputTokensBody({
  model,
  messages,
  tools,
  system,
}: {
  model: string
  messages: readonly TokenCountMessageParam[]
  tools: readonly TokenCountToolParam[]
  system?: string
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model,
    input: messagesToResponsesInput(messages),
  }
  if (system) body.instructions = system
  if (tools.length > 0) {
    body.tools = tools.map(tool => ({
      type: 'function',
      name: tool.name ?? '',
      description: tool.description ?? '',
      parameters: tool.input_schema ?? { type: 'object', properties: {} },
    }))
  }
  return body
}

function messagesToResponsesInput(
  messages: readonly TokenCountMessageParam[],
): Array<Record<string, unknown>> {
  const input: Array<Record<string, unknown>> = []
  let callCounter = 0

  for (const message of messages) {
    if (message.role === 'user') {
      if (typeof message.content === 'string') {
        input.push({ role: 'user', content: message.content })
        continue
      }
      const contentParts: Array<Record<string, unknown>> = []
      for (const block of message.content) {
        if (block.type === 'text') {
          contentParts.push({
            type: 'input_text',
            text: String(block.text ?? ''),
          })
        } else if (block.type === 'image') {
          const source = block.source as
            | { type?: string; media_type?: string; data?: string }
            | undefined
          if (source?.type === 'base64' && source.data) {
            contentParts.push({
              type: 'input_image',
              image_url: `data:${source.media_type ?? 'image/png'};base64,${source.data}`,
            })
          }
        } else if (block.type === 'tool_result') {
          const callId = String(block.tool_use_id ?? `call_${callCounter++}`)
          input.push({
            type: 'function_call_output',
            call_id: callId,
            output: toolResultText(block.content),
          })
        }
      }
      if (contentParts.length === 1 && contentParts[0]!.type === 'input_text') {
        input.push({ role: 'user', content: contentParts[0]!.text })
      } else if (contentParts.length > 0) {
        input.push({ role: 'user', content: contentParts })
      }
    } else {
      if (typeof message.content === 'string') {
        input.push(assistantMessageItem(message.content))
        continue
      }
      let text = ''
      for (const block of message.content) {
        if (block.type === 'text') {
          text += String(block.text ?? '')
        } else if (block.type === 'tool_use') {
          if (text) {
            input.push(assistantMessageItem(text))
            text = ''
          }
          input.push({
            type: 'function_call',
            call_id: String(block.id ?? `call_${callCounter++}`),
            name: String(block.name ?? ''),
            arguments: JSON.stringify(block.input ?? {}),
          })
        } else if (block.type === 'reasoning') {
          if (text) {
            input.push(assistantMessageItem(text))
            text = ''
          }
          const state = block.providerState?.openaiResponses
          if (state?.reasoningId) {
            input.push({
              type: 'reasoning',
              id: state.reasoningId,
              encrypted_content: state.encryptedContent ?? '',
              summary: state.summary ?? [],
            })
          }
        }
      }
      if (text) input.push(assistantMessageItem(text))
    }
  }
  return input
}

function assistantMessageItem(text: string): Record<string, unknown> {
  return {
    type: 'message',
    role: 'assistant',
    content: [{ type: 'output_text', text, annotations: [] }],
    status: 'completed',
  }
}

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map(c => {
      if (c && typeof c === 'object' && 'text' in c) {
        return String((c as { text?: unknown }).text ?? '')
      }
      if (
        c &&
        typeof c === 'object' &&
        'type' in c &&
        (c as { type?: string }).type === 'image'
      ) {
        return '[Image data attached]'
      }
      return ''
    })
    .join('\n')
}
