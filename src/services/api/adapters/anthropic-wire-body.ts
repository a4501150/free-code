import {
  domainBlockToAnthropic,
  domainUserBlockToAnthropic,
} from '../../../types/domainConversion.js'
import type {
  DomainMessageParam,
  DomainMessageRequest,
} from '../domain-transport.js'

function domainMessageToWireParam(
  message: DomainMessageParam,
): Record<string, unknown> {
  if (message.role === 'user') {
    return {
      role: 'user',
      content: message.content.map(domainUserBlockToAnthropic),
    }
  }
  return {
    role: 'assistant',
    content: message.content.flatMap(block => {
      const converted = domainBlockToAnthropic(block)
      if (!converted) return []
      const cacheControl = (block as unknown as { cache_control?: unknown })
        .cache_control
      return [
        {
          ...converted,
          ...(cacheControl !== undefined && { cache_control: cacheControl }),
        },
      ]
    }),
  }
}

/**
 * Convert domain messages to Anthropic wire messages for token counting.
 * Domain reasoning blocks become `thinking` / `redacted_thinking` blocks
 * (unsigned reasoning is dropped, matching what a request would send).
 */
export function domainMessagesToAnthropicWire<
  T extends {
    role: 'user' | 'assistant'
    content: string | Array<{ type: string; [key: string]: any }>
  },
>(messages: T[]): T[] {
  return messages.map(message => {
    if (typeof message.content === 'string') return message
    if (message.role === 'user') {
      return {
        ...message,
        content: message.content.map(block =>
          domainUserBlockToAnthropic(block as never),
        ),
      }
    }
    return {
      ...message,
      content: message.content.flatMap(block => {
        const converted = domainBlockToAnthropic(block as never)
        if (!converted) return []
        const cacheControl = (block as { cache_control?: unknown })
          .cache_control
        return [
          {
            ...converted,
            ...(cacheControl !== undefined && { cache_control: cacheControl }),
          },
        ]
      }),
    }
  })
}

export function buildAnthropicWireBody(
  request: DomainMessageRequest,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages.map(domainMessageToWireParam),
    max_tokens: request.maxTokens,
  }

  if (request.system) body.system = request.system
  if (request.tools && request.tools.length > 0) body.tools = request.tools
  if (request.toolChoice) body.tool_choice = request.toolChoice
  if (request.thinking) {
    if (request.thinking.type === 'enabled') {
      const { type: _type, budgetTokens, ...rest } = request.thinking
      body.thinking = {
        ...rest,
        type: 'enabled',
        budget_tokens: budgetTokens,
      }
    } else {
      body.thinking = request.thinking
    }
  }
  if (request.temperature !== undefined) body.temperature = request.temperature
  if (request.speed) body.speed = request.speed
  if (request.betas) body.betas = request.betas
  if (request.metadata) body.metadata = request.metadata
  if (request.outputConfig) body.output_config = request.outputConfig
  if (request.contextManagement)
    body.context_management = request.contextManagement
  if (request.stopSequences) body.stop_sequences = request.stopSequences

  if (request.extraBody) {
    for (const [key, value] of Object.entries(request.extraBody)) {
      if (!(key in body)) {
        body[key] = value
      }
    }
  }

  return body
}
