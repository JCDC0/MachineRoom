import * as THREE from 'three'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { INTERNET_HOME, INTERNET_RADIUS } from '../src/engine/internet.js'
import { BROWSER_RADIUS, MAX_MCP_NODES, MCP_NODE_RADIUS } from '../src/engine/satellites.js'
import { WEB, WHITE } from '../src/engine/sprites.js'
import { makeTree } from '../src/model/paths.js'
import { apply, createState } from '../src/model/state.js'

const spies = vi.hoisted(() => ({
  satellites: null,
  internet: null,
  internetActive: null,
  agents: null,
}))

vi.mock('../src/engine/satellites.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createSatellites: (scene) => {
      const sat = actual.createSatellites(scene)
      spies.satellites = sat
      return sat
    },
  }
})

vi.mock('../src/engine/internet.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createInternet: (scene, texture) => {
      const net = actual.createInternet(scene, texture)
      const update = net.update
      net.update = (delta, active = false) => {
        spies.internetActive = active
        return update(delta, active)
      }
      spies.internet = net
      return net
    },
  }
})

vi.mock('../src/engine/agents.js', async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    createAgents: (...args) => {
      const set = actual.createAgents(...args)
      spies.agents = set
      return set
    },
  }
})

const context2d = {
  font: '',
  textAlign: '',
  textBaseline: '',
  fillStyle: '',
  strokeStyle: '',
  globalAlpha: 1,
  globalCompositeOperation: 'source-over',
  letterSpacing: '',
  measureText: (text) => ({ width: String(text).length * 10 }),
  createRadialGradient: () => ({ addColorStop() {} }),
  createLinearGradient: () => ({ addColorStop() {} }),
  clearRect() {},
  fillRect() {},
  strokeRect() {},
  fillText() {},
  beginPath() {},
  moveTo() {},
  lineTo() {},
  stroke() {},
  fill() {},
  arc() {},
  closePath() {},
  save() {},
  restore() {},
  translate() {},
  rotate() {},
}

function fakeStyle() {
  const style = {}
  style.setProperty = (name, value) => {
    style[name] = String(value)
  }
  style.removeProperty = (name) => {
    delete style[name]
  }
  return style
}

function fakeElement(tag = 'div') {
  const node = {
    tagName: String(tag).toUpperCase(),
    className: '',
    style: fakeStyle(),
    dataset: {},
    title: '',
    children: [],
    parentNode: null,
    parentElement: null,
    clientWidth: 0,
    clientHeight: 0,
    scrollHeight: 0,
    scrollTop: 0,
    textContent: '',
    ownerDocument: { defaultView: { Element: function Element() {} } },
    append(...items) {
      node.children.push(...items)
    },
    appendChild(child) {
      node.children.push(child)
      return child
    },
    replaceChildren(...items) {
      node.children.length = 0
      node.append(...items)
    },
    addEventListener() {},
    removeEventListener() {},
    remove() {},
    removeChild() {},
    setAttribute() {},
    cloneNode() {
      return fakeElement(tag)
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: node.clientWidth || 1200, height: node.clientHeight || 800 }),
    classList: { add() {}, remove() {}, contains: () => false },
  }
  return node
}

function fakeCanvas() {
  const node = fakeElement('canvas')
  node.width = 0
  node.height = 0
  node.getContext = () => context2d
  return node
}

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal()
  class FakeWebGLRenderer {
    constructor() {
      this.domElement = fakeCanvas()
    }
    setClearColor() {}
    setPixelRatio() {}
    setSize() {}
    render() {}
    dispose() {}
    forceContextLoss() {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer }
})

vi.mock('three/addons/renderers/CSS3DRenderer.js', async (importOriginal) => {
  const actual = await importOriginal()
  class FakeCSS3DRenderer {
    constructor() {
      this.domElement = fakeElement('div')
    }
    setSize() {}
    render() {}
  }
  return { ...actual, CSS3DRenderer: FakeCSS3DRenderer }
})

let savedWindow
let savedDocument
let savedRaf
let savedCancel
let savedResize
let roomFrame = null
let roomSurface
let roomGl
let roomCss
let clock = 1000

