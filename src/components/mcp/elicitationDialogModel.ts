import type {
  ElicitRequestFormParams,
  PrimitiveSchemaDefinition,
} from '@modelcontextprotocol/client'
import type { ElicitationRequestEvent } from '../../services/mcp/elicitationHandler.js'
import {
  getEnumLabel,
  getEnumValues,
  getMultiSelectLabel,
  getMultiSelectValues,
  isDateTimeSchema,
  isEnumSchema,
  isMultiSelectEnumSchema,
  validateElicitationInput,
  type ValidationResult,
} from '../../utils/mcp/elicitationValidation.js'
import { plural } from '../../utils/stringUtils.js'

export {
  getEnumLabel,
  getEnumValues,
  getMultiSelectLabel,
  getMultiSelectValues,
  isDateTimeSchema,
  isEnumSchema,
  isMultiSelectEnumSchema,
}

export const REQUIRED_FIELD_ERROR = 'This field is required'

export type ElicitationFormValues = Record<
  string,
  string | number | boolean | string[]
>

export type SchemaField = {
  name: string
  schema: PrimitiveSchemaDefinition
  isRequired: boolean
}

export const isTextField = (
  s: PrimitiveSchemaDefinition,
): s is PrimitiveSchemaDefinition & { type: 'string' | 'number' | 'integer' } =>
  ['string', 'number', 'integer'].includes(s.type)

export function getInitialFormValues(
  requestedSchema: ElicitRequestFormParams['requestedSchema'],
): ElicitationFormValues {
  const initialValues: ElicitationFormValues = {}
  if (requestedSchema.properties) {
    for (const [propName, propSchema] of Object.entries(
      requestedSchema.properties,
    )) {
      if (typeof propSchema === 'object' && propSchema !== null) {
        if (propSchema.default !== undefined) {
          initialValues[propName] = propSchema.default
        }
      }
    }
  }
  return initialValues
}

export function getInitialValidationErrors(
  requestedSchema: ElicitRequestFormParams['requestedSchema'],
): Record<string, string> {
  const initialErrors: Record<string, string> = {}
  for (const [propName, propSchema] of Object.entries(
    requestedSchema.properties,
  )) {
    if (isTextField(propSchema) && propSchema?.default !== undefined) {
      const validation = validateElicitationInput(
        String(propSchema.default),
        propSchema,
      )
      if (!validation.isValid && validation.error) {
        initialErrors[propName] = validation.error
      }
    }
  }
  return initialErrors
}

export function buildSchemaFields(
  requestedSchema: ElicitRequestFormParams['requestedSchema'],
): SchemaField[] {
  const requiredFields = requestedSchema.required ?? []
  return Object.entries(requestedSchema.properties).map(([name, schema]) => ({
    name,
    schema,
    isRequired: requiredFields.includes(name),
  }))
}

export function getInitialTextInputValue(
  schemaFields: SchemaField[],
  formValues: ElicitationFormValues,
): string {
  const firstField = schemaFields[0]
  if (firstField && isTextField(firstField.schema)) {
    const val = formValues[firstField.name]
    if (val === undefined) return ''
    return String(val)
  }
  return ''
}

export function getTextFieldValue(
  schemaFields: SchemaField[],
  formValues: ElicitationFormValues,
  fieldIndex: number,
): string | undefined {
  const field = schemaFields[fieldIndex]
  if (field && isTextField(field.schema) && !isEnumSchema(field.schema)) {
    const val = formValues[field.name]
    return val !== undefined ? String(val) : ''
  }
  return undefined
}

