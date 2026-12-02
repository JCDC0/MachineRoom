import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { HUB_CENTER } from '../src/engine/hub.js'
import {
  GIT_BASE_STEP,
  GIT_HIT_MARGIN,
  GIT_LEAN_STEP,
  GIT_MAX_LABELS,
  GIT_MAX_WIDTH,
  GIT_ROOT_GAP,
  GIT_START,
  createGitTree,
  layoutGitTree,
  mergeGitLabels,
} from '../src/engine/gitTree.js'

const context2d = {
  font: '',
  textAlign: '',
  textBaseline: '',
  fillStyle: '',
  strokeStyle: '',
  globalAlpha: 1,
  letterSpacing: '',
  measureText: (text) => ({ width: String(text).length * 10 }),
  clearRect: () => {},
  fillRect: () => {},
  strokeRect: () => {},
  fillText: () => {},
}

let saved

beforeAll(() => {
  saved = globalThis.document
  globalThis.document = {
    createElement: () => ({ width: 0, height: 0, style: {}, getContext: () => context2d, append: () => {}, setAttribute: () => {}, remove: () => {} }),
  }
})

afterAll(() => {
  globalThis.document = saved
})

function commit(sha, parents = [], time = 0, refs = []) {
  return { sha, parents, subject: sha, time, refs }
}

function bySha(layout) {
  return Object.fromEntries(layout.commits.map((item) => [item.sha, item]))
}

function linearCommits(count) {
  const list = []
  for (let index = count - 1; index >= 0; index -= 1) {
    list.push(commit(`c${index}`, index > 0 ? [`c${index - 1}`] : [], index))
  }
  return list
}

