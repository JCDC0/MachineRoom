import { expect, it } from 'vitest'
import { indexFor } from '../src/model/fileIndex.js'
import { makeTree, resolveKnown } from '../src/model/paths.js'
import { createPipeline } from '../src/model/pipeline.js'

const agent = { id: 'h1', key: 'hermes', name: 'Hermes', parser: 'hermes' }
const files = Array.from({ length: 10 }, (_, index) => `src/file-${index}.js`)

function makePipeline() {
  return createPipeline({ agents: [agent], tree: makeTree({ root: 'demo', files }) })
}

function read(pipeline, seq, name) {
  return pipeline.push({
    type: 'heartbeat.run.log',
    createdAt: new Date(seq * 1000).toISOString(),
    payload: {
      agentId: agent.id, runId: 'run-1', stream: 'stdout', seq,
      chunk: `  \u250a \ud83d\udcd6 read      ${name}  1.2s\n`,
    },
  }).find((activity) => activity.type === 'tool.start')
}

it('drops removed files and folders from warmed indexes and active parsers', () => {
  const pipeline = makePipeline()
  const { context } = pipeline
  pipeline.warm()
  for (let index = 0; index < 1000; index += 1) {
    const name = `temp-${index}.js`
    const path = `build/run-${index}/${name}`
    pipeline.learn([path])
    pipeline.replace([...files.slice(0, -1), path])
    if (index === 0) expect(read(pipeline, 1, name)?.label).toBe(`read ${path}`)
    pipeline.replace(files)
    expect(indexFor(context.files).size).toBe(10)
    expect(indexFor(context.dirs).size).toBe(2)
  }
  expect(resolveKnown('temp-0.js', context.files)).toBe('temp-0.js')
  expect(resolveKnown('temp-999.js', context.files)).toBe('temp-999.js')
  expect(read(pipeline, 2, 'temp-0.js')?.label).toBe('read temp-0.js')
  expect(read(pipeline, 3, 'file-0.js')?.label).toBe('read src/file-0.js')
})

it('evicts the oldest touch paths and their unused folders at 2000 learned paths', () => {
  const pipeline = makePipeline()
  const { context } = pipeline
  const learned = Array.from({ length: 2001 }, (_, index) => `touch-${index}/file-${index}.txt`)
  pipeline.learn(learned.slice(0, -1))
  pipeline.learn([learned.at(-1)])
  expect(indexFor(context.files).size).toBe(2010)
  expect(indexFor(context.dirs).size).toBe(2002)
  expect(indexFor(context.dirs).has('touch-0')).toBe(false)
  expect(resolveKnown('file-0.txt', context.files)).toBe('file-0.txt')
  expect(resolveKnown('file-1.txt', context.files)).toBe(learned[1])
  expect(resolveKnown('file-2000.txt', context.files)).toBe(learned[2000])
  expect(resolveKnown('file-0.js', context.files)).toBe(files[0])
})

it('resets learned paths and folders while keeping the current tree', () => {
  const pipeline = makePipeline()
  const next = ['retained/final.js']
  pipeline.replace(next)
  pipeline.learn(['draft/staged.js'])
  expect(read(pipeline, 1, 'staged.js')?.label).toBe('read draft/staged.js')
  pipeline.reset()
  expect(pipeline.context.files).toEqual(next)
  expect(pipeline.context.dirs).toEqual(['', 'retained'])
  expect(resolveKnown('staged.js', pipeline.context.files)).toBe('staged.js')
  expect(read(pipeline, 1, 'final.js')?.label).toBe('read retained/final.js')
})

it('keeps a delta file through a reset and 3000 later touches', () => {
  const pipeline = makePipeline()
  const path = 'added/only-delta.js'
  pipeline.learn([path])
  expect(read(pipeline, 1, 'only-delta.js')?.label).toBe(`read ${path}`)
  pipeline.applyDelta([path], [])
  pipeline.reset()
  expect(read(pipeline, 1, 'only-delta.js')?.label).toBe(`read ${path}`)

  pipeline.learn(Array.from({ length: 3000 }, (_, index) => `draft/file-${index}.txt`))
  expect(read(pipeline, 2, 'only-delta.js')?.label).toBe(`read ${path}`)
  expect(read(pipeline, 3, 'file-0.txt')?.label).toBe('read file-0.txt')
})

