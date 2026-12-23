import {
  addDirHelpMessage,
  validateDirectoryForWorkspace,
} from '../../../commands/add-dir/validation.js'
import type { ToolPermissionContext } from '../../../Tool.js'
import type { SuggestionItem } from '../../PromptInput/PromptInputFooterSuggestions.js'
import { getDirectoryCompletions } from '../../../utils/suggestions/directoryCompletion.js'

export async function loadDirectorySuggestions(
  path: string,
): Promise<SuggestionItem[]> {
  if (!path) return []
  return getDirectoryCompletions(path)
}

export async function validateWorkspaceDirectoryInput(
  path: string,
  permissionContext: ToolPermissionContext,
): Promise<
  { ok: true; absolutePath: string } | { ok: false; message: string }
> {
  const result = await validateDirectoryForWorkspace(path, permissionContext)
  if (result.resultType === 'success') {
    return { ok: true, absolutePath: result.absolutePath }
  }
  return { ok: false, message: addDirHelpMessage(result) }
}
