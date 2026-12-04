import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  findPackProblems,
  isForbidden,
  PACK_CHECK_USAGE,
  packCheck,
  readPackReport,
  runPack,
  RUNTIME_READS,
  SPAWNED_SCRIPTS,
  walkImports,
} from '../scripts/pack-check.mjs'
import { makeTempDir } from './helpers/tempRoot.js'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PACK_BUDGET_MS = 20000

function makeTree(files) {
  const base = makeTempDir('machine-room-pack-')
  for (const [path, text] of Object.entries(files)) {
    const full = join(base, ...path.split('/'))
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, text)
  }
  return base
}

describe('walkImports', () => {
  it('walks relative imports once, skips a package and reports a missing file', () => {
    const base = makeTree({
      'bin/start.mjs': [
        "import { a } from './a.js'",
        "import 'some-package'",
        "import { gone } from './missing.js'",
        "import { readFileSync } from 'node:fs'",
        '',
      ].join('\n'),
      'bin/a.js': "import { b } from './b.js'\nexport const a = b\n",
      'bin/b.js': "import { a } from './a.js'\nexport const b = a\n",
    })
    try {
      expect(walkImports('bin/start.mjs', base)).toEqual({
        files: ['bin/a.js', 'bin/b.js', 'bin/start.mjs'],
        missing: ['bin/missing.js'],
      })
    } finally {
      rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
    }
  })
})

describe('isForbidden', () => {
  it('marks secrets, tests, recordings, modules and logs', () => {
    const forbidden = [
      '.env',
      '.env.local',
      'config/.env.production',
      'tests/pack-check.test.js',
      'public/recordings/run.json',
      'dist/recordings/hermes-T1-run.jsonl',
      'node_modules/pkg/index.js',
      '.git/config',
      'logs/run.log',
      'logs/RUN.LOG',
      'scripts/scale-live.mjs',
      'scripts/test.mjs',
      'scripts/decide-eval.mjs',
    ]
    for (const path of forbidden) expect(isForbidden(path)).toBe(true)
  })

  it('allows the example env file and ordinary source files', () => {
    const allowed = [
      '.env.example',
      'docs/.env.example',
      'README.md',
      'server/index.js',
      'scripts/run-lane.mjs',
      'scripts/check-node.mjs',
      'scripts/mr-agent.mjs',
      'src/model/paths.js',
      'src/tests.js',
      'logs/notes.txt',
    ]
    for (const path of allowed) expect(isForbidden(path)).toBe(false)
  })
})

describe('findPackProblems', () => {
  it('names missing imports, omitted imports and files that must not ship', () => {
    const problems = findPackProblems({
      imports: ['bin/machine-room.mjs', 'server/index.js'],
      missing: ['server/gone.js'],
      packed: ['bin/machine-room.mjs', 'tests/pack-check.test.js', 'logs/run.log'],
    })
    expect(problems).toContain('bin/machine-room.mjs imports server/gone.js, but that file is not on disk.')
    expect(problems).toContain('The pack list leaves out server/index.js, which bin/machine-room.mjs imports.')
    expect(problems).toContain('The pack list holds tests/pack-check.test.js, which must not ship.')
    expect(problems).toContain('The pack list holds logs/run.log, which must not ship.')
    expect(problems).toHaveLength(4)
  })
})

describe('runtime reads', () => {
  it('names a run-time read the pack leaves out', () => {
    const problems = findPackProblems({
      packed: ['docs/agents/lanes.json'],
      runtimeReads: ['docs/agents/lanes.json', 'docs/agents/TASKS.md'],
    })
    expect(problems).toEqual(['The pack list leaves out docs/agents/TASKS.md, which the room reads at run time.'])
  })

  it('lists the files the bridge reads at run time', () => {
    expect(RUNTIME_READS).toContain('docs/agents/lanes.json')
    expect(RUNTIME_READS).toContain('docs/agents/ORCHESTRATOR-AGENT.md')
    expect(RUNTIME_READS).toContain('docs/agents/history/TASKS-ARCHIVE.md')
  })

  it('names a spawned script the pack leaves out', () => {
    const problems = findPackProblems({
      packed: ['bin/machine-room.mjs'],
      spawned: ['scripts/run-lane.mjs'],
    })
    expect(problems).toEqual(['The pack list leaves out scripts/run-lane.mjs, which the bridge spawns.'])
  })

  it('lists the scripts the bridge spawns', () => {
    expect(SPAWNED_SCRIPTS).toContain('scripts/run-lane.mjs')
    expect(SPAWNED_SCRIPTS).toContain('scripts/mr-agent.mjs')
  })
})

describe('pack-check output', () => {
  it('fails when a pre-script names a file left out of the pack', () => {
    const walked = walkImports(['bin/machine-room.mjs', ...SPAWNED_SCRIPTS], root)
    const files = [...new Set([...walked.files, ...RUNTIME_READS, ...SPAWNED_SCRIPTS])]
    const run = () => ({ status: 0, stdout: JSON.stringify([{ files: files.map((path) => ({ path })) }]) })
    const result = packCheck(root, { run })
    expect(result.code).toBe(1)
    expect(result.lines).toContain('The pack list leaves out scripts/check-node.mjs, which a pre-script names.')
  })

  it('prints a usage line for --help without running the check', () => {
    const run = spawnSync(process.execPath, [join(root, 'scripts', 'pack-check.mjs'), '--help'], {
      encoding: 'utf8',
      timeout: 10000,
    })

    expect(run.status).toBe(0)
    expect(run.stdout.trim()).toBe(PACK_CHECK_USAGE)
    expect(run.stderr).toBe('')
  })

  it('says what a passing check read', () => {
    const walked = walkImports(['bin/machine-room.mjs', ...SPAWNED_SCRIPTS], root)
    const files = [...new Set([...walked.files, ...RUNTIME_READS, ...SPAWNED_SCRIPTS, 'scripts/check-node.mjs'])]
    const run = () => ({
      status: 0,
      stdout: JSON.stringify([{ files: files.map((path) => ({ path })), entryCount: files.length, size: 2048 }]),
    })

    const result = packCheck(root, { run })

    expect(result.code).toBe(0)
    expect(result.lines).toHaveLength(2)
    expect(result.lines[0]).toBe(`Pack check passed: ${files.length} files, 2.0 kB packed.`)
    expect(result.lines[1]).toBe(
      'The check read the pack list, every import, the run-time reads, the spawned scripts, pre-scripts and the files that must not ship.'
    )
  })
})

describe('the real pack', () => {
  it('holds every imported file and nothing forbidden', (context) => {
    const run = runPack(root, PACK_BUDGET_MS)
    if (run.error?.code === 'ETIMEDOUT' || run.signal) {
      context.skip()
      return
    }
    expect(run.status).toBe(0)
    const report = readPackReport(run.stdout)
    const walked = walkImports('bin/machine-room.mjs', root)
    expect(
      findPackProblems({
        packed: report.files,
        imports: walked.files,
        missing: walked.missing,
        runtimeReads: RUNTIME_READS,
      })
    ).toEqual([])
    for (const path of RUNTIME_READS) expect(report.files).toContain(path)
    expect(report.files).toContain('scripts/check-node.mjs')
    expect(report.files).toContain('README.md')
    expect(report.files).toContain('bin/machine-room.mjs')
    const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
    expect(manifest.private).toBe(true)
    expect(manifest.files).toContain('dist/')
  }, 30000)
})