it('stops resolving a removed delta file in an active parser', () => {
  const pipeline = makePipeline()
  const path = 'added/only-delta.js'
  const other = 'other/only-delta.js'
  pipeline.warm()
  pipeline.applyDelta([path])
  expect(read(pipeline, 1, 'only-delta.js')?.label).toBe(`read ${path}`)
  pipeline.learn([other, path])
  expect(resolveKnown('only-delta.js', pipeline.context.files)).toBe('only-delta.js')

  pipeline.applyDelta([], [path, files[0]])
  expect(read(pipeline, 2, 'only-delta.js')?.label).toBe(`read ${other}`)
  expect(read(pipeline, 3, 'file-0.js')?.label).toBe('read file-0.js')
  expect(pipeline.context.dirs).not.toContain('added')
  expect(pipeline.context.dirs).toContain('src')
})

it('keeps shared and explicitly empty folders when removal first needs the tree counts', () => {
  const base = 'shared/deep/base.js'
  const delta = 'shared/deep/delta.js'
  const tree = makeTree({ root: 'demo', files: [base] })
  tree.dirs.push('empty')
  const pipeline = createPipeline({ agents: [agent], tree })
  pipeline.warm()
  pipeline.learn(['shared/deep/one.js', 'shared/deep/two.js', 'empty/draft.js'])

  pipeline.applyDelta([], ['shared/deep/one.js'])
  pipeline.applyDelta([delta], [base])
  pipeline.reset()
  expect(pipeline.context.files).toEqual([delta])
  expect(pipeline.context.dirs).toEqual(['', 'shared', 'shared/deep', 'empty'])

  pipeline.applyDelta([], [delta])
  expect(pipeline.context.dirs).toEqual(['', 'empty'])
})

it('evicts one learned path in under 20 ms with 40000 tree files', () => {
  const base = Array.from({ length: 40000 }, (_, index) => `base/dir-${index}/file-${index}.js`)
  const pipeline = createPipeline({ agents: [agent], tree: makeTree({ root: 'demo', files: base }) })
  pipeline.warm()
  pipeline.learn(Array.from({ length: 2000 }, (_, index) => `draft-${index}/file-${index}.txt`))

  const started = performance.now()
  pipeline.learn(['draft/new.txt'])
  const elapsed = performance.now() - started

  expect(elapsed).toBeLessThan(20)
  expect(read(pipeline, 1, 'file-0.txt')?.label).toBe('read file-0.txt')
  expect(read(pipeline, 2, 'new.txt')?.label).toBe('read draft/new.txt')
  expect(read(pipeline, 3, 'file-0.js')?.label).toBe(`read ${base[0]}`)
  expect(pipeline.context.dirs).not.toContain('draft-0')
  expect(pipeline.context.dirs).toContain('draft-1')
})

it('removes a base file in a shared folder in under 20 ms with 40000 tree files', () => {
  const base = Array.from({ length: 40000 }, (_, index) => `base/dir-${index}/file-${index}.js`)
  base.push('base/dir-0/other.js')
  const tree = makeTree({ root: 'demo', files: base })
  tree.dirs.push('empty')
  const pipeline = createPipeline({ agents: [agent], tree })
  pipeline.warm()

  const started = performance.now()
  pipeline.applyDelta([], [base[0]])
  const elapsed = performance.now() - started

  expect(elapsed).toBeLessThan(20)
  expect(pipeline.context.files).not.toContain(base[0])
  expect(pipeline.context.files).toContain('base/dir-0/other.js')
  expect(pipeline.context.dirs).toContain('base/dir-0')
  expect(pipeline.context.dirs).toContain('empty')
})

it('credits a top-level folder to the root, not to a folder named like its prefix', () => {
  const pipeline = createPipeline({ agents: [], tree: { rootName: 'demo', files: ['sr/x.js', 'src/a.js'], dirs: ['', 'sr', 'src'] } })
  pipeline.applyDelta([], ['sr/x.js'])
  expect(pipeline.context.dirs).not.toContain('sr')
  expect(pipeline.context.dirs).toContain('src')
  expect(pipeline.context.dirs).toContain('')
})

it('counts duplicate snapshot entries once when removal starts before warmup', () => {
  const tree = { rootName: 'demo', files: ['src/a.js', 'src/a.js'], dirs: ['', 'src', 'src', 'empty'] }
  const pipeline = createPipeline({ agents: [], tree })
  pipeline.applyDelta([], ['src/a.js'])
  expect(pipeline.context.dirs).toEqual(['', 'empty'])

  pipeline.replace(['src/a.js', 'src/b.js'])
  pipeline.applyDelta([], ['src/a.js'])
  expect(pipeline.context.files).toEqual(['src/b.js'])
  expect(pipeline.context.dirs).toEqual(['', 'src'])
})
