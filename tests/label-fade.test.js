import * as THREE from 'three'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAgents } from '../src/engine/agents.js'
import { shownLabels } from '../src/engine/labelFade.js'
import { makeTree } from '../src/model/paths.js'
import { createState } from '../src/model/state.js'

function box(left, top, width = 100, height = 20) {
  return { left, right: left + width, top, bottom: top + height }
}

function agent(key, distance, ...rects) {
  return { key, distance, rects }
}

describe('shownLabels', () => {
  it('shows only the nearer of two agents whose titles overlap', () => {
    const shown = shownLabels([agent('far', 900, box(0, 0)), agent('near', 500, box(40, 5))])
    expect([...shown]).toEqual(['near'])
  })

  it('shows both when no rectangle of one meets a rectangle of the other', () => {
    const shown = shownLabels([agent('a', 500, box(0, 0), box(0, 200)), agent('b', 900, box(0, 60), box(0, 260))])
    expect(shown).toEqual(new Set(['a', 'b']))
  })

  it('shows a focused or pointed agent first, even when it is farther', () => {
    const list = [agent('far', 900, box(0, 0)), agent('near', 500, box(40, 5))]
    expect([...shownLabels(list, { favoured: [null, 'far'] })]).toEqual(['far'])
  })

  it('keeps last frame\'s choice while two distances stay within 5 percent', () => {
    const list = [agent('a', 520, box(0, 0)), agent('b', 500, box(40, 5))]
    expect([...shownLabels(list, { shown: new Set(['a']) })]).toEqual(['a'])
    expect([...shownLabels(list)]).toEqual(['b'])
  })

  it('hides a farther title that sits on a nearer kept lower pair, unless it is favoured', () => {
    const below = [agent('near', 500, box(0, 100)), agent('far', 900, box(400, 0))]
    const titles = [agent('near', 500, box(0, 0)), agent('far', 900, box(20, 105))]
    expect([...shownLabels(titles, { below })]).toEqual(['near'])
    expect(shownLabels(titles, { below, favoured: ['far'] })).toEqual(new Set(['near', 'far']))
    expect(shownLabels([agent('near', 500, box(10, 105)), agent('far', 900, box(400, 200))], { below })).toEqual(new Set(['near', 'far']))
  })

  it('holds a shown title against a lower pair that is barely nearer', () => {
    const below = [agent('a', 501, box(0, 100))]
    const titles = [agent('a', 501, box(300, 0)), agent('b', 500, box(20, 105))]
    expect(shownLabels(titles, { below, shown: new Set(['b']) }).has('b')).toBe(true)
    const next = [agent('a', 500, box(300, 0)), agent('b', 501, box(20, 105))]
    below[0] = agent('a', 500, box(0, 100))
    expect(shownLabels(next, { below, shown: new Set(['b']) }).has('b')).toBe(true)
    expect(shownLabels(next, { below }).has('b')).toBe(false)
  })

  it('holds a shown title against a lower pair when both titles were shown last frame', () => {
    const both = new Set(['a', 'b'])
    const at = (a, b) => {
      const below = [agent('a', a, box(0, 100))]
      return shownLabels([agent('a', a, box(300, 0)), agent('b', b, box(20, 105))], { below, shown: both }).has('b')
    }
    expect(at(501, 500)).toBe(true)
    expect(at(500, 501)).toBe(true)
    expect(at(470, 500)).toBe(false)
  })

  it('breaks equal distances by key', () => {
    const shown = shownLabels([agent('b', 500, box(0, 0)), agent('a', 500, box(10, 0))])
    expect([...shown]).toEqual(['a'])
  })
})

const context2d = {
  font: '',
  fillStyle: '',
  measureText: (text) => ({ width: String(text).length * 10 }),
  fillRect: () => {},
  fillText: () => {},
}

function element(tag) {
  if (tag === 'canvas') return { width: 0, height: 0, style: {}, getContext: () => context2d }
  const node = {
    className: '',
    textContent: '',
    style: {},
    dataset: {},
    children: [],
    append(...items) {
      node.children.push(...items)
    },
    remove() {},
    setAttribute() {},
    classList: { add() {}, remove() {}, contains: () => false },
  }
  return node
}

