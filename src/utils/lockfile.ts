/**
 * Thin re-export wrapper over proper-lockfile.
 *
 * proper-lockfile depends on graceful-fs, which monkey-patches every fs
 * method on first require (~8ms). We now pay that cost unconditionally at
 * startup.
 */

export { lock, lockSync } from 'proper-lockfile'
