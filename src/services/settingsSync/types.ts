/**
 * Zod schemas and types for the user settings sync API.
 * Based on the backend API contract.
 */

import { z } from 'zod/v4'
/**
 * Content portion of user sync data - flat key-value storage.
 * Keys are opaque strings (typically file paths).
 * Values are UTF-8 string content (JSON, Markdown, etc).
 */
export const UserSyncContentSchema = z.object({
  entries: z.record(z.string(), z.string()),
})

/**
 * Full response from GET /api/claude_code/user_settings
 */
export const UserSyncDataSchema = z.object({
  userId: z.string(),
  version: z.number(),
  lastModified: z.string(), // ISO 8601 timestamp
  checksum: z.string(), // MD5 hash
  content: UserSyncContentSchema,
})

export type UserSyncData = z.infer<typeof UserSyncDataSchema>

export type SettingsSyncFetchResult = {
  success: boolean
  data?: UserSyncData
  isEmpty?: boolean // true if 404 (no data exists)
  error?: string
  skipRetry?: boolean
}

export type SettingsSyncUploadResult = {
  success: boolean
  checksum?: string
  lastModified?: string
  error?: string
}

export const SYNC_KEYS = {
  USER_SETTINGS: '~/.freecode/freecode.json',
  USER_MEMORY: '~/.freecode/CLAUDE.md',
  projectSettings: (projectId: string) =>
    `projects/${projectId}/.freecode/freecode.local.json`,
  projectMemory: (projectId: string) => `projects/${projectId}/CLAUDE.local.md`,
} as const
