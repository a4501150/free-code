import figures from 'figures'
import { errorMessage } from '../../utils/errors.js'
import { logError } from '../../utils/log.js'
import { validateManifest } from '../../utils/plugins/validatePlugin.js'
import { plural } from '../../utils/stringUtils.js'

export const VALIDATE_PLUGIN_USAGE_TEXT =
  'Usage: /plugin validate <path>\n\n' +
  'Validate a plugin or marketplace manifest file or directory.\n\n' +
  'Examples:\n' +
  '  /plugin validate .claude-plugin/plugin.json\n' +
  '  /plugin validate /path/to/plugin-directory\n' +
  '  /plugin validate .\n\n' +
  'When given a directory, automatically validates .claude-plugin/marketplace.json\n' +
  'or .claude-plugin/plugin.json (prefers marketplace if both exist).\n\n' +
  'Or from the command line:\n' +
  '  claude plugin validate <path>'

export async function validatePluginAndFormat(path: string): Promise<string> {
  try {
    const result = await validateManifest(path)

    let output = ''

    output += `Validating ${result.fileType} manifest: ${result.filePath}\n\n`

    if (result.errors.length > 0) {
      output += `${figures.cross} Found ${result.errors.length} ${plural(result.errors.length, 'error')}:\n\n`

      result.errors.forEach(error => {
        output += `  ${figures.pointer} ${error.path}: ${error.message}\n`
      })

      output += '\n'
    }

    if (result.warnings.length > 0) {
      output += `${figures.warning} Found ${result.warnings.length} ${plural(result.warnings.length, 'warning')}:\n\n`

      result.warnings.forEach(warning => {
        output += `  ${figures.pointer} ${warning.path}: ${warning.message}\n`
      })

      output += '\n'
    }

    if (result.success) {
      if (result.warnings.length > 0) {
        output += `${figures.tick} Validation passed with warnings\n`
      } else {
        output += `${figures.tick} Validation passed\n`
      }

      process.exitCode = 0
    } else {
      output += `${figures.cross} Validation failed\n`

      process.exitCode = 1
    }

    return output
  } catch (error) {
    process.exitCode = 2

    logError(error)

    return `${figures.cross} Unexpected error during validation: ${errorMessage(error)}`
  }
}
