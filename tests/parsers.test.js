import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { createAgents } from '../src/engine/agents.js'
import { callPlace } from '../src/model/online.js'
import { createAgyParser } from '../src/model/parsers/agy.js'
import { createClaudeParser } from '../src/model/parsers/claude.js'
import { createCodexParser } from '../src/model/parsers/codex.js'
import { createHermesParser } from '../src/model/parsers/hermes.js'
import { createParser } from '../src/model/parsers/index.js'
import { createOpencodeParser } from '../src/model/parsers/opencode.js'
import { looksFailed } from '../src/model/parsers/common.js'
import { buildActivities, createPipeline } from '../src/model/pipeline.js'
import { CHILD_LIFE_MS, apply, createState } from '../src/model/state.js'
import { unreadableLines } from '../src/model/parsers/unreadable.js'
import { testContext } from './helpers.js'

const ctx = testContext()
const lines = (...items) => items.map((item) => (typeof item === 'string' ? item : JSON.stringify(item))).join('\n') + '\n'
const summary = (activities) =>
  activities.filter((a) => a.type === 'tool.start' || a.type === 'tool.end').map((a) => (a.type === 'tool.start' ? `start ${a.label}` : `end ${a.ok}`))

it.each(['agy', 'hermes'])('keeps interleaved %s runs and their children separate', (parser) => {
  const agent = { id: 'session', key: `${parser}-session`, name: 'Session', parser }
  const tree = { ...ctx, created: [] }
  const pipeline = createPipeline({ agents: [agent], tree })
  const state = createState(tree, [agent])
  let time = 1000
  function send(type, runId, extra) {
    const activities = pipeline.push({
      type: `heartbeat.run.${type}`,
      createdAt: new Date(time++).toISOString(),
      payload: { agentId: agent.id, runId, ...extra },
    })
    for (const activity of activities) apply(state, activity)
    return activities
  }
  function read(runId, path, id) {
    const chunk = parser === 'agy'
      ? lines({ event: 'step_update', step_update: {
        root_conversation_id: 'root', conversation_id: 'worker', step_index: id, state: 'ACTIVE',
        step_type: 'tool', tool_name: 'read_file', tool_info: { parameters: { Path: path } },
      } })
      : lines({ hermes: 'call', agent: 'worker', id, name: 'read_file', args: { path } })
    return send('log', runId, { stream: 'stdout', chunk })
  }

  send('status', 'one', { status: 'running' })
  const first = read('one', 'src/math.js', 'a').find((activity) => activity.type === 'agent.spawn').child
  send('status', 'two', { status: 'running' })
  const second = read('two', 'src/strings.js', 'a').find((activity) => activity.type === 'agent.spawn').child
  expect(first).not.toBe(second)
  expect(state.agents.get(first)).toMatchObject({ runId: 'one', status: 'working', focus: ['src/math.js'] })
  expect(state.agents.get(second)).toMatchObject({ runId: 'two', status: 'working', focus: ['src/strings.js'] })
  apply(state, { type: 'run.start', agent: first, runId: 'worker-run', time: time++ })

  send('status', 'two', { status: 'succeeded' })
  expect(state.agents.get(second).status).toBe('done')
  expect(state.agents.get(first).status).toBe('working')
  expect(read('one', 'docs/notes.md', 'b')).toMatchObject([{ type: 'tool.start', agent: first }])
  send('status', 'one', { status: 'failed' })
  expect(state.agents.get(first).status).toBe('error')
  expect(state.agents.get(second).status).toBe('done')
})

it.each([['one', 'two'], ['two', 'one']])('keeps concurrent Claude children separate when %s ends first', (firstEnd, secondEnd) => {
  const agent = { id: 'session', key: 'lane', name: 'Session', parser: 'claude' }
  const tree = { ...ctx, created: [] }
  const pipeline = createPipeline({ agents: [agent], tree })
  const state = createState(tree, [agent])
  let time = 1000
  function send(type, runId, extra) {
    const activities = pipeline.push({ type: 'heartbeat.run.' + type, createdAt: new Date(time++).toISOString(), payload: { agentId: agent.id, runId, ...extra } })
    for (const activity of activities) apply(state, activity)
    return activities
  }
  function log(runId, ...items) {
    return send('log', runId, { stream: 'stdout', chunk: lines(...items) })
  }
  const task = (id, parent) => ({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name: 'Task', input: {} }] } })
  const result = (id) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id }] } })
  const keys = { one: ['lane~1', 'lane~1~1'], two: ['lane~r:two~1', 'lane~r:two~1~1'] }
  for (const run of ['one', 'two']) {
    send('status', run, { status: 'running' })
    const spawned = log(run, task('child'), task('nested', 'child')).filter((a) => a.type === 'agent.spawn')
    expect(spawned.map((a) => [a.agent, a.child])).toEqual([['lane', keys[run][0]], [keys[run][0], keys[run][1]]])
  }
  for (const run of [firstEnd, secondEnd]) {
    const ended = log(run, result('nested'), result('child')).filter((a) => a.type === 'agent.end')
    expect(ended.map((a) => a.agent)).toEqual([keys[run][1], keys[run][0]])
    expect(keys[run].map((key) => state.agents.get(key).status)).toEqual(['done', 'done'])
    if (run === firstEnd) expect(keys[secondEnd].map((key) => state.agents.get(key).status)).toEqual(['working', 'working'])
  }
})

describe('claude parser', () => {
  it('reports the session model once per change and leaves subagent and synthetic lines out', () => {
    const parser = createClaudeParser(ctx)
    const assistant = (model, extra = {}) => ({ type: 'assistant', message: { model, content: [{ type: 'text', text: 'ok' }] }, ...extra })
    const out = parser.push(
      lines(
        assistant('claude-opus-5-5'),
        assistant('claude-opus-5-5'),
        assistant('claude-haiku-5-5', { parent_tool_use_id: 'toolu_1' }),
        assistant('<synthetic>'),
        assistant('claude-sonnet-5-5')
      ),
      1000
    )
    expect(out.filter((activity) => activity.type === 'agent.model').map((activity) => activity.model)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5'])
  })

  it('turns an edit into a write touch and a completed end', () => {
    const parser = createClaudeParser(ctx)
    const out = parser.push(
      lines(
        { type: 'acpx.tool_call', name: 'Edit', toolCallId: 't1', status: 'pending', tag: 'tool_call' },
        { type: 'acpx.tool_call', name: 'Edit src\\math.js', toolCallId: 't1', tag: 'tool_call_update' },
        { type: 'acpx.tool_call', name: 'Edit', toolCallId: 't1', status: 'completed', text: 'done', tag: 'tool_call_update' }
      ),
      1000
    )
    expect(summary(out)).toEqual(['start edit src/math.js', 'end true'])
    expect(out[0].touches).toEqual([{ path: 'src/math.js', mode: 'write', kind: 'file' }])
  })

  it('reads the command from a terminal call and finds files in it', () => {
    const parser = createClaudeParser(ctx)
    const out = parser.push(
      lines(
        { type: 'acpx.tool_call', name: 'Terminal', toolCallId: 't2', status: 'pending', tag: 'tool_call' },
        { type: 'acpx.tool_call', name: 'cat src/math.js', toolCallId: 't2', tag: 'tool_call_update' },
        { type: 'acpx.tool_call', name: 'Terminal', toolCallId: 't2', status: 'completed', text: 'ok', tag: 'tool_call_update' }
      ),
      2000
    )
    expect(out[0].label).toBe('$ cat src/math.js')
    expect(out[0].touches.map((t) => t.path)).toEqual(['src/math.js'])
  })

  it('marks a failing test run as failed', () => {
    const parser = createClaudeParser(ctx)
    const out = parser.push(
      lines(
        { type: 'acpx.tool_call', name: 'Terminal', toolCallId: 't3', status: 'pending', tag: 'tool_call' },
        { type: 'acpx.tool_call', name: 'node --test', toolCallId: 't3', tag: 'tool_call_update' },
        { type: 'acpx.tool_call', name: 'Terminal', toolCallId: 't3', status: 'completed', text: '\u2716 add sums two numbers', tag: 'tool_call_update' }
      ),
      3000
    )
    expect(out[out.length - 1]).toMatchObject({ type: 'tool.end', ok: false })
  })

  it('ignores a file outside the project but still reports the call', () => {
    const parser = createClaudeParser(ctx)
    const out = parser.push(
      lines({ type: 'acpx.tool_call', name: 'Read C:\\Users\\user\\.paperclip\\SKILL.md', toolCallId: 't4', tag: 'tool_call_update' }),
      4000
    )
    expect(out[0].touches).toEqual([])
    expect(out[0].label).toBe('read SKILL.md')
  })

  it('ignores an absolute file in another folder with the project name when the root path is known', () => {
    const parser = createClaudeParser({ ...ctx, rootPath: 'C:\\work\\agent-sandbox' })
    const out = parser.push(
      lines({ type: 'acpx.tool_call', name: 'Read D:\\elsewhere\\agent-sandbox\\secret.txt', toolCallId: 't4b', tag: 'tool_call_update' }),
      4100
    )
    expect(out[0].touches).toEqual([])
    expect(out[0].label).toBe('read secret.txt')
  })

  it('does not light a local folder for a Grep in another project with the same folder name', () => {
    const parser = createClaudeParser({ ...ctx, rootPath: 'C:/work/agent-sandbox' })
    const out = parser.push(
      lines({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'g1', name: 'Grep', input: { pattern: 'x', path: 'D:/elsewhere/agent-sandbox/src' } }] } }),
      4300
    )
    expect(out.find((a) => a.type === 'tool.start').touches).toEqual([])
  })

  it('keeps a repeated root name inside the project when the root path is known', () => {
    const parser = createClaudeParser({ ...ctx, rootPath: 'C:/work/agent-sandbox' })
    const out = parser.push(
      lines({ type: 'acpx.tool_call', name: 'Edit C:\\work\\agent-sandbox\\src\\agent-sandbox\\math.js', toolCallId: 't4c', tag: 'tool_call_update' }),
      4200
    )
    expect(out[0].touches).toEqual([{ path: 'src/agent-sandbox/math.js', mode: 'write', kind: 'file' }])
  })

  it('waits for a line that arrives in two chunks', () => {
    const parser = createClaudeParser(ctx)
    const full = JSON.stringify({ type: 'acpx.tool_call', name: 'Read src\\math.js', toolCallId: 't5', tag: 'tool_call_update' })
    expect(parser.push(full.slice(0, 20), 1)).toEqual([])
    expect(summary(parser.push(full.slice(20) + '\n', 2))).toEqual(['start read src/math.js'])
  })

  it('gives a Task tool call the task kind', () => {
    const parser = createClaudeParser(ctx)
    const out = parser.push(
      lines({
        type: 'assistant',
        message: {
          content: [{ type: 'tool_use', id: 't-task', name: 'Task', input: { description: 'Search files' } }],
        },
      }),
      1000
    )
    expect(out[0]).toMatchObject({ type: 'tool.start', id: 't-task', tool: 'task', label: 'task: Search files' })
  })
})

