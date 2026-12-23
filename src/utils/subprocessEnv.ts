/**
 * Environment for spawned child processes. Sensitive-variable scrubbing was
 * removed; children inherit the process environment.
 */
export function subprocessEnv(): NodeJS.ProcessEnv {
  return process.env
}
