import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { createBridge } from '../server/index.js'
import { saveHarnessSettings } from '../server/harness-settings.js'
import {
  APPROVAL_NO_ANSWER,
  INTERRUPTED_TURN_MESSAGE,
  ORCHESTRATOR_INTERRUPT_LIMIT,
  createOrchestrator,
} from '../server/orchestrator.js'
import { getJson, readJsonLines, waitFor } from './helpers/bridge.js'
import { ownerHeadersFor, ownerPairing } from './helpers/owner.js'
import { makeTempDir, removeTempDir } from './helpers/tempRoot.js'

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const MR_AGENT = fileURLToPath(new URL('../scripts/mr-agent.mjs', import.meta.url))
const PROMPT = 'project={{PROJECT}}\nmachineroom={{MACHINEROOM}}\nruns={{RUNS}}\nbridge={{BRIDGE}}'

const CLAUDE_LANES = {
  orchestrator: {
    name: 'Orchestrator',
    harness: 'Claude Code',
    cli: { harness: 'claude', bin: 'claude', model: 'opus', contextWindow: 200000 },
  },
}
const OPENCODE_LANES = {
  orchestrator: {
    name: 'Orchestrator',
    harness: 'OpenCode',
    cli: { harness: 'opencode', bin: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' },
  },
}
const CODEX_LANES = {
  orchestrator: {
    name: 'Orchestrator',
    harness: 'Codex',
    cli: { harness: 'codex', bin: 'codex', model: 'gpt-6.1-sol' },
  },
}
const MACHINEROOM_LANES = {
  orchestrator: {
    name: 'Orchestrator',
    harness: 'MachineRoom',
    cli: { harness: 'machineroom', bin: 'node', model: 'work/alpha' },
  },
}

const FAKE_SCRIPT = [
  "import { appendFileSync, existsSync, writeFileSync } from 'node:fs'",
  'const args = process.argv.slice(2)',
  "const harness = String(process.env.MR_HARNESS ?? 'claude')",
  "const calls = String(process.env.MR_CALLS ?? '')",
  "const control = String(process.env.MR_CONTROL ?? '')",
  "const release = String(process.env.MR_RELEASE ?? '')",
  "const toolTrigger = String(process.env.MR_TOOL_TRIGGER ?? '')",
  "const sessionId = String(process.env.MR_SESSION_ID ?? 'ses_fixed')",
  "const transcript = String(process.env.MACHINEROOM_TRANSCRIPT ?? '')",
  "const turn = Number(process.env.MR_TURN ?? 0)",
  "const mode = String(process.env.MR_MODE ?? 'hold')",
  "const prompt = harness === 'claude' ? String(args[args.indexOf('-p') + 1] ?? '') : String(args.at(-1) ?? '')",
  "if (calls) appendFileSync(calls, JSON.stringify({ pid: process.pid, args, prompt, transcript, hasTranscript: transcript ? existsSync(transcript) : false, turn }) + '\\n')",
  "const emit = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n')",
  "const sleep = (ms) => new Promise((done) => setTimeout(done, ms))",
  "if (harness === 'claude') {",
  "  emit({ type: 'system', subtype: 'init', session_id: args[args.indexOf('--session-id') + 1] || args[args.indexOf('--resume') + 1] || sessionId })",
  "  emit({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu_1', name: 'Read', input: { file_path: 'src/a.js' } }] } })",
  "} else if (harness === 'opencode') {",
  "  emit({ type: 'step_start', timestamp: 1, sessionID: sessionId, part: { type: 'step-start' } })",
  "  emit({ type: 'tool_use', timestamp: 2, sessionID: sessionId, part: { id: 'prt_1', type: 'tool', tool: 'read', state: { status: 'running', input: { filePath: 'src/a.js' } } } })",
  "} else if (harness === 'codex') {",
  "  emit({ type: 'thread.started', thread_id: sessionId })",
  "  emit({ type: 'item.started', item: { id: 'cmd_1', type: 'command_execution', command: 'echo hi' } })",
  "} else if (harness === 'machineroom') {",
  "  if (transcript && !existsSync(transcript)) {",
  "    writeFileSync(transcript, JSON.stringify({ version: 1, messages: [{ role: 'system', content: 'sys' }, { role: 'user', content: 'first' }, { role: 'assistant', content: 'working' }] }) + '\\n')",
  "  }",
  "  emit({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'working' }] } })",
  "}",
  "if (mode === 'hold') {",
  "  let sentTool = false",
  "  while (!existsSync(release)) {",
  "    if (!sentTool && toolTrigger && existsSync(toolTrigger)) {",
  "      sentTool = true",
  "      if (harness === 'claude') emit({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu_1', content: 'ok' }] } })",
  "      else if (harness === 'opencode') emit({ type: 'tool_use', timestamp: 3, sessionID: sessionId, part: { id: 'prt_1', type: 'tool', tool: 'read', state: { status: 'completed', input: { filePath: 'src/a.js' }, output: 'ok' } } })",
  "      else if (harness === 'codex') emit({ type: 'item.completed', item: { id: 'cmd_1', type: 'command_execution', command: 'echo hi', exit_code: 0, aggregated_output: 'ok' } })",
  "      if (control) writeFileSync(control, 'tool-sent')",
  "    }",
  "    await sleep(15)",
  "  }",
  "}",
  "if (harness === 'claude') {",
  "  emit({ type: 'result', subtype: 'success', result: 'Done: ' + prompt.slice(0, 80), usage: { input_tokens: 10, output_tokens: 2 } })",
  "} else if (harness === 'opencode') {",
  "  emit({ type: 'text', timestamp: 4, sessionID: sessionId, part: { type: 'text', text: 'Done: ' + prompt.slice(0, 80) } })",
  "  emit({ type: 'step_finish', timestamp: 5, sessionID: sessionId, part: { type: 'step-finish', cost: 0, tokens: { input: 10, output: 2 } } })",
  "} else if (harness === 'codex') {",
  "  emit({ type: 'item.completed', item: { id: 'msg_1', type: 'agent_message', text: 'Done: ' + prompt.slice(0, 80) } })",
  "  emit({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 2 } })",
  "} else if (harness === 'machineroom') {",
  "  emit({ type: 'result', subtype: 'success', result: 'Done: ' + prompt.slice(0, 80), usage: { input_tokens: 10, output_tokens: 2 } })",
  "}",
].join('\n')

const cleanups = []
afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()()
  }
})

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms))
}