beforeAll(() => {
  savedWindow = globalThis.window
  savedDocument = globalThis.document
  savedRaf = globalThis.requestAnimationFrame
  savedCancel = globalThis.cancelAnimationFrame
  savedResize = globalThis.ResizeObserver

  globalThis.window = {
    innerWidth: 1200,
    innerHeight: 800,
    devicePixelRatio: 1,
    matchMedia: () => ({
      matches: false,
      addEventListener() {},
      removeEventListener() {},
    }),
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.document = {
    createElement: (tag) => (tag === 'canvas' ? fakeCanvas() : fakeElement(tag)),
    querySelectorAll: () => [],
    body: fakeElement('body'),
  }
  globalThis.requestAnimationFrame = (fn) => {
    roomFrame = fn
    return 1
  }
  globalThis.cancelAnimationFrame = () => {
    roomFrame = null
  }
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
  }
  roomSurface = fakeElement('div')
  roomSurface.clientWidth = 1200
  roomSurface.clientHeight = 800
  roomGl = fakeElement('div')
  roomGl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1200, height: 800 })
  roomCss = fakeElement('div')
})

afterAll(() => {
  globalThis.window = savedWindow
  globalThis.document = savedDocument
  globalThis.requestAnimationFrame = savedRaf
  globalThis.cancelAnimationFrame = savedCancel
  globalThis.ResizeObserver = savedResize
})

beforeEach(() => {
  spies.satellites = null
  spies.internet = null
  spies.internetActive = null
  spies.agents = null
  clock = 1000
})