describe('hermes parser', () => {
  it('resolves a bare file name and ends the call at the line time', () => {
    const parser = createHermesParser(ctx)
    const out = parser.push('  \u250a \ud83d\udcd6 read      strings.js  1.2s\n', 10000)
    expect(summary(out)).toEqual(['start read src/strings.js', 'end true'])
    expect(out[0].time).toBe(8800)
    expect(out[1].time).toBe(10000)
  })

  it('reports a shell command with its files and a failed exit', () => {
    const parser = createHermesParser(ctx)
    const out = parser.push('  \u250a \ud83d\udcbb $         cat src/math.js + 2 commands  1.0s [exit 1]\n', 5000)
    expect(out[0].label).toBe('$ cat src/math.js')
    expect(out[0].touches.map((t) => t.path)).toEqual(['src/math.js'])
    expect(out[1].ok).toBe(false)
  })

  it('ignores progress lines without a duration', () => {
    const parser = createHermesParser(ctx)
    expect(parser.push('  \u250a \ud83d\udcbb preparing terminal\u2026\n', 1)).toEqual([])
  })

  it('maps a grep line to the search kind and keeps the pattern', () => {
    const parser = createHermesParser(ctx)
    const out = parser.push('  \u250a \ud83d\udd0e grep      notes\\.md  1.7s\n', 2000)
    expect(out[0].tool).toBe('search')
    expect(out[0].label).toBe('grep notes\\.md')
    expect(summary(out)).toEqual(['start grep notes\\.md', 'end true'])
  })

  it('reads an [error] suffix as a failed call and [exit 0] as a pass', () => {
    const parser = createHermesParser(ctx)
    const failed = parser.push('  \u250a \ud83d\udcd6 read      strings.js  1.2s [error]\n', 10000)
    expect(summary(failed)).toEqual(['start read src/strings.js', 'end false'])
    expect(failed[0].label).toBe('read src/strings.js')
    const passed = parser.push('  \u250a \ud83d\udcbb $         npm test  2.0s [exit 0]\n', 20000)
    expect(summary(passed)).toEqual(['start $ npm test', 'end true'])
  })

  it('resolves a bare name from the folder of the last read', () => {
    const parser = createHermesParser({ ...ctx, files: [...ctx.files, 'src/a.js', 'src/index.js', 'test/index.js'] })
    parser.push('  \u250a \ud83d\udcd6 read      src/a.js  0.4s\n', 1000)
    const out = parser.push('  \u250a \ud83d\udcd6 read      index.js  0.2s\n', 3000)
    expect(out[0].touches).toEqual([{ path: 'src/index.js', mode: 'read', kind: 'file' }])
    expect(out[0].label).toBe('read src/index.js')
  })

  it('lets a full path decide even after a read in another folder', () => {
    const parser = createHermesParser({ ...ctx, files: [...ctx.files, 'src/a.js', 'src/index.js', 'test/index.js'] })
    parser.push('  \u250a \ud83d\udcd6 read      src/a.js  0.4s\n', 1000)
    const out = parser.push('  \u250a \ud83d\udcd6 read      C:\\Temp\\agent-sandbox\\test\\index.js  0.2s\n', 3000)
    expect(out[0].touches).toEqual([{ path: 'test/index.js', mode: 'read', kind: 'file' }])
  })

  it('keeps a bare name for a first read with no folder yet', () => {
    const parser = createHermesParser({ ...ctx, files: [...ctx.files, 'src/index.js', 'test/index.js'] })
    const out = parser.push('  \u250a \ud83d\udcd6 read      index.js  0.2s\n', 1000)
    expect(out[0].touches).toEqual([{ path: 'index.js', mode: 'read', kind: 'file' }])
    expect(out[0].label).toBe('read index.js')
  })

  it('recognizes a known relative path with no directory through indexFor', () => {
    const parser = createHermesParser({ ...ctx, files: ['root.js', 'src/index.js'] })
    const out = parser.push('  \u250a \ud83d\udcd6 read      root.js  0.4s\n', 1000)
    expect(out[0].touches).toEqual([{ path: 'root.js', mode: 'read', kind: 'file' }])
  })

  it('maps a web search and a web fetch line to the web kind with no touch', () => {
    const parser = createHermesParser(ctx)
    const searched = parser.push('  \u250a \ud83d\udd0d search    hermes web tools  1.4s\n', 3000)
    expect(searched[0]).toMatchObject({ tool: 'web', label: 'web search hermes web tools', touches: [] })
    const fetched = parser.push('  \u250a \ud83d\udcc4 fetch     example.com  0.8s\n', 4000)
    expect(fetched[0]).toMatchObject({ tool: 'web', label: 'web fetch example.com', touches: [] })
  })

  it('reports a delegate line as one child at the line time', () => {
    const parser = createHermesParser({ ...ctx, agentKey: 'hermes' })
    const line = '  \u250a \ud83d\udd00 delegate  1x: Count the exported functions...  14.4s\n'
    const out = parser.push(line, 10000)
    expect(summary(out)).toEqual(['start delegate 1x: Count the exported functions...', 'end true'])
    expect(unreadableLines('hermes', line)).toEqual([])
    expect(out.filter((a) => a.type === 'agent.spawn')).toEqual([
      {
        time: 10000,
        type: 'agent.spawn',
        agent: 'hermes',
        child: 'hermes~1',
        name: 'Count the exported functions',
        label: 'delegate 1x: Count the exported functions...',
      },
    ])
    expect(out.filter((a) => a.type === 'agent.end')).toEqual([{ time: 10000, type: 'agent.end', agent: 'hermes~1', ok: true }])
  })

  it('reports boxed mcp_ lines as mcp calls when the line names the server and tool', () => {
    const parser = createHermesParser(ctx)
    const clicked = parser.push('  \u250a \u26a1 mcp_playw mcp_playwright_click  1.2s\n', 5000)
    expect(clicked[0]).toMatchObject({ tool: 'mcp', label: 'mcp playwright click', touches: [] })
    expect(clicked[1]).toMatchObject({ type: 'tool.end', ok: true })
    const failed = parser.push('  \u250a \u26a1 mcp_githu mcp_github_list_issues  0.8s [error]\n', 6000)
    expect(failed[0]).toMatchObject({ tool: 'mcp', label: 'mcp github list_issues', touches: [] })
    expect(failed[1]).toMatchObject({ type: 'tool.end', ok: false })
  })

  it('reads boxed MCP names only from mcp verbs and never from delegate', () => {
    const parser = createHermesParser({ ...ctx, agentKey: 'hermes' })
    const delegated = parser.push('  \u250a \ud83d\udd00 delegate  mcp_browser_fix  1.2s\n', 7000)
    expect(delegated[0]).toMatchObject({ type: 'tool.start', tool: 'other', label: 'delegate mcp_browser_fix' })
    expect(delegated.filter((a) => a.type === 'agent.spawn')).toHaveLength(1)
    const other = parser.push('  \u250a \u2699 note      mcp_github_list_issues  0.5s\n', 8000)
    expect(other[0]).toMatchObject({ type: 'tool.start', tool: 'other', label: 'note mcp_github_list_issues' })
  })

  it('keeps local URLs in boxed MCP labels so callPlace does not mark them internet', () => {
    const parser = createHermesParser(ctx)
    const local = parser.push('  \u250a \u26a1 mcp_fetch_get http://localhost:3000  0.8s\n', 9000)
    expect(local[0]).toMatchObject({ type: 'tool.start', tool: 'mcp', label: 'mcp fetch get http://localhost:3000' })
    expect(callPlace(local[0])).toEqual({ kind: 'mcp', server: 'fetch' })
    const prefixed = parser.push('  \u250a \u26a1 mcp_fetch mcp_fetch_get http://127.0.0.1:8080/health  0.8s\n', 9500)
    expect(prefixed[0]).toMatchObject({ type: 'tool.start', tool: 'mcp', label: 'mcp fetch get http://127.0.0.1:8080/health' })
    expect(callPlace(prefixed[0])).toEqual({ kind: 'mcp', server: 'fetch' })
  })

  it('keeps underscore server names intact on boxed MCP lines when named by mcp_list_tools', () => {
    const parser = createHermesParser(ctx)
    const listed = parser.push('  \u250a \u26a1 mcp_list_tools node_repl  0.2s\n', 10000)
    expect(listed[0]).toMatchObject({ type: 'tool.start', tool: 'mcp', label: 'mcp list tools node_repl' })
    const called = parser.push('  \u250a \u26a1 mcp_node_ mcp_node_repl_js  0.5s\n', 10500)
    expect(called[0]).toMatchObject({ type: 'tool.start', tool: 'mcp', label: 'mcp node_repl js' })
    expect(callPlace(called[0])).toEqual({ kind: 'mcp', server: 'node_repl' })
  })
})