let savedDocument

beforeAll(() => {
  savedDocument = globalThis.document
  globalThis.document = { createElement: element }
})

afterAll(() => {
  globalThis.document = savedDocument
})

describe('the agents fade labels that would cover each other', () => {
  function scene(roster = [{ key: 'a', name: 'Agent A' }, { key: 'b', name: 'Agent B' }]) {
    const agents = createAgents(new THREE.Scene(), roster)
    agents.setViewport(1200, 800)
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js'] }), roster)
    const camera = new THREE.PerspectiveCamera(50, 1.5, 1, 10000)
    camera.position.set(0, 0, 1000)
    camera.lookAt(0, 0, 0)
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    const terminals = { edgePoint: (_key, _side, out) => out.set(0, 0, 0) }
    const world = { right: new THREE.Vector3(1, 0, 0), back: new THREE.Vector3(0, 0, 1), mask: {} }
    const a = agents.views.get('a')
    const b = agents.views.get('b')
    const place = (view, x, z) => {
      view.home.set(x, 0, z)
      view.group.position.copy(view.home)
    }
    let now = 1000
    const step = (callout = null) => {
      for (let index = 0; index < 3; index += 1) {
        now += 1000
        agents.update(state, 1, now, world, terminals, callout, camera)
      }
    }
    return { agents, a, b, place, step }
  }

  it('fades the farther agent on one line of sight and brings it back when they part', () => {
    const { agents, a, b, place, step } = scene()
    place(a, 0, 0)
    place(b, 0, -300)
    step()
    expect(a.label.material.opacity).toBeGreaterThan(0.3)
    expect(b.label.material.opacity).toBeLessThan(0.02)
    expect(b.modelText.material.opacity).toBeLessThan(0.02)
    place(b, 5000, -300)
    step()
    expect(b.label.material.opacity).toBeGreaterThan(0.3)
    agents.dispose()
  })

  it('shows the focused agent\'s labels and fades the nearer one over them', () => {
    const { agents, a, b, place, step } = scene()
    place(a, 0, 0)
    place(b, 0, -300)
    step({ focus: 'b', hover: null, point: null })
    expect(b.label.material.opacity).toBeGreaterThan(0.3)
    expect(a.label.material.opacity).toBeLessThan(0.02)
    agents.dispose()
  })

  it('fades only the farther lower pair when the model lines overlap and the titles do not', () => {
    const model = 'a-very-long-model-name-for-this-test'
    const { agents, a, b, place, step } = scene([{ key: 'a', name: 'A', model }, { key: 'b', name: 'B', model }])
    place(a, 0, 0)
    place(b, 150, -300)
    step()
    expect(a.label.material.opacity).toBeGreaterThan(0.3)
    expect(b.label.material.opacity).toBeGreaterThan(0.3)
    expect(a.modelText.material.opacity).toBeGreaterThan(0.3)
    expect(b.modelText.material.opacity).toBeLessThan(0.02)
    expect(b.doing.material.opacity).toBeLessThan(0.02)
    step({ focus: 'b', hover: null, point: null })
    expect(b.label.material.opacity).toBeGreaterThan(0.3)
    expect(b.modelText.material.opacity).toBeGreaterThan(0.3)
    expect(a.label.material.opacity).toBeGreaterThan(0.3)
    expect(a.modelText.material.opacity).toBeLessThan(0.02)
    agents.dispose()
  })

  it('leaves the labels alone without a camera', () => {
    const { agents, a, b, place } = scene()
    place(a, 0, 0)
    place(b, 0, -300)
    agents.update(createState(makeTree({ root: 'demo', files: [] }), []), 1, 2000, { right: new THREE.Vector3(1, 0, 0), back: new THREE.Vector3(0, 0, 1), mask: {} }, { edgePoint: (_k, _s, out) => out.set(0, 0, 0) })
    expect(b.label.material.opacity).toBeGreaterThan(0.3)
    agents.dispose()
  })
})
