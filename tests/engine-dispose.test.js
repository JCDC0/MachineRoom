import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { WebGLAttributes } from 'three/src/renderers/webgl/WebGLAttributes.js'
import { WebGLGeometries } from 'three/src/renderers/webgl/WebGLGeometries.js'
import { createAgents } from '../src/engine/agents.js'
import { makeTree } from '../src/model/paths.js'
import { apply, createState } from '../src/model/state.js'

const context2d = {
  font: '',
  textAlign: '',
  textBaseline: '',
  fillStyle: '',
  strokeStyle: '',
  globalAlpha: 1,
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

function disposals(scene) {
  const owners = new Set()
  scene.traverse((object) => {
    if (object.geometry) owners.add(object.geometry)
    if (object.material) owners.add(object.material)
    if (object.material?.map) owners.add(object.material.map)
  })
  const freed = new Set()
  for (const owner of owners) owner.addEventListener('dispose', () => freed.add(owner))
  return { owners, freed }
}

describe('agent shapes', () => {
  it('free every geometry, material and texture and leave the scene on dispose', () => {
    const scene = new THREE.Scene()
    const roster = [
      { key: 'hermes', name: 'Hermes', shape: 'hermes' },
      { key: 'agy', name: 'agy', shape: 'agy' },
      { key: 'orchestrator', name: 'Orchestrator', shape: 'claude' },
    ]
    const agents = createAgents(scene, roster)
    const { owners, freed } = disposals(scene)
    expect(owners.size).toBeGreaterThan(20)
    agents.dispose()
    expect(scene.children).toEqual([])
    expect(freed.size).toBe(owners.size)
    expect(agents.views.size).toBe(0)
    expect(agents.pickables).toEqual([])
  })

  it('releases uploaded trail buffers each time the route length changes', () => {
    const scene = new THREE.Scene()
    const roster = [{ key: 'claude', name: 'Claude' }]
    const agents = createAgents(scene, roster)
    const state = createState(makeTree({ files: ['src/ui/a.js'] }), roster)
    const buffers = new Set()
    const gl = {
      createBuffer() {
        const buffer = {}
        buffers.add(buffer)
        return buffer
      },
      deleteBuffer: (buffer) => buffers.delete(buffer),
      bindBuffer() {},
      bufferData() {},
      bufferSubData() {},
    }
    const attributes = WebGLAttributes(gl)
    const geometries = WebGLGeometries(gl, attributes, { memory: { geometries: 0 } }, { releaseStatesOfGeometry() {} })
    const terminals = { edgePoint: (_key, _side, out) => out.set(0, 0, 0) }
    const links = [{ from: '', to: 'src' }, { from: 'src', to: 'src/ui' }]
    const anchors = new Map([
      ['', new THREE.Vector3(0, -160, 300)],
      ['src', new THREE.Vector3(900, 0, 0)],
      ['src/ui', new THREE.Vector3(1300, 0, 0)],
    ])
    const world = {
      right: new THREE.Vector3(1, 0, 0),
      back: new THREE.Vector3(0, 0, 1),
      side: () => 1,
      anchor: (path) => anchors.get(path),
      mask: { dimmed: true, lit: new Set(anchors.keys()) },
    }
    const view = agents.views.get('claude')
    apply(state, { type: 'run.start', agent: 'claude', runId: 'run', time: 10 })
    apply(state, {
      type: 'tool.start', agent: 'claude', id: 'call', time: 20, label: 'write src/ui/a.js',
      touches: [{ kind: 'file', path: 'src/ui/a.js', mode: 'write' }],
    })

    try {
      for (const [frame, chain] of [[], links, [], links].entries()) {
        world.links = chain
        agents.update(state, 0.1, 1000 + frame * 100, world, terminals)
        expect(view.strip.visible).toBe(true)
        expect(view.stripSheath.geometry).toBe(view.strip.geometry)
        const start = view.strip.geometry.getAttribute('instanceStart')
        expect(start.count).toBe(chain.length ? 3 : 1)
        geometries.get(view.strip, view.strip.geometry)
        attributes.update(start, gl.ARRAY_BUFFER)
        expect(buffers.size).toBe(1)
      }
    } finally {
      agents.dispose()
    }
    expect(buffers.size).toBe(0)
  })
})