describe('codex parser', () => {
  it('keeps later lines after malformed file change entries', () => {
    const parser = createCodexParser(ctx)
    const out = parser.push(lines(
      { type: 'item.completed', item: { type: 'file_change', changes: [null, 'bad', 3] } },
      { type: 'item.completed', item: { id: 'valid', type: 'file_change', changes: [{ path: 'src/math.js', kind: 'update' }] } }
    ), 1000)
    expect(out).toContainEqual(expect.objectContaining({ type: 'tool.start', id: 'valid', tool: 'edit', touches: [expect.objectContaining({ path: 'src/math.js' })] }))
    expect(out).toContainEqual(expect.objectContaining({ type: 'tool.end', id: 'valid', ok: true }))
  })

  const mcpItem = (type, status, extra = {}) => ({
    type,
    item: { id: 'item_26', type: 'mcp_tool_call', server: 'node_repl', tool: 'js', arguments: { code: '1 + 1' }, status, ...extra },
  })

  it('reports an mcp_tool_call as an mcp start and one completed end', () => {
    const parser = createCodexParser(ctx)
    const out = parser.push(lines(mcpItem('item.started', 'in_progress'), mcpItem('item.completed', 'completed')), 1000)
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ time: 1000, type: 'tool.start', id: 'item_26', tool: 'mcp', label: 'mcp node_repl js', touches: [] })
    expect(out[1]).toMatchObject({ time: 1000, type: 'tool.end', id: 'item_26', ok: true })
  })

  it('ends a failed mcp_tool_call with ok false', () => {
    const parser = createCodexParser(ctx)
    const out = parser.push(lines(mcpItem('item.started', 'in_progress'), mcpItem('item.completed', 'failed')), 2000)
    expect(summary(out)).toEqual(['start mcp node_repl js', 'end false'])
  })

  it('defers an empty file_change start until the completion lists its paths', () => {
    const parser = createCodexParser(ctx)
    const item = (type, changes) => ({ type, item: { id: 'f', type: 'file_change', status: type === 'item.completed' ? 'completed' : 'in_progress', changes } })
    expect(parser.push(lines(item('item.started', [])), 1000)).toEqual([])
    const out = parser.push(lines(item('item.completed', [{ path: 'src/math.js', kind: 'update' }])), 1100)
    expect(summary(out)).toEqual(['start edit src/math.js', 'end true'])
    expect(out[0].touches).toEqual([{ path: 'src/math.js', mode: 'write', kind: 'file' }])
  })

  it('starts and ends once for an item that only completes', () => {
    const parser = createCodexParser(ctx)
    const out = parser.push(lines(mcpItem('item.completed', 'completed')), 3000)
    expect(summary(out)).toEqual(['start mcp node_repl js', 'end true'])
  })

  it('ends failed and id-less MCP calls and uses the known turn outcome at flush', () => {
    const parser = createCodexParser(ctx)
    const out = parser.push(lines(
      mcpItem('item.started', 'in_progress', { id: undefined }),
      mcpItem('item.failed', 'in_progress', { id: undefined })
    ), 1000)
    expect(out).toHaveLength(2)
    expect(out[1]).toMatchObject({ type: 'tool.end', id: out[0].id, ok: false })
    parser.push(lines(mcpItem('item.started', 'in_progress'), { type: 'turn.failed' }), 2000)
    expect(parser.flush(3000)).toMatchObject([{ type: 'tool.end', id: 'item_26', ok: false }])
    const unknown = createCodexParser(ctx)
    unknown.push(lines(mcpItem('item.started', 'in_progress')), 1000)
    expect(unknown.flush(2000)[0].ok).toBe(true)
  })

  it('reports a browser mcp_tool_call with its server and tool', () => {
    const parser = createCodexParser(ctx)
    const out = parser.push(
      lines(
        mcpItem('item.started', 'in_progress', { server: 'playwright', tool: 'browser_navigate' }),
        mcpItem('item.completed', 'completed', { server: 'playwright', tool: 'browser_navigate' })
      ),
      4000
    )
    expect(out[0]).toMatchObject({ tool: 'mcp', label: 'mcp playwright browser_navigate', touches: [] })
    expect(out[1]).toMatchObject({ type: 'tool.end', ok: true })
  })

  it('ends item.failed with ok false for command, file change and web search items', () => {
    const parser = createCodexParser(ctx)
    const cmd = parser.push(lines(
      { type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'npm test', status: 'in_progress' } },
      { type: 'item.failed', item: { id: 'c1', type: 'command_execution', command: 'npm test', status: 'in_progress' } }
    ), 1000)
    expect(cmd[1]).toMatchObject({ type: 'tool.end', id: 'c1', ok: false })

    const file = parser.push(lines(
      { type: 'item.started', item: { id: 'f1', type: 'file_change', path: 'src/math.js', kind: 'update', status: 'in_progress' } },
      { type: 'item.failed', item: { id: 'f1', type: 'file_change', path: 'src/math.js', kind: 'update', status: 'in_progress' } }
    ), 2000)
    expect(file[1]).toMatchObject({ type: 'tool.end', id: 'f1', ok: false })

    const web = parser.push(lines(
      { type: 'item.started', item: { id: 'w1', type: 'web_search', query: 'vitest docs', status: 'in_progress' } },
      { type: 'item.failed', item: { id: 'w1', type: 'web_search', query: 'vitest docs', status: 'in_progress' } }
    ), 3000)
    expect(web[1]).toMatchObject({ type: 'tool.end', id: 'w1', ok: false })
  })

  it('clears anonymousMcp at flush and updates runOk from error and turn.started', () => {
    const parser = createCodexParser(ctx)
    const started = parser.push(lines(mcpItem('item.started', 'in_progress', { id: undefined })), 1000)
    const flushed = parser.flush(2000)
    expect(flushed).toMatchObject([{ type: 'tool.end', id: started[0].id, ok: true }])
    const afterFlush = parser.push(lines(mcpItem('item.completed', 'completed', { id: undefined })), 3000)
    expect(afterFlush).toHaveLength(2)
    expect(afterFlush[0].id).not.toBe(started[0].id)
    expect(afterFlush[1]).toMatchObject({ type: 'tool.end', id: afterFlush[0].id, ok: true })

    parser.push(lines(
      { type: 'item.started', item: { id: 'e1', type: 'command_execution', command: 'node -v', status: 'in_progress' } },
      { type: 'error', message: 'stream failed' }
    ), 4000)
    expect(parser.flush(4500)).toMatchObject([{ type: 'tool.end', id: 'e1', ok: false }])

    parser.push(lines(
      { type: 'turn.started' },
      { type: 'item.started', item: { id: 'e2', type: 'command_execution', command: 'node -v', status: 'in_progress' } }
    ), 5000)
    expect(parser.flush(5500)).toMatchObject([{ type: 'tool.end', id: 'e2', ok: true }])
  })

  it('ends open calls with ok false when flushed with a non-succeeded run status', () => {
    for (const status of ['failed', 'cancelled', 'timed_out']) {
      const parser = createCodexParser(ctx)
      parser.push(lines(
        { type: 'turn.started' },
        { type: 'item.started', item: { id: 'c1', type: 'command_execution', command: 'npm test', status: 'in_progress' } }
      ), 1000)
      expect(parser.flush(2000, status), status).toMatchObject([{ type: 'tool.end', id: 'c1', ok: false }])
    }

    const succeeded = createCodexParser(ctx)
    succeeded.push(lines(
      { type: 'turn.started' },
      { type: 'item.started', item: { id: 'c2', type: 'command_execution', command: 'npm test', status: 'in_progress' } }
    ), 1000)
    expect(succeeded.flush(2000, 'succeeded')).toMatchObject([{ type: 'tool.end', id: 'c2', ok: true }])

    const turnFailed = createCodexParser(ctx)
    turnFailed.push(lines(
      { type: 'item.started', item: { id: 'c3', type: 'command_execution', command: 'npm test', status: 'in_progress' } },
      { type: 'turn.failed' }
    ), 1000)
    expect(turnFailed.flush(2000, 'succeeded')).toMatchObject([{ type: 'tool.end', id: 'c3', ok: false }])
  })

  it('pairs id-less starts and ends by item type and order without creating a second call', () => {
    const parser = createCodexParser(ctx)
    const webFail = parser.push(lines(
      { type: 'item.started', item: { type: 'web_search', query: 'vitest docs', status: 'in_progress' } },
      { type: 'item.failed', item: { type: 'web_search', query: 'vitest docs', status: 'failed' } }
    ), 1000)
    expect(webFail).toHaveLength(2)
    expect(webFail[0]).toMatchObject({ type: 'tool.start', tool: 'web', label: 'vitest docs' })
    expect(webFail[1]).toMatchObject({ type: 'tool.end', id: webFail[0].id, ok: false })
    expect(parser.flush(1500)).toEqual([])

    const started = parser.push(lines(
      { type: 'item.started', item: { type: 'command_execution', command: 'node -v', status: 'in_progress' } },
      { type: 'item.started', item: { type: 'web_search', query: 'node docs', status: 'in_progress' } },
      { type: 'item.started', item: { type: 'file_change', path: 'src/math.js', kind: 'update', status: 'in_progress' } },
      { type: 'item.started', item: { type: 'command_execution', command: 'npm test', status: 'in_progress' } },
      { type: 'item.started', item: { type: 'mcp_tool_call', server: 'node_repl', tool: 'js', status: 'in_progress' } }
    ), 2000)
    expect(started).toHaveLength(5)
    const [cmd1, web1, file1, cmd2, mcp1] = started

    const ended = parser.push(lines(
      { type: 'item.failed', item: { type: 'web_search' } },
      { type: 'item.completed', item: { type: 'command_execution', exit_code: 0 } },
      { type: 'item.failed', item: { type: 'file_change' } },
      { type: 'item.completed', item: { type: 'mcp_tool_call', status: 'completed' } },
      { type: 'item.completed', item: { type: 'command_execution', exit_code: 1 } }
    ), 2500)
    expect(ended).toEqual([
      { time: 2500, type: 'tool.end', id: web1.id, ok: false, agent: 'agent' },
      { time: 2500, type: 'tool.end', id: cmd1.id, ok: true, agent: 'agent' },
      { time: 2500, type: 'tool.end', id: file1.id, ok: false, agent: 'agent' },
      { time: 2500, type: 'tool.end', id: mcp1.id, ok: true, agent: 'agent' },
      { time: 2500, type: 'tool.end', id: cmd2.id, ok: false, agent: 'agent' },
    ])
    expect(parser.flush(3000)).toEqual([])
  })
})

