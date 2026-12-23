/**
 * Host-agnostic remote (SSE / HTTP / claude.ai-proxy) MCP server menu:
 * renders from the server row plus the raw MCP commands/resources arrays,
 * reaches the connection manager through the onReconnect/onToggleEnabled
 * callbacks, and reports a cleared-auth server through onServerDisconnected
 * (client marked needs-auth / failed, its tools/commands/resources dropped).
 * The host adapter (components/mcp/MCPRemoteServerMenu.tsx) reads AppState,
 * wires the callbacks and performs the store write.
 */

import figures from 'figures'
import { openBrowser } from '../../../utils/browser.js'
import React, { useEffect, useRef, useState } from 'react'
import type { Command, CommandResultDisplay } from '../../../commands.js'
import { useExitOnCtrlCDWithKeybindings } from '../../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { useTerminalSize } from '../../../hooks/useTerminalSize.js'
import { setClipboard } from '../../../ink/termio/osc.js'
// eslint-disable-next-line custom-rules/prefer-use-keybindings -- raw j/k/arrow menu navigation
import { Box, color, Link, Text, useInput, useTheme } from '../../../ink.js'
import { useKeybinding } from '../../../keybindings/useKeybinding.js'
import type { McpActions } from '../../../services/mcp/mcpActions.js'
import { describeMcpConfigFilePath } from '../../../services/mcp/utils.js'
import type { ServerResource } from '../../../services/mcp/types.js'
import { ConfigurableShortcutHint } from '../../ConfigurableShortcutHint.js'
import { Select } from '../../CustomSelect/index.js'
import { Byline } from '../../design-system/Byline.js'
import { KeyboardShortcutHint } from '../../design-system/KeyboardShortcutHint.js'
import { Spinner } from '../../Spinner.js'
import TextInput from '../../TextInput.js'
import { CapabilitiesSection } from '../../mcp/CapabilitiesSection.js'
import type {
  ClaudeAIServerInfo,
  HTTPServerInfo,
  SSEServerInfo,
} from '../../mcp/types.js'
import { handleReconnectError } from '../../mcp/utils/reconnectHelpers.js'
import { capitalize } from '../../../utils/stringUtils.js'
import {
  authenticateRemoteServer,
  buildClaudeAIAuthUrl,
  buildRemoteServerMenuOptions,
  clearClaudeAIServerAuth,
  clearRemoteServerAuth,
  countServerPrompts,
  formatReconnectResultMessage,
  getClaudeAIConnectorsUrl,
  getMcpServerStatusKind,
  getRemoteAuthenticationCopy,
  isRemoteServerEffectivelyAuthenticated,
  reconnectAfterClaudeAIAuth,
  toggleMcpServerEnabled,
  writeTerminalOutput,
} from './mcpServerMenuModel.js'

type Props = {
  server: SSEServerInfo | HTTPServerInfo | ClaudeAIServerInfo
  serverToolsCount: number
  commands: Command[]
  resources: Record<string, ServerResource[]>
  onReconnect: McpActions['reconnectMcpServer']
  onToggleEnabled: McpActions['toggleMcpServer']
  /**
   * Reports a server whose auth was just cleared: the host marks the client
   * with `clientType` and drops the server's tools/commands/resources.
   */
  onServerDisconnected: (
    serverName: string,
    clientType: 'needs-auth' | 'failed',
  ) => void
  onViewTools: () => void
  onCancel: () => void
  onComplete?: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  borderless?: boolean
}

