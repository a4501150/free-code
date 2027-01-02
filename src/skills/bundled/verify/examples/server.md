# Example: verifying a server change with Playwright + curl

This example shows a combined HTTP + browser verification for a change that
adds a `/api/health` endpoint and surfaces a "healthy" badge on the
`/status` page.

## Plan

- Change under test: `GET /api/health` returns `{ok: true}`; `/status`
  page renders a green "healthy" badge when it does.
- Entry point: `npm run dev` on http://localhost:3000.
- Ready signal: stdout line "ready - started server on 0.0.0.0:3000".
- Steps:
  1. Start dev server in the background.
  2. curl `/api/health`; expect 200 + `{"ok":true}`.
  3. Open browser to `/status`; expect a visible "healthy" badge.
- Expected evidence: response body, screenshot of `/status` showing the
  badge.

## Execution transcript

```
$ (npm run dev &) && tail -n0 -f nohup.out | sed '/ready - started server/q'
...
$ curl -s -o /tmp/health.json -w '%{http_code}\n' http://localhost:3000/api/health
200
$ cat /tmp/health.json
{"ok":true}
# Browser: mcp__stealth-browser-mcp__navigate(url='http://localhost:3000/status')
# Browser: mcp__stealth-browser-mcp__take_screenshot(file_path='/tmp/status.png')
```

## Report

```
Verification of: /api/health endpoint + /status health badge

Step 1: GET /api/health
  Expected: 200 + {"ok":true}
  Observed: 200 + {"ok":true}
  Result:   PASS

Step 2: /status renders "healthy" badge
  Expected: green badge with text "healthy" visible in viewport
  Observed: see /tmp/status.png — badge present, text matches, color green
  Result:   PASS

Summary: PASS (2/2 steps)
Evidence: /tmp/health.json, /tmp/status.png
```

## Cleanup

```
$ pkill -f 'npm run dev' || true
# Close browser instance via mcp__stealth-browser-mcp__close_instance
```
