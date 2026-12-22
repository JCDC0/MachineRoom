import { createOwnerSession } from './ownerSession.js'
import { harnessUnavailableProblem, modelUnavailableProblem, resolveContextWindow } from '../../server/model-list.js'
import { outcomeTable } from '../../server/outcomes.js'
import { branchFor, buildPrompt, modelFor, parseBriefs } from '../briefs/briefs.js'
import { briefMarkdown, planPrompt } from '../briefs/plan.js'
import { SINCE_PROBLEM, dayStart, fallbackProblem, laneStats } from '../briefs/run.js'
import { SESSION_HARNESSES } from '../harnesses/index.js'
import { defaultMode, legacyMode, modesFor } from './modes.js'
import { readLadder } from '../model/hierarchy.js'
import { chooseRoute, routeLane } from '../policy/route.js'
import { profileFromBrief } from '../policy/profile.js'

export const AGENT_REFUSAL = 'Agents come from docs/agents/lanes.json.'
export const LANE_TASK_REFUSAL = 'Lane runs start from Work, then Start, not from a task.'

const SESSION_TOPS = new Map(SESSION_HARNESSES.map((harness) => [harness.sessionKey, harness]))

function laneHasHarness(lanes, harness) {
  return Object.values(lanes ?? {}).some((lane) => lane?.cli?.harness === harness)
}

export const CLIENT_METHODS = [
  'ownerStatus',
  'pairOwner',
  'agents',
  'issues',
  'comments',
  'postComment',
  'approvals',
  'decideApproval',
  'costs',
  'setAgentBudget',
  'models',
  'searchProvider',
  'setSearchProvider',
  'suggestRoute',
  'routeLane',
  'briefs',
  'briefPrompt',
  'runs',
  'runConversation',
  'runStats',
  'outcomes',
  'liveRuns',
  'orchestrators',
  'orchestrator',
  'sendOrchestrator',
  'sendToOrchestrator',
  'sendLaneMessage',
  'laneMessageStatus',
  'stopOrchestrator',
  'stopTree',
  'compactOrchestrator',
  'setAutocompact',
  'setOrchestratorModel',
  'setOrchestratorEffort',
  'setOrchestratorHarness',
  'setOrchestratorMode',
  'answerApproval',
  'orchestratorSessions',
  'orchestratorSession',
  'newOrchestratorSession',
  'branchOrchestratorSession',
  'updateOrchestratorSession',
  'openOrchestratorSession',
  'deleteOrchestratorSession',
  'setLadder',
  'startRun',
  'stopRun',
  'projectSettings',
  'saveProjectSettings',
  'lanes',
  'laneBackups',
  'harnesses',
  'checkHarnesses',
  'probeHarness',
  'harnessSettings',
  'harnessModels',
  'providers',
  'endpoints',
  'saveEndpoint',
  'quickEndpoint',
  'deleteEndpoint',
  'endpointModels',
  'modelPins',
  'saveModelPins',
  'createLane',
  'updateLane',
  'deleteLane',
  'hideLane',
  'showLane',
  'setActiveLanes',
  'teams',
  'saveTeam',
  'applyTeam',
  'deleteTeam',
  'copyProjectTeam',
  'reviews',
  'reviewDiff',
  'mergeReview',
  'reviewRewind',
  'rewindReview',
  'askPlanner',
  'plan',
  'acceptPlan',
  'decide',
  'projects',
  'openProject',
  'family',
  'agentDepth',
  'setAgentLabel',
  'setRingSeats',
  'keys',
  'setKey',
  'deleteKey',
  'approveProposal',
  'declineProposal',
  'mcpServers',
  'saveMcpServer',
  'deleteMcpServer',
  'mcpTools',
  'callMcpTool',
  'gitState',
  'switchBranch',
  'createBranch',
  'fileInfo',
  'network',
  'storage',
  'previewStorageArchive',
  'archiveStorage',
  'subscribe',
]

export const MOCK_LANE_KEYS = ['claude', 'hermes', 'opencode', 'opencode2', 'opencode3', 'opencode4']

const SAMPLE_LADDER = {
  subs: [
    {
      id: 'frontend',
      name: 'Frontend',
      harness: 'opencode',
      model: 'opencode-go/deepseek-v4.1-flash',
      lanes: ['opencode2', 'opencode3'],
      scope: ['src/ui/**', 'src/styles.css'],
      restricted: true,
      setBy: 'owner',
    },
  ],
}

const RUN_ID = /^[A-Z]\d+[a-z]?$/
const RUN_RECENT_LIMIT = 20
const TASK_PROBLEM = 'Write the task in 1 to 4000 characters.'
const TASKS_PROBLEM = 'Write one to twenty tasks, each 1 to 4000 characters.'
const TASK_SEPARATOR_PROBLEM = 'A task cannot hold a line of only ---.'
const RUN_KIND_PROBLEM = 'Send a task, a queue or briefs, not more than one.'
const QUEUE_DIRTY_PROBLEM = 'A queue needs a clean project.'
const CHECK_COMMAND_PROBLEM = 'Write the check command as up to 4 commands, one per line, in 500 characters or fewer.'
const CHECK_COMMAND_COUNT_PROBLEM = 'A check holds at most 4 commands, one per line.'
const clone = (value) => JSON.parse(JSON.stringify(value))

function tasksProblem(tasks) {
  if (!Array.isArray(tasks) || tasks.length < 1 || tasks.length > 20) return TASKS_PROBLEM
  for (const task of tasks) {
    if (typeof task !== 'string') return TASKS_PROBLEM
    const text = task.trim()
    if (text.length < 1 || text.length > 4000) return TASKS_PROBLEM
    if (task.split(/\r?\n/).some((line) => line.trim() === '---')) return TASK_SEPARATOR_PROBLEM
  }
  return null
}

function checkCommandValueProblem(value) {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') return CHECK_COMMAND_PROBLEM
  const text = value.trim()
  if (text === '') return null
  if (text.length > 500) return CHECK_COMMAND_PROBLEM
  const lines = text.split(/\r\n|\r|\n/).filter((line) => line.trim() !== '')
  if (lines.length > 4) return CHECK_COMMAND_COUNT_PROBLEM
  return null
}

const AGENT_DEFAULTS = { reasoningEffort: null, maxTurnsPerRun: null, timeoutSec: null, subagentsAllowed: false, subagentDepth: 0, instructions: '', reportsToAgentId: null }

const SAMPLE_BRIEFS = [
  '## Open work',
  '',
  '**B6. Late join replay (OpenCode).** Let the event stream send the kept history to a viewer that connects without Last-Event-ID, behind a history query. Files: `server/index.js`, `tests/bridge.test.js`. Tests in `tests/bridge.test.js`.',
  '',
  '**U4. Reject a foreign Host header in the bridge (OpenCode).** Answer 403 when the Host header is not localhost, 127.0.0.1 or [::1]. Files: `server/index.js`, `tests/bridge-safety.test.js`. Add tests for each in `tests/bridge-safety.test.js`.',
  '',
  '**C3e. HUD polish (AGY).** Move the assistant window above the transport bar and check the result by eye at two window sizes. Files: `src/ui/Assistant.jsx`, `tests/assistant-ui.test.js`. Tests in `tests/assistant-ui.test.js`.',
  '',
  '**P5. Recover cut and redacted tool lines (Hermes).** Recover the tool name and path from a broken OpenCode log line. Files: `src/model/parsers/opencode.js`, `tests/parsers.test.js`. Tests in `tests/parsers.test.js`.',
  '',
  '**M1. Exit test on a lane run (Claude and the owner).** Start one lane on a brief and read its report in the thread. Files: `src/ui/panels/DispatchPanel.jsx`, `src/ui/panels/IssueThread.jsx`, `src/control/client.js`, `tests/dispatch.test.js`. Tests in `tests/dispatch.test.js`.',
  '',
  '**C2. Control client (OpenCode, merged as 0.1.34).** Make the contract real. Files: `src/control/client.js`, `tests/control-contract.test.js`. Tests in `tests/control-contract.test.js`.',
].join('\n')

const SAMPLE_LANES = {
  hermes: { name: 'Hermes', harness: 'Hermes', model: 'deepseek/deepseek-v4.1-flash-1017', worktree: 'C:\\GitHub\\MachineRoom-hermes', role: 'You take cheap tasks with named files and clear tests.', forbidden: ['server/**', 'src/ui/**', 'src/engine/**', 'src/control/**'], notes: [], cli: { harness: 'hermes', bin: 'hermes.exe', model: 'deepseek/deepseek-v4.1-flash-1017' } },
  opencode: { name: 'OpenCode', harness: 'OpenCode', model: 'Gemini 4 Argon', worktree: 'C:\\GitHub\\MachineRoom-opencode', role: 'You own the bridge.', forbidden: ['src/ui/**', 'src/engine/**', 'src/Stage.jsx'], notes: [], cli: { harness: 'opencode', bin: 'opencode.exe', model: 'opencode-go/mimo-v2.6-pro' } },
  opencode2: { name: 'OpenCode 2', harness: 'OpenCode', model: 'Gemini 4 Argon', worktree: 'C:\\GitHub\\MachineRoom-opencode2', role: 'You own the bridge.', forbidden: ['src/ui/**', 'src/engine/**', 'src/Stage.jsx'], notes: [], cli: { harness: 'opencode', bin: 'opencode.exe', model: 'opencode-go/mimo-v2.6-pro' } },
  agy: { name: 'agy', harness: 'agy', model: 'Gemini 3.8 Flash (High)', models: { C3e: 'Gemini 4 Argon' }, worktree: 'C:\\GitHub\\MachineRoom-agy', role: 'You own the HUD.', forbidden: ['server/**', 'src/engine/**', 'src/control/**'], notes: [] },
}