export function MCPRemoteServerMenu({
  server,
  serverToolsCount,
  commands,
  resources,
  onReconnect,
  onToggleEnabled,
  onServerDisconnected,
  onViewTools,
  onCancel,
  onComplete,
  borderless = false,
}: Props): React.ReactNode {
  const [theme] = useTheme()
  const exitState = useExitOnCtrlCDWithKeybindings()
  const { columns: terminalColumns } = useTerminalSize()
  const [isAuthenticating, setIsAuthenticating] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  const [authorizationUrl, setAuthorizationUrl] = React.useState<string | null>(
    null,
  )
  const [isReconnecting, setIsReconnecting] = useState(false)
  const authAbortControllerRef = useRef<AbortController | null>(null)
  const [isClaudeAIAuthenticating, setIsClaudeAIAuthenticating] =
    useState(false)
  const [claudeAIAuthUrl, setClaudeAIAuthUrl] = useState<string | null>(null)
  const [isClaudeAIClearingAuth, setIsClaudeAIClearingAuth] = useState(false)
  const [claudeAIClearAuthUrl, setClaudeAIClearAuthUrl] = useState<
    string | null
  >(null)
  const [claudeAIClearAuthBrowserOpened, setClaudeAIClearAuthBrowserOpened] =
    useState(false)
  const [urlCopied, setUrlCopied] = useState(false)
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  )
  const unmountedRef = useRef(false)
  const [callbackUrlInput, setCallbackUrlInput] = useState('')
  const [callbackUrlCursorOffset, setCallbackUrlCursorOffset] = useState(0)
  const [manualCallbackSubmit, setManualCallbackSubmit] = useState<
    ((url: string) => void) | null
  >(null)

  // If the component unmounts mid-auth (e.g. a parent component's Esc handler
  // navigates away before ours fires), abort the OAuth flow so the callback
  // server is closed. Without this, the server stays bound and the process
  // can outlive the terminal. Also clear the copy-feedback timer and mark
  // unmounted so the async setClipboard callback doesn't setUrlCopied /
  // schedule a new timer after unmount.
  useEffect(
    () => () => {
      unmountedRef.current = true
      authAbortControllerRef.current?.abort()
      if (copyTimeoutRef.current !== undefined) {
        clearTimeout(copyTimeoutRef.current)
      }
    },
    [],
  )

  const isEffectivelyAuthenticated = isRemoteServerEffectivelyAuthenticated(
    server,
    serverToolsCount,
  )

  const handleClaudeAIAuthComplete = React.useCallback(async () => {
    setIsClaudeAIAuthenticating(false)
    setClaudeAIAuthUrl(null)
    setIsReconnecting(true)
    try {
      onComplete?.(
        await reconnectAfterClaudeAIAuth({
          serverName: server.name,
          onReconnect,
        }),
      )
    } finally {
      setIsReconnecting(false)
    }
  }, [onReconnect, server.name, onComplete])

  const handleClaudeAIClearAuthComplete = React.useCallback(async () => {
    await clearClaudeAIServerAuth(server)

    onServerDisconnected(server.name, 'needs-auth')

    onComplete?.(`Disconnected from ${server.name}.`)
    setIsClaudeAIClearingAuth(false)
    setClaudeAIClearAuthUrl(null)
    setClaudeAIClearAuthBrowserOpened(false)
  }, [server, onServerDisconnected, onComplete])

  useKeybinding(
    'confirm:no',
    () => {
      authAbortControllerRef.current?.abort()
      authAbortControllerRef.current = null
      setIsAuthenticating(false)
      setAuthorizationUrl(null)
    },
    {
      context: 'Confirmation',
      isActive: isAuthenticating,
    },
  )

  useKeybinding(
    'confirm:no',
    () => {
      setIsClaudeAIAuthenticating(false)
      setClaudeAIAuthUrl(null)
    },
    {
      context: 'Confirmation',
      isActive: isClaudeAIAuthenticating,
    },
  )

  useKeybinding(
    'confirm:no',
    () => {
      setIsClaudeAIClearingAuth(false)
      setClaudeAIClearAuthUrl(null)
      setClaudeAIClearAuthBrowserOpened(false)
    },
    {
      context: 'Confirmation',
      isActive: isClaudeAIClearingAuth,
    },
  )

  useInput((input, key) => {
    if (key.return && isClaudeAIAuthenticating) {
      void handleClaudeAIAuthComplete()
    }
    if (key.return && isClaudeAIClearingAuth) {
      if (claudeAIClearAuthBrowserOpened) {
        void handleClaudeAIClearAuthComplete()
      } else {
        // First Enter: open the browser
        const connectorsUrl = getClaudeAIConnectorsUrl()
        setClaudeAIClearAuthUrl(connectorsUrl)
        setClaudeAIClearAuthBrowserOpened(true)
        void openBrowser(connectorsUrl)
      }
    }
    if (input === 'c' && !urlCopied) {
      const urlToCopy =
        authorizationUrl || claudeAIAuthUrl || claudeAIClearAuthUrl
      if (urlToCopy) {
        void setClipboard(urlToCopy).then(raw => {
          if (unmountedRef.current) return
          if (raw) writeTerminalOutput(raw)
          setUrlCopied(true)
          if (copyTimeoutRef.current !== undefined) {
            clearTimeout(copyTimeoutRef.current)
          }
          copyTimeoutRef.current = setTimeout(setUrlCopied, 2000, false)
        })
      }
    }
  })

  const capitalizedServerName = capitalize(String(server.name))

  // Count MCP prompts for this server (skills are shown in /skills, not here)
  const serverCommandsCount = countServerPrompts(commands, server.name)

  const handleClaudeAIAuth = React.useCallback(async () => {
    const authUrl = buildClaudeAIAuthUrl(server)

    setClaudeAIAuthUrl(authUrl)
    setIsClaudeAIAuthenticating(true)
    await openBrowser(authUrl)
  }, [server])

  const handleClaudeAIClearAuth = React.useCallback(() => {
    setIsClaudeAIClearingAuth(true)
  }, [])

  const handleToggleEnabled = React.useCallback(async () => {
    await toggleMcpServerEnabled({
      server,
      onToggleEnabled,
      onCancel,
      onComplete,
    })
  }, [server, onToggleEnabled, onCancel, onComplete])

  const handleAuthenticate = React.useCallback(async () => {
    if (server.config.type === 'claudeai-proxy') return

    setIsAuthenticating(true)
    setError(null)

    const controller = new AbortController()
    authAbortControllerRef.current = controller

    try {
      const outcome = await authenticateRemoteServer({
        server,
        signal: controller.signal,
        serverToolsCount,
        onAuthorizationUrl: setAuthorizationUrl,
        onWaitingForCallback: submit => setManualCallbackSubmit(() => submit),
        onReconnect,
      })
      if (outcome.kind === 'error') {
        setError(outcome.message)
      } else if (outcome.kind === 'complete') {
        onComplete?.(outcome.message)
      }
    } finally {
      setIsAuthenticating(false)
      authAbortControllerRef.current = null
      setManualCallbackSubmit(null)
      setCallbackUrlInput('')
    }
  }, [server, serverToolsCount, onComplete, onReconnect])

  const handleClearAuth = async () => {
    if (await clearRemoteServerAuth(server)) {
      // Mark the server failed and drop its capabilities (host-owned store write)
      onServerDisconnected(server.name, 'failed')

      onComplete?.(`Authentication cleared for ${server.name}.`)
    }
  }

  if (isAuthenticating) {
    // XAA: silent exchange (cached id_token → no browser), so don't claim
    // one will open. If IdP login IS needed, authorizationUrl populates and
    // the URL fallback block below still renders.
    const authCopy = getRemoteAuthenticationCopy(server)
    return (
      <Box flexDirection="column" gap={1} padding={1}>
        <Text color="claude">Authenticating with {server.name}…</Text>
        <Box>
          <Spinner />
          <Text>{authCopy}</Text>
        </Box>
        {authorizationUrl && (
          <Box flexDirection="column">
            <Box>
              <Text dimColor>
                If your browser doesn&apos;t open automatically, copy this URL
                manually{' '}
              </Text>
              {urlCopied ? (
                <Text color="success">(Copied!)</Text>
              ) : (
                <Text dimColor>
                  <KeyboardShortcutHint shortcut="c" action="copy" parens />
                </Text>
              )}
            </Box>
            <Link url={authorizationUrl} />
          </Box>
        )}
        {isAuthenticating && authorizationUrl && manualCallbackSubmit && (
          <Box flexDirection="column" marginTop={1}>
            <Text dimColor>
              If the redirect page shows a connection error, paste the URL from
              your browser&apos;s address bar:
            </Text>
            <Box>
              <Text dimColor>URL {'>'} </Text>
              <TextInput
                value={callbackUrlInput}
                onChange={setCallbackUrlInput}
                onSubmit={(value: string) => {
                  manualCallbackSubmit(value.trim())
                  setCallbackUrlInput('')
                }}
                cursorOffset={callbackUrlCursorOffset}
                onChangeCursorOffset={setCallbackUrlCursorOffset}
                columns={terminalColumns - 8}
              />
            </Box>
          </Box>
        )}
        <Box marginLeft={3}>
          <Text dimColor>
            Return here after authenticating in your browser. Press Esc to go
            back.
          </Text>
        </Box>
      </Box>
    )
  }

  if (isClaudeAIAuthenticating) {
    return (
      <Box flexDirection="column" gap={1} padding={1}>
        <Text color="claude">Authenticating with {server.name}…</Text>
        <Box>
          <Spinner />
          <Text> A browser window will open for authentication</Text>
        </Box>
        {claudeAIAuthUrl && (
          <Box flexDirection="column">
            <Box>
              <Text dimColor>
                If your browser doesn&apos;t open automatically, copy this URL
                manually{' '}
              </Text>
              {urlCopied ? (
                <Text color="success">(Copied!)</Text>
              ) : (
                <Text dimColor>
                  <KeyboardShortcutHint shortcut="c" action="copy" parens />
                </Text>
              )}
            </Box>
            <Link url={claudeAIAuthUrl} />
          </Box>
        )}
        <Box marginLeft={3} flexDirection="column">
          <Text color="permission">
            Press <Text bold>Enter</Text> after authenticating in your browser.
          </Text>
          <Text dimColor italic>
            <ConfigurableShortcutHint
              action="confirm:no"
              context="Confirmation"
              description="back"
            />
          </Text>
        </Box>
      </Box>
    )
  }

  if (isClaudeAIClearingAuth) {
    return (
      <Box flexDirection="column" gap={1} padding={1}>
        <Text color="claude">Clear authentication for {server.name}</Text>
        {claudeAIClearAuthBrowserOpened ? (
          <>
            <Text>
              Find the MCP server in the browser and click
              &quot;Disconnect&quot;.
            </Text>
            {claudeAIClearAuthUrl && (
              <Box flexDirection="column">
                <Box>
                  <Text dimColor>
                    If your browser didn&apos;t open automatically, copy this
                    URL manually{' '}
                  </Text>
                  {urlCopied ? (
                    <Text color="success">(Copied!)</Text>
                  ) : (
                    <Text dimColor>
                      <KeyboardShortcutHint shortcut="c" action="copy" parens />
                    </Text>
                  )}
                </Box>
                <Link url={claudeAIClearAuthUrl} />
              </Box>
            )}
            <Box marginLeft={3} flexDirection="column">
              <Text color="permission">
                Press <Text bold>Enter</Text> when done.
              </Text>
              <Text dimColor italic>
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Confirmation"
                  description="back"
                />
              </Text>
            </Box>
          </>
        ) : (
          <>
            <Text>
              This will open claude.ai in the browser. Find the MCP server in
              the list and click &quot;Disconnect&quot;.
            </Text>
            <Box marginLeft={3} flexDirection="column">
              <Text color="permission">
                Press <Text bold>Enter</Text> to open the browser.
              </Text>
              <Text dimColor italic>
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Confirmation"
                  description="back"
                />
              </Text>
            </Box>
          </>
        )}
      </Box>
    )
  }

  if (isReconnecting) {
    return (
      <Box flexDirection="column" gap={1} padding={1}>
        <Text color="text">
          Connecting to <Text bold>{server.name}</Text>…
        </Text>
        <Box>
          <Spinner />
          <Text> Establishing connection to MCP server</Text>
        </Box>
        <Text dimColor>This may take a few moments.</Text>
      </Box>
    )
  }

  const menuOptions = buildRemoteServerMenuOptions(
    server,
    isEffectivelyAuthenticated,
    serverToolsCount,
  )
  const statusKind = getMcpServerStatusKind(server.client)

  return (
    <Box flexDirection="column">
      <Box
        flexDirection="column"
        paddingX={1}
        borderStyle={borderless ? undefined : 'round'}
      >
        <Box marginBottom={1}>
          <Text bold>{capitalizedServerName} MCP Server</Text>
        </Box>

        <Box flexDirection="column" gap={0}>
          <Box>
            <Text bold>Status: </Text>
            {statusKind === 'disabled' ? (
              <Text>{color('inactive', theme)(figures.radioOff)} disabled</Text>
            ) : statusKind === 'connected' ? (
              <Text>{color('success', theme)(figures.tick)} connected</Text>
            ) : statusKind === 'pending' ? (
              <>
                <Text dimColor>{figures.radioOff}</Text>
                <Text> connecting…</Text>
              </>
            ) : statusKind === 'needs-auth' ? (
              <Text>
                {color('warning', theme)(figures.triangleUpOutline)} needs
                authentication
              </Text>
            ) : (
              <Text>{color('error', theme)(figures.cross)} failed</Text>
            )}
          </Box>

          {server.transport !== 'claudeai-proxy' && (
            <Box>
              <Text bold>Auth: </Text>
              {isEffectivelyAuthenticated ? (
                <Text>
                  {color('success', theme)(figures.tick)} authenticated
                </Text>
              ) : (
                <Text>
                  {color('error', theme)(figures.cross)} not authenticated
                </Text>
              )}
            </Box>
          )}

          <Box>
            <Text bold>URL: </Text>
            <Text dimColor>{server.config.url}</Text>
          </Box>

          <Box>
            <Text bold>Config location: </Text>
            <Text dimColor>{describeMcpConfigFilePath(server.scope)}</Text>
          </Box>

          {statusKind === 'connected' && (
            <CapabilitiesSection
              serverToolsCount={serverToolsCount}
              serverPromptsCount={serverCommandsCount}
              serverResourcesCount={resources[server.name]?.length || 0}
            />
          )}

          {statusKind === 'connected' && serverToolsCount > 0 && (
            <Box>
              <Text bold>Tools: </Text>
              <Text dimColor>{serverToolsCount} tools</Text>
            </Box>
          )}
        </Box>

        {error && (
          <Box marginTop={1}>
            <Text color="error">Error: {error}</Text>
          </Box>
        )}

        {menuOptions.length > 0 && (
          <Box marginTop={1}>
            <Select
              options={menuOptions}
              onChange={async value => {
                switch (value) {
                  case 'tools':
                    onViewTools()
                    break
                  case 'auth':
                  case 'reauth':
                    await handleAuthenticate()
                    break
                  case 'clear-auth':
                    await handleClearAuth()
                    break
                  case 'claudeai-auth':
                    await handleClaudeAIAuth()
                    break
                  case 'claudeai-clear-auth':
                    handleClaudeAIClearAuth()
                    break
                  case 'reconnectMcpServer':
                    setIsReconnecting(true)
                    try {
                      const result = await onReconnect(server.name)
                      onComplete?.(
                        formatReconnectResultMessage(result, server.name),
                      )
                    } catch (err) {
                      onComplete?.(handleReconnectError(err, server.name))
                    } finally {
                      setIsReconnecting(false)
                    }
                    break
                  case 'toggle-enabled':
                    await handleToggleEnabled()
                    break
                  case 'back':
                    onCancel()
                    break
                }
              }}
              onCancel={onCancel}
            />
          </Box>
        )}
      </Box>

      <Box marginTop={1}>
        <Text dimColor italic>
          {exitState.pending ? (
            <>Press {exitState.keyName} again to exit</>
          ) : (
            <Byline>
              <KeyboardShortcutHint shortcut="↑↓" action="navigate" />
              <KeyboardShortcutHint shortcut="Enter" action="select" />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Confirmation"
                description="back"
              />
            </Byline>
          )}
        </Text>
      </Box>
    </Box>
  )
}