describe('opencode parser', () => {
  it('maps a read of a folder to a dir touch', () => {
    const parser = createOpencodeParser(ctx)
    const out = parser.push(
      lines({ type: 'tool_use', part: { id: 'p0', tool: 'read', state: { status: 'completed', input: { path: 'C:\\Temp\\agent-sandbox\\src' }, output: '' } } }),
      9000
    )
    expect(out[0].touches).toEqual([{ path: 'src', mode: 'list', kind: 'dir' }])
  })

  it('maps a read tool_use to a read touch', () => {
    const parser = createOpencodeParser(ctx)
    const out = parser.push(
      lines({ type: 'tool_use', part: { id: 'p1', tool: 'read', state: { status: 'completed', input: { path: 'C:\\Temp\\agent-sandbox\\src\\math.js' }, output: 'x' } } }),
      9000
    )
    expect(summary(out)).toEqual(['start read src/math.js', 'end true'])
  })

  it('takes the path of a write from the output when the input has none', () => {
    const parser = createOpencodeParser(ctx)
    const out = parser.push(
      lines({ type: 'tool_use', part: { id: 'p2', tool: 'write', state: { status: 'completed', input: { content: 'x' }, output: 'Created file successfully: test/strings.test.js' } } }),
      9000
    )
    expect(out[0].touches).toEqual([{ path: 'test/strings.test.js', mode: 'write', kind: 'file' }])
  })

  it('maps the websearch and webfetch tools to the web kind with the query or url', () => {
    const parser = createOpencodeParser(ctx)
    const out = parser.push(
      lines(
        { type: 'tool_use', part: { id: 'w1', tool: 'websearch', state: { status: 'completed', input: { query: 'hermes web tools' } } } },
        { type: 'tool_use', part: { id: 'w2', tool: 'webfetch', state: { status: 'completed', input: { url: 'https://example.com/docs' } } } }
      ),
      9000
    )
    expect(out[0]).toMatchObject({ tool: 'web', label: 'web search hermes web tools', touches: [] })
    expect(out[2]).toMatchObject({ tool: 'web', label: 'web fetch https://example.com/docs', touches: [] })
  })

  it('skips a running opencode part until its terminal update and still reads a completion only log', () => {
    const parser = createOpencodeParser({ ...ctx, agentKey: 'opencode' })
    const part = (status) => ({ type: 'tool_use', part: { id: 'p1', tool: 'subagent', state: { status, input: { description: 'Check it' } } } })
    expect(parser.push(lines(part('running')), 1000)).toEqual([])
    expect(parser.push(lines(part('pending')), 1100)).toEqual([])
    const out = parser.push(lines(part('error')), 1200)
    expect(out.filter((a) => a.type === 'agent.spawn')).toHaveLength(1)
    expect(out.find((a) => a.type === 'agent.end')).toMatchObject({ ok: false })
    expect(createOpencodeParser(ctx).push(lines(part('completed')), 2000).some((a) => a.type === 'tool.start')).toBe(true)
  })

  it('maps an opencode search to a folder touch and names the folder in its label', () => {
    const parser = createOpencodeParser(ctx)
    const out = parser.push(
      lines({
        type: 'tool_use',
        part: {
          id: 's1',
          tool: 'grep',
          state: { status: 'completed', input: { pattern: 'render', path: 'C:\\Temp\\agent-sandbox\\src' } },
        },
      }),
      9000
    )
    expect(out[0]).toMatchObject({
      tool: 'search',
      label: 'grep src',
      touches: [{ path: 'src', mode: 'list', kind: 'dir' }],
    })
  })

  it('turns an error event into an error activity', () => {
    const parser = createOpencodeParser(ctx)
    const out = parser.push(lines({ type: 'error', error: { message: 'Upstream request failed' } }), 7000)
    expect(out).toEqual([{ time: 7000, type: 'error', text: 'Upstream request failed' }])
  })

  it('recovers a shell call whose JSON breaks where the mask swallowed a quote', () => {
    const parser = createOpencodeParser(ctx)
    const broken = '{"type":"tool_use","part":{"id":"p9","tool":"shell","state":{"status":"completed","input":{"command":"cat docs/notes.md -H \\"Authorization: ***REDACTED***'
    const out = parser.push(broken + '\n', 9000)
    expect(out[0].tool).toBe('shell')
    expect(out[0].label).toBe('$ cat docs/notes.md -H "Authorization:')
    expect(out[0].touches).toEqual([{ path: 'docs/notes.md', mode: 'read', kind: 'file' }])
    expect(out[1]).toMatchObject({ type: 'tool.end', ok: true })
  })

  it('recovers a shell call whose JSON breaks on the quotes the mask left behind', () => {
    const parser = createOpencodeParser(ctx)
    const broken = '{"type":"tool_use","part":{"id":"p10","tool":"shell","state":{"status":"completed","input":{"command":"Get-Content docs/notes.md -Headers @{ Authorization = \\\\"***REDACTED***\\\\"; ok = 1 }'
    const out = parser.push(broken + '\n', 9000)
    expect(out[0].tool).toBe('shell')
    expect(out[0].touches).toEqual([{ path: 'docs/notes.md', mode: 'read', kind: 'file' }])
    expect(out[1]).toMatchObject({ type: 'tool.end', ok: true })
  })

  it('recovers a file call from a broken line that still holds a complete path', () => {
    const parser = createOpencodeParser(ctx)
    const broken = '{"type":"tool_use","part":{"id":"p11","tool":"read","state":{"status":"completed","input":{"path":"docs/notes.md"},"output":"Authorization: ***REDACTED***'
    const out = parser.push(broken + '\n', 9000)
    expect(summary(out)).toEqual(['start read docs/notes.md', 'end true'])
  })

  it('drops a broken line that holds no tool name or no path or command', () => {
    const parser = createOpencodeParser(ctx)
    const skill = '{"type":"tool_use","part":{"id":"p12","tool":"skill","state":{"status":"completed","input":{"id":"paperclip"},"output":"<skill_content> Authorization: ***REDACTED***'
    expect(parser.push(skill + '\n', 1)).toEqual([])
    const cut = '{"type":"tool_use","part":{"id":"p13","tool":"shell","state":{"input":{"command":"cat docs/notes.md"'
    expect(parser.push(cut + '\n', 1)).toEqual([])
  })

  it('names a subagent call by its description and touches no file', () => {
    const parser = createOpencodeParser({ ...ctx, agentKey: 'opencode' })
    const line = lines({
      type: 'tool_use',
      timestamp: 8000,
      sessionID: 'ses_a',
      part: {
        type: 'tool',
        tool: 'subagent',
        id: 'call_1',
        state: {
          status: 'completed',
          input: { agent: 'general', description: 'Count exported functions', prompt: 'Read src/model/paths.js and src/model/commands.js' },
          metadata: { sessionID: 'ses_b' },
          time: { start: 1000, end: 8000 },
        },
      },
    })
    const out = parser.push(line, 8000)
    expect(summary(out)).toEqual(['start subagent: Count exported functions', 'end true'])
    expect(unreadableLines('opencode', line)).toEqual([])
    expect(out[0].tool).toBe('other')
    expect(out[0].touches).toEqual([])
    expect(out[0].time).toBe(7700)
    expect(out[1]).toMatchObject({ type: 'tool.end', id: 'call_1', ok: true, time: 8000 })
    expect(out.filter((a) => a.type === 'agent.spawn')).toEqual([
      {
        time: 8000,
        type: 'agent.spawn',
        agent: 'opencode',
        child: 'opencode~1',
        name: 'Count exported functions',
        label: 'subagent: Count exported functions',
      },
    ])
    expect(out.filter((a) => a.type === 'agent.end')).toEqual([{ time: 8000, type: 'agent.end', agent: 'opencode~1', ok: true }])
  })

  it('fails a subagent call whose status is error', () => {
    const parser = createOpencodeParser(ctx)
    const out = parser.push(
      lines({ type: 'tool_use', part: { id: 'call_2', tool: 'subagent', state: { status: 'error', input: { agent: 'general', description: 'Count exported functions' } } } }),
      8000
    )
    expect(out[1]).toMatchObject({ type: 'tool.end', ok: false })
  })

  it('labels a subagent call with no description as subagent', () => {
    const parser = createOpencodeParser(ctx)
    const out = parser.push(lines({ type: 'tool_use', part: { id: 'call_3', tool: 'subagent', state: { status: 'completed', input: { agent: 'general' } } } }), 8000)
    expect(out[0].label).toBe('subagent')
    expect(out[0].touches).toEqual([])
  })

  it('looks up a tool name with mixed case', () => {
    const parser = createOpencodeParser(ctx)
    const out = parser.push(lines({ type: 'tool_use', part: { id: 'call_4', tool: 'Read', state: { status: 'completed', input: { path: 'src/math.js' } } } }), 8000)
    expect(out[0].tool).toBe('read')
  })
})

