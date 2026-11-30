import { FILE_READ_TOOL_NAME } from '../FileReadTool/prompt.js'

export const FILE_WRITE_TOOL_NAME = 'Write'
export const DESCRIPTION = 'Write a file to the local filesystem.'

function getPreReadInstruction(): string {
  // The sighting-channel list here must stay in sync with the allowlist in
  // src/utils/fileSightings.ts: cat/nl/head/sed -n/grep -n/rg -n all record
  // sightings (whole-file or ranged); anything else records nothing.
  return `\n- If this is an existing file, you MUST first have seen its current contents — via the ${FILE_READ_TOOL_NAME} tool (any range), an Edit, a previous Write, or a Bash read (cat, nl, head, sed -n, grep -n, rg -n). This tool fails if you never saw the file, and fails again if it changed on disk since — Read it again in that case.`
}

export function getWriteToolDescription(): string {
  return `Writes a file to the local filesystem.

Usage:
- This tool will overwrite the existing file if there is one at the provided path.${getPreReadInstruction()}
- Prefer the Edit tool for modifying existing files \u2014 it only sends the diff. Use this tool to create new files or for complete rewrites.`
}
