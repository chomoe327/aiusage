import { describe, it, expect } from 'vitest'
import { GenericJsonlParser } from '../src/parsers/generic-jsonl.js'
import type { ParseContext } from '../src/types.js'

// Kimi Code (agent-core-v2) wire.jsonl emits usage twice per step: once in the
// `step.end` loop event (wrapped in `context.append_loop_event`) and once in a
// dedicated `usage.record` line (usageScope: 'turn'), both with camelCase fields:
//   {"usage":{"inputOther":473,"output":204,"inputCacheRead":48128,"inputCacheCreation":0}}
// There is no `input`/`input_tokens` field — the parser must map inputOther to
// input, inputCacheRead to cache-read and inputCacheCreation to cache-write, and
// count only the usage.record copy.
describe('GenericJsonlParser kimi (agent-core-v2) usage', () => {
  const parser = new GenericJsonlParser('kimi', 'kimi-for-coding')
  const ctx: ParseContext = {
    sourceFile: '/tmp/wire.jsonl',
    lineOffset: 0,
    sessionId: 'session-1',
    tool: 'kimi',
    now: 1785483969926,
    device: 'test-device',
    deviceInstanceId: 'device-123',
  }

  // Real line captured from a v2 wire.jsonl
  const usageRecordLine = JSON.stringify({
    type: 'usage.record',
    model: 'kimi-code/k3',
    usage: { inputOther: 473, output: 204, inputCacheRead: 48128, inputCacheCreation: 0 },
    usageScope: 'turn',
    time: 1785483926872,
  })

  it('extracts input/output/cache-read/cache-write from usage.record (usageScope: turn)', () => {
    const result = parser.parseLine(usageRecordLine, ctx)
    expect(result).not.toBeNull()
    expect(result!.record).toMatchObject({
      tool: 'kimi',
      model: 'k3',
      inputTokens: 473,
      outputTokens: 204,
      cacheReadTokens: 48128,
      cacheWriteTokens: 0,
    })
    expect(result!.record.ts).toBe(1785483926872)
  })

  it('maps inputCacheCreation to cacheWriteTokens', () => {
    const line = JSON.stringify({
      type: 'usage.record',
      model: 'kimi-code/k3',
      usage: { inputOther: 100, output: 50, inputCacheRead: 200, inputCacheCreation: 300 },
      usageScope: 'turn',
      time: 1785483926872,
    })
    const result = parser.parseLine(line, ctx)
    expect(result!.record).toMatchObject({
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 200,
      cacheWriteTokens: 300,
    })
  })

  it('skips usage.record with non-turn scope', () => {
    const line = JSON.stringify({
      type: 'usage.record',
      model: 'kimi-code/k3',
      usage: { inputOther: 999, output: 999, inputCacheRead: 999, inputCacheCreation: 999 },
      usageScope: 'session',
      time: 1785483926872,
    })
    expect(parser.parseLine(line, ctx)).toBeNull()
  })

  it('skips v2-shaped step.end usage to avoid double counting the usage.record', () => {
    // Wrapped form, as written to wire.jsonl
    const wrapped = JSON.stringify({
      type: 'context.append_loop_event',
      event: {
        type: 'step.end',
        uuid: 'b65c21c8-37ef-4f14-86f5-bc25759393ae',
        turnId: '0',
        step: 1,
        usage: { inputOther: 473, output: 204, inputCacheRead: 48128, inputCacheCreation: 0 },
        finishReason: 'tool_use',
      },
      time: 1785483926872,
    })
    expect(parser.parseLine(wrapped, ctx)).toBeNull()

    // Bare form (defensive; v2 always wraps, but the shape check must hold either way)
    const bare = JSON.stringify({
      type: 'step.end',
      usage: { inputOther: 473, output: 204, inputCacheRead: 48128, inputCacheCreation: 0 },
      time: 1785483926872,
    })
    expect(parser.parseLine(bare, ctx)).toBeNull()
  })

  it('still accepts legacy step.end events with snake_case usage (v1 compat)', () => {
    const line = JSON.stringify({
      type: 'context.append_loop_event',
      event: {
        type: 'step.end',
        usage: { input_tokens: 1200, output_tokens: 300 },
        finishReason: 'stop',
      },
      time: 1785483926872,
    })
    const result = parser.parseLine(line, ctx)
    expect(result).not.toBeNull()
    expect(result!.record).toMatchObject({
      inputTokens: 1200,
      outputTokens: 300,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
  })

  it('still accepts legacy StatusUpdate messages (v1 compat)', () => {
    const line = JSON.stringify({
      type: 'context.append_message',
      message: {
        type: 'StatusUpdate',
        usage: { input_tokens: 500, output_tokens: 100 },
      },
      time: 1785483926872,
    })
    const result = parser.parseLine(line, ctx)
    expect(result).not.toBeNull()
    expect(result!.record.inputTokens).toBe(500)
    expect(result!.record.outputTokens).toBe(100)
  })

  it('a v2 step pair (step.end + usage.record) is counted exactly once', () => {
    const stepEnd = JSON.stringify({
      type: 'context.append_loop_event',
      event: {
        type: 'step.end',
        usage: { inputOther: 473, output: 204, inputCacheRead: 48128, inputCacheCreation: 0 },
      },
      time: 1785483926872,
    })
    const results = [stepEnd, usageRecordLine]
      .map((line, i) => parser.parseLine(line, { ...ctx, lineOffset: i }))
      .filter((r) => r !== null)
    expect(results).toHaveLength(1)
    expect(results[0]!.record).toMatchObject({
      inputTokens: 473,
      outputTokens: 204,
      cacheReadTokens: 48128,
      cacheWriteTokens: 0,
    })
  })
})