describe('agy parser', () => {
  const step = (state, name, parameters, output = '') => ({
    event: 'step_update',
    step_update: { conversation_id: 'c1', step_index: 4, state, step_type: 'tool', tool_name: name, tool_info: { name, parameters, output } },
  })

  it('starts on ACTIVE and ends on DONE', () => {
    const parser = createAgyParser(ctx)
    const first = parser.push(lines(step('ACTIVE', 'view_file', { AbsolutePath: 'C:\\Temp\\agent-sandbox\\src\\math.js' })), 100)
    const second = parser.push(lines(step('DONE', 'view_file', { AbsolutePath: 'C:\\Temp\\agent-sandbox\\src\\math.js' })), 200)
    expect(summary(first)).toEqual(['start read src/math.js'])
    expect(summary(second)).toEqual(['end true'])
  })

  it('takes the top from root_conversation_id when a child step comes first', () => {
    const parser = createAgyParser({ ...ctx, agentKey: 'antigravity-session' })
    const child = {
      event: 'step_update',
      step_update: { conversation_id: 'kid', root_conversation_id: 'top', name: 'browser', step_index: 1, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'npm test' } } },
    }
    const top = {
      event: 'step_update',
      step_update: { conversation_id: 'top', root_conversation_id: 'top', step_index: 2, state: 'ACTIVE', step_type: 'tool', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine: 'npm run build' } } },
    }
    const first = parser.push(lines(child), 100)
    const second = parser.push(lines(top), 200)
    const spawn = first.find((activity) => activity.type === 'agent.spawn')
    expect(spawn).toMatchObject({ agent: 'antigravity-session', name: 'browser' })
    expect(first.find((activity) => activity.type === 'tool.start').agent).toBe(spawn.child)
    expect(second.find((activity) => activity.type === 'tool.start').agent ?? 'antigravity-session').toBe('antigravity-session')
  })

  it('fails a command whose output shows a failing test', () => {
    const parser = createAgyParser(ctx)
    const out = parser.push(lines(step('DONE', 'run_command', { CommandLine: 'npm test' }, '\u2716 add sums two numbers')), 300)
    expect(out[out.length - 1]).toMatchObject({ type: 'tool.end', ok: false })
  })

  it('ends an error step as failed with the error in its label', () => {
    const parser = createAgyParser(ctx)
    const out = parser.push(
      lines({
        event: 'step_update',
        step_update: {
          conversation_id: 'c1',
          step_index: 4,
          state: 'ERROR',
          step_type: 'tool',
          tool_name: 'read_file',
          tool_info: { error: 'file not found', parameters: { Path: 'src/missing.js' } },
        },
      }),
      350
    )
    expect(out[0]).toMatchObject({ type: 'tool.start', label: 'read src/missing.js: file not found' })
    expect(out[1]).toMatchObject({ type: 'tool.end', ok: false, label: 'read src/missing.js: file not found' })
  })

  it('ends an active step that errors as failed with the error in its label', () => {
    const parser = createAgyParser(ctx)
    const first = parser.push(lines(step('ACTIVE', 'read_file', { Path: 'src/missing.js' })), 360)
    expect(first[0]).toMatchObject({ type: 'tool.start', label: 'read src/missing.js' })
    const second = parser.push(
      lines({
        event: 'step_update',
        step_update: {
          conversation_id: 'c1',
          step_index: 4,
          state: 'ERROR',
          step_type: 'tool',
          tool_name: 'read_file',
          tool_info: { error: 'permission denied', parameters: { Path: 'src/missing.js' } },
        },
      }),
      370
    )
    expect(second[0]).toMatchObject({ type: 'tool.end', ok: false, label: 'read src/missing.js: permission denied' })
  })

  it('forgets a label once its call ends', () => {
    const parser = createAgyParser(ctx)
    parser.push(lines(step('ACTIVE', 'read_file', { Path: 'src/a.js' })), 500)
    parser.push(lines(step('DONE', 'read_file', { Path: 'src/a.js' })), 510)
    const out = parser.push(
      lines({
        event: 'step_update',
        step_update: {
          conversation_id: 'c1',
          step_index: 4,
          state: 'ERROR',
          step_type: 'tool',
          tool_name: 'write_to_file',
          tool_info: { error: 'denied', parameters: { TargetFile: 'src/b.js' } },
        },
      }),
      520
    )
    expect(out[0]).toMatchObject({ type: 'tool.start', label: 'write src/b.js: denied' })
    expect(out[1]).toMatchObject({ type: 'tool.end', label: 'write src/b.js: denied', error: 'denied' })
  })

  it('forgets a finished step so a later line with the same index starts again', () => {
    const parser = createAgyParser(ctx)
    parser.push(lines(step('ACTIVE', 'read_file', { Path: 'src/a.js' })), 500)
    parser.push(lines(step('DONE', 'read_file', { Path: 'src/a.js' })), 510)
    const out = parser.push(lines(step('ACTIVE', 'write_file', { Path: 'src/b.js' })), 520)
    expect(summary(out)).toEqual(['start write src/b.js'])
  })

  it('maps write_to_file to a write touch', () => {
    const parser = createAgyParser(ctx)
    const out = parser.push(lines(step('ACTIVE', 'write_to_file', { TargetFile: 'C:\\Temp\\agent-sandbox\\docs\\agy-report.md' })), 400)
    expect(out[0].touches).toEqual([{ path: 'docs/agy-report.md', mode: 'write', kind: 'file' }])
  })

  it('maps read_file, write_file and edit_file by Path', () => {
    const parser = createAgyParser(ctx)
    const tool = (index, name, path) => ({
      event: 'step_update',
      step_update: { conversation_id: 'c1', step_index: index, state: 'ACTIVE', step_type: 'tool', tool_name: name, tool_info: { parameters: { Path: path } } },
    })
    const out = parser.push(
      lines(
        tool(1, 'read_file', 'C:\\Temp\\agent-sandbox\\src\\strings.js'),
        tool(2, 'write_file', 'C:\\Temp\\agent-sandbox\\docs\\main-notes.md'),
        tool(3, 'edit_file', 'C:\\Temp\\agent-sandbox\\docs\\main-notes.md')
      ),
      450
    )
    expect(out.map((activity) => `${activity.tool} ${activity.label}`)).toEqual([
      'read read src/strings.js',
      'write write docs/main-notes.md',
      'edit edit docs/main-notes.md',
    ])
    expect(out[2].touches).toEqual([{ path: 'docs/main-notes.md', mode: 'write', kind: 'file' }])
  })

  it('maps search_web and read_url_content to the web kind with no touch', () => {
    const parser = createAgyParser(ctx)
    const webStep = (index, name, parameters) => ({
      event: 'step_update',
      step_update: { conversation_id: 'c1', step_index: index, state: 'ACTIVE', step_type: 'tool', tool_name: name, tool_info: { parameters } },
    })
    const out = parser.push(
      lines(
        webStep(1, 'search_web', { query: 'hermes web tools' }),
        webStep(2, 'read_url_content', { url: 'https://example.com/docs' })
      ),
      500
    )
    expect(out[0]).toMatchObject({ tool: 'web', label: 'web search hermes web tools', touches: [] })
    expect(out[1]).toMatchObject({ tool: 'web', label: 'web fetch https://example.com/docs', touches: [] })
  })

  it('maps call_mcp_tool to mcp kind and keeps server tool and path in label', () => {
    const parser = createAgyParser(ctx)
    const out = parser.push(
      lines({
        event: 'step_update',
        step_update: {
          conversation_id: 'c1',
          step_index: 1,
          state: 'ACTIVE',
          step_type: 'tool',
          tool_name: 'call_mcp_tool',
          tool_info: {
            parameters: {
              ServerName: 'git',
              ToolName: 'read_file',
              Arguments: { Path: 'C:\\Temp\\agent-sandbox\\src\\math.js' },
            },
          },
        },
      }),
      550
    )
    expect(out[0]).toMatchObject({
      tool: 'mcp',
      label: 'mcp git read_file src/math.js',
      touches: [{ path: 'src/math.js', mode: 'read', kind: 'file' }],
    })
  })

  it('maps manage_task and schedule to plan and wait kinds with useful labels', () => {
    const parser = createAgyParser(ctx)
    const out = parser.push(
      lines(
        {
          event: 'step_update',
          step_update: {
            conversation_id: 'c1',
            step_index: 1,
            state: 'ACTIVE',
            step_type: 'tool',
            tool_name: 'manage_task',
            tool_info: { parameters: { Action: 'status', TaskId: 'task-9' } },
          },
        },
        {
          event: 'step_update',
          step_update: {
            conversation_id: 'c1',
            step_index: 2,
            state: 'ACTIVE',
            step_type: 'tool',
            tool_name: 'schedule',
            tool_info: { parameters: { DurationSeconds: 30 } },
          },
        }
      ),
      560
    )
    expect(out[0]).toMatchObject({ tool: 'plan', label: 'task status task-9' })
    expect(out[1]).toMatchObject({ tool: 'wait', label: 'wait 30s' })
  })

  it('drops a failed invoke_subagent and never shows a worker for it', () => {
    const parser = createAgyParser({ ...ctx, agentKey: 'agy' })
    const step = (state) => ({ event: 'step_update', step_update: { conversation_id: 'c1', step_index: 4, state, step_type: 'tool', tool_name: 'invoke_subagent', tool_info: { parameters: { Role: 'Worker' } } } })
    parser.push(lines(step('ACTIVE')), 100)
    const out = [...parser.push(lines(step('ERROR')), 200), ...parser.flush(300)]
    expect(out.some((a) => a.type === 'agent.spawn')).toBe(false)
  })

  it('ends a child again after new work and ignores repeated idle listings', () => {
    const parser = createAgyParser({ ...ctx, agentKey: 'agy' })
    const work = (index) => ({
      event: 'step_update',
      step_update: {
        root_conversation_id: 'top', conversation_id: 'child', step_index: index, state: 'DONE',
        step_type: 'tool', tool_name: 'read_file', tool_info: { parameters: { Path: 'src/strings.js' } },
      },
    })
    const idle = {
      event: 'step_update',
      step_update: {
        root_conversation_id: 'top', conversation_id: 'top', step_index: 'end.child', state: 'DONE',
        step_type: 'tool', tool_name: 'manage_subagents',
        tool_info: { parameters: { Action: 'list' }, output: JSON.stringify([{ conversationId: 'child', state: 'idle' }]) },
      },
    }
    const child = parser.push(lines(work(1)), 100).find((activity) => activity.type === 'agent.spawn').child
    expect(parser.push(lines(idle), 200)).toMatchObject([{ type: 'agent.end', agent: child }])
    expect(parser.push(lines(idle), 210)).toEqual([])
    expect(parser.push(lines(work(2)), 300).find((activity) => activity.type === 'tool.start').agent).toBe(child)
    expect(parser.push(lines(idle), 400)).toMatchObject([{ type: 'agent.end', agent: child }])
    expect(parser.push(lines(idle), 410)).toEqual([])
  })

  it('spawns an invoked subagent and ends it when a listing shows it idle', () => {
    const parser = createAgyParser({ ...ctx, agentKey: 'agy' })
    const active = {
      event: 'step_update',
      step_update: {
        conversation_id: 'c1',
        step_index: 4,
        state: 'ACTIVE',
        step_type: 'tool',
        tool_name: 'invoke_subagent',
        tool_info: { parameters: { Role: 'Math Documenter', TypeName: 'self' } },
      },
    }
    const done = {
      event: 'step_update',
      step_update: {
        conversation_id: 'c1',
        step_index: 4,
        state: 'DONE',
        step_type: 'subagent',
        tool_name: 'invoke_subagent',
        subagent_info: { subagents: [{ role: 'Math Documenter', initial_prompt: 'Read src/strings.js.', conversation_id: 'child-1' }] },
      },
    }
    const list = (index, state) => ({
      event: 'step_update',
      step_update: {
        conversation_id: 'c1',
        step_index: index,
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'manage_subagents',
        tool_info: { parameters: { Action: 'list' }, output: `You have 1 active subagent(s):\n[{"role":"Math Documenter","conversationId":"child-1","state":"${state}"}]` },
      },
    })
    expect(parser.push(lines(active), 100).map((activity) => activity.type)).toEqual(['tool.start'])
    const afterDone = parser.push(lines(done), 200)
    expect(afterDone.map((activity) => activity.type)).toEqual(['tool.end', 'agent.spawn'])
    expect(afterDone[1]).toMatchObject({ agent: 'agy', child: 'agy~1', name: 'Math Documenter', label: 'Read src/strings.js.' })
    const worked = parser.push(lines({
      event: 'step_update',
      step_update: {
        root_conversation_id: 'c1', conversation_id: 'child-1', step_index: 1, state: 'DONE',
        step_type: 'tool', tool_name: 'read_file', tool_info: { parameters: { Path: 'src/strings.js' } },
      },
    }, {
      event: 'step_update',
      step_update: {
        root_conversation_id: 'c1', conversation_id: 'c1', step_index: 9, state: 'ACTIVE',
        step_type: 'tool', tool_name: 'read_board',
      },
    }), 250)
    expect(worked.map((activity) => activity.type)).toEqual(['tool.start', 'tool.end', 'tool.start'])
    const running = parser.push(lines(list(10, 'running')), 300)
    expect(running.some((activity) => activity.type === 'agent.end')).toBe(false)
    const idle = parser.push(lines(list(12, 'idle')), 400)
    expect(idle.find((activity) => activity.type === 'agent.end')).toMatchObject({ agent: 'agy~1', ok: true, time: 400 })
  })

  it('re-emits agent.spawn when a child resumes past CHILD_LIFE_MS so state keeps its calls and second end', () => {
    const parser = createAgyParser({ ...ctx, agentKey: 'agy' })
    const tree = { ...ctx, created: [] }
    const state = createState(tree, [{ key: 'agy', name: 'AGY' }])
    const work = (index, path) => ({
      event: 'step_update',
      step_update: {
        root_conversation_id: 'top',
        conversation_id: 'child',
        name: 'Scout',
        step_index: index,
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'read_file',
        tool_info: { parameters: { Path: path } },
      },
    })
    const idle = {
      event: 'step_update',
      step_update: {
        root_conversation_id: 'top',
        conversation_id: 'top',
        step_index: 'end.child',
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'manage_subagents',
        tool_info: { parameters: { Action: 'list' }, output: JSON.stringify([{ conversationId: 'child', state: 'idle' }]) },
      },
    }
    const pushAll = (activities) => {
      for (const activity of activities) apply(state, { agent: 'agy', ...activity })
      return activities
    }
    const first = pushAll(parser.push(lines(work(1, 'src/math.js')), 100))
    const child = first.find((activity) => activity.type === 'agent.spawn').child
    pushAll(parser.push(lines(idle), 200))

    const resumeAt = 200 + CHILD_LIFE_MS + 1000
    const resumed = pushAll(parser.push(lines(work(2, 'src/strings.js')), resumeAt))
    expect(resumed.map((activity) => activity.type)).toEqual(['agent.spawn', 'tool.start', 'tool.end'])
    expect(resumed[0]).toMatchObject({ agent: 'agy', child, name: 'Scout', time: resumeAt })
    expect(state.agents.get(child)).toMatchObject({ status: 'working', parent: 'agy', name: 'Scout' })
    expect(state.agents.get(child).lines.map((entry) => entry.text)).toEqual(['read src/strings.js'])

    const secondIdle = pushAll(parser.push(lines(idle), resumeAt + 100))
    expect(secondIdle).toMatchObject([{ type: 'agent.end', agent: child, ok: true }])
    expect(state.agents.get(child)).toMatchObject({ status: 'done', endedAt: resumeAt + 100 })
  })

  it('caps ended child conversations oldest first while keeping active and recent children resumable', () => {
    const parser = createAgyParser({ ...ctx, agentKey: 'agy' })
    const work = (conversation, index, path) => ({
      event: 'step_update',
      step_update: {
        root_conversation_id: 'top',
        conversation_id: conversation,
        name: conversation,
        step_index: index,
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'read_file',
        tool_info: { parameters: { Path: path } },
      },
    })
    const idle = (conversation) => ({
      event: 'step_update',
      step_update: {
        root_conversation_id: 'top',
        conversation_id: 'top',
        step_index: `end.${conversation}`,
        state: 'DONE',
        step_type: 'tool',
        tool_name: 'manage_subagents',
        tool_info: { parameters: { Action: 'list' }, output: JSON.stringify([{ conversationId: conversation, state: 'idle' }]) },
      },
    })
    const activeFirst = parser.push(lines(work('active', 1, 'src/math.js')), 100)
    const activeKey = activeFirst.find((activity) => activity.type === 'agent.spawn').child
    const keys = new Map()
    for (let i = 0; i < 205; i += 1) {
      const id = `child-${i}`
      const started = parser.push(lines(work(id, 1, 'src/math.js')), 200 + i * 2)
      keys.set(id, started.find((activity) => activity.type === 'agent.spawn').child)
      parser.push(lines(idle(id)), 201 + i * 2)
    }

    const activeAgain = parser.push(lines(work('active', 2, 'src/strings.js')), 1000)
    expect(activeAgain.some((activity) => activity.type === 'agent.spawn')).toBe(false)
    expect(activeAgain.find((activity) => activity.type === 'tool.start').agent).toBe(activeKey)

    const oldestKept = parser.push(lines(work('child-5', 2, 'src/strings.js')), 1100)
    expect(oldestKept.find((activity) => activity.type === 'agent.spawn')).toMatchObject({ agent: 'agy', child: keys.get('child-5') })
    expect(oldestKept.find((activity) => activity.type === 'tool.start').agent).toBe(keys.get('child-5'))

    const newestEnded = parser.push(lines(work('child-204', 2, 'src/strings.js')), 1200)
    expect(newestEnded.find((activity) => activity.type === 'agent.spawn')).toMatchObject({ agent: 'agy', child: keys.get('child-204') })
    expect(newestEnded.find((activity) => activity.type === 'tool.start').agent).toBe(keys.get('child-204'))

    const evicted = parser.push(lines(work('child-0', 2, 'src/strings.js')), 1300)
    const evictedSpawn = evicted.find((activity) => activity.type === 'agent.spawn')
    expect(evictedSpawn.child).not.toBe(keys.get('child-0'))
    expect(evicted.find((activity) => activity.type === 'tool.start').agent).toBe(evictedSpawn.child)
  })

  it('brings a retired child back in agents.js when it resumes work', () => {
    const context2d = {
      font: '', textAlign: '', textBaseline: '', fillStyle: '', strokeStyle: '', globalAlpha: 1,
      measureText: (text) => ({ width: String(text).length * 10 }),
      clearRect: () => {}, fillRect: () => {}, strokeRect: () => {}, fillText: () => {},
    }
    const element = (tag) => {
      if (tag === 'canvas') return { width: 0, height: 0, style: {}, getContext: () => context2d }
      const node = {
        className: '', textContent: '', style: {}, dataset: {}, children: [],
        ownerDocument: { defaultView: { Element: function Element() {} } },
        append(...items) { node.children.push(...items) },
        remove() {}, setAttribute() {}, addEventListener() {},
        classList: { add() {}, remove() {}, contains: () => false },
      }
      return node
    }
    const savedDocument = globalThis.document
    globalThis.document = { createElement: element, querySelectorAll: () => [] }
    try {
      const roster = [{ key: 'agy', name: 'AGY', shape: 'claude' }]
      const agents = createAgents(new THREE.Scene(), roster, new THREE.Scene())
      const state = createState({ files: [], dirs: [], created: [] }, roster)
      const terminals = {
        ensure() {}, setVisible() {}, setFade() {}, setOpen() {}, remove() {},
        edgePoint: (_key, _side, out) => out.set(100, 290, 0),
      }
      const world = {
        right: new THREE.Vector3(1, 0, 0),
        back: new THREE.Vector3(0, 0, 1),
        side: () => 1,
        edge: (_dir, _file, _side, out) => out.set(500, 400, 0),
      }

      apply(state, { time: 1000, type: 'agent.spawn', agent: 'agy', child: 'agy~1', name: 'Scout', label: 'task', runId: 'r1' })
      agents.update(state, 0.016, 1000, world, terminals)
      expect(agents.views.has('agy~1')).toBe(true)

      apply(state, { time: 2000, type: 'agent.end', agent: 'agy~1', ok: true })
      agents.update(state, 0.016, 2000, world, terminals)
      agents.update(state, 0.016, 2000 + CHILD_LIFE_MS + 100, world, terminals)
      expect(agents.views.has('agy~1')).toBe(false)

      const sameEntry = state.agents.get('agy~1')
      expect(sameEntry).toBeTruthy()
      apply(state, { time: 2500, type: 'tool.start', agent: 'agy~1', id: 't2', tool: 'read', label: 'read src/strings.js', touches: [] })
      expect(state.agents.get('agy~1')).toBe(sameEntry)
      agents.update(state, 0.016, 2000 + CHILD_LIFE_MS + 200, world, terminals)
      expect(agents.views.has('agy~1')).toBe(true)

      apply(state, { time: 3000, type: 'agent.end', agent: 'agy~1', ok: true })
      agents.update(state, 0.016, 2000 + CHILD_LIFE_MS + 300, world, terminals)
      agents.update(state, 0.016, 2000 + CHILD_LIFE_MS * 2 + 400, world, terminals)
      expect(agents.views.has('agy~1')).toBe(false)
      agents.dispose()
    } finally {
      globalThis.document = savedDocument
    }
  })
})