describe('layoutGitTree', () => {
  it('stands beneath the root card on the hub axis', () => {
    expect(GIT_START.x).toBe(HUB_CENTER.x)
    expect(GIT_START.z).toBe(HUB_CENTER.z)
    expect(GIT_START.y).toBe(0)
    expect(GIT_ROOT_GAP).toBe(120)
    expect(GIT_MAX_WIDTH).toBe(1400)
  })

  it('draws a linear history along the trunk with the newest on the right', () => {
    const commits = linearCommits(3)
    const layout = layoutGitTree(commits, [{ name: 'main', head: 'c2', current: true }])
    const places = bySha(layout)
    expect(layout.commits).toHaveLength(3)
    for (const place of layout.commits) {
      expect(place.y).toBe(GIT_START.y)
      expect(place.z).toBe(GIT_START.z)
      expect(place.trunk).toBe(true)
    }
    expect(places.c2.x).toBeGreaterThan(places.c1.x)
    expect(places.c1.x).toBeGreaterThan(places.c0.x)
    expect(places.c2.x).toBe(GIT_START.x + layout.step)
    expect(places.c0.x).toBe(GIT_START.x - layout.step)
    expect(places.c2.x).toBeCloseTo(GIT_START.x + layout.width / 2, 6)
    expect(places.c0.x).toBeCloseTo(GIT_START.x - layout.width / 2, 6)
    expect(layout.headSha).toBe('c2')
    expect(layout.headIndex).toBe(0)
    expect(layout.links).toHaveLength(2)
    expect(layout.links.every((link) => link.trunk)).toBe(true)
    expect(layout.width).toBeGreaterThan(0)
    expect(layout.width).toBeLessThanOrEqual(GIT_MAX_WIDTH)
    expect(layout.labels[0]).toMatchObject({ name: 'main', current: true })
    expect(layout.labels[0].x).toBe(places.c2.x)
    expect(layout.labels[0].y).toBeGreaterThan(places.c2.y)
    expect(layout.labels[0].z).toBe(places.c2.z)
  })

  it('leans another branch out below the trunk from the commit where it leaves', () => {
    const commits = [
      commit('c2', ['c1'], 4),
      commit('f2', ['c1'], 3),
      commit('c1', [], 1),
    ]
    const layout = layoutGitTree(commits, [
      { name: 'feature', head: 'f2', current: false },
      { name: 'main', head: 'c2', current: true },
    ])
    const places = bySha(layout)
    expect(places.c2.x).toBe(GIT_START.x + layout.step)
    expect(places.c2.y).toBe(GIT_START.y)
    expect(places.c2.z).toBe(GIT_START.z)
    expect(places.c1.x).toBe(GIT_START.x - layout.step)
    expect(places.c1.y).toBe(GIT_START.y)
    expect(places.c1.z).toBe(GIT_START.z)
    expect(places.f2.x).toBe(GIT_START.x)
    expect(places.f2.y).toBeLessThan(GIT_START.y)
    expect(places.f2.z).toBeCloseTo(GIT_START.z, 6)
    expect(places.f2.trunk).toBe(false)
    expect(layout.links.some((link) => link.sha === 'f2' && link.parent === 'c1')).toBe(true)
    expect(layout.tips.map((tip) => tip.name)).toEqual(['main', 'feature'])
    expect(layout.labels.map((label) => label.name)).toEqual(['main', 'feature'])
    const featureLabel = layout.labels.find((label) => label.name === 'feature')
    expect(featureLabel.x).toBe(places.f2.x)
    expect(featureLabel.y).toBeGreaterThan(places.f2.y)
    expect(featureLabel.z).toBe(places.f2.z)
  })

  it('gives every other branch its angle in name order over the half circle below the trunk', () => {
    const commits = [
      commit('c2', ['c1'], 5),
      commit('a1', ['c1'], 4),
      commit('b1', ['c1'], 3),
      commit('c1', [], 1),
    ]
    const layout = layoutGitTree(commits, [
      { name: 'beta', head: 'b1', current: false },
      { name: 'alpha', head: 'a1', current: false },
      { name: 'main', head: 'c2', current: true },
    ])
    const places = bySha(layout)
    expect(places.a1.x).toBeGreaterThan(GIT_START.x)
    expect(places.b1.x).toBeLessThan(GIT_START.x)
    expect(places.a1.y).toBeLessThan(GIT_START.y)
    expect(places.b1.y).toBeLessThan(GIT_START.y)
    expect(places.a1.z).toBeGreaterThan(GIT_START.z)
    expect(places.b1.z).toBeLessThan(GIT_START.z)
    expect(places.a1.y).toBeCloseTo(places.b1.y, 6)
    expect(layout.tips.find((tip) => tip.name === 'alpha').angle).toBeCloseTo(Math.PI / 4, 6)
    expect(layout.tips.find((tip) => tip.name === 'beta').angle).toBeCloseTo((Math.PI * 3) / 4, 6)
  })

  it('draws every parent of a merge, the second parent off the trunk', () => {
    const commits = [
      commit('m2', ['m1', 'f1'], 5),
      commit('m1', ['c1'], 4),
      commit('f1', ['c1'], 3),
      commit('c1', [], 1),
    ]
    const layout = layoutGitTree(commits, [
      { name: 'feature', head: 'f1', current: false },
      { name: 'main', head: 'm2', current: true },
    ])
    const places = bySha(layout)
    expect(layout.links).toHaveLength(4)
    expect(layout.links.some((link) => link.sha === 'm2' && link.parent === 'f1')).toBe(true)
    expect(places.m2.y).toBe(GIT_START.y)
    expect(places.m1.y).toBe(GIT_START.y)
    expect(places.c1.y).toBe(GIT_START.y)
    expect(places.m2.z).toBe(GIT_START.z)
    expect(places.m1.z).toBe(GIT_START.z)
    expect(places.c1.z).toBe(GIT_START.z)
    expect(places.m2.x).toBeGreaterThan(places.m1.x)
    expect(places.m1.x).toBeGreaterThan(places.c1.x)
    expect(places.f1.trunk).toBe(false)
    expect(places.f1.y).toBeLessThan(GIT_START.y)
    expect(layout.labels[0]).toMatchObject({ name: 'main', current: true })
    expect(layout.labels.map((label) => label.name)).toContain('feature')
  })

  it('builds a detached checkout trunk from the head it stands on', () => {
    const commits = [
      commit('c4', ['c3'], 5),
      commit('c3', ['c2'], 4),
      commit('c2', ['c1'], 3),
      commit('c1', [], 1),
    ]
    const layout = layoutGitTree(commits, [{ name: 'main', head: 'c4', current: false }], 'c2')
    const places = bySha(layout)
    expect(layout.headSha).toBe('c2')
    expect(layout.headIndex).toBe(2)
    expect(places.c2.trunk).toBe(true)
    expect(places.c1.trunk).toBe(true)
    expect(places.c3.trunk).toBe(false)
    expect(places.c4.trunk).toBe(false)
  })

  it('starts a branch that forks from another branch beside that commit', () => {
    const commits = [
      commit('b2b', ['b1b'], 5),
      commit('b1b', ['b1a'], 4),
      commit('b1a', ['root'], 3),
      commit('root', [], 1),
    ]
    const layout = layoutGitTree(commits, [
      { name: 'alpha', head: 'b1b', current: false },
      { name: 'beta', head: 'b2b', current: false },
      { name: 'main', head: 'root', current: true },
    ])
    const places = bySha(layout)
    expect(places.b2b.trunk).toBe(false)
    expect(places.b2b.x).toBe(places.b1b.x + layout.step)
    expect(places.b2b.x).toBeGreaterThan(places.root.x)
    expect(places.b2b.y).toBeLessThan(GIT_START.y)
    expect(layout.links.some((link) => link.sha === 'b2b' && link.parent === 'b1b')).toBe(true)
  })

  it('places leftover commits oldest first so a parent has a place before its child', () => {
    const commits = [
      commit('m2', ['m1', 'a2'], 6),
      commit('m1', ['base'], 5),
      commit('a2', ['z1'], 4),
      commit('z1', ['base'], 3),
      commit('base', [], 1),
    ]
    const layout = layoutGitTree(commits, [{ name: 'main', head: 'm2', current: true }])
    const places = bySha(layout)
    expect(Number.isFinite(places.z1.x)).toBe(true)
    expect(Number.isFinite(places.a2.x)).toBe(true)
    expect(places.z1.x).toBeLessThan(places.a2.x)
    expect(places.z1.z).toBeGreaterThan(places.a2.z)
    expect(layout.links.some((link) => link.sha === 'a2' && link.parent === 'z1')).toBe(true)
  })

  it('lays a linear history at the base step with the newest on the right', () => {
    const commits = [
      commit('c3', ['c2'], 6),
      commit('f2', ['f1'], 5),
      commit('f1', ['c2'], 4),
      commit('c2', ['c1'], 3),
      commit('c1', [], 1),
    ]
    const layout = layoutGitTree(commits, [
      { name: 'feature', head: 'f2', current: false },
      { name: 'main', head: 'c3', current: true },
    ])
    const places = bySha(layout)
    expect(layout.step).toBe(GIT_BASE_STEP)
    expect(layout.width).toBe(GIT_BASE_STEP * 4)
    expect(layout.headSha).toBe('c3')
    expect(layout.headIndex).toBe(0)
    expect(places.c3).toMatchObject({ x: GIT_START.x + 2 * GIT_BASE_STEP, y: 0, level: 4, trunk: true })
    expect(places.c2).toMatchObject({ x: GIT_START.x - GIT_BASE_STEP, y: 0, level: 1, trunk: true })
    expect(places.c1).toMatchObject({ x: GIT_START.x - 2 * GIT_BASE_STEP, y: 0, level: 0, trunk: true })
    expect(places.f2).toMatchObject({ x: GIT_START.x + GIT_BASE_STEP, y: -2 * GIT_LEAN_STEP, level: 3, trunk: false })
    expect(places.f1).toMatchObject({ x: GIT_START.x, y: -GIT_LEAN_STEP, level: 2, trunk: false })
    expect(places.f2.z).toBeCloseTo(GIT_START.z, 6)
    expect(places.f1.z).toBeCloseTo(GIT_START.z, 6)
    expect(layout.links).toHaveLength(4)
  })

  it('gives an empty history an empty tree beneath the root card', () => {
    const layout = layoutGitTree([], [])
    expect(layout.start.x).toBe(GIT_START.x)
    expect(layout.start.y).toBe(GIT_START.y)
    expect(layout.start.z).toBe(GIT_START.z)
    expect(layout.commits).toEqual([])
    expect(layout.links).toEqual([])
    expect(layout.tips).toEqual([])
    expect(layout.labels).toEqual([])
    expect(layout.width).toBe(0)
    expect(layout.step).toBe(0)
    expect(layout.headSha).toBe(null)
    expect(layout.headIndex).toBe(-1)
  })

  it('keeps 200 commits within the width cap by shrinking the step', () => {
    const commits = linearCommits(200)
    const layout = layoutGitTree(commits, [{ name: 'main', head: 'c199', current: true }])
    const places = bySha(layout)
    const left = Math.min(...layout.commits.map((place) => place.x))
    const right = Math.max(...layout.commits.map((place) => place.x))
    expect(layout.commits).toHaveLength(200)
    expect(places.c199.x).toBe(right)
    expect(right - left).toBeLessThanOrEqual(GIT_MAX_WIDTH + 1e-9)
    expect(right).toBeCloseTo(GIT_START.x + GIT_MAX_WIDTH / 2, 6)
    expect(left).toBeCloseTo(GIT_START.x - GIT_MAX_WIDTH / 2, 6)
    expect(layout.width).toBeCloseTo(GIT_MAX_WIDTH, 6)
    expect(layout.step).toBeLessThan(GIT_BASE_STEP)
    expect(layout.headIndex).toBe(0)
    expect(layout.commits.every((place) => place.y === GIT_START.y && place.z === GIT_START.z)).toBe(true)
  })

  it('gives the same places for the same input', () => {
    const commits = [
      commit('m2', ['m1', 'f1'], 5),
      commit('m1', ['c1'], 4),
      commit('f1', ['c1'], 3),
      commit('c1', [], 1),
    ]
    const branches = [
      { name: 'feature', head: 'f1', current: false },
      { name: 'main', head: 'm2', current: true },
    ]
    expect(layoutGitTree(commits, branches)).toEqual(layoutGitTree(commits, branches))
  })

  it('merges five labels on neighbouring commits into one that names the count', () => {
    const commits = linearCommits(6)
    const branches = [{ name: 'main', head: 'c5', current: true }]
    for (let index = 1; index <= 4; index += 1) branches.push({ name: `lane-${index}`, head: `c${index}`, current: false })
    const layout = layoutGitTree(commits, branches)

    expect(layout.labels).toHaveLength(1)
    expect(layout.labels[0]).toMatchObject({ name: 'main +4', count: 5, current: true })
    expect(layout.labels[0].names).toEqual(['main', 'lane-4', 'lane-3', 'lane-2', 'lane-1'])
    expect(layout.labels[0].title).toBe('main, lane-4, lane-3, lane-2, lane-1')
  })

  it('keeps labels far apart separate', () => {
    const commits = linearCommits(20)
    const branches = [
      { name: 'main', head: 'c19', current: true },
      { name: 'old', head: 'c0', current: false },
    ]
    const layout = layoutGitTree(commits, branches)

    expect(layout.labels).toHaveLength(2)
    expect(layout.labels.map((label) => label.name)).toEqual(['main', 'old'])
    expect(layout.labels.every((label) => label.count === 1 && label.title === label.name)).toBe(true)
  })

  it('counts every label it cannot show past the cap', () => {
    const labels = Array.from({ length: GIT_MAX_LABELS + 3 }, (_, index) => ({
      name: `lane-${String(index).padStart(2, '0')}`,
      sha: `s${index}`,
      current: index === 0,
      x: index * 1000,
      y: 0,
      z: 0,
    }))
    const merged = mergeGitLabels(labels)

    expect(merged).toHaveLength(GIT_MAX_LABELS)
    expect(merged[0].current).toBe(true)
    const last = merged.at(-1)
    expect(last.count).toBe(4)
    expect(last.name).toBe('lane-11 +3')
    expect(last.names).toEqual(['lane-11', 'lane-12', 'lane-13', 'lane-14'])
    for (const index of [11, 12, 13, 14]) expect(last.title).toContain(`lane-${index}`)
  })

  it('gives the same merged labels for the same input', () => {
    const labels = Array.from({ length: 5 }, (_, index) => ({
      name: `lane-${index}`,
      sha: `s${index}`,
      current: index === 0,
      x: index * 60,
      y: 0,
      z: 0,
    }))
    expect(mergeGitLabels(labels)).toEqual(mergeGitLabels(labels))
    expect(mergeGitLabels([])).toEqual([])
  })

})