function makeRig({ harness = 'claude', lanes = CLAUDE_LANES, laneReplies = 'next-turn', bridgeUrl = '', sessionId = 'ses_fixed' } = {}) {
  const base = makeTempDir('mr-orch-msg-')
  const runs = join(base, 'runs')
  const projectRoot = join(base, 'project')
  mkdirSync(runs, { recursive: true })
  mkdirSync(projectRoot, { recursive: true })
  saveHarnessSettings(runs, { programs: {}, off: [], laneReplies, laneCountWarning: 0, worktreeCopies: [] })
  const script = join(base, 'fake-cli.mjs')
  writeFileSync(script, FAKE_SCRIPT)
  const promptFile = join(base, 'orchestrator-agent.md')
  writeFileSync(promptFile, PROMPT)
  const callsFile = join(base, 'calls.jsonl')
  const releaseFile = join(base, 'release')
  const toolTriggerFile = join(base, 'tool-trigger')
  const controlFile = join(base, 'control')
  let count = 0
  const behaviour = { mode: 'hold' }
  const spawned = []
  const spawnFake = (file, args, options) => {
    const turn = count++
    const mode = typeof behaviour.modeFor === 'function' ? behaviour.modeFor(turn) : behaviour.mode
    spawned.push({ file, args: [...args], env: options.env, turn })
    return spawn(process.execPath, [script, ...args], {
      ...options,
      env: {
        ...(options.env ?? process.env),
        MR_HARNESS: harness,
        MR_CALLS: callsFile,
        MR_RELEASE: releaseFile,
        MR_TOOL_TRIGGER: toolTriggerFile,
        MR_CONTROL: controlFile,
        MR_SESSION_ID: sessionId,
        MR_MODE: mode,
        MR_TURN: String(turn),
      },
    })
  }
  const orchestrator = createOrchestrator({
    projectRoot,
    runsFolder: runs,
    lanes,
    harness,
    promptFile,
    bridgeUrl,
    spawn: spawnFake,
    harnessAvailable: () => true,
  })
  const calls = () => (existsSync(callsFile) ? readJsonLines(callsFile) : [])
  cleanups.push(async () => {
    try { writeFileSync(releaseFile, 'stop') } catch {}
    orchestrator.close()
    await sleep(40)
    removeTempDir(base)
  })
  return {
    base,
    runs,
    projectRoot,
    orchestrator,
    calls,
    spawned,
    behaviour,
    release: () => writeFileSync(releaseFile, 'go'),
    triggerToolResult: () => writeFileSync(toolTriggerFile, 'go'),
    controlFile,
    setLaneReplies: (choice) => saveHarnessSettings(runs, { programs: {}, off: [], laneReplies: choice, laneCountWarning: 0, worktreeCopies: [] }),
  }
}