describe('tool names that are only inherited names', () => {
  const INHERITED = ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']

  it('reads a Hermes verb such as __proto__ or constructor as other', () => {
    for (const verb of ['__proto__', 'constructor', 'valueof']) {
      const out = createHermesParser(ctx).push(`  \u250a \u2699 ${verb}  thing  0.5s\n`, 1000)
      expect(out[0].tool, verb).toBe('other')
      expect(out[0].touches).toEqual([])
    }
  })

  it('reads an OpenCode tool with such a name as other', () => {
    for (const tool of INHERITED) {
      const out = createOpencodeParser(ctx).push(lines({ type: 'tool_use', part: { id: 'x', tool, state: { status: 'completed', input: {} } } }), 1000)
      expect(out[0].tool, tool).toBe('other')
    }
  })

  it('reads an agy tool with such a name as other instead of throwing', () => {
    for (const name of INHERITED) {
      const out = createAgyParser(ctx).push(lines({ event: 'step_update', step_update: { conversation_id: 'c', step_index: 1, state: 'DONE', step_type: 'tool', tool_name: name, tool_info: {} } }), 1000)
      expect(out[0].tool, name).toBe('other')
      expect(out[1]).toMatchObject({ type: 'tool.end', ok: true })
    }
  })

  it('gives an agent whose parser or adapter is such a name a parser that reads nothing', () => {
    for (const name of INHERITED) {
      const parser = createParser({ parser: name, adapterType: name }, ctx)
      expect(parser.push(lines({ type: 'tool_use', part: { tool: 'read' } }), 1000), name).toEqual([])
      expect(parser.flush(1000)).toEqual([])
    }
  })
})

