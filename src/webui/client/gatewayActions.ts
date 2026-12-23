import {
  DEFAULT_TASK_OUTPUT_TAIL_BYTES,
  type WebPermissionDecision,
  type WebPermissionMode,
  type WebTaskOutput,
  type WebTaskTranscript,
} from '../protocol/attachSchemas.js'
import type { Gateway } from './hooks/useGateway.js'

export function attachGateway(gateway: Gateway, processKey: string): void {
  gateway.attach(processKey)
}

export function detachGateway(gateway: Gateway): void {
  gateway.detach()
}

export function sendPermissionDecision(
  gateway: Gateway,
  requestId: string,
  decision: WebPermissionDecision,
): void {
  gateway.send({ kind: 'permission_decision', requestId, decision })
}

export function sendPermissionMode(
  gateway: Gateway,
  mode: WebPermissionMode,
): void {
  gateway.send({ kind: 'set_permission_mode', mode })
}

export function sendSetModel(gateway: Gateway, model: string): void {
  gateway.send({ kind: 'set_model', model })
}

export function sendTaskInput(
  gateway: Gateway,
  taskId: string,
  data: string,
): void {
  gateway.send({ kind: 'task_input', taskId, data })
}

export function sendTaskResize(
  gateway: Gateway,
  taskId: string,
  cols: number,
  rows: number,
): void {
  gateway.send({ kind: 'task_resize', taskId, cols, rows })
}

export function sendKillTask(gateway: Gateway, taskId: string): void {
  gateway.send({ kind: 'kill_task', taskId })
}

export function sendInterrupt(gateway: Gateway): void {
  gateway.send({ kind: 'interrupt' })
}

export function sendSubmit(
  gateway: Gateway,
  options: {
    content: string
    delivery: 'next' | 'interrupt'
    images: Array<{ mediaType: 'image/png' | 'image/jpeg'; data: string }>
    sessionEpoch: number
  },
): void {
  gateway.send({
    kind: 'submit',
    commandId: crypto.randomUUID(),
    content: options.content,
    ...(options.images.length ? { images: options.images } : {}),
    delivery: options.delivery,
    sessionEpoch: options.sessionEpoch,
  })
}

export function subscribeTask(
  gateway: Gateway,
  taskId: string,
  fromOffset?: number,
): void {
  gateway.send({
    kind: 'subscribe_task',
    taskId,
    ...(fromOffset !== undefined ? { fromOffset } : {}),
  })
}

export function unsubscribeTask(gateway: Gateway, taskId: string): void {
  gateway.send({ kind: 'unsubscribe_task', taskId })
}

export async function requestTaskOutput(
  gateway: Gateway,
  taskId: string,
): Promise<WebTaskOutput | null> {
  const answer = await gateway.request({
    kind: 'get_task_output',
    taskId,
    tailBytes: DEFAULT_TASK_OUTPUT_TAIL_BYTES,
  })
  if (!answer.ok) return null
  return answer.result as WebTaskOutput
}

export async function requestTaskTranscript(
  gateway: Gateway,
  taskId: string,
): Promise<WebTaskTranscript | null> {
  const answer = await gateway.request({
    kind: 'get_task_transcript',
    taskId,
  })
  if (!answer.ok) return null
  return answer.result as WebTaskTranscript
}

export async function requestTaskImage(
  gateway: Gateway,
  itemId: string,
): Promise<{ mediaType: string; data: string }> {
  const answer = await gateway.request({ kind: 'get_image', itemId })
  if (!answer.ok) {
    throw new Error(answer.error?.message ?? 'the session refused')
  }
  return answer.result as { mediaType: string; data: string }
}

export type MessageTaskOutcome = { ok: true } | { ok: false; error: string }

export async function requestMessageTask(
  gateway: Gateway,
  taskId: string,
  content: string,
): Promise<MessageTaskOutcome> {
  const answer = await gateway.request({
    kind: 'message_task',
    taskId,
    content,
    commandId: crypto.randomUUID(),
  })
  if (answer.ok) return { ok: true }
  return { ok: false, error: answer.error?.message ?? 'delivery failed' }
}
