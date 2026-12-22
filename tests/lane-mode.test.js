import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readAllLanes } from '../server/agents-config.js'
import { readLanes } from '../server/lanes-source.js'
import { commandFor, laneModeProblem, laneReasoningNotice, laneReasoningProblem, laneWithOverrides, parseRunArgs, recordedReasoningFor, runListLine, runRecord } from '../src/briefs/run.js'
import { MODES } from '../src/control/modes.js'
import { makeTempDir } from './helpers/tempRoot.js'

const lanes = JSON.parse(readFileSync(new URL('../docs/agents/lanes.json', import.meta.url), 'utf8'))
const codexAddDirs = (lanes.codex.cli.addDirs ?? []).flatMap((dir) => ['--add-dir', dir])
const RUN_LANE_SCRIPT = fileURLToPath(new URL('../scripts/run-lane.mjs', import.meta.url))
const env = { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', APPDATA: 'C:\\Users\\me\\AppData\\Roaming' }
const prompt = 'Do the task.'
const title = 'lane-T1'

function commandArgs(lane, cli) {
  return commandFor({ lane: { ...lane, cli }, prompt, env, title }).args
}

function writeLaneFile(folder, names) {
  const path = join(folder, 'lanes.json')
  const saved = {}
  for (const name of names) {
    saved[name] = {
      name,
      worktree: join(folder, '.worktrees', name),
      cli: { harness: 'opencode', bin: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' },
    }
  }
  writeFileSync(path, `${JSON.stringify(saved, null, 2)}\n`)
  return path
}

describe('a lane mode leaves the command line alone', () => {
  it('builds the Claude Code command with no mode', () => {
    expect(commandFor({ lane: lanes.claude, prompt, env, title })).toEqual({
      file: 'claude',
      args: ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', 'claude-opus-5-6', '--dangerously-skip-permissions'],
      cwd: lanes.claude.worktree,
    })
  })

  it('builds the OpenCode command with no mode', () => {
    expect(commandFor({ lane: lanes.opencode, prompt, env, title })).toEqual({
      file: 'C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@opencode\\cli\\bin\\opencode.exe',
      args: ['run', '--standalone', '--format', 'json', '--model', 'opencode-go/deepseek-v4.1-flash#max', '--auto', '--title', title, prompt],
      cwd: lanes.opencode.worktree,
    })
  })

  it('builds the Codex command with no mode', () => {
    expect(commandFor({ lane: lanes.codex, prompt, env, title })).toEqual({
      file: 'codex',
      args: ['exec', '--json', '--model', 'gpt-6.2-sol', '--sandbox', 'workspace-write', '--skip-git-repo-check', '-c', 'model_reasoning_effort=high', ...codexAddDirs, prompt],
      cwd: lanes.codex.worktree,
    })
  })

  it('builds the AGY command with no mode', () => {
    expect(commandFor({ lane: lanes.agy, prompt, env, title })).toEqual({
      file: 'C:\\Users\\me\\AppData\\Local\\agy\\bin\\agy.exe',
      args: ['--print', prompt, '--output-format', 'stream-json', '--model', 'gemini-helium-xhigh', '--dangerously-skip-permissions'],
      cwd: lanes.agy.worktree,
    })
  })
})

describe('a lane mode reaches the harness', () => {
  it('gives a Claude lane the permission mode in place of the skip flag', () => {
    expect(commandArgs(lanes.claude, { ...lanes.claude.cli, mode: 'plan' })).toEqual([
      '-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', 'claude-opus-5-6', '--permission-mode', 'plan',
    ])
    expect(commandArgs(lanes.claude, { ...lanes.claude.cli, mode: 'edits' })).toEqual([
      '-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', 'claude-opus-5-6', '--permission-mode', 'acceptEdits',
    ])
    expect(commandArgs(lanes.claude, { ...lanes.claude.cli, mode: 'auto' })).toEqual([
      '-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', 'claude-opus-5-6', '--permission-mode', 'auto',
    ])
  })

  it('keeps the skip flag for a Claude lane in bypass mode', () => {
    expect(commandArgs(lanes.claude, { ...lanes.claude.cli, mode: 'bypass' })).toEqual([
      '-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', 'claude-opus-5-6', '--dangerously-skip-permissions',
    ])
  })

  it('gives a Codex lane in plan mode a read-only sandbox', () => {
    expect(commandArgs(lanes.codex, { ...lanes.codex.cli, mode: 'plan' })).toEqual([
      'exec', '--json', '--model', 'gpt-6.2-sol', '--sandbox', 'read-only', '--skip-git-repo-check', '-c', 'model_reasoning_effort=high', ...codexAddDirs, prompt,
    ])
  })

  it('gives an AGY lane --mode plan', () => {
    expect(commandArgs(lanes.agy, { ...lanes.agy.cli, mode: 'plan' })).toEqual([
      '--print', prompt, '--output-format', 'stream-json', '--model', 'gemini-helium-xhigh', '--mode', 'plan',
    ])
  })
})

describe('laneModeProblem', () => {
  it('refuses ask for a lane', () => {
    expect(laneModeProblem({ cli: { harness: 'claude', mode: 'ask' } }, 'claude')).toBe('A lane run has nobody to ask, so the ask mode is for orchestrators only.')
  })

  it('refuses a mode the harness does not have and names the lane and the list', () => {
    expect(laneModeProblem({ cli: { harness: 'claude', mode: 'nonsense' } }, 'claude')).toBe("The nonsense mode is not one claude's harness has. It has: plan, ask, edits, auto, bypass.")
    expect(laneModeProblem({ cli: { harness: 'codex', mode: 'nonsense' } }, 'codex')).toBe("The nonsense mode is not one codex's harness has. It has: plan, edits, auto, bypass.")
  })

  it('accepts plan and edits for an OpenCode lane', () => {
    expect(laneModeProblem({ cli: { harness: 'opencode', mode: 'plan' } }, 'opencode')).toBe('')
    expect(laneModeProblem({ cli: { harness: 'opencode', mode: 'edits' } }, 'opencode')).toBe('')
  })

  it('refuses every mode for a harness with no list', () => {
    for (const mode of MODES) {
      expect(laneModeProblem({ cli: { harness: 'hermes', mode: mode.id } }, 'hermes')).toBe(`The hermes lane has no permission modes, so it cannot run in ${mode.id} mode.`)
    }
  })

  it('says nothing when the lane names no mode', () => {
    expect(laneModeProblem({ cli: { harness: 'claude' } }, 'claude')).toBe('')
  })
})

describe('a lane mode in the record', () => {
  it('lets --mode win over the lane cli.mode', () => {
    const lane = { ...lanes.claude, cli: { ...lanes.claude.cli, mode: 'plan' } }
    expect(parseRunArgs(['claude', 'T1', '--mode', 'auto']).mode).toBe('auto')
    expect(laneWithOverrides(lane, { mode: 'auto' }).cli.mode).toBe('auto')
    expect(laneWithOverrides(lane, {}).cli.mode).toBe('plan')
    expect(lane.cli.mode).toBe('plan')
  })

  it('keeps mode in the run record only when given', () => {
    const plain = runRecord({ lane: 'claude', briefs: ['T1'] })
    expect(Object.hasOwn(plain, 'mode')).toBe(false)
    const plan = runRecord({ lane: 'claude', briefs: ['T1'], mode: 'plan' })
    expect(plan.mode).toBe('plan')
  })

  it('shows the mode after the model in the run list', () => {
    const record = runRecord({ lane: 'hermes', briefs: ['T1'], model: 'deepseek/deepseek-v4.1-flash-1017', mode: 'plan', startedAt: '2026-10-19T12:00:00.000Z', minutes: 3, exitCode: 0, branch: 'feat/t1' })
    expect(runListLine(record)).toBe('2026-10-19T12:00:00.000Z | hermes | deepseek/deepseek-v4.1-flash-1017 | plan | T1 | 3 min | exit 0 | not reported | feat/t1')
  })

  it('loads a lane file whose entry names a mode in cli', () => {
    const folder = makeTempDir('machine-room-lane-mode-')
    try {
      writeLaneFile(folder, ['opencode'])
      const path = join(folder, 'lanes.json')
      const file = JSON.parse(readFileSync(path, 'utf8'))
      file.opencode.cli.mode = 'auto'
      writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`)
      const all = readAllLanes({ lanesJson: readLanes(folder), runsFolder: join(folder, 'runs') })
      expect(all.opencode.cli.mode).toBe('auto')
      expect(laneModeProblem(all.opencode, 'opencode')).toBe('')
    } finally {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
})

describe('run-lane refuses a bad mode before it starts', () => {
  it('exits non-zero, prints the sentence and makes no folder, lock or worktree', () => {
    const folder = makeTempDir('machine-room-lane-mode-run-')
    try {
      const path = writeLaneFile(folder, ['opencode'])
      const result = spawnSync(process.execPath, [RUN_LANE_SCRIPT, 'opencode', 'T1', '--mode', 'nonsense', '--dry-run'], {
        env: { ...process.env, MACHINEROOM_LANES_FILE: path, MACHINEROOM_RUNS: join(folder, 'runs') },
        encoding: 'utf8',
        timeout: 60000,
      })
      expect(result.status, result.stderr).toBe(1)
      expect(result.stderr).toContain("The nonsense mode is not one opencode's harness has. It has: plan, edits, auto.")
      expect(result.stdout).not.toContain('Dry run, nothing started.')
      expect(existsSync(join(folder, '.worktrees'))).toBe(false)
      expect(existsSync(join(folder, 'runs'))).toBe(false)
      expect(existsSync(join(folder, 'runs', 'opencode.lock'))).toBe(false)
    } finally {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
})

function writeCustomLaneFile(folder, saved) {
  const path = join(folder, 'lanes.json')
  writeFileSync(path, `${JSON.stringify(saved, null, 2)}\n`)
  return path
}

describe('lane reasoning effort', () => {
  it('passes --effort on Claude for valid reasoning or cli.effort and omits it otherwise', () => {
    expect(commandFor({ lane: lanes.claude, prompt, env, title }).args).not.toContain('--effort')
    expect(commandFor({ lane: { ...lanes.claude, reasoning: 'high' }, prompt, env, title }).args).toEqual([
      '-p', prompt, '--output-format', 'stream-json', '--verbose', '--model', 'claude-opus-5-6', '--dangerously-skip-permissions', '--effort', 'high',
    ])
    expect(commandArgs(lanes.claude, { ...lanes.claude.cli, effort: 'xhigh' })).toContain('--effort')
    expect(commandArgs(lanes.claude, { ...lanes.claude.cli, effort: 'xhigh' }).slice(-2)).toEqual(['--effort', 'xhigh'])
    expect(commandFor({ lane: { ...lanes.claude, reasoning: 'low', cli: { ...lanes.claude.cli, effort: 'high' } }, prompt, env, title }).args.slice(-2)).toEqual(['--effort', 'low'])
    expect(commandFor({ lane: { ...lanes.claude, reasoning: 'ultra' }, prompt, env, title }).args).not.toContain('--effort')
    expect(commandFor({ lane: { ...lanes.claude, reasoning: '', cli: { ...lanes.claude.cli, effort: 'high' } }, prompt, env, title }).args).not.toContain('--effort')
  })

  it('validates allowed Claude levels and refuses any other level', () => {
    for (const level of ['low', 'medium', 'high', 'xhigh', 'max']) {
      expect(laneReasoningProblem({ ...lanes.claude, reasoning: level }, 'claude')).toBe('')
    }
    expect(laneReasoningProblem({ ...lanes.claude, reasoning: 'ultra' }, 'claude')).toBe("The ultra reasoning level is not one claude's harness has. It has: low, medium, high, xhigh, max.")
    expect(laneReasoningProblem({ cli: { harness: 'claude', effort: 'ultra' } }, 'claude')).toBe("The ultra reasoning level is not one claude's harness has. It has: low, medium, high, xhigh, max.")
    expect(laneReasoningProblem(lanes.claude, 'claude')).toBe('')
    expect(laneReasoningProblem({ ...lanes.agy, reasoning: 'high' }, 'agy')).toBe('')
  })

  it('warns when a harness ignores reasoning and keeps unused levels out of the record', () => {
    expect(laneReasoningNotice({ ...lanes.agy, reasoning: 'high' }, 'agy')).toBe("The agy lane's harness ignores the high reasoning level.")
    expect(laneReasoningNotice({ cli: { harness: 'agy', effort: 'high' } }, 'agy')).toBe("The agy lane's harness ignores the high reasoning level.")
    expect(laneReasoningNotice(lanes.agy, 'agy')).toBe('')
    expect(laneReasoningNotice({ ...lanes.claude, reasoning: 'high' }, 'claude')).toBe('')
    expect(recordedReasoningFor({ ...lanes.claude, reasoning: 'high' })).toBe('high')
    expect(recordedReasoningFor({ cli: { harness: 'claude', effort: 'xhigh' } })).toBe('xhigh')
    expect(recordedReasoningFor({ ...lanes.claude, reasoning: 'ultra' })).toBeNull()
    expect(recordedReasoningFor(lanes.claude)).toBeNull()
    expect(recordedReasoningFor(lanes.codex)).toBe('high')
    expect(recordedReasoningFor({ ...lanes.agy, reasoning: 'high' })).toBeNull()
    expect(recordedReasoningFor({ cli: { harness: 'agy', effort: 'high' } })).toBeNull()
    expect(recordedReasoningFor({ reasoning: 'max', cli: { harness: 'opencode', model: 'm' } })).toBe('max')
    expect(recordedReasoningFor({ reasoning: 'max', cli: { harness: 'opencode' } })).toBeNull()
  })

  it('refuses a bad Claude reasoning level in run-lane before creating files', () => {
    const folder = makeTempDir('machine-room-claude-effort-bad-')
    try {
      const path = writeCustomLaneFile(folder, {
        claude: { name: 'Claude', worktree: join(folder, '.worktrees', 'claude'), cli: { harness: 'claude', bin: 'claude', model: 'claude-opus-5-6' } },
      })
      const result = spawnSync(process.execPath, [RUN_LANE_SCRIPT, 'claude', 'T1', '--reasoning', 'ultra', '--dry-run'], {
        env: { ...process.env, MACHINEROOM_LANES_FILE: path, MACHINEROOM_RUNS: join(folder, 'runs') },
        encoding: 'utf8',
        timeout: 60000,
      })
      expect(result.status, result.stderr).toBe(1)
      expect(result.stderr).toContain("The ultra reasoning level is not one claude's harness has. It has: low, medium, high, xhigh, max.")
      expect(result.stdout).not.toContain('Dry run, nothing started.')
      expect(existsSync(join(folder, '.worktrees'))).toBe(false)
      expect(existsSync(join(folder, 'runs'))).toBe(false)
    } finally {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })

  it('prints --effort on a Claude dry run from lanes.json and warns on an AGY dry run', () => {
    const folder = makeTempDir('machine-room-effort-dry-')
    try {
      const project = join(folder, 'project')
      mkdirSync(project, { recursive: true })
      const path = writeCustomLaneFile(folder, {
        claude: { name: 'Claude', worktree: join(folder, '.worktrees', 'claude'), cli: { harness: 'claude', bin: 'claude', model: 'claude-opus-5-6', effort: 'high' } },
        agy: { name: 'AGY', worktree: join(folder, '.worktrees', 'agy'), cli: { harness: 'agy', bin: 'agy', model: 'gemini-helium-high' } },
      })
      const claudeRun = spawnSync(process.execPath, [RUN_LANE_SCRIPT, 'claude', '--project', project, '--task', 'Do work.', '--dry-run'], {
        env: { ...process.env, MACHINEROOM_LANES_FILE: path, MACHINEROOM_RUNS: join(folder, 'runs') },
        encoding: 'utf8',
        timeout: 60000,
      })
      expect(claudeRun.status, `${claudeRun.stdout}\n${claudeRun.stderr}`).toBe(0)
      expect(claudeRun.stdout).toContain('"--effort","high"')

      const agyRun = spawnSync(process.execPath, [RUN_LANE_SCRIPT, 'agy', '--project', project, '--task', 'Do work.', '--reasoning', 'high', '--dry-run'], {
        env: { ...process.env, MACHINEROOM_LANES_FILE: path, MACHINEROOM_RUNS: join(folder, 'runs') },
        encoding: 'utf8',
        timeout: 60000,
      })
      expect(agyRun.status, `${agyRun.stdout}\n${agyRun.stderr}`).toBe(0)
      expect(agyRun.stdout).toContain("The agy lane's harness ignores the high reasoning level.")
      expect(agyRun.stdout).not.toContain('--effort')
    } finally {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
})