function valueAfter(args, flag) {
  const index = args.indexOf(flag)
  return index === -1 ? null : args[index + 1] ?? null
}

function baseEnvironment() {
  const env = {}
  for (const name of ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'ComSpec', 'COMSPEC', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA']) {
    if (typeof process.env[name] === 'string') env[name] = process.env[name]
  }
  return env
}

function chatAnswer({ text = '', calls = [] }) {
  const message = { role: 'assistant', content: text }
  if (calls.length > 0) {
    message.tool_calls = calls.map((call, index) => ({
      id: call.id ?? `call_${index + 1}`,
      type: 'function',
      function: { name: call.name, arguments: JSON.stringify(call.arguments ?? {}) },
    }))
  }
  return {
    id: 'chat-1',
    choices: [{ index: 0, finish_reason: calls.length > 0 ? 'tool_calls' : 'stop', message }],
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  }
}

async function startMockServer(handler) {
  const requests = []
  const server = createServer((req, res) => {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', async () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      let body = null
      try { body = raw ? JSON.parse(raw) : null } catch {}
      const record = { method: req.method, url: req.url, headers: req.headers, body }
      requests.push(record)
      const answer = await handler(req, res, record)
      if (answer?.hold) return
      if (res.writableEnded || res.destroyed) return
      res.writeHead(answer?.status ?? 200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(answer?.body ?? answer))
    })
  })
  await new Promise((done) => server.listen(0, '127.0.0.1', done))
  const address = server.address()
  cleanups.push(() => new Promise((done) => server.close(done)))
  return { url: `http://127.0.0.1:${address.port}`, requests }
}

function runMrAgent({ folder, env, args = [] }) {
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [MR_AGENT, '--model', 'test/model', '--cwd', folder, ...args, 'Start task.'], {
      cwd: folder,
      env: { ...baseEnvironment(), ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += String(chunk) })
    child.stderr.on('data', (chunk) => { stderr += String(chunk) })
    child.once('error', fail)
    child.once('close', (code) => done({ code, stdout, stderr }))
  })
}