export const MOCK_PROVIDERS = [
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { name: 'NVIDIA', baseUrl: 'https://integrate.api.nvidia.com/v1' },
  { name: 'Kimi (Moonshot)', baseUrl: 'https://api.moonshot.ai/v1' },
  { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' },
  { name: 'Together', baseUrl: 'https://api.together.xyz/v1' },
  { name: 'xAI', baseUrl: 'https://api.x.ai/v1' },
  { name: 'Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1' },
  { name: 'LM Studio', baseUrl: 'http://127.0.0.1:1234/v1' },
  { name: 'Custom', baseUrl: '' },
]

const SAMPLE_ENDPOINTS = [
  { name: 'Local Ollama', provider: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', keyName: '', models: ['llama3.3', 'qwen3'] },
  { name: 'OpenRouter Work', provider: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', keyName: 'openrouter', models: ['deepseek/deepseek-v4.1-flash-1017'] },
]

const QUICK_MODEL_NAMES = ['flash', 'pro', 'mini']

function quickModelsFor() {
  return [...QUICK_MODEL_NAMES]
}

function directModelRows(endpoints) {
  const rows = []
  const seen = new Set()
  for (const endpoint of Array.isArray(endpoints) ? endpoints : []) {
    for (const model of Array.isArray(endpoint?.models) ? endpoint.models : []) {
      const id = `${endpoint.name}/${model}`
      if (seen.has(id)) continue
      seen.add(id)
      rows.push({ id, label: `${model} (${endpoint.name})` })
    }
  }
  return rows
}

const SAMPLE_MCP_SERVERS = [
  {
    name: 'filesystem',
    transport: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '.'],
    env: {},
    url: '',
    enabled: true,
  },
  {
    name: 'docs',
    transport: 'http',
    command: '',
    args: [],
    env: {},
    url: 'http://127.0.0.1:8787/mcp',
    enabled: true,
  },
]

const SAMPLE_MCP_TOOLS = [
  {
    server: 'filesystem',
    name: 'read_file',
    description: 'Read a text file from the project.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
  {
    server: 'filesystem',
    name: 'list_directory',
    description: 'List the files in a folder.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
  {
    server: 'docs',
    name: 'search_docs',
    description: 'Search the documentation index.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
]

const MCP_NAME_PROBLEM = 'The server name must be 1 to 40 letters, digits, dashes or underscores.'
const MCP_TRANSPORT_PROBLEM = 'Choose stdio or http.'
const MCP_COMMAND_PROBLEM = 'A stdio server needs a command.'
const MCP_URL_PROBLEM = 'An http server needs an http or https address.'

const SAMPLE_RULES = {
  about: 'MachineRoom is a React and three.js viewer that shows coding agents working on a project as a 3D room.',
  rules: ['Work only in your own worktree and branch. Never push.', 'Run npm test after every change.'],
  report: 'Give the report in your reply, not in a file.',
}

const SAMPLE_PLAN = {
  status: 'ready',
  planId: 'comment-plan-1',
  briefs: [
    {
      id: 'C7a',
      title: 'Add the plan route',
      owner: 'opencode',
      size: 'small',
      files: ['server/plans.js'],
      tests: ['tests/plans.test.js'],
      text: 'Add the plan route in the bridge with tests.',
      dependsOn: [],
    },
  ],
  problems: ['Brief C7b names no test.'],
}

export const MOCK_POLICY = {
  tiers: {
    small: [
      { lane: 'opencode2', model: 'opencode-go/deepseek-v4.1-flash', reasoning: 'max', provider: 'opencode' },
      { lane: 'opencode3', model: 'opencode-go/deepseek-v4.1-flash', reasoning: 'max', provider: 'opencode' },
      { lane: 'agy', model: 'gemini-3.8-flash-high', reasoning: 'high', provider: 'antigravity' },
    ],
    medium: [
      { lane: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', reasoning: 'max', provider: 'opencode' },
      { lane: 'opencode4', model: 'opencode-go/deepseek-v4.1-flash', reasoning: 'max', provider: 'opencode' },
      { lane: 'agy2', model: 'gemini-3.8-flash-high', reasoning: 'high', provider: 'antigravity' },
    ],
    large: [
      { lane: 'opencode5', model: 'opencode-go/deepseek-v4.1-flash', reasoning: 'max', provider: 'opencode' },
      { lane: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', reasoning: 'max', provider: 'opencode' },
      { lane: 'owner', model: null, reasoning: null, provider: null },
    ],
  },
  limits: {
    runUsd: 0.25,
    issueUsd: 1,
    agentMonthlyUsd: 10,
    companyMonthlyUsd: 30,
    maxTurnsPerRun: 200,
    timeoutSec: 3600,
  },
  quotaSkipPercent: 90,
}

const SAMPLE_REVIEW_PATCH = [
  'diff --git a/src/control/client.js b/src/control/client.js',
  'index 1111111..2222222 100644',
  '--- a/src/control/client.js',
  '+++ b/src/control/client.js',
  '@@ -103,6 +103,8 @@',
  "     runs: () => request('GET', '/api/control/runs'),",
  ' ',
  "+    reviews: () => request('GET', '/api/control/reviews'),",
  '+',
  '     subscribe(listener) {',
].join('\n')

const SAMPLE_REVIEW_DIFF_FILES = [{ path: 'src/control/client.js', added: 2, deleted: 0 }]

const SAMPLE_MERGE_COMMIT = '5e4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d'

const MOCK_PROJECTS = {
  current: {
    path: '/mock/projects/machineroom',
    name: 'machineroom',
    git: true,
  },
  recent: [
    {
      path: '/mock/projects/paperclip',
      name: 'paperclip',
      openedAt: '2026-10-24T12:00:00.000Z',
      sessions: [
        { id: 'session-1', title: 'Fix token counts', endedAt: '2026-10-24T12:30:00.000Z' },
      ],
    },
    {
      path: '/mock/projects/airp',
      name: 'airp',
      openedAt: '2026-10-23T10:00:00.000Z',
      sessions: [],
    },
  ],
  folders: [
    { path: '/mock/projects/alpha', name: 'alpha', git: true },
    { path: '/mock/projects/beta', name: 'beta', git: false },
    { path: '/mock/projects/gamma', name: 'gamma', git: true },
  ],
}

const SAMPLE_GIT_BRANCHES = [
  {
    name: 'main',
    head: '4f3c9a1b7d2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a',
    current: true,
    worktree: false,
    upstream: 'origin/main',
    ahead: 0,
    behind: 0,
  },
  {
    name: 'feat/preview',
    head: '3a1b7d2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a4f2c',
    current: false,
    worktree: false,
    upstream: null,
    ahead: null,
    behind: null,
  },
  {
    name: 'feat/worktree-held',
    head: '2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a4f2c3a1b7d',
    current: false,
    worktree: true,
    upstream: null,
    ahead: null,
    behind: null,
  },
]

const SAMPLE_GIT_COMMITS = [
  {
    sha: '4f3c9a1b7d2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a',
    parents: ['3a1b7d2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a4f2c'],
    subject: 'feat: add git route',
    time: '2026-10-30T14:00:00+08:00',
    refs: ['main'],
  },
  {
    sha: '3a1b7d2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a4f2c',
    parents: ['1a0b9c8d7e6f5a4f2c3a1b7d2e8f0a6c5b4d3e2f'],
    subject: 'feat: preview UI',
    time: '2026-10-30T12:00:00+08:00',
    refs: ['feat/preview'],
  },
  {
    sha: '2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a4f2c3a1b7d',
    parents: ['1a0b9c8d7e6f5a4f2c3a1b7d2e8f0a6c5b4d3e2f'],
    subject: 'worktree changes',
    time: '2026-10-30T11:00:00+08:00',
    refs: ['feat/worktree-held'],
  },
  {
    sha: '1a0b9c8d7e6f5a4f2c3a1b7d2e8f0a6c5b4d3e2f',
    parents: [],
    subject: 'initial commit',
    time: '2026-10-30T10:00:00+08:00',
    refs: [],
  },
]

const MOCK_FILE_INFO = {
  'README.md': {
    text: '# MachineRoom\n\nA room that shows coding agents at work.\n',
  },
  'src/control/client.js': {
    text: "export function createClient() {\n  return { fileInfo: () => null, network: () => null }\n}\n",
  },
  'server/files.js': {
    text: 'export const FILE_MAX_BYTES = 256 * 1024\n',
  },
  'server/network.js': {
    text: 'export const NETWORK_HOST = "1.1.1.1"\n',
  },
  'assets/logo.png': {
    binary: true,
  },
}

const SAMPLE_REVIEWS = {
  hermes: {
    lane: 'hermes',
    worktree: 'C:\\GitHub\\MachineRoom-hermes',
    branch: 'feat/p5-recover-cut-tool-lines',
    head: '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d',
    base: 'main',
    baseHead: '4f3c9a1b7d2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a',
    strategy: 'merge-commit',
    ahead: 2,
    commits: ['9f1c2a3 P5: take the tool name from the broken line', '4b7d0e8 P5: map the grep line to search'],
    dirty: false,
    files: 1,
    added: 2,
    deleted: 0,
    checks: 'passed',
    lastRun: null,
  },
  opencode: {
    lane: 'opencode',
    worktree: 'C:\\GitHub\\MachineRoom-opencode',
    branch: 'feat/w3a-read-the-lane',
    head: '2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e',
    base: 'main',
    baseHead: '4f3c9a1b7d2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a',
    strategy: 'merge-commit',
    ahead: 1,
    commits: ['6c49a75 0.1.47: Start a lane on a brief from the bridge'],
    dirty: true,
    files: 1,
    added: 2,
    deleted: 0,
    checks: 'unchecked',
    lastRun: {
      lane: 'opencode',
      briefs: ['W3a'],
      model: 'opencode-go/mimo-v2.6-pro',
      reasoning: null,
      startedAt: '2026-10-18T22:10:00.000Z',
      minutes: 12,
      exitCode: 0,
      killed: false,
      costUsd: 0.42,
      log: null,
      branch: 'feat/w3a-read-the-lane',
      commits: ['6c49a75 0.1.47: Start a lane on a brief from the bridge'],
    },
  },
  agy: {
    lane: 'agy',
    worktree: 'C:\\GitHub\\MachineRoom-agy',
    branch: 'feat/t7-run-a-brief',
    head: '3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f',
    base: 'main',
    baseHead: '4f3c9a1b7d2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a',
    strategy: 'merge-commit',
    ahead: 3,
    commits: ['c3a1b2e T7: add the Run now button', '5d6e7f8 T7: confirm card before a run', '0a1b2c3 T7: list the runs under the brief'],
    dirty: false,
    files: 1,
    added: 2,
    deleted: 0,
    checks: 'failed',
    lastRun: null,
  },
}

const SAMPLE_OUTCOME_RUNS = [
  { lane: 'opencode', model: 'opencode-go/mimo-v2.6-pro', costUsd: 0.42, branch: 'feat/w3a-read-the-lane' },
  { lane: 'hermes', model: 'deepseek/deepseek-v4.1-flash-1017', costUsd: 0.18, branch: 'feat/p5-recover-cut-tool-lines' },
  { lane: 'agy', model: 'Gemini 3.8 Flash (High)', costUsd: 0.31, branch: 'feat/t7-run-a-brief' },
  { lane: 'opencode', model: 'opencode-go/mimo-v2.6-pro', costUsd: 0.22, branch: 'feat/c3e-hud-polish' },
]

const SAMPLE_OUTCOMES = [
  { branch: 'feat/w3a-read-the-lane', outcome: 'merged', grade: 'A-', fixes: 2 },
  { branch: 'feat/p5-recover-cut-tool-lines', outcome: 'merged', grade: 'B+', fixes: 1 },
  { branch: 'feat/t7-run-a-brief', outcome: 'rejected', grade: 'C', fixes: 0 },
]

function seed(at) {
  const iso = (minutesAgo) => new Date(at - minutesAgo * 60000).toISOString()
  return {
    agents: [
      { id: 'agent-claude', key: 'claude', name: 'Claude Code', harness: 'claude', adapterType: 'claude_local', role: null, status: 'idle', model: 'claude-sonnet-5-5', budgetMonthlyCents: 0, spentMonthlyCents: 0 },
      { id: 'agent-opencode', key: 'opencode', name: 'OpenCode', harness: 'opencode', adapterType: 'opencode_local', role: null, status: 'running', model: 'opencode-go/deepseek-v4.1-flash', budgetMonthlyCents: 0, spentMonthlyCents: 0 },
      { id: 'agent-opencode2', key: 'opencode2', name: 'OpenCode 2', harness: 'opencode', adapterType: 'opencode_local', role: null, status: 'idle', model: 'opencode-go/deepseek-v4.1-flash', budgetMonthlyCents: 0, spentMonthlyCents: 0 },
      { id: 'agent-opencode3', key: 'opencode3', name: 'OpenCode 3', harness: 'opencode', adapterType: 'opencode_local', role: null, status: 'idle', model: 'opencode-go/deepseek-v4.1-flash', budgetMonthlyCents: 0, spentMonthlyCents: 0 },
      { id: 'agent-opencode4', key: 'opencode4', name: 'OpenCode 4', harness: 'opencode', adapterType: 'opencode_local', role: null, status: 'idle', model: 'opencode-go/deepseek-v4.1-flash', budgetMonthlyCents: 0, spentMonthlyCents: 0 },
    ],
    lanes: [
      { key: 'claude', name: 'Claude Code', harness: 'claude', model: 'claude-sonnet-5-5', custom: false, effort: null, active: true, working: false },
      { key: 'opencode', name: 'OpenCode', harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', custom: false, effort: null, active: true, working: true },
      { key: 'opencode2', name: 'OpenCode 2', harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', custom: false, effort: null, active: true, working: false },
      { key: 'opencode3', name: 'OpenCode 3', harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', custom: false, effort: null, active: true, working: false },
      { key: 'opencode4', name: 'OpenCode 4', harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', custom: false, effort: null, active: true, working: false },
    ],
    chosenLanes: false,
    issues: [
      { id: 'issue-18', identifier: 'JC-18', title: 'Fix the typo in README.md', description: 'Change Teh to The and commit.', status: 'done', priority: 'medium', assigneeAgentId: 'agent-opencode', parentId: null, createdAt: iso(90), updatedAt: iso(88) },
      { id: 'issue-19', identifier: 'JC-19', title: 'Record a failing test scenario', description: 'Add a test that fails, then fix it.', status: 'in_progress', priority: 'high', assigneeAgentId: 'agent-opencode', parentId: null, createdAt: iso(40), updatedAt: iso(3) },
      { id: 'issue-20', identifier: 'JC-20', title: 'Summarise the source files', description: 'Write docs/summary.md.', status: 'todo', priority: 'low', assigneeAgentId: 'agent-opencode2', parentId: null, createdAt: iso(20), updatedAt: iso(20) },
      { id: 'issue-21', identifier: 'JC-21', title: 'Review the layout change', description: 'Read the diff and report problems.', status: 'in_review', priority: 'medium', assigneeAgentId: 'agent-claude', parentId: 'issue-19', createdAt: iso(15), updatedAt: iso(6) },
      { id: 'issue-22', identifier: 'JC-22', title: 'Plan the control panels', description: 'Break the work into small tasks.', status: 'blocked', priority: 'critical', assigneeAgentId: 'agent-opencode3', parentId: null, createdAt: iso(10), updatedAt: iso(9) },
    ],
    comments: {
      'issue-18': [
        { id: 'comment-1', issueId: 'issue-18', authorAgentId: 'agent-opencode', authorName: 'OpenCode', body: 'Fixed the typo in README.md.\n\n- Changed "Teh quick" to "The quick".\n- Committed as f12c3db.', createdAt: iso(88) },
      ],
      'issue-22': [
        { id: 'comment-2', issueId: 'issue-22', authorAgentId: null, authorName: 'You', body: 'Keep each task under 20 minutes.', createdAt: iso(10) },
        { id: 'comment-3', issueId: 'issue-22', authorAgentId: 'agent-opencode3', authorName: 'OpenCode 3', body: 'Blocked: the diff touches files another lane is editing.', createdAt: iso(9) },
      ],
    },
    approvals: [
      { id: 'approval-1', type: 'budget_override_required', status: 'pending', summary: 'OpenCode 2 asks for a longer time limit on its next run.', requestedByAgentId: 'agent-opencode2', createdAt: iso(9) },
      { id: 'approval-2', type: 'hire_agent', status: 'pending', summary: 'Hire "Planner" (claude_local, claude-sonnet-5-5, 14 turns, subagents off).', requestedByAgentId: 'agent-opencode', createdAt: iso(7) },
      { id: 'approval-3', type: 'request_board_approval', status: 'approved', summary: 'Run the recording scenarios on the free model.', requestedByAgentId: 'agent-claude', createdAt: iso(300) },
    ],
    liveRuns: [
      { runId: 'run-live-1', agentId: 'agent-opencode', agentName: 'OpenCode', adapterType: 'opencode_local', status: 'running', issueId: 'issue-19', startedAt: iso(3), lastOutputAt: iso(1) },
    ],
    orchestratorChat: {
      state: 'idle',
      model: '',
      project: 'MachineRoom',
      contextTokens: 96000,
      contextWindow: 200000,
      autocompact: true,
      autocompactMode: 'percent',
      autocompactValue: 80,
      compactRules: '',
      autocompactPercent: 80,
      effort: null,
      sessions: [
        {
          id: 'session-sample-1',
          title: 'Investigate test failures in lane runner',
          startedAt: iso(600),
          endedAt: iso(540),
          pinned: true,
          starred: false,
          sessionId: 'ses_sample_1',
          opencodeSessionId: null,
          summary: 'Investigated test failures and found timing issues.',
          messages: [
            { id: 'session-1-msg-1', from: 'owner', text: 'Check the test failures', at: iso(600) },
            { id: 'session-1-msg-2', from: 'orchestrator', text: 'I checked the logs and identified 2 timing issues.', at: iso(590) },
          ],
        },
        {
          id: 'session-sample-2',
          title: 'Review routing policy changes',
          startedAt: iso(1200),
          endedAt: iso(1100),
          pinned: false,
          starred: true,
          sessionId: 'ses_sample_2',
          opencodeSessionId: null,
          summary: 'Reviewed proposed policy diff.',
          messages: [
            { id: 'session-2-msg-1', from: 'owner', text: 'Review the policy patch', at: iso(1200) },
            { id: 'session-2-msg-2', from: 'orchestrator', text: 'The patch reorders tier choices as suggested.', at: iso(1180) },
          ],
        },
      ],
      messages: [
        { id: 'orchestrator-message-1', from: 'owner', text: 'What is running?', at: iso(40) },
        { id: 'orchestrator-message-2', from: 'orchestrator', text: 'OpenCode has one run on JC-19. I will report when it ends.', at: iso(38) },
        { id: 'orchestrator-message-3', from: 'room', text: 'Run opencode-JC-19-20261024-120000 on lane opencode ended: succeeded.', at: iso(30) },
      ],
    },
    costs: {
      summary: { spendCents: 490, budgetCents: 0, utilizationPercent: 0 },
      byAgent: [
        { agentId: 'agent-claude', agentName: 'Claude Code', costCents: 218, inputTokens: 310000, outputTokens: 26000 },
        { agentId: 'agent-opencode', agentName: 'OpenCode', costCents: 143, inputTokens: 214000, outputTokens: 31000 },
        { agentId: 'agent-opencode2', agentName: 'OpenCode 2', costCents: 87, inputTokens: 96000, outputTokens: 14000 },
        { agentId: 'agent-opencode3', agentName: 'OpenCode 3', costCents: 42, inputTokens: 51000, outputTokens: 7200 },
      ],
      quota: [],
    },
    models: [
      { id: 'opencode/deepseek-v4.1-flash-free', label: 'DeepSeek v4.1 Flash (free)', harness: 'opencode', tier: 'small', free: true },
      { id: 'opencode-go/qwen3.8-flash', label: 'Qwen 3.8 Flash', harness: 'opencode', tier: 'small', free: false },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', harness: 'claude', tier: 'small', free: false, contextWindow: 1000000 },
      { id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', harness: 'claude', tier: 'medium', free: false, contextWindow: 1000000 },
      { id: 'claude-opus-5-6', label: 'Claude Opus 5.6', harness: 'claude', tier: 'large', free: false, contextWindow: 1000000 },
      { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', harness: 'claude', tier: 'medium', free: false, contextWindow: 1000000 },
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', harness: 'claude', tier: 'large', free: false, contextWindow: 1000000 },
      { id: 'xiaomi/mimo-v2.6-pro', label: 'MiMo v2.6 Pro', harness: 'hermes', tier: 'medium', free: false },
      { id: 'deepseek/deepseek-v4.1-flash-1017', label: 'DeepSeek v4.1 Flash', harness: 'hermes', tier: 'medium', free: false },
      { id: 'opencode-go/deepseek-v4.1-flash', label: 'DeepSeek v4.1 Flash', harness: 'opencode', tier: 'medium', free: false },
    ],
  }
}

export function createMockClient({ latencyMs = 120, runMs = latencyMs * 50, now = Date.now, pairing = false } = {}) {
  const state = seed(now())
  state.agents = state.agents.map((agent) => ({ ...AGENT_DEFAULTS, ...agent }))
  let briefsText = SAMPLE_BRIEFS
  const failures = new Map()
  let issueCounter = 22
  let orchestratorMessageCounter = 3
  let orchestratorConversationCounter = 0
  const conversationIds = new WeakMap()

  function conversationIdFor(chat) {
    if (!conversationIds.has(chat)) {
      orchestratorConversationCounter += 1
      conversationIds.set(chat, `conv-mock-${orchestratorConversationCounter}`)
    }
    return conversationIds.get(chat)
  }

  function rotateConversationId(chat) {
    orchestratorConversationCounter += 1
    const next = `conv-mock-${orchestratorConversationCounter}`
    conversationIds.set(chat, next)
    return next
  }
  const listeners = new Set()
  const runsState = { project: 'MachineRoom', running: [], recent: [] }
  const runningMeta = new Map()
  const laneMessages = new Map()
  let laneMessageCounter = 0
  let projectSettingsState = { checkCommand: '', planByDefault: false, hasTestScript: true }
  const reviewState = clone(SAMPLE_REVIEWS)
  let endpointState = clone(SAMPLE_ENDPOINTS)
  let harnessState = [
    {
      key: 'claude',
      name: 'Claude Code',
      available: true,
      ready: true,
      enabled: true,
      program: 'C:\\Tools\\claude\\claude.exe',
      version: '2.1.0',
      reason: '',
      models: [
        { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
        { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
      ],
      efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    },
    {
      key: 'opencode',
      name: 'OpenCode',
      available: true,
      ready: true,
      enabled: true,
      program: 'C:\\Tools\\opencode\\opencode.exe',
      version: '0.4.2',
      reason: '',
      models: [
        { id: 'opencode/deepseek-v4.1-flash-free', label: 'DeepSeek v4.1 Flash (free)' },
        { id: 'opencode-go/qwen3.8-flash', label: 'Qwen 3.8 Flash' },
      ],
      efforts: ['low', 'medium', 'high', 'max'],
    },
    {
      key: 'agy',
      name: 'AGY',
      available: false,
      ready: true,
      enabled: true,
      program: 'C:\\Tools\\agy\\agy.exe',
      version: '0.1.0',
      reason: '',
      models: [],
      efforts: [],
    },
    {
      key: 'codex',
      name: 'Codex',
      available: false,
      ready: false,
      enabled: true,
      program: '',
      version: '',
      reason: 'Program not found on PATH.',
      models: [],
      efforts: [],
    },
    {
      key: 'copilot',
      name: 'GitHub Copilot',
      available: false,
      ready: false,
      enabled: false,
      program: '',
      version: '',
      reason: '',
      models: [],
      efforts: [],
    },
    {
      key: 'hermes',
      name: 'Hermes',
      available: false,
      ready: false,
      enabled: true,
      program: '',
      version: '',
      reason: 'Program not found on PATH.',
      models: [],
      efforts: [],
    },
    {
      key: 'acp',
      name: 'ACP',
      available: false,
      ready: false,
      enabled: true,
      program: '',
      version: '',
      reason: 'Program not found on PATH.',
      models: [],
      efforts: [],
    },
    {
      key: 'machineroom',
      name: 'MachineRoom',
      available: false,
      ready: false,
      enabled: true,
      program: '',
      version: '',
      reason: 'No key is saved.',
      models: [],
      efforts: [],
    },
  ]
  let laneReplies = 'next-turn'
  let laneCountWarning = 0
  function harnessRows() {
    return harnessState.map((row) => ({ ...row, laneReplies, laneCountWarning }))
  }
  let modelPinState = []
  let mcpServerState = clone(SAMPLE_MCP_SERVERS)
  let gitState = {
    git: true,
    branch: 'main',
    detached: false,
    head: '4f3c9a1b7d2e8f0a6c5b4d3e2f1a0b9c8d7e6f5a',
    dirty: false,
    changes: [],
    changeCount: 0,
    branches: SAMPLE_GIT_BRANCHES.map((b) => ({ ...b })),
    commits: SAMPLE_GIT_COMMITS.map((c) => ({ ...c, parents: [...c.parents], refs: [...c.refs] })),
    truncated: false,
  }
  let ladder = readLadder(SAMPLE_LADDER, { lanes: MOCK_LANE_KEYS }).ladder
  const networkOnline = true
  let searchChoice = { provider: '', url: '', keyName: '' }
  let mockStorage = {
    logs: [
      { name: 'agy-20260925-100000-001.log', kind: 'logs', bytes: 2048, ageDays: 45 },
      { name: 'agy-20260925-100000-001.meta.json', kind: 'logs', bytes: 1536, ageDays: 45 },
      { name: 'agy-20260925-100000-001.usage.json', kind: 'logs', bytes: 1024, ageDays: 45 },
      { name: 'opencode-20261111-100000-001.log', kind: 'logs', bytes: 2048, ageDays: 2 },
    ],
    recordings: [
      { name: 'demo-run.jsonl', kind: 'recordings', bytes: 8192, kept: true, ageDays: 2 },
      { name: 'demo-agents.json', kind: 'recordings', bytes: 4096, kept: true, ageDays: 2 },
      { name: 'demo-tree.json', kind: 'recordings', bytes: 6144, kept: true, ageDays: 2 },
    ],
    conversations: [
      { name: 'orchestrator-mock.json', bytes: 3072 },
      { name: 'orchestrator-mock-sub1.json', bytes: 1024 },
    ],
    worktrees: {
      count: 2,
      bytes: 16384,
      clean: [
        {
          lane: 'opencode-2',
          branch: 'feat/merged-sample',
          path: 'MachineRoom/.worktrees/opencode-2',
          bytes: 8192,
        },
      ],
      command: 'npm run worktrees -- --project MachineRoom --clean',
    },
  }

  function selectMockArchive(days) {
    const cleanDays = days === undefined ? 30 : days
    if (typeof cleanDays !== 'number' || !Number.isInteger(cleanDays) || cleanDays < 1 || cleanDays > 365) {
      throw new Error('Choose 1 to 365 days.')
    }
    const currentMs = now()
    const cutoffMs = currentMs - cleanDays * 24 * 60 * 60 * 1000
    const matches = [
      ...mockStorage.logs.filter((item) => item.ageDays >= cleanDays),
      ...mockStorage.recordings.filter((item) => !item.kept && item.ageDays >= cleanDays),
    ]
    const toPreviewItem = (item) => {
      const mtimeMs = currentMs - item.ageDays * 24 * 60 * 60 * 1000
      const archiveDir = `archive/${new Date(mtimeMs).toISOString().slice(0, 7)}`
      return {
        name: item.name,
        kind: item.kind,
        bytes: item.bytes,
        mtimeMs,
        archiveDir,
        source: `MachineRoom/runs/${item.name}`,
        destination: `MachineRoom/runs/${archiveDir}/${item.name}`,
      }
    }
    const toMovedItem = (item) => {
      const mtimeMs = currentMs - item.ageDays * 24 * 60 * 60 * 1000
      const archiveDir = `archive/${new Date(mtimeMs).toISOString().slice(0, 7)}`
      return {
        name: item.name,
        kind: item.kind,
        bytes: item.bytes,
        archiveDir,
        destination: `MachineRoom/runs/${archiveDir}/${item.name}`,
      }
    }
    return { cleanDays, cutoffMs, matches, toPreviewItem, toMovedItem }
  }

  function cleanMockArchiveFiles(value) {
    const problem = 'Choose the files to archive from a preview first.'
    if (!Array.isArray(value) || value.length === 0) throw new Error(problem)
    const unique = []
    const seen = new Set()
    for (const entry of value) {
      if (typeof entry !== 'string') throw new Error(problem)
      const name = entry.trim()
      if (!name || name !== entry || name.includes('/') || name.includes('\\') || name.includes('\0') || name === '.' || name === '..') {
        throw new Error(problem)
      }
      if (seen.has(name)) continue
      seen.add(name)
      unique.push(name)
    }
    return unique
  }
  const subChats = new Map()
  const familyLabels = new Map()
  let familyTop = ''
  let ringSeats = []
  const keySlots = new Map()
  const proposals = []

  function mockRingRows() {
    const subs = ladder.subs ?? []
    const parentOf = new Map(subs.map((sub) => [sub.id, sub.parent]))
    const levelOfSub = (id) => {
      let level = 1
      let current = parentOf.get(id)
      for (let hops = 0; current && current !== 'orchestrator' && parentOf.has(current) && hops < 32; hops += 1) {
        level += 1
        current = parentOf.get(current)
      }
      return level
    }
    const subOfLane = new Map()
    for (const sub of subs) {
      for (const key of sub.lanes ?? []) subOfLane.set(key, sub.id)
    }
    const places = subs.map((sub) => levelOfSub(sub.id))
    for (const lane of state.lanes) {
      if (lane.hidden || !lane.active) continue
      const host = subOfLane.get(lane.key)
      places.push(host ? levelOfSub(host) : 0)
    }
    const rows = []
    for (let ring = 0; ring <= 1; ring += 1) {
      const raw = ringSeats[ring]
      rows.push({
        ring,
        taken: places.filter((level) => level === ring).length,
        limit: Number.isInteger(raw) && raw >= 0 ? raw : null,
      })
    }
    return rows
  }

  function ensureSubChat(sub) {
    if (subChats.has(sub.id)) return subChats.get(sub.id)
    const chat = {
      state: 'idle',
      model: sub.model,
      project: 'MachineRoom',
      contextTokens: null,
      contextWindow: 200000,
      autocompact: true,
      autocompactMode: 'percent',
      autocompactValue: 80,
      compactRules: '',
      autocompactPercent: 80,
      effort: null,
      approvals: [],
      sessions: [],
      messages: [],
    }
    subChats.set(sub.id, chat)
    return chat
  }

  for (const sub of ladder.subs) ensureSubChat(sub)

  function chatStore(id) {
    if (id === undefined || id === null || id === '' || id === 'orchestrator') return state.orchestratorChat
    const sub = ladder.subs.find((entry) => entry.id === id)
    if (!sub) throw new Error('That orchestrator does not exist.')
    const chat = ensureSubChat(sub)
    chat.model = sub.model
    chat.id = sub.id
    chat.name = sub.name
    return chat
  }

  function chatHarness(id) {
    if (id === undefined || id === null || id === '' || id === 'orchestrator') {
      return state.orchestratorChat.harness ?? 'claude'
    }
    return ladder.subs.find((entry) => entry.id === id)?.harness ?? 'claude'
  }

  function orchestratorAnswer(id) {
    const chat = chatStore(id)
    const harness = chatHarness(id)
    return {
      ...chat,
      id: id === undefined || id === null || id === '' ? 'orchestrator' : id,
      mode: chat.mode ?? legacyMode(harness),
      modes: modesFor(harness),
      approvals: Array.isArray(chat.approvals) ? chat.approvals.map((entry) => ({ ...entry })) : [],
    }
  }

  function orchestratorList() {
    const claimed = new Set()
    for (const sub of ladder.subs) {
      for (const lane of sub.lanes) claimed.add(lane)
    }
    const baseLanes = Object.fromEntries(state.lanes.map((lane) => [lane.key, { cli: { harness: lane.harness, bin: process.execPath } }]))
    const mockHarnesses = ['claude', 'opencode', 'hermes']
      .filter((key) => laneHasHarness(baseLanes, key) || ['claude', 'opencode'].includes(key))
      .map((key) => ({
        key,
        name: key === 'claude' ? 'Claude Code' : key === 'opencode' ? 'OpenCode' : 'Hermes',
        harness: key,
        models: state.models.filter((m) => m.harness === key).map(({ id, label, contextWindow }) => ({ id, label, ...(contextWindow ? { contextWindow } : {}) })),
      }))
    return [
      {
        id: 'orchestrator',
        name: 'Orchestrator',
        harness: state.orchestratorChat.harness ?? 'claude',
        model: state.orchestratorChat.model,
        state: state.orchestratorChat.state,
        contextTokens: state.orchestratorChat.contextTokens,
        contextWindow: state.orchestratorChat.contextWindow,
        autocompact: state.orchestratorChat.autocompact,
        autocompactMode: state.orchestratorChat.autocompactMode ?? 'percent',
        autocompactValue: state.orchestratorChat.autocompactValue ?? 80,
        compactRules: state.orchestratorChat.compactRules ?? '',
        autocompactPercent: state.orchestratorChat.autocompactPercent ?? 80,
        effort: state.orchestratorChat.effort ?? null,
        mode: state.orchestratorChat.mode ?? legacyMode(state.orchestratorChat.harness ?? 'claude'),
        modes: modesFor(state.orchestratorChat.harness ?? 'claude'),
        approvals: Array.isArray(state.orchestratorChat.approvals) ? state.orchestratorChat.approvals.map((entry) => ({ ...entry })) : [],
        lanes: MOCK_LANE_KEYS.filter((lane) => !claimed.has(lane)),
        scope: [],
        restricted: false,
        setBy: 'owner',
        harnesses: mockHarnesses,
      },
      ...ladder.subs.map((sub) => ({
        id: sub.id,
        name: sub.name,
        harness: sub.harness,
        model: sub.model,
        state: ensureSubChat(sub).state,
        contextTokens: ensureSubChat(sub).contextTokens,
        contextWindow: ensureSubChat(sub).contextWindow,
        autocompact: ensureSubChat(sub).autocompact,
        autocompactMode: ensureSubChat(sub).autocompactMode ?? 'percent',
        autocompactValue: ensureSubChat(sub).autocompactValue ?? 80,
        compactRules: ensureSubChat(sub).compactRules ?? '',
        autocompactPercent: ensureSubChat(sub).autocompactPercent ?? 80,
        effort: ensureSubChat(sub).effort ?? null,
        mode: ensureSubChat(sub).mode ?? legacyMode(sub.harness),
        modes: modesFor(sub.harness),
        approvals: Array.isArray(ensureSubChat(sub).approvals) ? ensureSubChat(sub).approvals.map((entry) => ({ ...entry })) : [],
        lanes: [...sub.lanes],
        scope: [...sub.scope],
        restricted: sub.restricted !== false,
        setBy: sub.setBy,
        harnesses: mockHarnesses,
      })),
    ]
  }

  function sendMessage(id, text, confirmed) {
    if (confirmed !== true) throw new Error('Confirm the message first.')
    const value = typeof text === 'string' ? text.trim() : ''
    if (value.length < 1 || value.length > 8000) throw new Error('Write a message from 1 to 8000 characters.')
    const chat = chatStore(id)
    chat.state = 'idle'
    orchestratorMessageCounter += 1
    const at = new Date(now()).toISOString()
    const message = { id: `orchestrator-message-${orchestratorMessageCounter}`, from: 'owner', text: value, at }
    chat.messages.push(message)
    orchestratorMessageCounter += 1
    const sub = chat.id && chat.id !== 'orchestrator'
    chat.messages.push({
      id: `orchestrator-message-${orchestratorMessageCounter}`,
      from: 'orchestrator',
      text: sub
        ? 'I have the message. I will plan for my lanes and report to the main orchestrator.'
        : 'I have the message. I will start with the lanes that are free and report back.',
      at,
    })
    while (chat.messages.length > 200) chat.messages.shift()
    emit({ topic: 'orchestrator' })
    return { id: message.id }
  }

  function replaceLadder(next) {
    const knownLanes = [...new Set([...MOCK_LANE_KEYS, ...state.lanes.map((lane) => lane.key)])]
    const result = readLadder(next, { lanes: knownLanes })
    if (result.problems.length > 0) {
      const error = new Error(result.problems.join(' '))
      error.problems = [...result.problems]
      throw error
    }
    const ids = new Set(result.ladder.subs.map((sub) => sub.id))
    for (const id of [...subChats.keys()]) {
      if (!ids.has(id)) subChats.delete(id)
    }
    for (const sub of result.ladder.subs) ensureSubChat(sub)
    ladder = result.ladder
    emit({ topic: 'orchestrator' })
    emit({ topic: 'family' })
    return { ladder: clone(ladder) }
  }

  function emit(event) {
    for (const listener of [...listeners]) listener({ ...event })
  }

  async function call(name, work) {
    await new Promise((resolve) => setTimeout(resolve, latencyMs))
    if (failures.has(name)) {
      const message = failures.get(name)
      failures.delete(name)
      throw new Error(message)
    }
    return clone(work())
  }

  function cleanMcpServer(draft) {
    const name = typeof draft?.name === 'string' ? draft.name.trim() : ''
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) throw new Error(MCP_NAME_PROBLEM)
    const existing = mcpServerState.find((entry) => entry.name === name)
    const merged = { ...(existing ?? {}), ...(draft ?? {}), name }
    const transport = merged.transport ?? 'stdio'
    if (transport !== 'stdio' && transport !== 'http') throw new Error(MCP_TRANSPORT_PROBLEM)
    const command = typeof merged.command === 'string' ? merged.command.trim() : ''
    const url = typeof merged.url === 'string' ? merged.url.trim() : ''
    const args = Array.isArray(merged.args) ? merged.args.map((item) => String(item)) : []
    const env =
      merged.env && typeof merged.env === 'object' && !Array.isArray(merged.env) ? { ...merged.env } : {}
    if (transport === 'stdio') {
      if (!command) throw new Error(MCP_COMMAND_PROBLEM)
      return { name, transport, command, args, env, url: '', enabled: merged.enabled !== false }
    }
    let parsed
    try {
      parsed = new URL(url)
    } catch {
      throw new Error(MCP_URL_PROBLEM)
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error(MCP_URL_PROBLEM)
    return { name, transport, command: '', args: [], env: {}, url, enabled: merged.enabled !== false }
  }

  const agentById = (id) => state.agents.find((agent) => agent.id === id)
  let liveRunCounter = 1

  function startLiveRun(lane) {
    const agent = state.agents.find((item) => item.key === lane || String(item.key ?? '').startsWith(`${lane}-`))
    if (!agent) return null
    const issue = state.issues.find((item) => item.assigneeAgentId === agent.id && item.status !== 'done' && item.status !== 'cancelled')
    const busy = state.liveRuns.some((run) => run.agentId === agent.id && run.status === 'running')
    const stamp = new Date(now()).toISOString()
    liveRunCounter += 1
    const run = {
      runId: `run-live-${liveRunCounter}`,
      agentId: agent.id,
      agentName: agent.name,
      adapterType: agent.adapterType,
      status: busy ? 'queued' : 'running',
      issueId: issue ? issue.id : null,
      startedAt: busy ? null : stamp,
      lastOutputAt: null,
    }
    state.liveRuns.unshift(run)
    emit({ topic: 'liveRuns' })
    return run
  }

  function endLiveRun(run) {
    const index = state.liveRuns.indexOf(run)
    if (index === -1) return
    state.liveRuns.splice(index, 1)
    emit({ topic: 'liveRuns' })
  }

  function stopRunningEntry(entry) {
    const index = runsState.running.indexOf(entry)
    if (index !== -1) runsState.running.splice(index, 1)
    const meta = runningMeta.get(entry)
    if (meta) {
      runningMeta.delete(entry)
      if (meta.timer) clearTimeout(meta.timer)
      if (meta.liveRun) endLiveRun(meta.liveRun)
    }
    const lane = entry.lane
    const info = SAMPLE_LANES[lane]
    const record = {
      lane,
      briefs: [...entry.briefs],
      model: entry.model || (typeof info?.cli?.model === 'string' && info.cli.model ? info.cli.model : null),
      reasoning: info?.reasoning ? String(info.reasoning) : null,
      startedAt: entry.startedAt,
      minutes: 0,
      exitCode: 1,
      killed: true,
      note: 'stopped by the owner',
      costUsd: null,
      log: null,
      branch: '',
      commits: [],
    }
    if (meta?.projectRun) {
      record.project = 'MachineRoom'
      if (meta.worktree) record.worktree = true
      if (meta.queue) {
        record.queue = true
        record.tasks = meta.tasksLength
      } else if (meta.task) {
        record.task = meta.task.slice(0, 200)
      }
    }
    runsState.recent.unshift(record)
    if (runsState.recent.length > RUN_RECENT_LIMIT) runsState.recent.pop()
    emit({ topic: 'runs' })
    const sub = ladder.subs.find((s) => s.lanes.includes(lane))
    const headId = sub ? sub.id : 'orchestrator'
    const chat = chatStore(headId)
    const stoppedAt = new Date(now()).toISOString()
    const taskLabel = entry.briefs.length > 0
      ? entry.briefs.join(' ')
      : entry.task || (entry.queue ? `${entry.tasks} task${entry.tasks === 1 ? '' : 's'} in order` : 'current work')
    orchestratorMessageCounter += 1
    chat.messages.push({
      id: `orchestrator-message-${orchestratorMessageCounter}`,
      from: 'room',
      text: `The owner stopped ${lane}'s run on ${taskLabel} at ${stoppedAt}.`,
      at: stoppedAt,
    })
    while (chat.messages.length > 200) chat.messages.shift()
    emit({ topic: 'orchestrator', id: headId })
  }

  const ownerSession = createOwnerSession({ now })
  ownerSession.select('http://mock')
  const ownerFetch = async (url, options = {}) => {
    if (url.endsWith('/status')) return new Response(JSON.stringify({ pairing }))
    const value = JSON.parse(options.body).value
    if (!pairing) return new Response(JSON.stringify({ error: 'Pairing is off for this room.' }), { status: 409 })
    if (typeof value !== 'string' || value.length < 16 || value.length > 256) return new Response(JSON.stringify({ error: 'Pairing failed.' }), { status: 401 })
    return new Response(JSON.stringify({ credential: 'mock-owner', expiresAt: new Date(now() + 43200000).toISOString() }))
  }
  const client = {
    ownerSession,
    ownerStatus: () => ownerSession.status('http://mock', ownerFetch),
    pairOwner: (value) => ownerSession.pair('http://mock', value, ownerFetch),
    agents: () =>
      call('agents', () => {
        if (!state.chosenLanes) return state.agents
        const activeKeys = new Set(state.lanes.filter((lane) => lane.active).map((lane) => lane.key))
        return state.agents.filter(
          (agent) => agent.key === 'orchestrator' || String(agent.key ?? '').startsWith('sub-') || activeKeys.has(agent.key)
        )
      }),

    issues: ({ status } = {}) => call('issues', () => (status ? state.issues.filter((issue) => issue.status === status) : state.issues)),

    comments: (issueId) => call('comments', () => (Object.hasOwn(state.comments, issueId) ? state.comments[issueId] : [])),

    postComment: () =>
      call('postComment', () => {
        throw new Error(LANE_TASK_REFUSAL)
      }),

    approvals: () => call('approvals', () => state.approvals),

    decideApproval: () =>
      call('decideApproval', () => {
        throw new Error('That approval no longer exists.')
      }),

    costs: () => call('costs', () => state.costs),

    setAgentBudget: () =>
      call('setAgentBudget', () => {
        throw new Error(AGENT_REFUSAL)
      }),

    models: () => call('models', () => state.models),

    searchProvider: () => call('searchProvider', () => searchChoice),

    setSearchProvider: ({ provider, url, keyName, confirmed = true } = {}) =>
      call('setSearchProvider', () => {
        if (confirmed !== true) throw new Error('Confirm web search first.')
        const name = typeof provider === 'string' ? provider.trim().toLowerCase() : ''
        if (name !== '' && !['searxng', 'tavily', 'brave', 'duckduckgo'].includes(name)) {
          throw new Error('Pick SearXNG, Tavily, Brave, DuckDuckGo or Off.')
        }
        if (name === '') {
          searchChoice = { provider: '', url: '', keyName: '' }
          return searchChoice
        }
        const address = typeof url === 'string' ? url.trim() : ''
        if (name === 'searxng' && address === '') {
          throw new Error('The SearXNG address must be an http or https address.')
        }
        if (address !== '') {
          let parsed
          try {
            parsed = new URL(address)
          } catch {
            throw new Error('The SearXNG address must be an http or https address.')
          }
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new Error('The SearXNG address must be an http or https address.')
          }
        }
        const slot = typeof keyName === 'string' ? keyName.trim() : ''
        if (slot !== '' && !/^[A-Za-z0-9 _-]{1,40}$/.test(slot)) {
          throw new Error('A key slot name holds 1 to 40 letters, digits, spaces, - or _.')
        }
        const named = name === 'tavily' || name === 'brave'
        searchChoice = { provider: name, url: address, keyName: named ? slot : '' }
        return searchChoice
      }),

    suggestRoute: (profile, { failures } = {}) =>
      call('suggestRoute', () => {
        if (!profile || typeof profile !== 'object' || Array.isArray(profile)) throw new Error('Describe the task first.')
        if (failures !== undefined && (!Number.isInteger(failures) || failures < 0 || failures > 5)) {
          throw new Error('Failures must be a whole number from 0 to 5.')
        }
        return chooseRoute({
          policy: MOCK_POLICY,
          profile,
          failures,
          quotas: state.costs.quota,
          spent: { companyMonthlyUsd: state.costs.summary.spendCents / 100 },
        })
      }),

    routeLane: ({ brief, task, failures } = {}) =>
      call('routeLane', () => {
        if (failures !== undefined && (!Number.isInteger(failures) || failures < 0 || failures > 5)) {
          throw new Error('Failures must be a whole number from 0 to 5.')
        }
        const wanted = typeof brief === 'string' ? brief.trim() : ''
        const text = typeof task === 'string' ? task.trim() : ''
        if (wanted !== '' && text !== '') throw new Error('Send a brief or a task, not both.')
        if (wanted === '' && text === '') throw new Error('Name a brief or a task.')
        let source = { text }
        if (wanted !== '') {
          const found = parseBriefs(briefsText).find((entry) => entry.id === wanted)
          if (!found) throw new Error('Choose a brief from the list.')
          source = found
        }
        const busy = new Set((runsState.running ?? []).map((entry) => entry.lane))
        return routeLane({
          policy: MOCK_POLICY,
          profile: profileFromBrief(source),
          failures,
          quotas: state.costs.quota,
          spent: { companyMonthlyUsd: state.costs.summary.spendCents / 100 },
          lanes: Object.keys(SAMPLE_LANES).map((key) => ({ key, eligible: true, active: true, busy: busy.has(key) })),
        })
      }),

    briefs: () => call('briefs', () => parseBriefs(briefsText)),

    briefPrompt: (ids, lane) =>
      call('briefPrompt', () => {
        const all = parseBriefs(briefsText)
        const picked = (ids ?? []).map((id) => all.find((brief) => brief.id === id))
        if (picked.length === 0 || picked.some((brief) => !brief)) throw new Error('Choose a brief from the list.')
        if (!Object.hasOwn(SAMPLE_LANES, lane)) throw new Error('Choose hermes, opencode or agy.')
        return {
          prompt: buildPrompt({ briefs: picked, laneKey: lane, lanes: SAMPLE_LANES, rules: SAMPLE_RULES, version: '0.1.35' }),
          lane,
          model: modelFor(SAMPLE_LANES[lane], picked[0].id),
          branch: branchFor(picked[0]),
        }
      }),

    runs: () =>
      call('runs', () => {
        const last = []
        const seen = new Set()
        for (const record of runsState.recent) {
          const lane = typeof record?.lane === 'string' ? record.lane.trim() : ''
          if (!lane || seen.has(lane)) continue
          seen.add(lane)
          last.push(record)
        }
        return { ...runsState, last }
      }),

    runConversation: ({ lane, startedAt } = {}) =>
      call('runConversation', () => {
        const wantedLane = typeof lane === 'string' ? lane.trim() : ''
        const wantedStart = typeof startedAt === 'string' ? startedAt.trim() : ''
        const live = runsState.running.find((item) => item.lane === wantedLane && item.startedAt === wantedStart)
        const run = live ?? runsState.recent.find((item) => item.lane === wantedLane && item.startedAt === wantedStart)
        if (!run) throw new Error('No run of that lane started at that time.')
        const harness = SAMPLE_LANES[wantedLane]?.cli?.harness ?? ''
        const prompt =
          typeof run.task === 'string' && run.task.trim() !== ''
            ? run.task
            : Array.isArray(run.briefs) && run.briefs.length > 0
              ? `Task ${run.briefs.join(', ')}.`
              : ''
        const entries = []
        if (prompt !== '') entries.push({ role: 'prompt', text: prompt, tool: null, at: run.startedAt })
        entries.push({ role: 'agent', text: 'Read the task and started on it.', tool: null, at: run.startedAt })
        entries.push({ role: 'tool', text: '$ npm test', tool: 'shell', at: run.startedAt })
        entries.push({
          role: 'result',
          text: run.exitCode === 0 ? 'The run ended.' : 'The run failed.',
          tool: null,
          at: run.startedAt,
        })
        return {
          lane: wantedLane,
          startedAt: run.startedAt,
          harness,
          running: Boolean(live),
          entries,
        }
      }),

    runStats: ({ since } = {}) =>
      call('runStats', () => {
        if (since && dayStart(since) === null) throw new Error(SINCE_PROBLEM)
        return laneStats(runsState.recent, since ? { since } : {})
      }),

    outcomes: () => call('outcomes', () => outcomeTable(SAMPLE_OUTCOME_RUNS, SAMPLE_OUTCOMES)),

    liveRuns: () => call('liveRuns', () => state.liveRuns),

    orchestrators: () => call('orchestrators', () => orchestratorList()),

    orchestrator: (id) => call('orchestrator', () => orchestratorAnswer(id)),

    sendOrchestrator: (text, { id } = {}) => call('sendOrchestrator', () => sendMessage(id, text, true)),

    sendToOrchestrator: (text, { confirmed } = {}) => call('sendToOrchestrator', () => sendMessage(undefined, text, confirmed)),

    sendLaneMessage: ({ lane = '', text = '', interrupt, startedAt } = {}) =>
      call('sendLaneMessage', () => {
        const target = typeof lane === 'string' ? lane.trim() : ''
        const value = typeof text === 'string' ? text.trim() : ''
        if (!target || value.length < 1 || value.length > 8000) {
          throw new Error('Write a message from 1 to 8000 characters.')
        }
        const entry = runsState.running.find((item) => item.lane === target)
        if (startedAt !== undefined && entry?.startedAt !== startedAt) throw new Error('That run is no longer running.')
        if (!entry) throw new Error(`The lane ${target} has no run that can read a message now.`)
        const meta = runningMeta.get(entry)
        if (meta && !Array.isArray(meta.inbox)) meta.inbox = []
        const harness = SAMPLE_LANES[target]?.cli?.harness ?? ''
        const shouldInterrupt = typeof interrupt === 'boolean' ? interrupt : laneReplies === 'interrupt'
        laneMessageCounter += 1
        const id =
          typeof globalThis.crypto?.randomUUID === 'function'
            ? globalThis.crypto.randomUUID()
            : `lane-message-${laneMessageCounter}`
        const message = {
          id,
          from: 'owner',
          text: value,
          at: new Date(now()).toISOString(),
          status: shouldInterrupt && harness !== 'machineroom' ? 'interrupted' : 'queued',
        }
        laneMessages.set(id, message)
        if (meta?.inbox) {
          meta.inbox.push(message)
          while (meta.inbox.length > 20) laneMessages.delete(meta.inbox.shift().id)
        }
        return { id }
      }),

    laneMessageStatus: (id) =>
      call('laneMessageStatus', () => {
        const wanted = typeof id === 'string' ? id : ''
        const message = laneMessages.get(wanted)
        if (!message) throw new Error('not found')
        return {
          id: message.id,
          status: message.status,
          at: message.at,
          ...(message.fetchedAt ? { fetchedAt: message.fetchedAt } : {}),
        }
      }),

    stopOrchestrator: ({ confirmed, id } = {}) =>
      call('stopOrchestrator', () => {
        if (confirmed !== true) throw new Error('Confirm the stop first.')
        const chat = chatStore(id)
        chat.state = 'paused'
        emit({ topic: 'orchestrator' })
        return { ok: true }
      }),

    stopTree: ({ id, confirmed = true } = {}) =>
      call('stopTree', () => {
        if (confirmed !== true) throw new Error('Confirm the stop first.')
        if (id !== undefined && id !== null && typeof id !== 'string') {
          throw new Error('That orchestrator does not exist.')
        }
        const targetId = typeof id === 'string' && id.trim() ? id.trim() : 'orchestrator'
        const isWholeTree = targetId === 'orchestrator'
        const targetOrchestrators = isWholeTree
          ? ['orchestrator', ...ladder.subs.map((entry) => entry.id)]
          : [targetId]
        const stoppedOrchestrators = []
        for (const orchId of targetOrchestrators) {
          const chat = chatStore(orchId)
          chat.state = 'paused'
          stoppedOrchestrators.push(orchId)
        }
        const targetLanes = isWholeTree
          ? null
          : new Set(ladder.subs.find((entry) => entry.id === targetId)?.lanes ?? [])
        const entries = runsState.running.filter(
          (entry) => isWholeTree || targetLanes.has(entry.lane)
        )
        const stoppedLanes = []
        for (const entry of entries) {
          stopRunningEntry(entry)
          stoppedLanes.push(entry.lane)
        }
        emit({ topic: 'orchestrator' })
        return { stoppedOrchestrators, stoppedLanes, stillRunning: [] }
      }),

    compactOrchestrator: (options = {}) =>
      call('compactOrchestrator', () => {
        const { id, keep, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm the compact first.')
        if (keep !== undefined && keep !== null) {
          if (typeof keep !== 'string' || keep.trim().length > 2000) {
            throw new Error('Write at most 2000 characters to keep.')
          }
        }
        const chat = chatStore(id)
        if (chat.state === 'working') throw new Error('A turn is already running.')
        chat.contextTokens = 12000
        orchestratorMessageCounter += 1
        chat.messages.push({
          id: `orchestrator-message-${orchestratorMessageCounter}`,
          from: 'room',
          text: 'The session was compacted. The next turn starts a new session with the summary.',
          at: new Date(now()).toISOString(),
        })
        emit({ topic: 'orchestrator' })
        return { ok: true }
      }),

    setAutocompact: (idOrOptions, onArg, percentArg) =>
      call('setAutocompact', () => {
        let id
        let on
        let mode
        let value
        let rules
        let percent
        if (typeof idOrOptions === 'object' && idOrOptions !== null) {
          id = idOrOptions.id
          on = idOrOptions.on
          mode = idOrOptions.mode
          value = idOrOptions.value
          rules = idOrOptions.rules
          percent = idOrOptions.percent
        } else {
          id = idOrOptions
          if (typeof onArg === 'object' && onArg !== null) {
            on = onArg.on
            mode = onArg.mode
            value = onArg.value
            rules = onArg.rules
            percent = onArg.percent
          } else {
            on = onArg
            percent = percentArg
          }
        }
        if (
          on === undefined &&
          mode === undefined &&
          value === undefined &&
          rules === undefined &&
          percent === undefined
        ) {
          throw new Error('Say whether autocompact is on or off.')
        }
        if (on !== undefined && typeof on !== 'boolean') throw new Error('Say whether autocompact is on or off.')
        if (mode !== undefined && mode !== 'percent' && mode !== 'tokens') {
          throw new Error('Mode must be percent or tokens.')
        }
        const chat = chatStore(id)
        const targetMode = mode !== undefined ? mode : (percent !== undefined ? 'percent' : (chat.autocompactMode ?? 'percent'))
        if (percent !== undefined) {
          if (typeof percent !== 'number' || !Number.isFinite(percent) || percent <= 0 || percent > 100) {
            throw new Error('Percent must be a number above 0 and at most 100.')
          }
        }
        if (value !== undefined) {
          if (targetMode === 'percent') {
            if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 100) {
              throw new Error('Percent must be a number above 0 and at most 100.')
            }
          } else if (targetMode === 'tokens') {
            if (typeof value !== 'number' || !Number.isInteger(value) || value < 1000 || value > 10000000) {
              throw new Error('Tokens must be a whole number from 1000 to 10000000.')
            }
          }
        } else if (mode !== undefined && percent === undefined) {
          const currentVal = chat.autocompactValue ?? chat.autocompactPercent ?? 80
          if (mode === 'percent') {
            if (typeof currentVal !== 'number' || !Number.isFinite(currentVal) || currentVal <= 0 || currentVal > 100) {
              throw new Error('Percent must be a number above 0 and at most 100.')
            }
          } else if (mode === 'tokens') {
            if (typeof currentVal !== 'number' || !Number.isInteger(currentVal) || currentVal < 1000 || currentVal > 10000000) {
              throw new Error('Tokens must be a whole number from 1000 to 10000000.')
            }
          }
        }
        if (rules !== undefined && rules !== null) {
          if (typeof rules !== 'string' || rules.length > 2000) {
            throw new Error('Compact rules must be at most 2000 characters.')
          }
        }
        if (typeof on === 'boolean') chat.autocompact = on
        if (mode !== undefined) chat.autocompactMode = mode
        if (value !== undefined) chat.autocompactValue = value
        if (percent !== undefined) {
          chat.autocompactMode = 'percent'
          chat.autocompactValue = percent
          chat.autocompactPercent = percent
        } else if (chat.autocompactMode === 'percent') {
          chat.autocompactPercent = chat.autocompactValue
        }
        if (rules !== undefined) {
          chat.compactRules = rules === null ? '' : rules
        }
        emit({ topic: 'orchestrator' })
        return {
          id: id ?? 'orchestrator',
          autocompact: chat.autocompact,
          autocompactMode: chat.autocompactMode ?? 'percent',
          autocompactValue: chat.autocompactValue ?? 80,
          compactRules: chat.compactRules ?? '',
          autocompactPercent: chat.autocompactPercent ?? (chat.autocompactMode === 'percent' ? chat.autocompactValue : 80),
        }
      }),

    setOrchestratorModel: (idOrOptions, modelArg, options = {}) =>
      call('setOrchestratorModel', () => {
        let id
        let model
        let confirmed = true
        if (typeof idOrOptions === 'object' && idOrOptions !== null) {
          id = idOrOptions.id
          model = idOrOptions.model
          if (idOrOptions.confirmed !== undefined) confirmed = idOrOptions.confirmed
        } else {
          id = idOrOptions
          model = modelArg
          if (options.confirmed !== undefined) confirmed = options.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm the model change first.')
        const chat = chatStore(id)
        const harness = chatHarness(id)
        const expectedHarness = typeof idOrOptions === 'object' && idOrOptions !== null ? idOrOptions.expectedHarness : undefined
        if (expectedHarness !== undefined && expectedHarness !== harness) throw new Error('The harness changed while editing. Reopen the editor and choose a model again.')
        const allowed = (model === '' && expectedHarness !== undefined && harness !== 'machineroom') || state.models.some((m) => m.id === model && m.harness === harness)
        if (!allowed) throw new Error('Choose a model listed for this harness.')
        chat.model = model
        chat.contextWindow = resolveContextWindow(model, harness, chat.contextWindow)
        if (id && id !== 'orchestrator') {
          const sub = ladder.subs.find((s) => s.id === id)
          if (sub) sub.model = model
        }
        emit({ topic: 'orchestrator' })
        return { id: id ?? 'orchestrator', model }
      }),

    setOrchestratorHarness: (idOrOptions, harnessArg, modelArg, options = {}) =>
      call('setOrchestratorHarness', () => {
        let id
        let harness
        let model
        let mode
        let confirmed = true
        if (typeof idOrOptions === 'object' && idOrOptions !== null) {
          id = idOrOptions.id
          harness = idOrOptions.harness
          model = idOrOptions.model
          if (idOrOptions.mode !== undefined) mode = idOrOptions.mode
          if (idOrOptions.confirmed !== undefined) confirmed = idOrOptions.confirmed
        } else {
          id = idOrOptions
          harness = harnessArg
          model = modelArg
          if (options.mode !== undefined) mode = options.mode
          if (options.confirmed !== undefined) confirmed = options.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm the harness change first.')
        if (!harness) throw new Error('Choose a harness.')
        const baseLanes = Object.fromEntries(state.lanes.map((lane) => [lane.key, { cli: { harness: lane.harness, bin: process.execPath } }]))
        const available = ['claude', 'opencode', 'hermes'].includes(harness) || laneHasHarness(baseLanes, harness)
        if (!available) throw new Error(harnessUnavailableProblem(harness))
        const allowed = state.models.some((m) => m.id === model && m.harness === harness)
        if (!allowed) throw new Error(modelUnavailableProblem(model, harness))
        const chat = chatStore(id)
        const previousHarness = chatHarness(id)
        const changedHarness = harness !== previousHarness
        const keptMode = changedHarness ? chat.mode : (chat.mode ?? legacyMode(previousHarness))
        const keepsMode = keptMode !== 'bypass' || !changedHarness
        const nextMode = keepsMode && modesFor(harness).some((entry) => entry.id === keptMode) ? keptMode : defaultMode(harness)
        const expectedMode = typeof mode === 'string' ? mode.trim() : mode
        if (expectedMode !== undefined && expectedMode !== null && expectedMode !== '' && nextMode !== expectedMode) {
          throw new Error('The mode changed while the card was open. Open it again.')
        }
        chat.harness = harness
        chat.model = model
        chat.sessionId = null
        chat.opencodeSessionId = null
        const window = resolveContextWindow(model, harness, chat.contextWindow)
        chat.contextWindow = window
        chat.mode = nextMode
        if (id && id !== 'orchestrator') {
          const sub = ladder.subs.find((s) => s.id === id)
          if (sub) {
            sub.harness = harness
            sub.model = model
          }
        }
        emit({ topic: 'orchestrator' })
        return {
          id: id ?? 'orchestrator',
          name: id ?? 'Orchestrator',
          harness,
          model,
          contextWindow: window,
          state: chat.state ?? 'idle',
          mode: chat.mode,
          modes: modesFor(harness),
          messages: chat.messages ? [...chat.messages] : [],
        }
      }),

    setOrchestratorMode: (idOrOptions, modeArg, options = {}) =>
      call('setOrchestratorMode', () => {
        let id
        let mode
        let confirmed = true
        if (typeof idOrOptions === 'object' && idOrOptions !== null) {
          id = idOrOptions.id
          mode = idOrOptions.mode
          if (idOrOptions.confirmed !== undefined) confirmed = idOrOptions.confirmed
        } else {
          id = idOrOptions
          mode = modeArg
          if (options.confirmed !== undefined) confirmed = options.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm the mode change first.')
        const chat = chatStore(id)
        const harness = chatHarness(id)
        if (chat.state === 'working') throw new Error('A turn is already running.')
        if (!modesFor(harness).some((entry) => entry.id === mode)) {
          throw new Error('Choose a permission mode listed for this harness.')
        }
        chat.mode = mode
        emit({ topic: 'orchestrator' })
        return orchestratorAnswer(id)
      }),

    answerApproval: ({ id, approvalId, allow, confirmed = true } = {}) =>
      call('answerApproval', () => {
        if (confirmed !== true) throw new Error('Confirm the approval answer first.')
        if (typeof allow !== 'boolean') throw new Error('Say whether to allow the request.')
        const chat = chatStore(id)
        const list = Array.isArray(chat.approvals) ? chat.approvals : []
        const index = list.findIndex((entry) => entry?.approvalId === approvalId)
        if (index === -1) throw new Error('There is no approval with that id.')
        list.splice(index, 1)
        chat.approvals = list
        emit({ topic: 'orchestrator' })
        return { ok: true, approvalId, allow, ...(allow ? {} : { message: 'The owner denied it.' }) }
      }),

    setOrchestratorEffort: (idOrOptions, effortArg, options = {}) =>
      call('setOrchestratorEffort', () => {
        let id
        let effort
        let confirmed = true
        if (typeof idOrOptions === 'object' && idOrOptions !== null) {
          id = idOrOptions.id
          effort = idOrOptions.effort
          if (idOrOptions.confirmed !== undefined) confirmed = idOrOptions.confirmed
        } else {
          id = idOrOptions
          effort = effortArg
          if (options.confirmed !== undefined) confirmed = options.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm the effort change first.')
        const chat = chatStore(id)
        const harness = id && id !== 'orchestrator'
          ? (ladder.subs.find((s) => s.id === id)?.harness ?? 'opencode')
          : 'claude'
        const allowed = harness === 'claude'
          ? ['low', 'medium', 'high', 'xhigh', 'max']
          : ['low', 'medium', 'high', 'max']
        if (effort !== null && !allowed.includes(effort)) {
          throw new Error('Choose an effort level listed for this harness.')
        }
        chat.effort = effort
        emit({ topic: 'orchestrator' })
        return { id: id ?? 'orchestrator', effort }
      }),

    orchestratorSessions: (options = {}) =>
      call('orchestratorSessions', () => {
        const id = options?.id
        const chat = chatStore(id)
        const firstOwner = chat.messages.find((m) => m.from === 'owner')
        const record = chat.currentSessionId
          ? (Array.isArray(chat.sessions) ? chat.sessions : []).find((s) => s.id === chat.currentSessionId)
          : null
        const current = {
          id: 'current',
          sessionId: conversationIdFor(chat),
          title: chat.currentTitle || (firstOwner ? firstOwner.text.trim().slice(0, 60) : null),
          startedAt: chat.messages[0]?.at ?? null,
          count: chat.messages.length,
          pinned: record ? Boolean(record.pinned) : chat.currentPinned === true,
          starred: record ? Boolean(record.starred) : chat.currentStarred === true,
          unread: record ? Boolean(record.unread) : chat.currentUnread === true,
        }
        const sessionList = Array.isArray(chat.sessions) ? chat.sessions : []
        const sorted = [...sessionList].sort((a, b) => {
          const aPinned = Boolean(a.pinned)
          const bPinned = Boolean(b.pinned)
          if (aPinned !== bPinned) return aPinned ? -1 : 1
          const aTime = a.startedAt ? new Date(a.startedAt).getTime() : 0
          const bTime = b.startedAt ? new Date(b.startedAt).getTime() : 0
          return bTime - aTime
        })
        return {
          current,
          sessions: sorted.map((s) => ({
            id: s.id,
            title: s.title,
            startedAt: s.startedAt,
            endedAt: s.endedAt,
            pinned: Boolean(s.pinned),
            starred: Boolean(s.starred),
            unread: Boolean(s.unread),
            archived: Boolean(s.archived),
            count: Array.isArray(s.messages) ? s.messages.length : 0,
          })),
        }
      }),

    orchestratorSession: (idOrOptions, sessionArg) =>
      call('orchestratorSession', () => {
        let id
        let sessionId
        if (typeof idOrOptions === 'object' && idOrOptions !== null) {
          id = idOrOptions.id
          sessionId = idOrOptions.session
        } else {
          sessionId = idOrOptions
          id = sessionArg?.id ?? sessionArg
        }
        const chat = chatStore(id)
        const sessionList = Array.isArray(chat.sessions) ? chat.sessions : []
        const found = sessionList.find((s) => s.id === sessionId)
        if (!found) throw new Error('There is no session with that id.')
        return {
          id: found.id,
          title: found.title,
          messages: found.messages.map((m) => ({ ...m })),
        }
      }),

    newOrchestratorSession: (options = {}) =>
      call('newOrchestratorSession', () => {
        const { id, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm the session change first.')
        const chat = chatStore(id)
        if (chat.state === 'working') throw new Error('A turn is already running.')
        if (!Array.isArray(chat.sessions)) chat.sessions = []
        const firstOwner = chat.messages.find((m) => m.from === 'owner')
        if (firstOwner) {
          orchestratorMessageCounter += 1
          const sid = `session-mock-${orchestratorMessageCounter}`
          chat.sessions.unshift({
            id: sid,
            title: chat.currentTitle || firstOwner.text.trim().slice(0, 60),
            startedAt: chat.messages[0]?.at ?? new Date(now()).toISOString(),
            endedAt: chat.messages.at(-1)?.at ?? new Date(now()).toISOString(),
            pinned: chat.currentPinned === true,
            starred: chat.currentStarred === true,
            unread: chat.currentUnread === true,
            archived: false,
            messages: chat.messages.map((m) => ({ ...m })),
          })
        }
        rotateConversationId(chat)
        chat.currentSessionId = null
        chat.currentTitle = null
        chat.currentPinned = false
        chat.currentStarred = false
        chat.currentUnread = false
        chat.messages = []
        emit({ topic: 'orchestrator' })
        return { ok: true }
      }),

    branchOrchestratorSession: (options = {}) =>
      call('branchOrchestratorSession', () => {
        const { id, index, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm the session change first.')
        const chat = chatStore(id)
        if (chat.state === 'working') throw new Error('A turn is already running.')
        if (!Number.isInteger(index) || index < 1 || index > chat.messages.length) {
          throw new Error('Choose a message to branch from.')
        }
        if (!Array.isArray(chat.sessions)) chat.sessions = []
        const firstOwner = chat.messages.find((m) => m.from === 'owner')
        const baseTitle = chat.currentTitle || (firstOwner ? firstOwner.text.trim().slice(0, 60) : 'Conversation')
        const suffix = ' (branch)'
        const title = `${baseTitle.slice(0, Math.max(0, 80 - suffix.length))}${suffix}`
        orchestratorMessageCounter += 1
        chat.sessions.unshift({
          id: `session-mock-${orchestratorMessageCounter}`,
          title: baseTitle,
          startedAt: chat.messages[0]?.at ?? new Date(now()).toISOString(),
          endedAt: chat.messages.at(-1)?.at ?? new Date(now()).toISOString(),
          pinned: chat.currentPinned === true,
          starred: chat.currentStarred === true,
          unread: chat.currentUnread === true,
          archived: false,
          messages: chat.messages.map((m) => ({ ...m })),
        })
        rotateConversationId(chat)
        chat.currentSessionId = null
        chat.currentTitle = title
        chat.currentPinned = false
        chat.currentStarred = false
        chat.currentUnread = false
        chat.messages = chat.messages.slice(0, index).map((m) => ({ ...m }))
        emit({ topic: 'orchestrator' })
        return { ok: true, title, count: chat.messages.length }
      }),

    updateOrchestratorSession: (options = {}) =>
      call('updateOrchestratorSession', () => {
        const { id, session: sessionId, pinned, starred, unread, archived, title, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm the session change first.')
        const chat = chatStore(id)
        const sessionList = Array.isArray(chat.sessions) ? chat.sessions : []
        if (sessionId === 'current') {
          if (archived === true) throw new Error('The current conversation cannot be archived or deleted.')
          if (archived !== undefined && typeof archived !== 'boolean') {
            throw new Error('Say whether archived is true or false.')
          }
          const record = chat.currentSessionId ? sessionList.find((s) => s.id === chat.currentSessionId) : null
          if (title !== undefined) {
            if (typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 80) {
              throw new Error('Write a title from 1 to 80 characters.')
            }
            chat.currentTitle = title.trim()
            if (record) record.title = chat.currentTitle
          }
          if (pinned !== undefined) {
            if (typeof pinned !== 'boolean') throw new Error('Say whether pinned is true or false.')
            chat.currentPinned = pinned
            if (record) record.pinned = pinned
          }
          if (starred !== undefined) {
            if (typeof starred !== 'boolean') throw new Error('Say whether starred is true or false.')
            chat.currentStarred = starred
            if (record) record.starred = starred
          }
          if (unread !== undefined) {
            if (typeof unread !== 'boolean') throw new Error('Say whether unread is true or false.')
            chat.currentUnread = unread
            if (record) record.unread = unread
          }
          emit({ topic: 'orchestrator' })
          return {
            id: 'current',
            title: chat.currentTitle || '',
            pinned: record ? Boolean(record.pinned) : chat.currentPinned === true,
            starred: record ? Boolean(record.starred) : chat.currentStarred === true,
            unread: record ? Boolean(record.unread) : chat.currentUnread === true,
            archived: false,
          }
        }
        const target = sessionList.find((s) => s.id === sessionId)
        if (!target) throw new Error('There is no session with that id.')
        if (archived === true && chat.currentSessionId === sessionId) {
          throw new Error('The current conversation cannot be archived or deleted.')
        }
        if (title !== undefined) {
          if (typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 80) {
            throw new Error('Write a title from 1 to 80 characters.')
          }
          target.title = title.trim()
        }
        if (pinned !== undefined) {
          if (typeof pinned !== 'boolean') throw new Error('Say whether pinned is true or false.')
          target.pinned = pinned
        }
        if (starred !== undefined) {
          if (typeof starred !== 'boolean') throw new Error('Say whether starred is true or false.')
          target.starred = starred
        }
        if (unread !== undefined) {
          if (typeof unread !== 'boolean') throw new Error('Say whether unread is true or false.')
          target.unread = unread
        }
        if (archived !== undefined) {
          if (typeof archived !== 'boolean') throw new Error('Say whether archived is true or false.')
          target.archived = archived
        }
        emit({ topic: 'orchestrator' })
        return {
          id: target.id,
          title: target.title,
          pinned: target.pinned,
          starred: target.starred,
          unread: Boolean(target.unread),
          archived: Boolean(target.archived),
        }
      }),

    openOrchestratorSession: (options = {}) =>
      call('openOrchestratorSession', () => {
        const { id, session: sessionId, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm the session change first.')
        const chat = chatStore(id)
        if (chat.state === 'working') throw new Error('A turn is already running.')
        const sessionList = Array.isArray(chat.sessions) ? chat.sessions : []
        const target = sessionList.find((s) => s.id === sessionId)
        if (!target) throw new Error('There is no session with that id.')
        const firstOwner = chat.messages.find((m) => m.from === 'owner')
        if (firstOwner) {
          orchestratorMessageCounter += 1
          const sid = `session-mock-${orchestratorMessageCounter}`
          chat.sessions.unshift({
            id: sid,
            title: chat.currentTitle || firstOwner.text.trim().slice(0, 60),
            startedAt: chat.messages[0]?.at ?? new Date(now()).toISOString(),
            endedAt: chat.messages.at(-1)?.at ?? new Date(now()).toISOString(),
            pinned: chat.currentPinned === true,
            starred: chat.currentStarred === true,
            unread: chat.currentUnread === true,
            archived: false,
            messages: chat.messages.map((m) => ({ ...m })),
          })
        }
        rotateConversationId(chat)
        chat.currentSessionId = target.id
        chat.currentTitle = target.title
        chat.currentPinned = target.pinned === true
        chat.currentStarred = target.starred === true
        chat.currentUnread = false
        target.unread = false
        target.archived = false
        chat.messages = target.messages.map((m) => ({ ...m }))
        emit({ topic: 'orchestrator' })
        return { ok: true, id: target.id }
      }),

    deleteOrchestratorSession: (options = {}) =>
      call('deleteOrchestratorSession', () => {
        const { id, session: sessionId, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm the session change first.')
        if (sessionId === 'current') throw new Error('The current conversation cannot be archived or deleted.')
        const chat = chatStore(id)
        const sessionList = Array.isArray(chat.sessions) ? chat.sessions : []
        const index = sessionList.findIndex((s) => s.id === sessionId)
        if (index === -1) throw new Error('There is no session with that id.')
        if (chat.currentSessionId === sessionId) {
          throw new Error('The current conversation cannot be archived or deleted.')
        }
        sessionList.splice(index, 1)
        emit({ topic: 'orchestrator' })
        return { ok: true }
      }),

    setLadder: (next) => call('setLadder', () => replaceLadder(next)),

    startRun: (lane, run, options = {}) =>
      call('startRun', () => {
        const body = Array.isArray(run) ? { briefs: run } : run ?? {}
        const confirmed = Object.hasOwn(options, 'confirmed') ? options.confirmed : true
        if (confirmed !== true) throw new Error('Confirm the run first.')
        const info = typeof lane === 'string' && Object.hasOwn(SAMPLE_LANES, lane) ? SAMPLE_LANES[lane] : null
        if (!info || typeof info !== 'object') throw new Error('Choose a lane from the list.')
        if (!Object.hasOwn(info, 'cli') || !info.cli || typeof info.cli !== 'object') throw new Error('That lane has no command line.')
        if (state.lanes.some((l) => l.key === lane && l.hidden === true)) {
          throw new Error(`${lane} is hidden in this project. Show it in Settings first.`)
        }
        if (state.chosenLanes && !state.lanes.some((l) => l.key === lane && l.active)) {
          throw new Error(`The lane ${lane} is not active. Add it in Agents first.`)
        }
        const projectRun = body.briefs === undefined
        const queue = body.tasks !== undefined
        const worktree = projectRun && body.worktree === true
        const chosenModel = projectRun && typeof body.model === 'string' ? body.model.trim() : ''
        const chosenMode = typeof body.mode === 'string' ? body.mode.trim() : ''
        if (chosenMode !== '') {
          const modes = modesFor(info.cli.harness).map((mode) => mode.id)
          if (!modes.includes(chosenMode)) throw new Error(`The ${chosenMode} mode is not one ${lane}'s harness has. It has: ${modes.join(', ')}.`)
          if (chosenMode === 'ask') throw new Error('A lane run has nobody to ask, so the ask mode is for orchestrators only.')
        }
        if (queue && (body.task !== undefined || body.briefs !== undefined)) throw new Error(RUN_KIND_PROBLEM)
        const briefs = projectRun ? [] : body.briefs
        let task = ''
        let tasks = []
        if (projectRun) {
          if (queue) {
            if (body.allowDirty === true) throw new Error(QUEUE_DIRTY_PROBLEM)
            const problem = tasksProblem(body.tasks)
            if (problem) throw new Error(problem)
            tasks = body.tasks
          } else {
            if (typeof body.task !== 'string' || body.task.trim().length < 1 || body.task.length > 4000) {
              throw new Error(TASK_PROBLEM)
            }
            task = body.task
          }
        } else {
          if (!Array.isArray(briefs) || briefs.length < 1 || briefs.length > 5) throw new Error('Choose one to five briefs.')
          const known = new Set(parseBriefs(briefsText).map((brief) => brief.id))
          if (briefs.some((id) => typeof id !== 'string' || !RUN_ID.test(id) || !known.has(id))) throw new Error('Choose a brief from the list.')
        }
        if (runsState.running.some((item) => item.lane === lane)) throw new Error('That lane is already running.')
        const entry = { lane, briefs: [...briefs], startedAt: new Date(now()).toISOString(), lastLines: [] }
        if (chosenModel) entry.model = chosenModel
        if (chosenMode) entry.mode = chosenMode
        if (worktree) entry.worktree = true
        if (queue) {
          entry.queue = true
          entry.tasks = tasks.length
          if (tasks.length === 1) entry.task = String(tasks[0]).replace(/\s+/g, ' ').trim().slice(0, 140)
        } else if (projectRun && task) {
          entry.task = String(task).replace(/\s+/g, ' ').trim().slice(0, 140)
        }
        runsState.running.push(entry)
        emit({ topic: 'runs' })
        const liveRun = startLiveRun(lane)
        const timer = setTimeout(() => {
          const index = runsState.running.indexOf(entry)
          if (index === -1) return
          runsState.running.splice(index, 1)
          runningMeta.delete(entry)
          endLiveRun(liveRun)
          const record = {
            lane,
            briefs: [...entry.briefs],
            model: entry.model || (typeof info.cli.model === 'string' && info.cli.model ? info.cli.model : null),
            reasoning: info.reasoning ? String(info.reasoning) : null,
            startedAt: entry.startedAt,
            minutes: 0,
            exitCode: 0,
            killed: false,
            costUsd: null,
            log: null,
            branch: '',
            commits: [],
          }
          if (projectRun) {
            record.project = 'MachineRoom'
            if (worktree) record.worktree = true
            if (queue) {
              record.queue = true
              record.tasks = tasks.length
            } else {
              record.task = task.slice(0, 200)
            }
          }
          runsState.recent.unshift(record)
          if (runsState.recent.length > RUN_RECENT_LIMIT) runsState.recent.pop()
          emit({ topic: 'runs' })
        }, runMs)
        runningMeta.set(entry, { liveRun, timer, projectRun, worktree, queue, task, tasksLength: tasks.length })
        return entry
      }),

    stopRun: (laneOrOptions = {}, startedAtOption, options = {}) =>
      call('stopRun', () => {
        const input = typeof laneOrOptions === 'string'
          ? { lane: laneOrOptions, startedAt: startedAtOption, confirmed: Object.hasOwn(options, 'confirmed') ? options.confirmed : true }
          : (laneOrOptions ?? {})
        const confirmed = Object.hasOwn(input, 'confirmed') ? input.confirmed : true
        if (confirmed !== true) throw new Error('Confirm the stop first.')
        const lane = typeof input.lane === 'string' ? input.lane.trim() : ''
        if (!lane || !/^[A-Za-z0-9_-]+$/.test(lane)) throw new Error('Choose a lane to stop.')
        const startedAt = typeof input.startedAt === 'string' ? input.startedAt.trim() : ''
        if (!startedAt) throw new Error('Include the run start time to stop.')
        const index = runsState.running.findIndex((item) => item.lane === lane)
        if (index === -1) throw new Error(`No run is running on ${lane}.`)
        const entry = runsState.running[index]
        if (entry.startedAt !== startedAt) throw new Error('That start time does not match the running run.')
        stopRunningEntry(entry)
        return {
          ok: true,
          lane,
          startedAt,
          output: `stopped: ${lane} (PID 1000)`,
        }
      }),

    projectSettings: () =>
      call('projectSettings', () => ({ ...projectSettingsState })),

    saveProjectSettings: (options = {}) =>
      call('saveProjectSettings', () => {
        const source = options && typeof options === 'object' ? options : {}
        const { checkCommand, planByDefault, confirmed = true } = source
        if (confirmed !== true) throw new Error('Confirm the check command first.')
        const hasCheckCommand = Object.hasOwn(source, 'checkCommand') && checkCommand !== undefined
        const hasPlanByDefault = Object.hasOwn(source, 'planByDefault') && planByDefault !== undefined
        if (hasCheckCommand) {
          const problem = checkCommandValueProblem(checkCommand)
          if (problem) throw new Error(problem)
        }
        if (hasPlanByDefault && typeof planByDefault !== 'boolean') {
          throw new Error('Choose whether new runs start in Plan.')
        }
        projectSettingsState = {
          ...projectSettingsState,
          ...(hasCheckCommand ? { checkCommand: typeof checkCommand === 'string' ? checkCommand.trim() : '' } : {}),
          ...(hasPlanByDefault ? { planByDefault } : {}),
        }
        return { ...projectSettingsState }
      }),

    lanes: () =>
      call('lanes', () => ({
        lanes: clone(state.lanes),
        max: state.lanes.length,
        chosen: Boolean(state.chosenLanes),
      })),

    laneBackups: () =>
      call('laneBackups', () => {
        const backups = {}
        for (const lane of state.lanes) {
          if (typeof lane.fallback === 'string' && lane.fallback.trim()) backups[lane.key] = lane.fallback.trim()
        }
        return backups
      }),

    harnesses: () => call('harnesses', () => clone(harnessRows())),

    checkHarnesses: (options = {}) =>
      call('checkHarnesses', () => {
        const confirmed =
          options && typeof options === 'object' && Object.hasOwn(options, 'confirmed') ? options.confirmed : true
        if (confirmed !== true) throw new Error('Confirm checking harnesses first.')
        emit({ topic: 'harnesses' })
        return clone(harnessRows())
      }),

    probeHarness: (key) =>
      call('probeHarness', () => {
        const target = harnessState.find((entry) => entry.key === key)
        if (!target) throw new Error('Choose a known harness.')
        if (!target.enabled) throw new Error('That harness is turned off in Settings.')
        if (!target.ready) throw new Error(`The harness ${key} is not available on this computer.`)
        return { key, status: 'reached', line: '', seconds: 0.1 }
      }),

    harnessSettings: (options = {}) =>
      call('harnessSettings', () => {
        const opts = options && typeof options === 'object' ? options : {}
        const confirmed = Object.hasOwn(opts, 'confirmed') ? opts.confirmed : true
        if (confirmed !== true) throw new Error('Confirm changing harness settings first.')
        if (Object.hasOwn(opts, 'laneCountWarning')) {
          if (!Number.isInteger(opts.laneCountWarning) || opts.laneCountWarning < 0) {
            throw new Error('Write the lane count warning as a whole number, 0 or more.')
          }
          laneCountWarning = opts.laneCountWarning
          emit({ topic: 'harnesses' })
          return { harnesses: clone(harnessRows()) }
        }
        if (Object.hasOwn(opts, 'laneReplies')) {
          if (opts.laneReplies !== 'next-turn' && opts.laneReplies !== 'interrupt') {
            throw new Error("Choose whether a reply waits for the lane's next turn or interrupts it at once.")
          }
          laneReplies = opts.laneReplies
          emit({ topic: 'harnesses' })
          return { harnesses: clone(harnessRows()) }
        }
        const target = harnessState.find((entry) => entry.key === opts.key)
        if (!target) throw new Error(`The harness ${String(opts.key ?? '')} is not known.`)
        if (Object.hasOwn(opts, 'program') && opts.program !== undefined) {
          if (target.key === 'machineroom') {
            throw new Error('Direct API uses keys and endpoints saved below, not a program.')
          }
          if (typeof opts.program !== 'string') throw new Error('Program must be text.')
          const trimmed = opts.program.trim()
          if (trimmed) {
            if (trimmed.endsWith('/') || trimmed.endsWith('\\')) {
              throw new Error('Give a program file, not a folder.')
            }
            if (/[\\/]/.test(trimmed) && !/^([A-Za-z]:[\\/]|\\\\|\/)/.test(trimmed)) {
              throw new Error('Give a full program path or bare command name, not a relative path.')
            }
          }
          target.program = trimmed
        }
        if (Object.hasOwn(opts, 'enabled') && opts.enabled !== undefined) {
          if (typeof opts.enabled !== 'boolean') throw new Error('Offer in forms must be true or false.')
          target.enabled = opts.enabled
        }
        if (!target.enabled) {
          target.ready = false
        } else if (target.key === 'claude' || target.key === 'opencode' || target.key === 'agy') {
          target.ready = true
          target.reason = ''
        } else if (target.key === 'machineroom') {
          target.ready = keySlots.size > 0
          target.reason = target.ready ? '' : 'No key is saved.'
        } else if (target.program) {
          target.ready = true
          target.reason = ''
        } else {
          target.ready = false
          target.reason = 'Program not found on PATH.'
        }
        emit({ topic: 'harnesses' })
        return { harness: clone(target), harnesses: clone(harnessRows()) }
      }),

    harnessModels: (harnessOrOptions = {}) =>
      call('harnessModels', () => {
        let harness = ''
        if (typeof harnessOrOptions === 'string') {
          harness = harnessOrOptions
        } else if (harnessOrOptions && typeof harnessOrOptions === 'object') {
          harness = typeof harnessOrOptions.harness === 'string' ? harnessOrOptions.harness : ''
        }
        if (harness === 'machineroom') {
          const models = directModelRows(endpointState)
          return {
            harness,
            models,
            source: 'live',
            fetchedAt: new Date().toISOString(),
            ...(models.length === 0 ? { error: 'Add a Direct API key in Settings first.' } : {}),
          }
        }
        const models = state.models
          .filter((m) => m.harness === harness)
          .map(({ id, label }) => ({ id, label }))
        return {
          harness,
          models,
          source: 'list',
          fetchedAt: new Date().toISOString(),
        }
      }),

    providers: () => call('providers', () => clone(MOCK_PROVIDERS)),

    endpoints: () => call('endpoints', () => clone(endpointState)),

    saveEndpoint: (draft) =>
      call('saveEndpoint', () => {
        if (draft?.confirmed !== true) throw new Error('Confirm saving the endpoint first.')
        const name = typeof draft?.name === 'string' ? draft.name.trim() : ''
        if (!name || name.length > 40) throw new Error('The endpoint name must be 1 to 40 letters, digits, spaces, dashes or underscores.')
        const endpoint = {
          name,
          provider: draft.provider,
          baseUrl: draft.baseUrl,
          keyName: typeof draft.keyName === 'string' ? draft.keyName : '',
          models: Array.isArray(draft.models) ? [...draft.models] : [],
        }
        const index = endpointState.findIndex((entry) => entry.name === name)
        if (index === -1) {
          if (endpointState.length >= 20) throw new Error('At most 20 endpoints are allowed.')
          endpointState.push(endpoint)
        } else {
          endpointState[index] = endpoint
        }
        emit({ topic: 'endpoints' })
        return { endpoint: clone(endpoint), endpoints: clone(endpointState) }
      }),

    quickEndpoint: ({ provider, key, name, keyName, confirmed = true } = {}) =>
      call('quickEndpoint', () => {
        if (confirmed !== true) throw new Error('Confirm saving the key first.')
        const preset = MOCK_PROVIDERS.find((entry) => entry.name === provider && entry.baseUrl !== '')
        if (!preset) throw new Error('Choose a provider from the list.')
        if (typeof key !== 'string' || key.length < 1 || key.length > 500) throw new Error('Write the key.')
        const target = typeof name === 'string' ? name.trim() : ''
        if (target !== '') {
          const existing = endpointState.find((entry) => entry.name === target)
          if (!existing) throw new Error('The endpoint was not found.')
          if (existing.provider !== provider) {
            throw new Error('The key can only be replaced on the endpoint it belongs to.')
          }
          if (existing.keyName === '' || keyName !== existing.keyName) {
            throw new Error('This endpoint has no key slot to replace.')
          }
          if (endpointState.some((entry) => entry.name !== existing.name && entry.keyName === existing.keyName)) {
            throw new Error('That key slot is shared with another endpoint.')
          }
          keySlots.set(existing.keyName, key)
          emit({ topic: 'family' })
          return {
            endpoint: {
              name: existing.name,
              provider: existing.provider,
              baseUrl: existing.baseUrl,
              keyName: existing.keyName,
              models: existing.models.length,
            },
            endpoints: clone(endpointState),
          }
        }
        keySlots.set(preset.name, key)
        const endpoint = {
          name: preset.name,
          provider: preset.name,
          baseUrl: preset.baseUrl,
          keyName: preset.name,
          models: quickModelsFor(),
        }
        const index = endpointState.findIndex((entry) => entry.name === endpoint.name)
        if (index === -1) {
          if (endpointState.length >= 20) throw new Error('At most 20 endpoints are allowed.')
          endpointState.push(endpoint)
        } else {
          endpointState[index] = endpoint
        }
        emit({ topic: 'endpoints' })
        return {
          endpoint: {
            name: endpoint.name,
            provider: endpoint.provider,
            baseUrl: endpoint.baseUrl,
            keyName: endpoint.keyName,
            models: endpoint.models.length,
          },
          endpoints: clone(endpointState),
        }
      }),

    deleteEndpoint: ({ name, confirmed = true } = {}) =>
      call('deleteEndpoint', () => {
        if (confirmed !== true) throw new Error('Confirm deleting the endpoint first.')
        const index = endpointState.findIndex((entry) => entry.name === name)
        if (index === -1) throw new Error('The endpoint was not found.')
        endpointState.splice(index, 1)
        emit({ topic: 'endpoints' })
        return { ok: true, deleted: name, endpoints: clone(endpointState) }
      }),

    endpointModels: (name) =>
      call('endpointModels', () => {
        const endpoint = endpointState.find((entry) => entry.name === name)
        if (!endpoint) throw new Error('The endpoint was not found.')
        return [...endpoint.models]
      }),

    modelPins: () => call('modelPins', () => [...modelPinState]),

    saveModelPins: ({ pins } = {}) =>
      call('saveModelPins', () => {
        if (!Array.isArray(pins) || pins.length > 200) {
          throw new Error('A pin is a model name of at most 200 characters.')
        }
        const next = []
        for (const pin of pins) {
          const text = typeof pin === 'string' ? pin.trim() : ''
          if (!text || text.length > 200) throw new Error('A pin is a model name of at most 200 characters.')
          if (!next.includes(text)) next.push(text)
        }
        modelPinState = next
        return { ok: true, pins: [...modelPinState] }
      }),

    createLane: ({ name, harness, model, effort, confirmed = true } = {}) =>
      call('createLane', () => {
        if (confirmed !== true) throw new Error('Confirm creating the lane first.')
        const cleanName = typeof name === 'string' ? name.trim() : ''
        if (!cleanName || cleanName.length > 40) throw new Error('The lane name must be 1 to 40 characters.')
        const harnessList = [
          { key: 'claude', available: true, models: ['claude-haiku-5-5', 'claude-sonnet-5-5'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
          { key: 'opencode', available: true, models: ['opencode/deepseek-v4.1-flash-free', 'opencode-go/qwen3.8-flash'], efforts: ['low', 'medium', 'high', 'max'] },
          { key: 'agy', available: false, models: [], efforts: [] },
          { key: 'acp', available: false, models: [], efforts: [] },
        ]
        const found = harnessList.find((h) => h.key === harness)
        if (!found || !found.available) throw new Error(`The harness ${harness} is not available on this computer.`)
        if (!found.models.includes(model)) throw new Error(`The model ${model} is not available for ${harness}.`)
        if (effort && !found.efforts.includes(effort)) throw new Error(`The effort ${effort} is not available for ${harness}.`)
        const customCount = state.lanes.filter((l) => l.custom === true).length
        if (customCount >= 30) throw new Error('At most 30 custom agents are allowed.')
        const prefix = `${harness}-`
        const regex = new RegExp(`^${harness}-?(\\d+)$`)
        const taken = new Set()
        for (const l of state.lanes) {
          if (l.key === harness) taken.add(1)
          const m = regex.exec(l.key)
          if (m) taken.add(Number(m[1]))
        }
        let n = 1
        while (taken.has(n) || state.lanes.some((l) => l.key === `${prefix}${n}`)) n += 1
        const key = `${prefix}${n}`
        const entry = {
          key,
          name: cleanName,
          harness,
          model,
          effort: effort || null,
          custom: true,
          active: true,
          working: false,
          createdAt: new Date().toISOString(),
        }
        state.lanes.push(entry)
        emit({ topic: 'agents' })
        return { ...entry }
      }),

    updateLane: ({ key, name, model, effort, fallback, confirmed = true } = {}) =>
      call('updateLane', () => {
        if (confirmed !== true) throw new Error('Confirm updating the lane first.')
        const lane = state.lanes.find((l) => l.key === key)
        if (!lane) throw new Error(`The lane ${key} was not found.`)
        if (lane.custom !== true) throw new Error(`The lane ${key} comes from lanes.json and cannot be updated.`)
        const harnessList = [
          { key: 'claude', available: true, models: ['claude-haiku-5-5', 'claude-sonnet-5-5'], efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
          { key: 'opencode', available: true, models: ['opencode/deepseek-v4.1-flash-free', 'opencode-go/qwen3.8-flash'], efforts: ['low', 'medium', 'high', 'max'] },
          { key: 'agy', available: false, models: [], efforts: [] },
          { key: 'acp', available: false, models: [], efforts: [] },
        ]
        const found = harnessList.find((h) => h.key === lane.harness)
        if (name !== undefined) {
          const cleanName = String(name).trim()
          if (!cleanName || cleanName.length > 40) throw new Error('The lane name must be 1 to 40 characters.')
          lane.name = cleanName
        }
        if (model !== undefined) {
          if (!found || !found.models.includes(model)) throw new Error(`The model ${model} is not available for ${lane.harness}.`)
          lane.model = model
        }
        if (effort !== undefined) {
          if (effort && (!found || !found.efforts.includes(effort))) throw new Error(`The effort ${effort} is not available for ${lane.harness}.`)
          lane.effort = effort || null
        }
        if (fallback !== undefined) {
          const wanted = fallback === null ? '' : String(fallback).trim()
          const lanes = Object.fromEntries(state.lanes.map((item) => [item.key, item]))
          const problem = fallbackProblem({ laneKey: key, fallback: wanted, lanes })
          if (problem) throw new Error(problem)
          if (wanted) lane.fallback = wanted
          else delete lane.fallback
        }
        emit({ topic: 'agents' })
        return { ...lane }
      }),

    deleteLane: ({ key, confirmed = true } = {}) =>
      call('deleteLane', () => {
        if (confirmed !== true) throw new Error('Confirm deleting the lane first.')
        if (key === 'orchestrator') {
          throw new Error('A lane from lanes.json cannot be deleted; make it inactive instead.')
        }
        const idx = state.lanes.findIndex((l) => l.key === key)
        if (idx === -1) throw new Error(`The lane ${key} was not found.`)
        const lane = state.lanes[idx]
        if (lane.working === true) throw new Error(`The lane ${key} is running.`)
        if (lane.custom !== true) {
          lane.hidden = true
          lane.active = false
          emit({ topic: 'agents' })
          emit({ topic: 'family' })
          return { ok: true, deleted: key }
        }
        state.lanes.splice(idx, 1)
        for (const sub of ladder.subs) {
          sub.lanes = sub.lanes.filter((laneKey) => laneKey !== key)
        }
        state.agents = state.agents.filter((agent) => agent.key !== key)
        emit({ topic: 'agents' })
        emit({ topic: 'family' })
        return { ok: true, deleted: key }
      }),

    hideLane: (optionsOrKey, maybeConfirmed) =>
      call('hideLane', () => {
        let key
        let confirmed = true
        if (typeof optionsOrKey === 'string') {
          key = optionsOrKey
          if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
          else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
            confirmed = maybeConfirmed.confirmed
          }
        } else if (optionsOrKey && typeof optionsOrKey === 'object') {
          key = optionsOrKey.key
          if (optionsOrKey.confirmed !== undefined) confirmed = optionsOrKey.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm hiding the lane first.')
        if (key === 'orchestrator') throw new Error('The orchestrator cannot be hidden.')
        const lane = state.lanes.find((l) => l.key === key)
        if (!lane) throw new Error(`The lane ${key} is not known.`)
        if (lane.working === true) throw new Error(`The lane ${key} is running.`)
        lane.hidden = true
        lane.active = false
        emit({ topic: 'agents' })
        emit({ topic: 'family' })
        return { ok: true, hidden: key }
      }),

    showLane: (optionsOrKey, maybeConfirmed) =>
      call('showLane', () => {
        let key
        let confirmed = true
        if (typeof optionsOrKey === 'string') {
          key = optionsOrKey
          if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
          else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
            confirmed = maybeConfirmed.confirmed
          }
        } else if (optionsOrKey && typeof optionsOrKey === 'object') {
          key = optionsOrKey.key
          if (optionsOrKey.confirmed !== undefined) confirmed = optionsOrKey.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm showing the lane first.')
        if (key === 'orchestrator') throw new Error('The orchestrator cannot be hidden.')
        const lane = state.lanes.find((l) => l.key === key)
        if (!lane) throw new Error(`The lane ${key} is not known.`)
        if (lane.working === true) throw new Error(`The lane ${key} is running.`)
        lane.hidden = false
        emit({ topic: 'agents' })
        emit({ topic: 'family' })
        return { ok: true, shown: key }
      }),

    teams: () =>
      call('teams', () => ({
        teams: clone(state.teams ?? []),
      })),

    saveTeam: (optionsOrName, maybeConfirmed) =>
      call('saveTeam', () => {
        let name
        let confirmed = true
        if (typeof optionsOrName === 'string') {
          name = optionsOrName
          if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
          else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
            confirmed = maybeConfirmed.confirmed
          }
        } else if (optionsOrName && typeof optionsOrName === 'object') {
          name = optionsOrName.name
          if (optionsOrName.confirmed !== undefined) confirmed = optionsOrName.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm the team action first.')
        const trimmed = typeof name === 'string' ? name.trim() : ''
        if (!trimmed || trimmed.length > 40) throw new Error('The team name must be 1 to 40 characters.')
        if (!state.teams) state.teams = []
        const activeList = state.lanes.filter((l) => l.active && !l.hidden).map((l) => l.key)
        const team = {
          name: trimmed,
          lanes: activeList,
          labels: clone(state.labels ?? {}),
          ladder: clone(ladder),
          savedAt: new Date().toISOString(),
        }
        const idx = state.teams.findIndex((t) => t.name === trimmed)
        if (idx !== -1) {
          state.teams[idx] = team
        } else {
          state.teams.push(team)
        }
        emit({ topic: 'agents' })
        emit({ topic: 'family' })
        return { ok: true, team }
      }),

    applyTeam: (optionsOrName, maybeConfirmed) =>
      call('applyTeam', () => {
        let name
        let confirmed = true
        if (typeof optionsOrName === 'string') {
          name = optionsOrName
          if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
          else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
            confirmed = maybeConfirmed.confirmed
          }
        } else if (optionsOrName && typeof optionsOrName === 'object') {
          name = optionsOrName.name
          if (optionsOrName.confirmed !== undefined) confirmed = optionsOrName.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm the team action first.')
        if (!state.teams) state.teams = []
        const team = state.teams.find((t) => t.name === name)
        if (!team) throw new Error(`The team ${name} was not found.`)
        const existingKeys = new Set(state.lanes.map((l) => l.key))
        const appliedLanes = (team.lanes ?? []).filter((k) => existingKeys.has(k))
        const droppedLanes = (team.lanes ?? []).filter((k) => !existingKeys.has(k))
        state.chosenLanes = true
        for (const lane of state.lanes) {
          if (appliedLanes.includes(lane.key)) {
            lane.active = true
            lane.hidden = false
          } else {
            lane.active = false
            lane.hidden = true
          }
        }
        if (team.labels) state.labels = clone(team.labels)
        if (team.ladder) replaceLadder(team.ladder)
        emit({ topic: 'agents' })
        emit({ topic: 'family' })
        return {
          ok: true,
          applied: {
            lanes: appliedLanes,
            labels: clone(team.labels ?? {}),
            ladder: clone(team.ladder ?? { subs: [] }),
          },
          dropped: {
            lanes: droppedLanes,
          },
        }
      }),

    deleteTeam: (optionsOrName, maybeConfirmed) =>
      call('deleteTeam', () => {
        let name
        let confirmed = true
        if (typeof optionsOrName === 'string') {
          name = optionsOrName
          if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
          else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
            confirmed = maybeConfirmed.confirmed
          }
        } else if (optionsOrName && typeof optionsOrName === 'object') {
          name = optionsOrName.name
          if (optionsOrName.confirmed !== undefined) confirmed = optionsOrName.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm the team action first.')
        if (!state.teams) state.teams = []
        const idx = state.teams.findIndex((t) => t.name === name)
        if (idx === -1) throw new Error(`The team ${name} was not found.`)
        state.teams.splice(idx, 1)
        emit({ topic: 'agents' })
        emit({ topic: 'family' })
        return { ok: true, deleted: name }
      }),

    copyProjectTeam: (optionsOrPath, maybeConfirmed) =>
      call('copyProjectTeam', () => {
        let path
        let confirmed = true
        if (typeof optionsOrPath === 'string') {
          path = optionsOrPath
          if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
          else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
            confirmed = maybeConfirmed.confirmed
          }
        } else if (optionsOrPath && typeof optionsOrPath === 'object') {
          path = optionsOrPath.path
          if (optionsOrPath.confirmed !== undefined) confirmed = optionsOrPath.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm the team action first.')
        emit({ topic: 'agents' })
        emit({ topic: 'family' })
        return { ok: true, copied: { path } }
      }),

    setActiveLanes: (optionsOrLanes, maybeConfirmed) =>
      call('setActiveLanes', () => {
        let lanes
        let confirmed = true
        if (Array.isArray(optionsOrLanes)) {
          lanes = optionsOrLanes
          if (typeof maybeConfirmed === 'boolean') confirmed = maybeConfirmed
          else if (maybeConfirmed && typeof maybeConfirmed === 'object' && maybeConfirmed.confirmed !== undefined) {
            confirmed = maybeConfirmed.confirmed
          }
        } else if (optionsOrLanes && typeof optionsOrLanes === 'object') {
          lanes = optionsOrLanes.lanes
          if (optionsOrLanes.confirmed !== undefined) confirmed = optionsOrLanes.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm the active lanes first.')
        if (!Array.isArray(lanes)) throw new Error('Choose at least one lane.')
        const seen = new Set()
        for (const key of lanes) {
          if (typeof key !== 'string' || !state.lanes.some((l) => l.key === key)) {
            throw new Error(`The lane ${key} is not known.`)
          }
          if (state.lanes.some((l) => l.key === key && l.hidden === true)) {
            throw new Error(`${key} is hidden in this project. Show it in Settings first.`)
          }
          if (seen.has(key)) throw new Error('A lane cannot be listed more than once.')
          seen.add(key)
        }
        state.chosenLanes = true
        for (const lane of state.lanes) {
          lane.active = seen.has(lane.key)
        }
        emit({ topic: 'agents' })
        return { ok: true, lanes: clone(lanes) }
      }),

    reviews: () =>
      call('reviews', () => {
        if (!gitState.branch) throw new Error('The project is not on a branch.')
        return Object.values(reviewState).map((entry) => ({
          ...clone(entry),
          ...(entry.strategy === 'fast-forward'
            ? { base: gitState.branch, baseHead: gitState.head }
            : {
                base: 'main',
                baseHead: gitState.branches.find((b) => b.name === 'main')?.head ?? gitState.head,
              }),
        }))
      }),

    reviewDiff: (lane) =>
      call('reviewDiff', () => {
        const review = typeof lane === 'string' && Object.hasOwn(reviewState, lane) ? reviewState[lane] : null
        if (!review) throw new Error('Choose a lane from the list.')
        return {
          lane: review.lane,
          branch: review.branch,
          head: review.head,
          files: clone(SAMPLE_REVIEW_DIFF_FILES),
          patch: SAMPLE_REVIEW_PATCH,
          truncated: false,
        }
      }),

    mergeReview: (lane, options = {}) =>
      call('mergeReview', () => {
        const review = typeof lane === 'string' && Object.hasOwn(reviewState, lane) ? reviewState[lane] : null
        if (!review) throw new Error('Choose a lane from the list.')
        const confirmed = Object.hasOwn(options, 'confirmed') ? options.confirmed : true
        if (confirmed !== true) throw new Error('Confirm the merge first.')
        const onProject = review.strategy === 'fast-forward'
        if (typeof options.head !== 'string' || !/^[0-9a-fA-F]{40}$/.test(options.head)) {
          throw new Error(
            onProject
              ? 'Send the lane head, destination branch and destination head you read.'
              : 'Send the head you read and a message of one line.'
          )
        }
        if (
          !onProject &&
          (typeof options.message !== 'string' ||
            options.message.length < 1 ||
            options.message.length > 200 ||
            /[\r\n]/.test(options.message))
        ) {
          throw new Error('Send the head you read and a message of one line.')
        }
        if (
          typeof options.base !== 'string' ||
          options.base.trim().length < 1 ||
          options.base.trim() !== options.base ||
          /[\r\n]/.test(options.base) ||
          typeof options.baseHead !== 'string' ||
          !/^[0-9a-fA-F]{40}$/.test(options.baseHead)
        ) {
          throw new Error('Send the destination branch and head you read.')
        }
        const currentBranch = gitState.branch || ''
        if (!currentBranch) throw new Error('The project is not on a branch.')
        const currentHead =
          onProject || currentBranch === 'main'
            ? gitState.head
            : gitState.branches.find((b) => b.name === 'main')?.head ?? ''
        if (currentBranch !== options.base) {
          if (!onProject && options.base === 'main') {
            throw new Error('The main checkout is not on main.')
          }
          throw new Error(`The project is on ${currentBranch} now, not ${options.base}, so refresh reviews first.`)
        }
        if (currentHead !== options.baseHead) {
          throw new Error(`The ${options.base} branch moved since you read it, so refresh reviews first.`)
        }
        if (options.head !== review.head) throw new Error('The lane moved since you read it. Read it again.')
        if (review.checks === 'failed') {
          throw new Error('Checks failed on this head, so the lane was not merged.')
        }
        if (review.dirty) throw new Error('The lane has uncommitted changes.')
        if (review.ahead === 0) throw new Error('Nothing to merge.')
        const commit = onProject ? review.head : SAMPLE_MERGE_COMMIT
        gitState.head = commit
        const branchRow = gitState.branches.find((b) => b.name === currentBranch)
        if (branchRow) branchRow.head = commit
        review.ahead = 0
        review.commits = []
        review.files = 0
        review.added = 0
        review.deleted = 0
        emit({ topic: 'git' })
        return { ok: true, lane: review.lane, branch: review.branch, head: review.head, commit }
      }),

    reviewRewind: (lane) =>
      call('reviewRewind', () => {
        const review = typeof lane === 'string' && Object.hasOwn(reviewState, lane) ? reviewState[lane] : null
        if (!review) throw new Error('Choose a lane from the list.')
        if (review.dirty) return { allowed: false, reason: 'The lane has uncommitted changes, so it was not rewound.' }
        if (review.ahead === 0) return { allowed: false, reason: 'The last run made no commits to drop.' }
        return {
          checkpointHead: SAMPLE_MERGE_COMMIT,
          head: review.head,
          commits: clone(review.commits),
          recoveryRef: `refs/machineroom/recovery/${lane}-sample`,
          files: SAMPLE_REVIEW_DIFF_FILES.map((file) => file.path),
        }
      }),

    rewindReview: (lane, options = {}) =>
      call('rewindReview', () => {
        const review = typeof lane === 'string' && Object.hasOwn(reviewState, lane) ? reviewState[lane] : null
        if (!review) throw new Error('Choose a lane from the list.')
        if (typeof options.expectedHead !== 'string' || !/^[0-9a-fA-F]{40}$/.test(options.expectedHead)) {
          throw new Error('Confirm the rewind first, with the head you read.')
        }
        if (options.expectedHead !== review.head) throw new Error('The lane moved since you read it. Read it again.')
        if (review.dirty) throw new Error('The lane has uncommitted changes, so it was not rewound.')
        if (review.ahead === 0) throw new Error('The last run made no commits to drop.')
        const recoveryRef = `refs/machineroom/recovery/${lane}-sample`
        review.head = SAMPLE_MERGE_COMMIT
        review.ahead = 0
        review.commits = []
        emit({ topic: 'git' })
        return { ok: true, lane, head: SAMPLE_MERGE_COMMIT, recoveryRef, restore: `git reset --keep ${recoveryRef}` }
      }),

    askPlanner: (goal) =>
      call('askPlanner', () => {
        const text = typeof goal === 'string' ? goal.trim() : ''
        if (text.length < 1 || text.length > 2000) throw new Error('Write the goal in 1 to 2000 characters.')
        issueCounter += 1
        const stamp = new Date(now()).toISOString()
        const issue = {
          id: `issue-${issueCounter}`,
          identifier: `JC-${issueCounter}`,
          title: `Plan: ${text.slice(0, 60)}`,
          description: planPrompt({ goal: text, lanes: SAMPLE_LANES, rules: SAMPLE_RULES, ids: parseBriefs(briefsText) }),
          status: 'todo',
          priority: 'medium',
          assigneeAgentId: null,
          parentId: null,
          overrides: null,
          createdAt: stamp,
          updatedAt: stamp,
        }
        state.issues.unshift(issue)
        emit({ topic: 'issues' })
        return { issueId: issue.id, identifier: issue.identifier }
      }),

    plan: (issueId) =>
      call('plan', () => {
        if (!state.issues.some((issue) => issue.id === issueId)) throw new Error('That task no longer exists.')
        return SAMPLE_PLAN
      }),

    acceptPlan: (issueId, ids, planId) =>
      call('acceptPlan', () => {
        if (!state.issues.some((issue) => issue.id === issueId)) throw new Error('That task no longer exists.')
        if (!Array.isArray(ids) || ids.length < 1 || ids.length > 8 || ids.some((id) => typeof id !== 'string' || !id.trim())) {
          throw new Error('Choose 1 to 8 briefs.')
        }
        if (typeof planId !== 'string' || planId !== SAMPLE_PLAN.planId) {
          throw new Error('The plan changed since you read it. Read it again.')
        }
        const clean = ids.map((id) => id.trim())
        const chosen = Object.create(null)
        for (const id of clean) chosen[id] = true
        const planned = Object.create(null)
        for (const brief of SAMPLE_PLAN.briefs) planned[brief.id] = true
        const known = Object.create(null)
        for (const brief of parseBriefs(briefsText)) known[brief.id] = true
        const missing = clean.find((id) => !Object.hasOwn(planned, id) || Object.hasOwn(known, id))
        if (missing) throw new Error(`Brief ${missing} is not in the plan, or has a problem now.`)
        const selected = SAMPLE_PLAN.briefs.filter((brief) => Object.hasOwn(chosen, brief.id))
        if (selected.length > 0) {
          const heading = /^## Briefs from the planner[ \t]*\r?$/m.test(briefsText)
          let base = briefsText
          if (!base.endsWith('\n')) base += '\n'
          if (!base.endsWith('\n\n')) base += '\n'
          const lines = selected.map((brief) => briefMarkdown(brief, SAMPLE_LANES))
          briefsText = `${base}${heading ? '' : '## Briefs from the planner\n\n'}${lines.join('\n\n')}\n`
        }
        return { added: selected.map((brief) => brief.id) }
      }),

    decide: ({ questions } = {}) =>
      call('decide', () => {
        const named = questions !== null && typeof questions === 'object' && !Array.isArray(questions)
        if (!named || Object.keys(questions).length === 0) throw new Error('Send at least one question.')
        throw new Error('No key is set for the decision model.')
      }),

    projects: () =>
      call('projects', () => ({
        current: { ...MOCK_PROJECTS.current },
        recent: MOCK_PROJECTS.recent.map((item) => ({ ...item, sessions: item.sessions.map((s) => ({ ...s })) })),
        folders: MOCK_PROJECTS.folders.map((folder) => ({ ...folder })),
      })),

    openProject: (pathOrOptions, options = {}) =>
      call('openProject', () => {
        let path
        let confirmed = true
        if (typeof pathOrOptions === 'object' && pathOrOptions !== null) {
          path = pathOrOptions.path
          if (pathOrOptions.confirmed !== undefined) confirmed = pathOrOptions.confirmed
        } else {
          path = pathOrOptions
          if (options.confirmed !== undefined) confirmed = options.confirmed
        }
        if (confirmed !== true) throw new Error('Confirm opening the project first.')
        if (typeof path !== 'string' || !path.trim()) throw new Error('Provide an absolute folder path.')
        return { ok: true, restarting: true, path }
      }),

    family: () =>
      call('family', () => {
        const directLanes = state.lanes
          .filter((l) => !l.hidden && !ladder.subs.some((s) => s.lanes.includes(l.key)))
          .map((l) => l.key)
        const mainNode = {
          id: 'orchestrator',
          kind: 'orchestrator',
          label: familyLabels.get('orchestrator') || 'Orchestrator',
          harness: 'claude',
          model: state.orchestratorChat.model,
          effort: null,
          parent: null,
          children: [...ladder.subs.map((s) => s.id), ...directLanes],
          active: true,
          working: state.orchestratorChat.state === 'working',
          custom: false,
        }
        const subNodes = ladder.subs.map((sub) => ({
          id: sub.id,
          kind: 'sub',
          label: familyLabels.get(sub.id) || 'Sub orchestrator',
          harness: sub.harness,
          model: sub.model,
          effort: null,
          parent: 'orchestrator',
          children: sub.lanes.filter((key) => state.lanes.some((l) => l.key === key && !l.hidden)),
          active: true,
          working: false,
          custom: false,
        }))
        const laneNodes = state.lanes.filter((lane) => !lane.hidden).map((lane) => {
          const sub = ladder.subs.find((s) => s.lanes.includes(lane.key))
          return {
            id: lane.key,
            kind: 'lane',
            label: familyLabels.get(lane.key) || 'Code agent',
            harness: lane.harness,
            model: lane.model,
            effort: lane.effort ?? null,
            parent: sub ? sub.id : 'orchestrator',
            children: [],
            active: Boolean(lane.active),
            working: Boolean(lane.working),
            custom: Boolean(lane.custom),
          }
        })
        const sessionHarness = SESSION_TOPS.get(familyTop)
        const sessionNode = sessionHarness ? {
          id: `session:${familyTop}`,
          kind: 'session',
          label: sessionHarness.sessionName ?? `${sessionHarness.name} session`,
          harness: sessionHarness.key,
          model: '',
          effort: null,
          parent: null,
          children: ['orchestrator'],
          active: true,
          working: false,
          custom: false,
        } : null
        if (sessionNode) mainNode.parent = sessionNode.id
        return {
          top: familyTop || 'orchestrator',
          pinned: familyTop !== '',
          mainHasConversation: state.orchestratorChat.messages.length > 0
            || state.orchestratorChat.sessions.some((session) => session.messages?.length > 0),
          nodes: [...(sessionNode ? [sessionNode] : []), mainNode, ...subNodes, ...laneNodes],
          keys: [...keySlots.keys()].sort().map((name) => ({ name })),
          proposals: clone(proposals),
          seats: mockRingRows(),
        }
      }),

    setRingSeats: (options = {}) =>
      call('setRingSeats', () => {
        const { rings, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm the ring seats first.')
        if (!Array.isArray(rings) || rings.length > 2) {
          throw new Error('Seats must be whole numbers from 0, or empty for no limit.')
        }
        const clean = rings.map((row) => (row === null ? null : Number(row)))
        if (clean.some((row) => row !== null && !(Number.isInteger(row) && row >= 0))) {
          throw new Error('Seats must be whole numbers from 0, or empty for no limit.')
        }
        ringSeats = clean
        emit({ topic: 'family' })
        emit({ topic: 'agents' })
        return { ok: true, seats: mockRingRows() }
      }),

    agentDepth: () => call('agentDepth', () => ({ limit: 2, unlocked: false })),

    setAgentLabel: (options = {}) =>
      call('setAgentLabel', () => {
        const { id, label, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm setting the label first.')
        if (typeof label !== 'string' || !label.trim() || label.trim().length > 40) {
          throw new Error('The label must be 1 to 40 characters.')
        }
        familyLabels.set(id, label.trim())
        emit({ topic: 'family' })
        return { ok: true, id, label: label.trim() }
      }),

    setFamilyTop: (options = {}) =>
      call('setFamilyTop', () => {
        const { top, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm putting the agent at the top first.')
        if (top !== '' && top !== 'orchestrator' && !SESSION_TOPS.has(top)) {
          throw new Error('Choose orchestrator or a registered session as the top agent.')
        }
        familyTop = top
        emit({ topic: 'family' })
        emit({ topic: 'agents' })
        return { ok: true, top }
      }),

    keys: () => call('keys', () => [...keySlots.keys()].sort().map((name) => ({ name }))),

    setKey: (options = {}) =>
      call('setKey', () => {
        const { name, value, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm setting the key first.')
        if (typeof name !== 'string' || !/^[A-Za-z0-9 _-]{1,40}$/.test(name)) {
          throw new Error('The key name must be 1 to 40 letters, digits, space, dash or underscore.')
        }
        if (typeof value !== 'string' || value.length < 1 || value.length > 500) {
          throw new Error('The key value must be 1 to 500 characters.')
        }
        keySlots.set(name, value)
        emit({ topic: 'family' })
        return { ok: true, name }
      }),

    deleteKey: (options = {}) =>
      call('deleteKey', () => {
        const { name, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm deleting the key first.')
        if (!keySlots.has(name)) throw new Error(`The key ${name} was not found.`)
        keySlots.delete(name)
        emit({ topic: 'family' })
        return { ok: true, deleted: name }
      }),

    approveProposal: (options = {}) =>
      call('approveProposal', () => {
        const { id, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm approving the proposal first.')
        const index = proposals.findIndex((p) => p.id === id)
        if (index === -1) throw new Error('The proposal was not found.')
        proposals.splice(index, 1)
        emit({ topic: 'family' })
        return { ok: true, approved: id }
      }),

    declineProposal: (options = {}) =>
      call('declineProposal', () => {
        const { id, confirmed = true } = options
        if (confirmed !== true) throw new Error('Confirm declining the proposal first.')
        const index = proposals.findIndex((p) => p.id === id)
        if (index === -1) throw new Error('The proposal was not found.')
        proposals.splice(index, 1)
        emit({ topic: 'family' })
        return { ok: true, declined: id }
      }),

    mcpServers: () => call('mcpServers', () => ({ ok: true, servers: mcpServerState })),

    saveMcpServer: (draft = {}) =>
      call('saveMcpServer', () => {
        if (draft?.confirmed !== true) throw new Error('Confirm saving the MCP server first.')
        const entry = cleanMcpServer(draft)
        const index = mcpServerState.findIndex((item) => item.name === entry.name)
        if (index !== -1 && draft?.create === true) {
          throw new Error(`The MCP server ${entry.name} is already saved.`)
        }
        if (index === -1) {
          if (mcpServerState.length >= 20) throw new Error('At most 20 MCP servers are allowed.')
          mcpServerState.push(entry)
        } else {
          mcpServerState[index] = entry
        }
        emit({ topic: 'mcp' })
        return { ok: true, server: clone(entry), servers: clone(mcpServerState) }
      }),

    deleteMcpServer: ({ name, confirmed = false } = {}) =>
      call('deleteMcpServer', () => {
        if (confirmed !== true) throw new Error('Confirm deleting the MCP server first.')
        const index = mcpServerState.findIndex((entry) => entry.name === name)
        if (index === -1) throw new Error('The MCP server was not found.')
        mcpServerState.splice(index, 1)
        emit({ topic: 'mcp' })
        return { ok: true, deleted: name, servers: clone(mcpServerState) }
      }),

    mcpTools: () =>
      call('mcpTools', () => {
        const on = new Set(mcpServerState.filter((entry) => entry.enabled).map((entry) => entry.name))
        return { ok: true, tools: SAMPLE_MCP_TOOLS.filter((tool) => on.has(tool.server)), errors: [] }
      }),

    callMcpTool: ({ server, tool, arguments: toolArgs = {} } = {}) =>
      call('callMcpTool', () => {
        const serverName = typeof server === 'string' ? server.trim() : ''
        const toolName = typeof tool === 'string' ? tool.trim() : ''
        if (!serverName || !toolName) throw new Error('Choose an MCP server and a tool.')
        const entry = mcpServerState.find((item) => item.name === serverName)
        if (!entry) return { ok: false, result: null, problem: `The MCP server ${serverName} is not saved.` }
        if (!entry.enabled) return { ok: false, result: null, problem: `The MCP server ${serverName} is off.` }
        const found = SAMPLE_MCP_TOOLS.find((item) => item.server === serverName && item.name === toolName)
        if (!found) return { ok: false, result: null, problem: `The server ${serverName} has no tool ${toolName}.` }
        const args = toolArgs && typeof toolArgs === 'object' && !Array.isArray(toolArgs) ? toolArgs : {}
        return {
          ok: true,
          result: {
            content: [{ type: 'text', text: `${toolName} on ${serverName} ran with ${Object.keys(args).length} arguments.` }],
            isError: false,
          },
          problem: null,
        }
      }),

    gitState: () =>
      call('gitState', () => clone(gitState)),

    switchBranch: ({ branch, confirmed = true } = {}) =>
      call('switchBranch', () => {
        if (confirmed !== true) throw new Error('Confirm switching the branch first.')
        if (typeof branch !== 'string' || !branch.trim() || branch.startsWith('-')) {
          throw new Error('That branch does not exist.')
        }
        const found = gitState.branches.find((b) => b.name === branch)
        if (!found) throw new Error('That branch does not exist.')
        if (found.worktree) throw new Error('Another worktree holds that branch.')
        if (gitState.dirty) throw new Error('The checkout has uncommitted changes.')
        gitState.branch = branch
        gitState.detached = false
        gitState.head = found.head
        for (const b of gitState.branches) {
          b.current = b.name === branch
        }
        emit({ topic: 'git' })
        return clone(gitState)
      }),

    createBranch: ({ name, from, confirmed = true } = {}) =>
      call('createBranch', () => {
        if (confirmed !== true) throw new Error('Confirm creating the branch first.')
        if (typeof name !== 'string' || !name.trim() || name.startsWith('-') || name.includes('..') || name.includes(' ')) {
          throw new Error('That branch name is not valid.')
        }
        if (gitState.branches.some((b) => b.name === name)) {
          throw new Error('That branch already exists.')
        }
        if (typeof from !== 'string' || !from.trim() || from.startsWith('-')) {
          throw new Error('Choose a known branch to branch from.')
        }
        const source = gitState.branches.find((b) => b.name === from)
        if (!source) {
          throw new Error('Choose a known branch to branch from.')
        }
        const created = {
          name,
          head: source.head,
          current: false,
          worktree: false,
          upstream: null,
          ahead: null,
          behind: null,
        }
        gitState.branches.push(created)
        gitState.branches.sort((a, b) => a.name.localeCompare(b.name))
        for (const c of gitState.commits) {
          if (c.sha === source.head && !c.refs.includes(name)) {
            c.refs.push(name)
            c.refs.sort()
          }
        }
        emit({ topic: 'git' })
        return clone(gitState)
      }),

    fileInfo: ({ path } = {}) =>
      call('fileInfo', () => {
        const value = typeof path === 'string' ? path.replace(/\\/g, '/') : ''
        if (!value) throw new Error('Send a relative file path.')
        if (value.startsWith('/') || /^[a-zA-Z]:/.test(value) || value.split('/').includes('..')) {
          throw new Error('That path is outside the project.')
        }
        const entry = MOCK_FILE_INFO[value]
        if (!entry) throw new Error('That file was not found.')
        const binary = entry.binary === true
        const text = binary ? '' : entry.text
        return {
          path: value,
          size: binary ? 2048 : new TextEncoder().encode(text).length,
          modified: new Date(now()).toISOString(),
          binary,
          truncated: false,
          text,
        }
      }),

    network: () =>
      call('network', () => ({
        online: networkOnline,
        checkedAt: new Date(now()).toISOString(),
      })),

    storage: () =>
      call('storage', () => {
        const logsBytes = mockStorage.logs.reduce((sum, item) => sum + item.bytes, 0)
        const recordingsBytes = mockStorage.recordings.reduce((sum, item) => sum + item.bytes, 0)
        const conversationsBytes = mockStorage.conversations.reduce((sum, item) => sum + item.bytes, 0)
        const worktreesBytes = mockStorage.worktrees.bytes
        return {
          runsFolder: 'MachineRoom/runs',
          projectRoot: 'MachineRoom',
          kinds: {
            logs: { count: mockStorage.logs.length, bytes: logsBytes },
            recordings: { count: mockStorage.recordings.length, bytes: recordingsBytes },
            conversations: { count: mockStorage.conversations.length, bytes: conversationsBytes },
            worktrees: { count: mockStorage.worktrees.count, bytes: worktreesBytes },
          },
          totalBytes: logsBytes + recordingsBytes + conversationsBytes + worktreesBytes,
          worktrees: clone(mockStorage.worktrees),
        }
      }),

    previewStorageArchive: ({ days } = {}) =>
      call('previewStorageArchive', () => {
        const { cleanDays, cutoffMs, matches, toPreviewItem } = selectMockArchive(days)
        const files = matches.map(toPreviewItem)
        return {
          days: cleanDays,
          cutoff: new Date(cutoffMs).toISOString(),
          count: files.length,
          totalBytes: files.reduce((sum, item) => sum + item.bytes, 0),
          files,
        }
      }),

    archiveStorage: ({ days, files, confirmed = false } = {}) =>
      call('archiveStorage', () => {
        if (confirmed !== true) throw new Error('Confirm the archive before moving files.')
        const { cleanDays, matches, toMovedItem } = selectMockArchive(days)
        const requestedFiles = cleanMockArchiveFiles(files)
        const requestedSet = new Set(requestedFiles)
        const matchedByName = new Map(matches.map((item) => [item.name, item]))
        const movedItems = matches.filter((item) => requestedSet.has(item.name))
        const movedSet = new Set(movedItems)
        mockStorage.logs = mockStorage.logs.filter((item) => !movedSet.has(item))
        mockStorage.recordings = mockStorage.recordings.filter((item) => !movedSet.has(item))
        const moved = movedItems.map(toMovedItem)
        const skipped = requestedFiles
          .filter((name) => !matchedByName.has(name))
          .map((name) => ({ name, reason: 'The file is no longer eligible.' }))
        return {
          ok: true,
          days: cleanDays,
          count: moved.length,
          totalBytes: moved.reduce((sum, item) => sum + item.bytes, 0),
          moved,
          skipped,
        }
      }),

    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },

    emit,

    failNext(name, message = 'The request failed.') {
      failures.set(name, message)
    },
  }

  return client
}
