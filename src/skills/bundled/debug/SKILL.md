---
name: debug
description: Enable debug logging for this session and help diagnose issues
allowed-tools: Read
argument-hint: '[issue description]'
disable-model-invocation: true
---

# Debug Skill

Help the user debug an issue they're encountering in this current Free Code session.
{{justEnabledSection}}

## Session Debug Log

The debug log for the current session is at: `{{debugLogPath}}`

{{logInfo}}

For additional context, grep for [ERROR] and [WARN] lines across the full file.

## Issue Description

{{issueDescription}}

## Settings

Remember that settings are in:

- user - {{userSettingsPath}}
- project - {{projectSettingsPath}}
- local - {{localSettingsPath}}

## Instructions

1. Review the user's issue description
2. The last {{debugLinesRead}} lines show the debug file format. Look for [ERROR] and [WARN] entries, stack traces, and failure patterns across the file
3. If the issue involves Free Code features, research them with a general-purpose subagent
4. Explain what you found in plain language
5. Suggest concrete fixes or next steps
