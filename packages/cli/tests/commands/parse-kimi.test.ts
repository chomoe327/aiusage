import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Database from 'better-sqlite3'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { initializeDatabase } from '../../src/db/index.js'

vi.mock('node:os', async () => {
  const actual = await vi.importActual('node:os')
  return {
    ...actual,
    homedir: () => join(tmpdir(), 'aiusage-parse-kimi-test'),
  }
})

// Must import after mock so it picks up the mocked homedir
const { runParse } = await import('../../src/commands/parse.js')

// Legacy-shaped (v1) step.end line: accepted on all parser versions, so this
// test exercises session-id extraction independently of the usage format.
function stepEndLine(inputTokens: number, outputTokens: number, time: number): string {
  return JSON.stringify({
    type: 'context.append_loop_event',
    event: {
      type: 'step.end',
      usage: { input_tokens: inputTokens, output_tokens: outputTokens },
      finishReason: 'stop',
    },
    time,
  })
}

function writeWireLog(sessionDir: string, agent: string, lines: string[]): void {
  const dir = join(sessionDir, 'agents', agent)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'wire.jsonl'), lines.join('\n') + '\n')
}

describe('runParse with kimi', () => {
  const testDir = join(tmpdir(), 'aiusage-parse-kimi-test')
  let cacheDb: Database.Database

  beforeEach(() => {
    mkdirSync(join(testDir, '.aiusage'), { recursive: true })
    writeFileSync(join(testDir, '.aiusage', 'watermark.json'), '{}')

    cacheDb = new Database(':memory:')
    initializeDatabase(cacheDb)

    const sessionsRoot = join(testDir, '.kimi-code', 'sessions', 'wd_test')
    const sessionA = join(sessionsRoot, 'session_aaa-111')
    const sessionB = join(sessionsRoot, 'session_bbb-222')
    writeWireLog(sessionA, 'main', [stepEndLine(1200, 300, 1785483926872)])
    writeWireLog(sessionA, 'agent-1', [stepEndLine(800, 100, 1785483927000)])
    writeWireLog(sessionB, 'main', [stepEndLine(500, 50, 1785483928000)])
  })

  afterEach(() => {
    cacheDb.close()
    rmSync(testDir, { recursive: true, force: true })
  })

  it('extracts the session id from the wire.jsonl path', async () => {
    const result = await runParse(cacheDb, 'kimi')
    expect(result.errors).toHaveLength(0)
    expect(result.parsedCount).toBe(3)

    const rows = cacheDb
      .prepare(`SELECT DISTINCT session_id FROM records WHERE tool = 'kimi'`)
      .all() as { session_id: string }[]
    expect(rows.map((r) => r.session_id).sort()).toEqual(['session_aaa-111', 'session_bbb-222'])
  })

  it('assigns sub-agent wire logs to the parent session', async () => {
    await runParse(cacheDb, 'kimi')

    const row = cacheDb
      .prepare(`SELECT session_id, input_tokens FROM records WHERE tool = 'kimi' AND input_tokens = 800`)
      .get() as { session_id: string; input_tokens: number }
    expect(row.session_id).toBe('session_aaa-111')
  })
})