describe('looksFailed failure anchoring', () => {
  it('does not fail a read-only command quoting failure words', () => {
    expect(looksFailed('diff --git a/foo.js b/foo.js\n+ const FAILED = false')).toBe(false)
    expect(looksFailed('+ // FAIL on empty input')).toBe(false)
    expect(looksFailed('src/app.js:20: catch (Exception) {')).toBe(false)
    expect(looksFailed('echo "this was not ok"')).toBe(false)
  })

  it('still detects real failed test outputs', () => {
    expect(looksFailed('FAIL tests/math.test.js')).toBe(true)
    expect(looksFailed('FAILED: test_math')).toBe(true)
    expect(looksFailed('  \u2716 add two numbers')).toBe(true)
    expect(looksFailed('not ok 1 - subtract numbers')).toBe(true)
    expect(looksFailed('[exit 1]')).toBe(true)
    expect(looksFailed('fatal: remote repository not found')).toBe(true)
  })
})

describe('live pipeline root path', () => {
  const agent = { id: 'a1', key: 'claude', name: 'Claude Code', parser: 'claude' }
  const frame = (name, at) => ({
    id: `frame-${at}`,
    type: 'heartbeat.run.log',
    createdAt: new Date(at).toISOString(),
    payload: {
      agentId: 'a1',
      runId: 'r1',
      stream: 'stdout',
      seq: 1,
      ts: new Date(at).toISOString(),
      chunk: lines({ type: 'acpx.tool_call', name, toolCallId: 't9', tag: 'tool_call_update' }),
    },
  })

  it('drops an absolute file in another folder with the project name', () => {
    const tree = { rootName: 'agent-sandbox', rootPath: 'C:\\work\\agent-sandbox', files: [], dirs: [] }
    const activities = buildActivities([frame('Read D:\\elsewhere\\agent-sandbox\\secret.txt', 5000)], { agents: [agent], tree })
    expect(activities[0].touches).toEqual([])
  })

  it('keeps a repeated root name relative when the full root is known', () => {
    const tree = { rootName: 'agent-sandbox', rootPath: 'C:/work/agent-sandbox', files: [], dirs: [] }
    const activities = buildActivities(
      [frame('Edit C:\\work\\agent-sandbox\\src\\agent-sandbox\\math.js', 6000)],
      { agents: [agent], tree }
    )
    expect(activities[0].touches).toEqual([{ path: 'src/agent-sandbox/math.js', mode: 'write', kind: 'file' }])
  })
})

it('matches id-less MCP completions by server and tool before FIFO', () => {
  const parser = createCodexParser(ctx)
  const item = (type, server, tool) => ({ type, item: { type: 'mcp_tool_call', server, tool } })
  const starts = parser.push(lines(item('item.started', 'alpha', 'read'), item('item.started', 'beta', 'write')), 1000)
  const ends = parser.push(lines(item('item.failed', 'beta', 'write'), item('item.completed', 'alpha', 'read')), 2000)
  expect(ends.map(({ id, ok }) => ({ id, ok }))).toEqual([{ id: starts[1].id, ok: false }, { id: starts[0].id, ok: true }])
})
