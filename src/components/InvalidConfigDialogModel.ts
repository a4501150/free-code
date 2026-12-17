import type { ConfigParseError } from '../utils/errors.js'
import {
  jsonStringify,
  writeFileSync_DEPRECATED,
} from '../utils/slowOperations.js'

export function writeDefaultConfigForError(error: ConfigParseError): void {
  writeFileSync_DEPRECATED(
    error.filePath,
    jsonStringify(error.defaultConfig, null, 2),
    { flush: false, encoding: 'utf8' },
  )
}