describe('overlapping web, browser and MCP beams', () => {
  async function makeRoom(roster = [{ key: 'claude', name: 'Claude' }]) {
    const { createRoom } = await import('../src/engine/room.js')
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js'] }), roster)
    const room = createRoom({
      surface: roomSurface,
      gl: roomGl,
      css: roomCss,
      rootName: 'demo',
      agents: roster,
      getState: () => state,
    })
    return { room, state }
  }

  function tick(times = 1, stepMs = 16) {
    for (let index = 0; index < times; index += 1) {
      clock += stepMs
      roomFrame?.(clock)
    }
  }

  function send(state, room, event) {
    const activity = { agent: 'claude', time: clock, ...event }
    apply(state, activity)
    room.onActivity(activity)
  }

  function distanceBetween(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
  }

  it('aims at the browser and darkens the sphere when an overlapping web call ends', async () => {
    const { room, state } = await makeRoom()
    try {
      tick(2)
      send(state, room, {
        type: 'tool.start',
        id: 'b1',
        tool: 'mcp',
        label: 'mcp playwright browser_navigate https://example.com',
        touches: [],
      })
      send(state, room, {
        type: 'tool.start',
        id: 'w1',
        tool: 'web',
        label: 'web fetch https://example.com',
        touches: [],
      })
      tick(20)

      const view = spies.agents.views.get('claude')
      expect(view.beam.visible).toBe(true)
      expect(distanceBetween(view.beamPath[1], INTERNET_HOME)).toBeCloseTo(INTERNET_RADIUS, 1)
      expect(spies.internetActive).toBe(true)
      expect(spies.internet.glow()).toBeGreaterThan(0)
      expect(room.webAgents()).toEqual(['claude'])

      send(state, room, { type: 'tool.end', id: 'w1', ok: true })
      tick(120)

      const browserPos = spies.satellites.browserAnchor(new THREE.Vector3())
      expect(view.beam.visible).toBe(true)
      expect(distanceBetween(view.beamPath[1], browserPos)).toBeCloseTo(BROWSER_RADIUS, 1)
      expect(distanceBetween(view.beamPath[1], INTERNET_HOME)).toBeGreaterThan(INTERNET_RADIUS + 50)
      expect(room.webAgents()).toEqual([])
      expect(spies.internetActive).toBe(false)
      expect(spies.internet.glow()).toBeLessThan(0.05)

      send(state, room, { type: 'tool.end', id: 'b1', ok: true })
      tick(2)
      expect(view.beam.visible).toBe(false)
      expect(spies.internetActive).toBe(false)
    } finally {
      room.dispose()
    }
  })

  it('keeps the sphere lit and returns the beam to the sphere when an overlapping browser call ends', async () => {
    const { room, state } = await makeRoom()
    try {
      tick(2)
      send(state, room, {
        type: 'tool.start',
        id: 'w1',
        tool: 'web',
        label: 'web fetch https://example.com',
        touches: [],
      })
      tick(10)

      send(state, room, {
        type: 'tool.start',
        id: 'b1',
        tool: 'mcp',
        label: 'mcp playwright click',
        touches: [],
      })
      tick(20)

      const view = spies.agents.views.get('claude')
      const browserPos = spies.satellites.browserAnchor(new THREE.Vector3())
      expect(view.beam.visible).toBe(true)
      expect(distanceBetween(view.beamPath[1], browserPos)).toBeCloseTo(BROWSER_RADIUS, 1)
      expect(room.webAgents()).toEqual(['claude'])
      expect(spies.internetActive).toBe(true)
      expect(spies.internet.glow()).toBeGreaterThan(0)

      send(state, room, { type: 'tool.end', id: 'b1', ok: true })
      tick(20)

      expect(view.beam.visible).toBe(true)
      expect(distanceBetween(view.beamPath[1], INTERNET_HOME)).toBeCloseTo(INTERNET_RADIUS, 1)
      expect(spies.internetActive).toBe(true)
      expect(spies.internet.glow()).toBeGreaterThan(0.5)

      send(state, room, { type: 'tool.end', id: 'w1', ok: true })
      tick(2)
      expect(view.beam.visible).toBe(false)
      expect(room.webAgents()).toEqual([])
      expect(spies.internetActive).toBe(false)
    } finally {
      room.dispose()
    }
  })

  it('retargets to an open browser call when the room goes offline and restores on online', async () => {
    const { room, state } = await makeRoom()
    try {
      tick(2)
      send(state, room, {
        type: 'tool.start',
        id: 'b1',
        tool: 'mcp',
        label: 'mcp playwright click',
        touches: [],
      })
      send(state, room, {
        type: 'tool.start',
        id: 'w1',
        tool: 'web',
        label: 'web fetch https://example.com',
        touches: [],
      })
      tick(10)

      const view = spies.agents.views.get('claude')
      expect(distanceBetween(view.beamPath[1], INTERNET_HOME)).toBeCloseTo(INTERNET_RADIUS, 1)
      expect(spies.internetActive).toBe(true)

      room.setOnline(false)
      tick(10)

      const browserPos = spies.satellites.browserAnchor(new THREE.Vector3())
      expect(view.beam.visible).toBe(true)
      expect(distanceBetween(view.beamPath[1], browserPos)).toBeCloseTo(BROWSER_RADIUS, 1)
      expect(spies.internetActive).toBe(false)

      room.setOnline(true)
      tick(10)

      expect(view.beam.visible).toBe(true)
      expect(distanceBetween(view.beamPath[1], INTERNET_HOME)).toBeCloseTo(INTERNET_RADIUS, 1)
      expect(spies.internetActive).toBe(true)
    } finally {
      room.dispose()
    }
  })

  it('retargets between MCP calls and internet calls with the right target and colour', async () => {
    const { room, state } = await makeRoom()
    try {
      tick(2)
      send(state, room, {
        type: 'tool.start',
        id: 'm1',
        tool: 'mcp',
        label: 'mcp github list_issues',
        touches: [],
      })
      send(state, room, {
        type: 'tool.start',
        id: 'w1',
        tool: 'web',
        label: 'web fetch https://example.com',
        touches: [],
      })
      tick(10)

      const view = spies.agents.views.get('claude')
      expect(view.beam.material.color.getHex()).toBe(WEB)
      expect(distanceBetween(view.beamPath[1], INTERNET_HOME)).toBeCloseTo(INTERNET_RADIUS, 1)

      send(state, room, { type: 'tool.end', id: 'w1', ok: true })
      tick(10)

      const githubPos = spies.satellites.mcpAnchor('github', new THREE.Vector3())
      expect(view.beam.visible).toBe(true)
      expect(view.beam.material.color.getHex()).toBe(WHITE)
      expect(distanceBetween(view.beamPath[1], githubPos)).toBeCloseTo(MCP_NODE_RADIUS, 1)
      expect(spies.internetActive).toBe(false)

      send(state, room, {
        type: 'tool.start',
        id: 'm2',
        tool: 'mcp',
        label: 'mcp slack post_message',
        touches: [],
      })
      tick(10)
      const slackPos = spies.satellites.mcpAnchor('slack', new THREE.Vector3())
      expect(distanceBetween(view.beamPath[1], slackPos)).toBeCloseTo(MCP_NODE_RADIUS, 1)

      send(state, room, { type: 'tool.end', id: 'm2', ok: true })
      tick(10)
      const nextGithubPos = spies.satellites.mcpAnchor('github', new THREE.Vector3())
      expect(distanceBetween(view.beamPath[1], nextGithubPos)).toBeCloseTo(MCP_NODE_RADIUS, 1)

      send(state, room, { type: 'tool.end', id: 'm1', ok: true })
      tick(2)
      expect(view.beam.visible).toBe(false)
    } finally {
      room.dispose()
    }
  })

  it('keeps an open MCP node and its beam across twelve other servers', async () => {
    const { room, state } = await makeRoom([
      { key: 'claude', name: 'Claude' },
      { key: 'codex', name: 'Codex' },
    ])
    try {
      tick(2)
      send(state, room, {
        type: 'tool.start',
        agent: 'claude',
        id: 'm1',
        tool: 'mcp',
        label: 'mcp alpha list',
        touches: [],
      })
      tick(4)

      for (let index = 1; index <= MAX_MCP_NODES; index += 1) {
        const id = `other-${index}`
        send(state, room, {
          type: 'tool.start',
          agent: 'codex',
          id,
          tool: 'mcp',
          label: `mcp srv-${index} call`,
          touches: [],
        })
        tick(2)
        send(state, room, { type: 'tool.end', agent: 'codex', id, ok: true })
        tick(1)
      }

      const view = spies.agents.views.get('claude')
      expect(spies.satellites.mcpNode('alpha')).not.toBeNull()
      expect(spies.satellites.mcpServers()).toHaveLength(MAX_MCP_NODES)
      expect(view.beam.visible).toBe(true)
      expect(view.beam.material.color.getHex()).toBe(WHITE)
      const alphaPos = spies.satellites.mcpAnchor('alpha', new THREE.Vector3())
      expect(distanceBetween(view.beamPath[1], alphaPos)).toBeCloseTo(MCP_NODE_RADIUS, 1)

      send(state, room, {
        type: 'tool.start',
        agent: 'claude',
        id: 'm2',
        tool: 'mcp',
        label: 'mcp alpha read',
        touches: [],
      })
      tick(2)
      send(state, room, { type: 'tool.end', agent: 'claude', id: 'm2', ok: true })
      tick(2)

      const nextAlphaPos = spies.satellites.mcpAnchor('alpha', new THREE.Vector3())
      expect(view.beam.visible).toBe(true)
      expect(distanceBetween(view.beamPath[1], nextAlphaPos)).toBeCloseTo(MCP_NODE_RADIUS, 1)

      send(state, room, { type: 'tool.end', agent: 'claude', id: 'm1', ok: true })
      tick(2)
      expect(view.beam.visible).toBe(false)
    } finally {
      room.dispose()
    }
  })

  it('skips a beam entry whose anchor is absent without deleting it', async () => {
    const { room, state } = await makeRoom()
    try {
      tick(2)
      send(state, room, {
        type: 'tool.start',
        id: 'w1',
        tool: 'web',
        label: 'web fetch https://example.com',
        touches: [],
      })
      tick(2)

      const anchor = new THREE.Vector3(300, 400, 100)
      let present = true
      expect(
        spies.agents.webStart('claude', anchor, {
          id: 'claude:absent',
          kind: 'mcp',
          radius: MCP_NODE_RADIUS,
          color: WHITE,
          follow: (out) => (present ? out.copy(anchor) : null),
        }),
      ).toBe(true)
      tick(2)

      const view = spies.agents.views.get('claude')
      expect(view.beam.visible).toBe(true)
      expect(view.beam.material.color.getHex()).toBe(WHITE)
      expect(distanceBetween(view.beamPath[1], anchor)).toBeCloseTo(MCP_NODE_RADIUS, 1)

      present = false
      tick(3)
      expect(view.webCalls.has('claude:absent')).toBe(true)
      expect(view.beam.visible).toBe(true)
      expect(view.beam.material.color.getHex()).toBe(WEB)
      expect(distanceBetween(view.beamPath[1], INTERNET_HOME)).toBeCloseTo(INTERNET_RADIUS, 1)

      send(state, room, {
        type: 'tool.start',
        id: 't1',
        tool: 'read',
        label: 'read src/a.js',
        touches: [{ path: 'src/a.js', mode: 'read', kind: 'file' }],
      })
      send(state, room, { type: 'tool.end', id: 'w1', ok: true })
      tick(2)
      expect(view.webCalls.has('claude:absent')).toBe(true)
      expect(view.beam.visible).toBe(false)

      present = true
      tick(2)
      expect(view.beam.visible).toBe(true)
      expect(view.beam.material.color.getHex()).toBe(WHITE)
      expect(distanceBetween(view.beamPath[1], anchor)).toBeCloseTo(MCP_NODE_RADIUS, 1)

      spies.agents.webEnd('claude', 'claude:absent')
      tick(2)
      expect(view.beam.visible).toBe(false)
    } finally {
      room.dispose()
    }
  })
})