function disposals(scene) {
  const owners = new Set()
  scene.traverse((object) => {
    if (object.geometry && !object.isSprite) owners.add(object.geometry)
    if (object.material) owners.add(object.material)
    if (object.material?.map) owners.add(object.material.map)
  })
  const freed = new Set()
  for (const owner of owners) owner.addEventListener('dispose', () => freed.add(owner))
  return { owners, freed }
}

function sampleState() {
  return {
    git: true,
    branch: 'main',
    detached: false,
    head: 'c2',
    dirty: false,
    branches: [
      { name: 'feature', head: 'f2', current: false, worktree: false, upstream: null, ahead: null, behind: null },
      { name: 'main', head: 'c2', current: true, worktree: false, upstream: null, ahead: null, behind: null },
    ],
    commits: [
      commit('c2', ['c1'], 4),
      commit('f2', ['c1'], 3),
      commit('c1', [], 1),
    ],
    truncated: false,
  }
}

describe('createGitTree', () => {
  it('disposes the old buffers before clearing them', () => {
    const tree = createGitTree(new THREE.Scene())
    tree.setState(sampleState())
    const objects = tree.group.children.filter((child) => child.isPoints || child.isLineSegments)
    expect(objects).toHaveLength(2)
    const seen = []
    for (const object of objects) {
      const position = object.geometry.getAttribute('position')
      object.geometry.addEventListener('dispose', () => seen.push(object.geometry.getAttribute('position') === position))
    }
    tree.setState({ git: false })
    expect(seen).toEqual([true, true])
    tree.dispose()
  })
  it('rebuilds when the sha list or the current branch changes and not for a copy', () => {
    const scene = new THREE.Scene()
    const tree = createGitTree(scene)
    expect(tree.builds()).toBe(0)
    const state = sampleState()
    expect(tree.setState(state)).toBe(true)
    expect(tree.builds()).toBe(1)
    const copy = sampleState()
    copy.commits = copy.commits.map((item) => ({ ...item }))
    copy.branches = copy.branches.map((item) => ({ ...item }))
    expect(tree.setState(copy)).toBe(false)
    expect(tree.builds()).toBe(1)
    const switched = sampleState()
    switched.branches = switched.branches.map((branch) => ({ ...branch, current: branch.name === 'feature' }))
    expect(tree.setState(switched)).toBe(true)
    expect(tree.builds()).toBe(2)
    expect(tree.layout().headSha).toBe('f2')
    const named = sampleState()
    named.branches = [...switched.branches, { name: 'new-at-head', head: 'f2', current: false }]
    expect(tree.setState({ ...named, commits: switched.commits })).toBe(true)
    const labels = tree.layout().labels
    const atHead = labels.filter((label) => label.sha === 'f2')
    expect(atHead).toHaveLength(1)
    expect(atHead[0].name).toBe('feature +1')
    expect(atHead[0].title).toContain('new-at-head')
    expect(labels.map((label) => label.name)).not.toContain('main +1')
    expect(tree.setState({ git: false })).toBe(true)
    expect(tree.layout()).toBe(null)
    tree.dispose()
  })

  it('follows a detached head and keeps it the yellow one', () => {
    const scene = new THREE.Scene()
    const tree = createGitTree(scene)
    const state = {
      git: true,
      branch: null,
      detached: true,
      head: 'c2',
      dirty: false,
      branches: [{ name: 'main', head: 'c4', current: false }],
      commits: [
        commit('c4', ['c3'], 5),
        commit('c3', ['c2'], 4),
        commit('c2', ['c1'], 3),
        commit('c1', [], 1),
      ],
      truncated: false,
    }
    const yellow = new THREE.Color(0xe5ff00)
    const white = new THREE.Color(0xffffff)
    const points = tree.group.children.find((child) => child.isPoints)
    function colorOf(sha) {
      const index = tree.layout().commits.findIndex((place) => place.sha === sha)
      const colors = points.geometry.getAttribute('color').array
      return [colors[index * 3], colors[index * 3 + 1], colors[index * 3 + 2]]
    }
    function expectColor(actual, expected) {
      expect(actual[0]).toBeCloseTo(expected.r, 6)
      expect(actual[1]).toBeCloseTo(expected.g, 6)
      expect(actual[2]).toBeCloseTo(expected.b, 6)
    }
    tree.setState(state)
    expect(tree.layout().headSha).toBe('c2')
    expectColor(colorOf('c2'), yellow)
    expectColor(colorOf('c4'), white)
    expect(tree.setState({ ...state, head: 'c3' })).toBe(true)
    expect(tree.layout().headSha).toBe('c3')
    expectColor(colorOf('c3'), yellow)
    expectColor(colorOf('c2'), white)
    tree.dispose()
  })

  it('sits 120 below the card bottom it is given and answers the middle of the trunk', () => {
    const scene = new THREE.Scene()
    const tree = createGitTree(scene)
    tree.setState(sampleState())
    const trunk = tree.layout().commits.filter((place) => place.trunk)
    const middle = (Math.min(...trunk.map((place) => place.x)) + Math.max(...trunk.map((place) => place.x))) / 2
    expect(tree.setTop(-500)).toBe(true)
    expect(tree.group.position.y).toBe(-620)
    expect(tree.bottom()).toBeCloseTo(-620 + Math.min(...[...tree.layout().commits, ...tree.layout().labels].map((place) => place.y)), 6)
    expect(tree.center()).toBe(tree.center())
    expect(tree.center().x).toBeCloseTo(middle, 6)
    expect(tree.center().y).toBeCloseTo(-620, 6)
    expect(tree.center().z).toBeCloseTo(GIT_START.z, 6)
    expect(tree.setTop(-500)).toBe(false)
    expect(tree.group.position.y).toBe(-620)
    expect(tree.setTop(-400)).toBe(true)
    expect(tree.group.position.y).toBe(-520)
    expect(tree.center().y).toBeCloseTo(-520, 6)
    tree.setState({ git: false })
    expect(tree.bottom()).toBe(-520)
    tree.dispose()
  })

  it('hides a hit box with a 60 unit margin around every commit and label', () => {
    const scene = new THREE.Scene()
    const tree = createGitTree(scene)
    tree.setState(sampleState())
    expect(tree.hitBox.visible).toBe(false)
    const points = [...tree.layout().commits, ...tree.layout().labels]
    for (const axis of ['x', 'y', 'z']) {
      const values = points.map((point) => point[axis])
      const low = Math.min(...values)
      const high = Math.max(...values)
      expect(tree.hitBox.scale[axis]).toBeCloseTo(high - low + GIT_HIT_MARGIN * 2, 6)
      expect(tree.hitBox.position[axis]).toBeCloseTo((low + high) / 2, 6)
    }
    expect(tree.hitBox.scale.x).toBeGreaterThan(GIT_HIT_MARGIN * 2)
    expect(tree.ready()).toBe(true)
    tree.dispose()
  })

  it('frees every geometry, material and texture and leaves the scene on dispose', () => {
    const scene = new THREE.Scene()
    const tree = createGitTree(scene)
    tree.setState(sampleState())
    const { owners, freed } = disposals(scene)
    expect(owners.size).toBeGreaterThan(4)
    tree.dispose()
    expect(scene.children).toEqual([])
    expect(freed.size).toBe(owners.size)
  })
})
