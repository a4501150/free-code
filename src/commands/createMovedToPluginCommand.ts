import type { DomainUserContentBlock } from '../types/domain.js'
import type { Command } from '../commands.js'
import type { ToolUseContext } from '../Tool.js'

type Options = {
  name: string
  description: string
  progressMessage: string
  pluginName: string
  pluginCommand: string
  //TODO: remove this parameter and its fallback prompt once the plugin marketplace is public.
  /**
   * The prompt to use while the marketplace is private.
   * External users will get this prompt.
   */
  getPromptWhileMarketplaceIsPrivate: (
    args: string,
    context: ToolUseContext,
  ) => Promise<DomainUserContentBlock[]>
}

export function createMovedToPluginCommand({
  name,
  description,
  progressMessage,
  pluginName,
  pluginCommand,
  getPromptWhileMarketplaceIsPrivate,
}: Options): Command {
  return {
    type: 'prompt',
    name,
    description,
    progressMessage,
    contentLength: 0,
    userFacingName() {
      return name
    },
    source: 'builtin',
    async getPromptForCommand(
      args: string,
      context: ToolUseContext,
    ): Promise<DomainUserContentBlock[]> {
      return getPromptWhileMarketplaceIsPrivate(args, context)
    },
  }
}