/** Format an ISO date/datetime for display, keeping the ISO value for submission. */
export function formatDateDisplay(
  isoValue: string,
  schema: PrimitiveSchemaDefinition,
): string {
  try {
    const date = new Date(isoValue)
    if (Number.isNaN(date.getTime())) return isoValue
    const format = 'format' in schema ? schema.format : undefined
    if (format === 'date-time') {
      return date.toLocaleDateString('en-US', {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        timeZoneName: 'short',
      })
    }
    // date-only: parse as local date to avoid timezone shift
    const parts = isoValue.split('-')
    if (parts.length === 3) {
      const local = new Date(
        Number(parts[0]),
        Number(parts[1]) - 1,
        Number(parts[2]),
      )
      return local.toLocaleDateString('en-US', {
        weekday: 'short',
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    }
    return isoValue
  } catch {
    return isoValue
  }
}

export function getMultiSelectValidationError({
  schema,
  selected,
  isRequired,
}: {
  schema: PrimitiveSchemaDefinition
  selected: string[]
  isRequired: boolean
}): string | undefined {
  if (!isMultiSelectEnumSchema(schema)) return undefined
  const min = schema.minItems
  const max = schema.maxItems
  // Skip minItems check when field is optional and unset
  if (
    min !== undefined &&
    selected.length < min &&
    (selected.length > 0 || isRequired)
  ) {
    return `Select at least ${min} ${plural(min, 'item')}`
  }
  if (max !== undefined && selected.length > max) {
    return `Select at most ${max} ${plural(max, 'item')}`
  }
  return undefined
}

export type TextFieldCommit =
  | { kind: 'unset' }
  | { kind: 'noop' }
  | {
      kind: 'set'
      value: string | number | boolean | string[] | undefined
      error?: string
    }

export function resolveTextFieldCommit({
  schema,
  value,
  hasCurrentValue,
}: {
  schema: PrimitiveSchemaDefinition
  value: string
  hasCurrentValue: boolean
}): TextFieldCommit {
  const trimmedValue = value.trim()

  // Empty input for non-plain-string types means unset
  if (
    trimmedValue === '' &&
    (schema.type !== 'string' ||
      ('format' in schema && schema.format !== undefined))
  ) {
    return { kind: 'unset' }
  }

  if (trimmedValue === '') {
    // Empty plain string — keep or unset depending on whether it was set
    if (hasCurrentValue) {
      return { kind: 'set', value: '' }
    }
    return { kind: 'noop' }
  }

  const validation = validateElicitationInput(value, schema)
  return {
    kind: 'set',
    value: validation.isValid ? validation.value : value,
    error: validation.isValid ? undefined : validation.error,
  }
}

export function validateRequiredFields(
  requestedSchema: ElicitRequestFormParams['requestedSchema'],
  formValues: ElicitationFormValues,
): boolean {
  const requiredFields = requestedSchema.required || []
  for (const fieldName of requiredFields) {
    const value = formValues[fieldName]
    if (value === undefined || value === null || value === '') {
      return false
    }
    if (Array.isArray(value) && value.length === 0) {
      return false
    }
  }
  return true
}

export function getMissingRequiredFieldNames(
  requestedSchema: ElicitRequestFormParams['requestedSchema'],
  formValues: ElicitationFormValues,
): string[] {
  const requiredFields = requestedSchema.required || []
  return requiredFields.filter(fieldName => formValues[fieldName] === undefined)
}

export function findFirstInvalidFieldIndex({
  schemaFields,
  requiredFields,
  formValues,
  validationErrors,
}: {
  schemaFields: SchemaField[]
  requiredFields: string[]
  formValues: ElicitationFormValues
  validationErrors: Record<string, string>
}): number {
  return schemaFields.findIndex(
    f =>
      (requiredFields.includes(f.name) && formValues[f.name] === undefined) ||
      validationErrors[f.name] !== undefined,
  )
}

export function getNextFieldNavIndex({
  currentFieldIndex,
  focusedButton,
  fieldCount,
  direction,
}: {
  currentFieldIndex: number | undefined
  focusedButton: 'accept' | 'decline' | null
  fieldCount: number
  direction: 'up' | 'down'
}): number {
  const itemCount = fieldCount + 2
  const index =
    currentFieldIndex ??
    (focusedButton === 'accept'
      ? fieldCount
      : focusedButton === 'decline'
        ? fieldCount + 1
        : undefined)
  return index !== undefined
    ? (index + (direction === 'up' ? itemCount - 1 : 1)) % itemCount
    : 0
}

export function getMultiSelectOptionLabelsLower(
  schema: PrimitiveSchemaDefinition,
): string[] {
  if (!isMultiSelectEnumSchema(schema)) return []
  return getMultiSelectValues(schema).map(v =>
    getMultiSelectLabel(schema, v).toLowerCase(),
  )
}

export function getEnumOptionLabelsLower(
  schema: PrimitiveSchemaDefinition,
): string[] {
  if (!isEnumSchema(schema)) return []
  return getEnumValues(schema).map(v => getEnumLabel(schema, v).toLowerCase())
}

export function getEnumStartIndex(
  schema: PrimitiveSchemaDefinition,
  value: unknown,
): number {
  if (!isEnumSchema(schema) || value === undefined) return 0
  const vals = getEnumValues(schema)
  return Math.max(0, vals.indexOf(value as string))
}

export function toggleSelectedOption(
  selected: string[],
  optionValue: string,
): string[] {
  return selected.includes(optionValue)
    ? selected.filter(v => v !== optionValue)
    : [...selected, optionValue]
}

export function ensureOptionSelected(
  selected: string[],
  optionValue: string,
): string[] {
  return selected.includes(optionValue) ? selected : [...selected, optionValue]
}

export function getMultiSelectFieldValue(
  selected: string[],
): string[] | undefined {
  return selected.length > 0 ? selected : undefined
}

export function toggleMultiSelectFieldSelection({
  selected,
  optionValue,
  schema,
  isRequired,
}: {
  selected: string[]
  optionValue: string
  schema: PrimitiveSchemaDefinition
  isRequired: boolean
}): { fieldValue: string[] | undefined; error?: string } {
  const newSelected = toggleSelectedOption(selected, optionValue)
  return {
    fieldValue: getMultiSelectFieldValue(newSelected),
    error: getMultiSelectValidationError({
      schema,
      selected: newSelected,
      isRequired,
    }),
  }
}

// Scroll windowing: pixel-budget the visible field range. A field costs
// label + error-spacer lines, +1 when it has a description, +1 per option
// row while its enum accordion is expanded. DIALOG_OVERHEAD covers dialog
// chrome, buttons and footer.
const DIALOG_OVERHEAD = 14

export function computeFieldBudget(rows: number): number {
  return Math.max(1, rows - DIALOG_OVERHEAD)
}

export function computeFieldHeights({
  schemaFields,
  expandedAccordion,
}: {
  schemaFields: SchemaField[]
  expandedAccordion: string | undefined
}): number[] {
  return schemaFields.map(field => {
    let h = field.schema.description ? 3 : 2
    if (expandedAccordion === field.name) {
      h += isMultiSelectEnumSchema(field.schema)
        ? getMultiSelectValues(field.schema).length
        : isEnumSchema(field.schema)
          ? getEnumValues(field.schema).length
          : 0
    }
    return h
  })
}

export function computeFieldScrollWindow({
  fieldCount,
  fieldHeights,
  currentFieldIndex,
  fieldBudget,
}: {
  fieldCount: number
  fieldHeights: number[]
  currentFieldIndex: number | undefined
  fieldBudget: number
}): { start: number; end: number } {
  if (fieldCount === 0) return { start: 0, end: 0 }
  // When buttons are focused (currentFieldIndex undefined), pin to end
  const focusIdx = currentFieldIndex ?? fieldCount - 1
  let start = focusIdx
  let end = focusIdx + 1
  let used = fieldHeights[focusIdx]!
  // Grow around the focused field, above first, while the budget allows;
  // a field taller than the whole budget still renders alone.
  while (start > 0 && used + fieldHeights[start - 1]! <= fieldBudget) {
    start--
    used += fieldHeights[start]!
  }
  while (end < fieldCount && used + fieldHeights[end]! <= fieldBudget) {
    used += fieldHeights[end]!
    end++
  }
  return { start, end }
}

export type UrlWaitingButtonName =
  | 'accept'
  | 'decline'
  | 'open'
  | 'action'
  | 'cancel'

export function getWaitingButtons(
  showCancel: boolean,
): readonly UrlWaitingButtonName[] {
  return showCancel ? ['open', 'action', 'cancel'] : ['open', 'action']
}

export function parseUrlDisplayParts(url: string): {
  domain: string
  urlBeforeDomain: string
  urlAfterDomain: string
} {
  let domain = ''
  let urlBeforeDomain = ''
  let urlAfterDomain = ''
  try {
    const parsed = new URL(url)
    domain = parsed.hostname
    const domainStart = url.indexOf(domain)
    urlBeforeDomain = url.slice(0, domainStart)
    urlAfterDomain = url.slice(domainStart + domain.length)
  } catch {
    domain = url
  }
  return { domain, urlBeforeDomain, urlAfterDomain }
}

export function getWaitingActionLabel(
  waitingState: ElicitationRequestEvent['waitingState'],
): string {
  return waitingState?.actionLabel ?? 'Continue without waiting'
}