describe('orchestrator messages follow Messages to a working agent', () => {
  it('stamps send and deliver messages with the choice made when sent', () => {
    const rig = makeRig({ laneReplies: 'next-turn' })
    rig.orchestrator.stop({ confirmed: true })
    const first = rig.orchestrator.send({ text: 'Default off', confirmed: true })
    expect(first.status).toBe(202)
    rig.orchestrator.stop({ confirmed: true })
    const forcedOn = rig.orchestrator.send({ text: 'Override on', confirmed: true, interrupt: true })
    rig.orchestrator.stop({ confirmed: true })
    rig.setLaneReplies('interrupt')
    const defaultOn = rig.orchestrator.deliver('sub:a', 'Saved on')
    const forcedOff = rig.orchestrator.deliver('sub:a', 'Override off', false)

    const byId = new Map(rig.orchestrator.answer().messages.map((m) => [m.id, m]))
    expect(byId.get(first.body.id).interrupt).toBe(false)
    expect(byId.get(forcedOn.body.id).interrupt).toBe(true)
    expect(byId.get(defaultOn.id).interrupt).toBe(true)
    expect(byId.get(forcedOff.id).interrupt).toBe(false)
  })

  it('interrupts a Claude turn at once, keeps its log and steps, and resumes the same session', async () => {
    const rig = makeRig({ harness: 'claude', lanes: CLAUDE_LANES, laneReplies: 'interrupt' })
    rig.behaviour.modeFor = (turn) => (turn === 0 ? 'hold' : 'reply')
    const sent = rig.orchestrator.send({ text: 'First task', confirmed: true })
    await waitFor(() => rig.calls().length === 1 && rig.orchestrator.answer().messages.find((m) => m.id === sent.body.id)?.work?.steps?.length > 0, {
      timeoutMs: 10000,
      what: 'first Claude turn to emit a tool step',
    })
    const firstArgs = rig.calls()[0].args
    const sessionId = valueAfter(firstArgs, '--session-id')
    expect(sessionId).toBeTruthy()

    rig.orchestrator.deliver('sub:a', 'Change course now')
    await waitFor(() => rig.calls().length === 2 && rig.orchestrator.answer().state === 'idle', {
      timeoutMs: 10000,
      what: 'resumed Claude turn to finish',
    })

    const secondCall = rig.calls()[1]
    expect(valueAfter(secondCall.args, '--resume')).toBe(sessionId)
    expect(secondCall.prompt).toContain('Change course now')

    const answer = rig.orchestrator.answer()
    expect(answer.state).toBe('idle')
    const anchor = answer.messages.find((m) => m.id === sent.body.id)
    expect(anchor.work?.steps?.length).toBeGreaterThan(0)
    expect(answer.messages.some((m) => m.text === INTERRUPTED_TURN_MESSAGE)).toBe(true)
    expect(answer.messages.some((m) => m.text.startsWith('The orchestrator stopped:'))).toBe(false)

    const records = readJsonLines(join(rig.runs, 'runs.jsonl'))
    expect(records[0].killed).toBe(false)
    expect(existsSync(records[0].log)).toBe(true)
  }, 20000)

  it('interrupts an OpenCode turn at once and resumes with --session', async () => {
    const rig = makeRig({ harness: 'opencode', lanes: OPENCODE_LANES, laneReplies: 'interrupt', sessionId: 'ses_oc_99' })
    rig.behaviour.modeFor = (turn) => (turn === 0 ? 'hold' : 'reply')
    rig.orchestrator.send({ text: 'Start OC', confirmed: true })
    await waitFor(() => rig.calls().length === 1, { timeoutMs: 10000, what: 'first OpenCode turn' })
    await sleep(120)

    rig.orchestrator.send({ text: 'Redirect OC', confirmed: true, interrupt: true })
    await waitFor(() => rig.calls().length === 2 && rig.orchestrator.answer().state === 'idle', {
      timeoutMs: 10000,
      what: 'resumed OpenCode turn',
    })

    const secondCall = rig.calls()[1]
    expect(valueAfter(secondCall.args, '--session')).toBe('ses_oc_99')
    expect(secondCall.prompt).toContain('Redirect OC')
    expect(rig.orchestrator.answer().messages.some((m) => m.text === INTERRUPTED_TURN_MESSAGE)).toBe(true)
  }, 20000)

  it('interrupts a native orchestrator without a live inbox and resumes with its saved transcript', async () => {
    const rig = makeRig({ harness: 'machineroom', lanes: MACHINEROOM_LANES, laneReplies: 'interrupt', bridgeUrl: '' })
    rig.behaviour.modeFor = (turn) => (turn === 0 ? 'hold' : 'reply')
    rig.orchestrator.send({ text: 'First native task', confirmed: true })
    await waitFor(() => rig.calls().length === 1 && rig.calls()[0].transcript && existsSync(rig.calls()[0].transcript), {
      timeoutMs: 10000,
      what: 'first native turn to save transcript',
    })
    const firstTranscript = rig.calls()[0].transcript

    rig.orchestrator.send({ text: 'Next native note', confirmed: true, interrupt: true })
    await waitFor(() => rig.calls().length === 2 && rig.orchestrator.answer().state === 'idle', {
      timeoutMs: 10000,
      what: 'resumed native turn',
    })

    const secondCall = rig.calls()[1]
    expect(secondCall.transcript).toBe(firstTranscript)
    expect(secondCall.hasTranscript).toBe(true)
    expect(secondCall.prompt).toBe('Next native note')
    expect(secondCall.prompt).not.toContain('project=')
  }, 20000)

  it('never cuts a compaction turn and denies waiting ask approvals before a cut', async () => {
    const rig = makeRig({ harness: 'claude', lanes: CLAUDE_LANES, laneReplies: 'interrupt' })
    rig.behaviour.modeFor = (turn) => (turn === 0 ? 'reply' : 'hold')
    rig.orchestrator.send({ text: 'Seed session', confirmed: true })
    await waitFor(() => rig.calls().length === 1 && rig.orchestrator.answer().state === 'idle', { timeoutMs: 10000 })

    expect(rig.orchestrator.compact({ confirmed: true }).status).toBe(200)
    await waitFor(() => rig.calls().length === 2, { timeoutMs: 10000, what: 'compaction turn to start' })
    rig.orchestrator.send({ text: 'Wait for compact', confirmed: true, interrupt: true })
    await sleep(150)
    expect(rig.calls()).toHaveLength(2)
    rig.release()
    await waitFor(() => rig.calls().length === 3, { timeoutMs: 10000, what: 'turn after compaction' })

    const approvalPromise = rig.orchestrator.requestApproval({ tool: 'Bash', input: { command: 'rm -rf tmp' } })
    expect(rig.orchestrator.answer().approvals).toHaveLength(1)
    rig.orchestrator.send({ text: 'Interrupt approval turn', confirmed: true, interrupt: true })
    const decision = await approvalPromise
    expect(decision).toEqual({ allow: false, message: APPROVAL_NO_ANSWER })
    expect(rig.orchestrator.answer().approvals).toHaveLength(0)
  }, 20000)

  it('stops a Claude orchestrator at the next tool result when a message waits with next-turn', async () => {
    const rig = makeRig({ harness: 'claude', lanes: CLAUDE_LANES, laneReplies: 'next-turn' })
    rig.behaviour.modeFor = (turn) => (turn === 0 ? 'hold' : 'reply')
    rig.orchestrator.send({ text: 'Run tool', confirmed: true })
    await waitFor(() => rig.calls().length === 1, { timeoutMs: 10000 })

    rig.orchestrator.send({ text: 'After tool', confirmed: true })
    await sleep(150)
    expect(rig.calls()).toHaveLength(1)

    rig.triggerToolResult()
    await waitFor(() => rig.calls().length === 2 && rig.orchestrator.answer().state === 'idle', {
      timeoutMs: 10000,
      what: 'Claude turn to restart after tool result',
    })
    expect(rig.calls()[1].prompt).toContain('After tool')
    expect(rig.orchestrator.answer().messages.some((m) => m.text === INTERRUPTED_TURN_MESSAGE)).toBe(true)
  }, 20000)

  it('stops OpenCode and Codex orchestrators at the next tool result', async () => {
    const oc = makeRig({ harness: 'opencode', lanes: OPENCODE_LANES, laneReplies: 'next-turn', sessionId: 'ses_oc_tool' })
    oc.behaviour.modeFor = (turn) => (turn === 0 ? 'hold' : 'reply')
    oc.orchestrator.send({ text: 'OC start', confirmed: true })
    await waitFor(() => oc.calls().length === 1, { timeoutMs: 10000 })
    oc.orchestrator.deliver('sub:a', 'OC after tool')
    await sleep(150)
    expect(oc.calls()).toHaveLength(1)
    oc.triggerToolResult()
    await waitFor(() => oc.calls().length === 2 && oc.orchestrator.answer().state === 'idle', { timeoutMs: 10000 })
    expect(valueAfter(oc.calls()[1].args, '--session')).toBe('ses_oc_tool')
    expect(oc.calls()[1].prompt).toContain('OC after tool')

    const cx = makeRig({ harness: 'codex', lanes: CODEX_LANES, laneReplies: 'next-turn', sessionId: 'thr_1' })
    cx.behaviour.modeFor = (turn) => (turn === 0 ? 'hold' : 'reply')
    cx.orchestrator.send({ text: 'Codex start', confirmed: true })
    await waitFor(() => cx.calls().length === 1, { timeoutMs: 10000 })
    cx.orchestrator.deliver('sub:a', 'Codex after tool')
    await sleep(150)
    expect(cx.calls()).toHaveLength(1)
    cx.triggerToolResult()
    await waitFor(() => cx.calls().length === 2 && cx.orchestrator.answer().state === 'idle', { timeoutMs: 10000 })
    expect(cx.calls()[1].prompt).toContain('Codex after tool')
  }, 25000)

  it('does not cut a waiting message turn that finishes before another tool result', async () => {
    const rig = makeRig({ harness: 'claude', lanes: CLAUDE_LANES, laneReplies: 'next-turn' })
    rig.behaviour.modeFor = (turn) => (turn === 0 ? 'hold' : 'reply')
    rig.orchestrator.send({ text: 'Finish cleanly', confirmed: true })
    await waitFor(() => rig.calls().length === 1, { timeoutMs: 10000 })
    rig.orchestrator.send({ text: 'Next turn please', confirmed: true })
    await sleep(100)
    expect(rig.calls()).toHaveLength(1)
    rig.release()
    await waitFor(() => rig.calls().length === 2 && rig.orchestrator.answer().state === 'idle', { timeoutMs: 10000 })
    expect(rig.orchestrator.answer().messages.some((m) => m.text === INTERRUPTED_TURN_MESSAGE)).toBe(false)
    expect(rig.calls()[1].prompt).toContain('Next turn please')
  }, 20000)

  it('caps interrupts at 3 per turn chain', async () => {
    const rig = makeRig({ harness: 'claude', lanes: CLAUDE_LANES, laneReplies: 'interrupt' })
    rig.behaviour.modeFor = () => 'hold'
    rig.orchestrator.send({ text: 'Turn 0', confirmed: true })
    await waitFor(() => rig.calls().length === 1, { timeoutMs: 10000 })

    for (let i = 1; i <= ORCHESTRATOR_INTERRUPT_LIMIT; i += 1) {
      rig.orchestrator.deliver('sub:a', `Interrupt ${i}`)
      await waitFor(() => rig.calls().length === i + 1, { timeoutMs: 10000, what: `interrupt ${i}` })
    }

    rig.orchestrator.deliver('sub:a', 'Fourth waits')
    await sleep(200)
    expect(rig.calls()).toHaveLength(ORCHESTRATOR_INTERRUPT_LIMIT + 1)

    rig.behaviour.modeFor = () => 'reply'
    rig.release()
    await waitFor(() => rig.calls().length === ORCHESTRATOR_INTERRUPT_LIMIT + 2 && rig.orchestrator.answer().state === 'idle', {
      timeoutMs: 10000,
    })
    expect(rig.calls()[ORCHESTRATOR_INTERRUPT_LIMIT + 1].prompt).toContain('Fourth waits')
  }, 25000)

  it('stays paused when Stop is called after an interrupt', async () => {
    const rig = makeRig({ harness: 'claude', lanes: CLAUDE_LANES, laneReplies: 'interrupt' })
    rig.behaviour.modeFor = () => 'hold'
    rig.orchestrator.send({ text: 'Start', confirmed: true })
    await waitFor(() => rig.calls().length === 1, { timeoutMs: 10000 })

    rig.orchestrator.send({ text: 'Interrupt', confirmed: true, interrupt: true })
    rig.orchestrator.stop({ confirmed: true })
    await sleep(200)
    expect(rig.orchestrator.answer().state).toBe('paused')
    expect(rig.calls()).toHaveLength(1)
  }, 15000)

  it('serves GET /api/orchestrator/inbox only to the orchestrator token and caps interrupt flags at 3', async () => {
    const base = makeTempDir('mr-orch-inbox-')
    const runs = join(base, 'runs')
    const projectRoot = join(base, 'project')
    mkdirSync(runs, { recursive: true })
    mkdirSync(projectRoot, { recursive: true })
    const promptFile = join(base, 'orchestrator-agent.md')
    writeFileSync(promptFile, PROMPT)
    saveHarnessSettings(runs, { programs: {}, off: [], laneReplies: 'interrupt', laneCountWarning: 0, worktreeCopies: [] })
    const script = join(base, 'hold.mjs')
    writeFileSync(script, "setTimeout(() => {}, 30000)\n")
    const bridge = createBridge({
      ...ownerPairing,
      projectRoot,
      port: 0,
      env: {},
      briefsDir: join(REPO_ROOT, 'docs', 'agents'),
      lanesFile: join(REPO_ROOT, 'docs', 'agents', 'lanes.json'),
      orchestratorPrompt: promptFile,
      lanesSource: { folder: runs, lanes: MACHINEROOM_LANES, pollMs: 20, quietMs: 60000 },
      orchestratorSpawn: (file, args, options) => spawn(process.execPath, [script], { ...options }),
    })
    cleanups.push(async () => {
      await bridge.stop()
      await sleep(30)
      removeTempDir(base)
    })
    const { url } = await bridge.start()
    const mainToken = bridge.orchestrators().token('orchestrator')
    const ownerHeaders = await ownerHeadersFor(url)

    const pageRead = await getJson(`${url}/api/orchestrator/inbox`, { headers: ownerHeaders })
    expect(pageRead.status).toBe(403)
    const anonRead = await getJson(`${url}/api/orchestrator/inbox`)
    expect(anonRead.status).toBe(403)
    const legacyRead = await getJson(`${url}/api/orchestrator/messages`, {
      headers: { 'X-MachineRoom-Orchestrator': mainToken },
    })
    expect(legacyRead.status).toBe(403)

    const main = bridge.orchestrators().find('orchestrator')
    expect(main.send({ text: 'Start native', confirmed: true }).status).toBe(202)
    await waitFor(() => main.answer().state === 'working', { timeoutMs: 10000 })

    for (let i = 1; i <= 4; i += 1) {
      main.deliver('sub:a', `Note ${i}`, true)
      const res = await getJson(`${url}/api/orchestrator/inbox`, {
        headers: { 'X-MachineRoom-Orchestrator': mainToken },
      })
      expect(res.status).toBe(200)
      expect(res.body.messages).toHaveLength(1)
      expect(res.body.messages[0].text).toBe(`Note ${i}`)
      expect(res.body.messages[0].interrupt).toBe(i <= ORCHESTRATOR_INTERRUPT_LIMIT)
    }
  }, 20000)

  it('mr-agent reads the orchestrator inbox and resumes from its saved transcript', async () => {
    const folder = makeTempDir('mr-agent-orch-')
    cleanups.push(() => removeTempDir(folder))
    writeFileSync(join(folder, 'a.txt'), 'hello\n')
    const transcript = join(folder, 'transcript.json')
    writeFileSync(transcript, `${JSON.stringify({
      version: 1,
      messages: [
        { role: 'system', content: 'You are an orchestrator.' },
        { role: 'user', content: 'Earlier question.' },
        { role: 'assistant', content: 'Earlier answer.' },
        { role: 'assistant', content: null, tool_calls: [{ id: 'orphan', type: 'function', function: { name: 'read_file', arguments: '{"path":"a.txt"}' } }] },
      ],
    })}\n`)
    let aborted = false
    const server = await startMockServer(async (req, res, record) => {
      if (record.url === '/api/orchestrator/inbox') {
        expect(record.headers['x-machineroom-orchestrator']).toBe('orch-tok')
        const calls = server.requests.filter((r) => r.url === '/chat/completions').length
        return { messages: calls > 0 ? [{ id: 'm1', from: 'owner', text: 'Abort now.', at: '2026-12-20T09:00:00.000Z', interrupt: true }] : [] }
      }
      const calls = server.requests.filter((r) => r.url === '/chat/completions').length
      if (calls === 1) {
        res.on('close', () => {
          if (!res.writableEnded) aborted = true
        })
        return { hold: true }
      }
      return chatAnswer({ text: 'Resumed and replied.' })
    })

    const result = await runMrAgent({
      folder,
      args: ['--transcript', transcript],
      env: {
        OPENROUTER_API_KEY: 'placeholder',
        MACHINEROOM_API_URL: server.url,
        MACHINEROOM_BRIDGE: server.url,
        MACHINEROOM_ORCHESTRATOR_TOKEN: 'orch-tok',
        MACHINEROOM_ORCHESTRATOR_INBOX: '1',
      },
    })

    expect(result.code, result.stderr).toBe(0)
    expect(aborted).toBe(true)
    const calls = server.requests.filter((r) => r.url === '/chat/completions')
    expect(calls).toHaveLength(2)
    expect(calls[0].body.messages.map((m) => m.role)).toEqual(['system', 'user', 'assistant', 'user'])
    expect(JSON.stringify(calls[1].body.messages)).toContain('Abort now.')
    const saved = JSON.parse(readFileSync(transcript, 'utf8'))
    expect(saved.messages.at(-1)).toEqual({ role: 'assistant', content: 'Resumed and replied.' })
  }, 30000)

  it('mr-agent holds a non-interrupt orchestrator inbox message until after tool calls', async () => {
    const folder = makeTempDir('mr-agent-orch-wait-')
    cleanups.push(() => removeTempDir(folder))
    writeFileSync(join(folder, 'a.txt'), 'hello\n')
    let aborted = false
    let inboxSeen = false
    const server = await startMockServer(async (req, res, record) => {
      if (record.url === '/api/orchestrator/inbox') {
        const calls = server.requests.filter((r) => r.url === '/chat/completions').length
        if (calls > 0 && !inboxSeen) {
          inboxSeen = true
          return { messages: [{ id: 'm2', from: 'owner', text: 'After tool call.', at: '2026-12-20T09:00:00.000Z', interrupt: false }] }
        }
        return { messages: [] }
      }
      const calls = server.requests.filter((r) => r.url === '/chat/completions').length
      if (calls === 1) {
        res.on('close', () => {
          if (!res.writableEnded) aborted = true
        })
        await waitFor(() => inboxSeen, { timeoutMs: 5000, what: 'inbox poll to read held message' })
        return chatAnswer({ calls: [{ name: 'read_file', arguments: { path: 'a.txt' } }] })
      }
      return chatAnswer({ text: 'Done after tool.' })
    })

    const result = await runMrAgent({
      folder,
      env: {
        OPENROUTER_API_KEY: 'placeholder',
        MACHINEROOM_API_URL: server.url,
        MACHINEROOM_BRIDGE: server.url,
        MACHINEROOM_ORCHESTRATOR_TOKEN: 'orch-tok',
        MACHINEROOM_ORCHESTRATOR_INBOX: '1',
      },
    })

    expect(result.code, result.stderr).toBe(0)
    expect(aborted).toBe(false)
    const calls = server.requests.filter((r) => r.url === '/chat/completions')
    expect(calls).toHaveLength(2)
    const second = calls[1].body.messages
    const toolAt = second.findIndex((m) => m.role === 'tool')
    const msgAt = second.findIndex((m) => m.role === 'user' && String(m.content).includes('After tool call.'))
    expect(toolAt).toBeGreaterThan(-1)
    expect(msgAt).toBeGreaterThan(toolAt)
  }, 30000)
})
