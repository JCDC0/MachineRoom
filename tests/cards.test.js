import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as THREE from 'three'
import {
  CARD_FACE_BORDER,
  CARD_NAME_MAX,
  CARD_SCALES,
  CARD_W,
  FILE_LIMIT_DEFAULT,
  FILE_LIMIT_MAX,
  FILE_LIMIT_MIN,
  ROW_H,
  backOffsets,
  cardHeight,
  cardMetaText,
  cardName,
  cardPlan,
  cardRows,
  cardSize,
  cardTitle,
  clampFileLimit,
  createCards,
  danceOrder,
  fadeProgress,
  nextDanceCard,
  openChain,
  rowOffset,
  rowWindow,
  tabAnchorOffset,
  viewInput,
  viewKey,
} from '../src/engine/cards.js'
import { HUB_CENTER } from '../src/engine/hub.js'
import { starRoute } from '../src/engine/stars.js'
import { makeTree } from '../src/model/paths.js'
import { RECENT_KEEP_MS, apply, createState } from '../src/model/state.js'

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
  const listeners = new Map()
  const node = {
    tagName: String(tag).toUpperCase(),
    className: '',
    style: fakeStyle(),
    dataset: {},
    children: [],
    parentNode: null,
    ownerDocument: { defaultView: { Element: function Element() {} } },
    append(...nodes) {
      node.children.push(...nodes)
    },
    appendChild(child) {
      node.children.push(child)
      return child
    },
    replaceChildren(...nodes) {
      node.children.length = 0
      node.children.push(...nodes)
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push(fn)
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type)
      if (!list) return
      const index = list.indexOf(fn)
      if (index !== -1) list.splice(index, 1)
    },
    fire(type, event = {}) {
      for (const fn of [...(listeners.get(type) ?? [])]) fn({ target: node, stopPropagation() {}, ...event })
    },
    remove() {},
    setAttribute(name, value) {
      node[name] = value
    },
    cloneNode() {
      return fakeElement(tag)
    },
  }
  Object.defineProperty(node, 'textContent', {
    get() {
      return node.text ?? ''
    },
    set(value) {
      node.text = String(value)
      if (value === '') node.children.length = 0
    },
  })
  return node
}

let savedDocument

beforeAll(() => {
  savedDocument = globalThis.document
  globalThis.document = { createElement: (tag) => fakeElement(tag) }
})

afterAll(() => {
  globalThis.document = savedDocument
})

function fakeScene() {
  const children = []
  return {
    children,
    add(object) {
      children.push(object)
    },
    remove(object) {
      const index = children.indexOf(object)
      if (index !== -1) children.splice(index, 1)
    },
  }
}

const camera = () => new THREE.PerspectiveCamera(60, 1, 1, 100000)

function recentState() {
  const tree = makeTree({
    root: 'demo',
    files: [
      'docs/b.md',
      'lib/a/x.js',
      'lib/b/x.js',
      'lib/c/x.js',
      'lib/d/x.js',
      'lib/e/x.js',
      'lib/f/x.js',
      'lib/g/x.js',
      'src/alpha/a.js',
      'src/beta/b.js',
      'src/delta/d.js',
      'src/epsilon/e.js',
      'src/gamma/g.js',
      'src/mine/m.js',
      'src/other/o.js',
    ],
  })
  const state = createState(tree, [
    { key: 'claude', name: 'Claude' },
    { key: 'hermes', name: 'Hermes' },
  ])
  state.agents.get('claude').focus = ['docs/b.md']
  state.recent = ['src/mine/m.js']
  state.recentAt = new Map([['src/mine/m.js', 41000]])
  state.latest = 100000
  return state
}

const view = (state, items = 0, hiddenItems = 0, back = 0) => ({
  path: 'src',
  state,
  back,
  items: Array.from({ length: items }, (_, i) => ({ path: `src/f${i}.js`, kind: 'file' })),
  hiddenItems,
})

describe('the tab anchor', () => {
  it('sits at the middle of the tab, four units above the face top', () => {
    const width = CARD_W + CARD_FACE_BORDER
    const height = cardHeight(0) + CARD_FACE_BORDER
    const offset = tabAnchorOffset(width, height)
    expect(offset.x).toBeCloseTo(36 - width / 2, 6)
    expect(offset.y - height / 2).toBeCloseTo(4, 6)
  })

  it('scales the offset with the card and follows a taller face', () => {
    const width = CARD_W + CARD_FACE_BORDER
    const short = tabAnchorOffset(width, cardHeight(0) + CARD_FACE_BORDER)
    const tall = tabAnchorOffset(width, cardHeight(3) + CARD_FACE_BORDER)
    const scaled = tabAnchorOffset(width, cardHeight(0) + CARD_FACE_BORDER, 2)
    expect(tall.y).toBeGreaterThan(short.y)
    expect(scaled.x).toBeCloseTo(short.x * 2, 6)
    expect(scaled.y).toBeCloseTo(short.y * 2, 6)
  })
})

describe('card size', () => {
  it('counts rows only on a card that lists its files, with one more for the hidden line', () => {
    expect(cardRows(view('open', 4))).toBe(0)
    expect(cardRows(view('files', 4))).toBe(4)
    expect(cardRows(view('files', 10, 6))).toBe(11)
  })

  it('makes a card that lists files larger than an open one, and an open one larger than a closed one', () => {
    const closed = cardSize(view('closed'))
    const open = cardSize(view('open'))
    const files = cardSize(view('files', 3))
    expect(open.width).toBeGreaterThan(closed.width)
    expect(files.width).toBeGreaterThan(open.width)
    expect(files.height).toBeGreaterThan(open.height)
    expect(files.scale).toBe(CARD_SCALES.files)
  })

  it('widens a card for each faint back folder', () => {
    expect(cardSize(view('open', 0, 0, 3)).width).toBeGreaterThan(cardSize(view('open')).width)
    expect(cardSize(view('closed')).width).toBe(CARD_W * CARD_SCALES.closed)
  })

  it('uses the smaller, near uniform scales', () => {
    expect(CARD_SCALES).toEqual({ closed: 1, open: 1.2, files: 1.8 })
    expect(cardSize(view('closed')).width).toBe(CARD_W * CARD_SCALES.closed)
    expect(cardSize(view('open')).width).toBeCloseTo(CARD_W * CARD_SCALES.open, 6)
    expect(cardSize(view('files', 3)).width).toBeCloseTo(CARD_W * CARD_SCALES.files, 6)
  })

  it('places rows from the top of the card down', () => {
    expect(rowOffset(3, 0)).toBeGreaterThan(rowOffset(3, 1))
    expect(rowOffset(3, 0)).toBeLessThan(cardHeight(3) / 2)
  })

  it('widens a card for a long name and leaves a short name at the base width', () => {
    const long = 'machineroom-very-long-name-tests'
    expect(cardSize({ path: 'src', state: 'closed' }).width).toBe(CARD_W)
    expect(cardSize({ path: long, state: 'closed' }).width).toBeGreaterThan(CARD_W)
    expect(cardSize({ path: long, state: 'open' }).width).toBeCloseTo(cardSize({ path: long, state: 'closed' }).width * CARD_SCALES.open, 6)
    expect(cardSize({ path: `${long}-more`, state: 'closed' }).width).toBe(cardSize({ path: long, state: 'closed' }).width)
  })
})

describe('the folder blocks behind a card', () => {
  it('starts every pile at the face and adds one place for each back', () => {
    expect(backOffsets(0)).toEqual([{ x: 0, y: 0 }])
    expect(backOffsets(1)).toEqual([
      { x: 0, y: 0 },
      { x: -12, y: 0 },
    ])
    expect(backOffsets(3)).toEqual([
      { x: 0, y: 0 },
      { x: -12, y: 0 },
      { x: -24, y: 0 },
      { x: -36, y: 0 },
    ])
  })

  it('steps every back along one 270 degree line, straight left', () => {
    const offsets = backOffsets(3, 20)
    expect(offsets.map(({ x }) => x)).toEqual([0, -20, -40, -60])
    expect(offsets.every(({ y }) => y === 0)).toBe(true)
    for (let index = 1; index < offsets.length; index += 1) {
      expect(offsets[index].x - offsets[index - 1].x).toBe(-20)
      expect(offsets[index].y).toBe(offsets[index - 1].y)
    }
  })

  it('paints one full back per hidden folder, each one step left and further from the camera', () => {
    const files = ['work/one.js', 'work/a/two.js', 'work/b/two.js', 'work/c/two.js', 'work/d/two.js']
    const state = createState(makeTree({ root: 'demo', files }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 1 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const work = cards.cards.get('work')
    expect(work.view.back).toBe(3)
    expect(work.backs.children.map((back) => back.className)).toEqual([
      'mr-card-back is-back-1',
      'mr-card-back is-back-2',
      'mr-card-back is-back-3',
    ])
    expect(work.backs.children.map((back) => back.style.transform)).toEqual([
      'translate3d(-12px, 0px, -6px)',
      'translate3d(-24px, 0px, -12px)',
      'translate3d(-36px, 0px, -18px)',
    ])
    expect(cards.cards.get('').backs.children).toHaveLength(0)
    cards.dispose()
  })
})

describe('the camera target colour', () => {
  it('puts the agent colour on the targeted card and its active row, then takes it away', () => {
    const tree = makeTree({ root: 'demo', files: ['src/a.js', 'src/b.js'] })
    const state = createState(tree, [{ key: 'hermes', name: 'Hermes' }])
    const hermes = state.agents.get('hermes')
    hermes.status = 'working'
    hermes.openCalls.set('c1', { tool: 'read', label: 'read src/a.js', touches: [{ path: 'src/a.js', kind: 'file', mode: 'read' }] })
    hermes.focus = ['src/a.js']
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cards.sync(state)
    const mask = {
      dimmed: true,
      lit: new Set(['', 'src']),
      targeted: new Set(['src']),
      dirColors: new Map([['src', '#ffb347']]),
      fileColors: new Map([['src/a.js', '#ffb347']]),
      targetVersion: 1,
    }
    cards.update(state, 0.016, camera(), mask)
    const card = cards.cards.get('src')
    expect(card.element.style['--mr-target']).toBe('#ffb347')
    expect(card.drawn.get('src/a.js').row.style['--mr-target']).toBe('#ffb347')
    expect(card.drawn.get('src/b.js').row.style['--mr-target']).toBeUndefined()

    hermes.openCalls.clear()
    cards.update(state, 0.016, camera(), mask)
    expect(card.drawn.get('src/a.js').row.className).not.toContain('is-active')
    expect(card.drawn.get('src/a.js').row.style['--mr-target']).toBeUndefined()

    hermes.openCalls.set('c2', { tool: 'read', label: 'read src/a.js', touches: [{ path: 'src/a.js', kind: 'file', mode: 'read' }] })
    hermes.status = 'error'
    cards.update(state, 0.016, camera(), mask)
    expect(card.element.className).not.toContain('is-active')
    expect(card.drawn.get('src/a.js').row.className).not.toContain('is-active')
    expect(card.drawn.get('src/a.js').row.style['--mr-target']).toBeUndefined()

    hermes.status = 'done'
    hermes.openCalls.clear()
    hermes.focus = []
    cards.update(state, 0.016, camera(), {
      ...mask,
      dimmed: false,
      lit: new Set(),
      targeted: new Set(),
      dirColors: new Map(),
      fileColors: new Map(),
      targetVersion: 2,
    })
    expect(card.element.style['--mr-target']).toBeUndefined()
    expect(card.drawn.get('src/a.js').row.style['--mr-target']).toBeUndefined()
    cards.dispose()
  })
})

describe('the file limit', () => {
  it('clamps the row count to a whole number from 4 to 20, 6 by default', () => {
    expect(FILE_LIMIT_MIN).toBe(4)
    expect(FILE_LIMIT_MAX).toBe(20)
    expect(FILE_LIMIT_DEFAULT).toBe(6)
    expect(clampFileLimit(undefined)).toBe(6)
    expect(clampFileLimit(null)).toBe(6)
    expect(clampFileLimit(Number.NaN)).toBe(6)
    expect(clampFileLimit('9')).toBe(9)
    expect(clampFileLimit(2)).toBe(4)
    expect(clampFileLimit(40)).toBe(20)
    expect(clampFileLimit(6.6)).toBe(7)
  })

  it('caps the rows of a card at maxFiles and leaves a view without one uncapped', () => {
    expect(cardRows({ ...view('files', 10, 6), maxFiles: 6 })).toBe(6)
    expect(cardRows({ ...view('files', 3, 0), maxFiles: 6 })).toBe(3)
    expect(cardRows({ ...view('files', 3, 2), maxFiles: 6 })).toBe(4)
    expect(cardRows(view('files', 10, 6))).toBe(11)
  })

  it('gives every planned card the clamped limit and all of its items', () => {
    const files = Array.from({ length: 12 }, (_, index) => `root-${index}.js`)
    const state = createState(makeTree({ root: 'demo', files }), [])
    const layout = cardPlan(state, { alwaysDepth: 2, maxFiles: 50 })
    const root = layout.drawn.get('')
    expect(root.maxFiles).toBe(20)
    expect(root.items).toHaveLength(12)
    expect(root.hiddenItems).toBe(0)
    expect(cardRows(root)).toBe(12)
    expect(layout.plan.find((planned) => planned.path === '')?.items).toHaveLength(12)
  })

  it('takes a new file limit from setOptions and marks a long list scrollable', () => {
    const files = Array.from({ length: 12 }, (_, index) => `root-${index}.js`)
    const state = createState(makeTree({ root: 'demo', files }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, maxFiles: 4 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const root = cards.cards.get('')
    expect(root.items.style.maxHeight).toBe(`${4 * ROW_H}px`)
    expect(root.items.className).toBe('mr-card-items is-scrollable')
    expect(cards.setOptions({ maxFiles: 20 })).toBe(true)
    cards.update(state, 0.016, camera())
    expect(root.items.style.maxHeight).toBe(`${20 * ROW_H}px`)
    expect(root.items.className).toBe('mr-card-items')
    expect(cards.setOptions({ alwaysDepth: 2 })).toBe(false)
    cards.dispose()
  })
  it('uses the card fallback for the tunnel row of a file past the visible window', () => {
    const files = Array.from({ length: 10 }, (_, index) => `src/f${index}.js`)
    const state = createState(makeTree({ root: 'demo', files }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 1, maxFiles: 4 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const last = cards.slotPosition('src', 'src/f3.js', new THREE.Vector3())
    const past = cards.slotPosition('src', 'src/f9.js', new THREE.Vector3())
    const fallback = cards.slotPosition('src', 'src/missing.js', new THREE.Vector3())
    expect(past.equals(last)).toBe(false)
    expect(past.equals(fallback)).toBe(true)
    expect(cards.slotPosition('src', 'src/f0.js', new THREE.Vector3()).equals(last)).toBe(false)
    cards.dispose()
  })
})

describe('the row window', () => {
  it('draws every row of a list of 60 or fewer', () => {
    expect(rowWindow(0, 0, 220)).toEqual({ virtual: false, first: 0, last: 0, top: 0, bottom: 0 })
    expect(rowWindow(60, 0, 220)).toEqual({ virtual: false, first: 0, last: 60, top: 0, bottom: 0 })
  })

  it('at the top draws the first rows and one spacer below for the rest', () => {
    const win = rowWindow(100, 0, 220)
    expect(win).toMatchObject({ virtual: true, first: 0, last: 14, top: 0 })
    expect(win.bottom).toBe((100 - 14) * ROW_H)
  })

  it('in the middle draws the rows in view plus four on each side, with a spacer above and below', () => {
    const win = rowWindow(100, 1100, 220)
    expect(win.first).toBe(46)
    expect(win.last).toBe(64)
    expect(win.top).toBe(46 * ROW_H)
    expect(win.bottom).toBe((100 - 64) * ROW_H)
  })

  it('at the end fills the viewport and leaves no spacer below', () => {
    const win = rowWindow(100, 1980, 220)
    expect(win.first).toBe(86)
    expect(win.last).toBe(100)
    expect(win.top).toBe(86 * ROW_H)
    expect(win.bottom).toBe(0)
  })

  it('keeps the spacers and the drawn rows as tall as the whole list', () => {
    for (const top of [0, 500, 1100, 3000]) {
      const win = rowWindow(100, top, 220)
      expect(win.top + win.bottom + (win.last - win.first) * ROW_H).toBe(100 * ROW_H)
    }
  })

  it('turns on at 61 rows and reads the row height it is given', () => {
    expect(rowWindow(60, 0, 220).virtual).toBe(false)
    expect(rowWindow(61, 0, 220).virtual).toBe(true)
    const win = rowWindow(100, 0, 220, { rowHeight: 20 })
    expect(win.last).toBe(15)
    expect(win.top + win.bottom + (win.last - win.first) * 20).toBe(100 * 20)
  })
})

describe('card meta text', () => {
  it('counts the listed items and the unexpanded folders behind the card', () => {
    expect(cardMetaText({ state: 'files', items: [{}, {}], hiddenItems: 1, hiddenFolders: 2 })).toBe('3 items  2 folders')
    expect(cardMetaText({ state: 'files', items: [{}], hiddenItems: 0, hiddenFolders: 1 })).toBe('1 items  1 folder')
    expect(cardMetaText({ state: 'files', items: [{}, {}], hiddenItems: 0, hiddenFolders: 0 })).toBe('2 items')
    expect(cardMetaText({ state: 'files', items: [{}], hiddenFolders: 0 })).toBe('1 items')
  })

  it('keeps the text of a folder card that is not listing files', () => {
    expect(cardMetaText({ state: 'closed' })).toBe('')
    expect(cardMetaText({ state: 'open', folders: [{}, {}], hiddenFolders: 3 })).toBe('5 folders')
  })

  it('shows the file and folder counts on the card', () => {
    const tree = makeTree({
      root: 'demo',
      files: ['work/one.js', 'work/a/two.js', 'work/b/two.js'],
    })
    const state = createState(tree, [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 1 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    expect(cards.cards.get('work').meta.textContent).toBe('3 items  2 folders')
    cards.dispose()
  })
})

describe('card names', () => {
  const LONG = 'machineroom-very-long-name-tests'

  it('shows a short name in full with its slash and the long name cut from the middle', () => {
    expect(cardName('src')).toBe('src/')
    expect(cardName('', 'demo')).toBe('demo/')
    const exact = 'abcdefghijklmnopqrstuvwx'
    expect(exact).toHaveLength(CARD_NAME_MAX)
    expect(cardName(exact)).toBe(`${exact}/`)
    const name = cardName(LONG)
    expect(name.endsWith('/')).toBe(true)
    const cut = name.slice(0, -1)
    expect(cut).toHaveLength(CARD_NAME_MAX)
    expect(cut).toContain('...')
    expect(cut.startsWith('machineroom')).toBe(true)
    expect(cut.endsWith('name-tests')).toBe(true)
  })

  it('keeps the full path for the title', () => {
    expect(cardTitle('src/engine/cards')).toBe('src/engine/cards')
    expect(cardTitle(LONG)).toBe(LONG)
    expect(cardTitle('', 'demo')).toBe('demo')
  })

  it('puts the full path on the card and keeps a long name inside its width', () => {
    const rootName = LONG
    const tree = makeTree({ root: rootName, files: [`${rootName}/a.js`] })
    const state = createState(tree, [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), rootName, alwaysDepth: 2 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const root = cards.cards.get('')
    const folder = cards.cards.get(rootName)
    expect(root.element.title).toBe(rootName)
    expect(root.name.textContent).toBe('machineroom...name-tests/')
    expect(parseFloat(root.element.style.width)).toBeGreaterThan(CARD_W)
    expect(folder.element.title).toBe(rootName)
    expect(folder.name.textContent).toBe('machineroom...name-tests/')
    cards.dispose()
  })

  it('shows every card name on the ring', () => {
    const state = recentState()
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    for (const card of cards.cards.values()) {
      expect(card.name.style.display, card.path || 'root').not.toBe('none')
    }
    cards.dispose()
  })
})

describe('the strings the room draws', () => {
  it('starts every top-level string at the root card and gives the root no line', () => {
    const state = recentState()
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const links = cards.visibleLinks()
    expect(links).toContainEqual({ from: '', to: 'docs' })
    expect(links).toContainEqual({ from: 'lib', to: 'lib/a' })
    expect(links.some((link) => link.to === '')).toBe(false)
    expect(links.some((link) => link.from === null)).toBe(false)
    cards.dispose()
  })

  it('answers the same link array until a card enters or leaves', () => {
    const state = recentState()
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const links = cards.visibleLinks()
    for (let frame = 0; frame < 5; frame += 1) expect(cards.visibleLinks()).toBe(links)
    cards.update(state, 0.016, camera())
    expect(cards.visibleLinks()).toBe(links)
    cards.setOptions({ alwaysDepth: 0 })
    cards.update(state, 0.016, camera())
    expect(cards.visibleLinks()).not.toBe(links)
    cards.dispose()
  })
})

describe('the moving folder cards', () => {
  it('moves the anchor and routes a star to its new place', () => {
    const state = recentState()
    const cards = createCards(fakeScene(), { glScene: fakeScene() })
    const cam = camera()
    try {
      cards.sync(state)
      cards.update(state, 10, cam)
      const card = cards.cards.get('src')
      const layout = card.home.clone()
      const parkedAnchor = cards.anchor('src')
      const rootAnchor = cards.anchor('')
      const overview = cards.overviewSpheres()
      const start = new THREE.Vector3(0, 400, 0)

      cards.update(state, 0.016, cam, null, 0, 12)
      const movingAnchor = cards.anchor('src')
      const movingRoot = cards.anchor('')
      expect(movingAnchor.distanceTo(parkedAnchor)).toBeGreaterThan(40)
      expect(card.home).toEqual(layout)
      expect(card.glide).toEqual(layout)
      expect(cards.center('src')).toEqual(card.object.position)
      expect(cards.cardSphere('src')).toMatchObject({ x: card.base.x, y: card.base.y, z: card.base.z })
      expect(cards.overviewSpheres()).toEqual(overview)
      expect(movingRoot.distanceTo(rootAnchor)).toBeCloseTo(40, 6)

      const route = starRoute(start, ['', 'src'], cards.anchor, movingAnchor)
      expect(route).toEqual([
        { x: start.x, y: start.y, z: start.z },
        { x: movingRoot.x, y: movingRoot.y, z: movingRoot.z },
        { x: movingAnchor.x, y: movingAnchor.y, z: movingAnchor.z },
      ])

      cards.update(state, 0.016, cam, null, 0, 36)
      expect(cards.anchor('src').distanceTo(movingAnchor)).toBeGreaterThan(40)
    } finally {
      cards.dispose()
    }
  })

  it('keeps every card at its home under reduced motion', () => {
    const savedWindow = globalThis.window
    globalThis.window = { matchMedia: () => ({ matches: true }) }
    const state = recentState()
    const cards = createCards(fakeScene(), { glScene: fakeScene() })
    const cam = camera()
    try {
      cards.sync(state)
      cards.update(state, 0.016, cam, null, 1, 12)
      const anchors = [...cards.cards.keys()].map((path) => cards.anchor(path))
      cards.update(state, 0.016, cam, null, 1, 36)
      for (const [index, [path, card]] of [...cards.cards].entries()) {
        expect(card.object.position, path).toEqual(card.home)
        expect(cards.anchor(path), path).toEqual(anchors[index])
      }
    } finally {
      cards.dispose()
      globalThis.window = savedWindow
    }
  })

  it('glides to the new layout after a spacing change', () => {
    const state = recentState()
    const cards = createCards(fakeScene(), { glScene: fakeScene() })
    const cam = camera()
    try {
      cards.sync(state)
      cards.update(state, 10, cam)
      const card = cards.cards.get('src')
      const previous = card.home.clone()
      expect(cards.setOptions({ folderSpacing: 3200 })).toBe(true)
      cards.update(state, 0.016, cam)
      const next = card.home.clone()
      expect(next.length()).toBeGreaterThan(previous.length())
      expect(card.object.position.distanceTo(previous)).toBeGreaterThan(0)
      expect(card.object.position.distanceTo(next)).toBeGreaterThan(0)
      cards.update(state, 10, cam)
      expect(card.object.position.distanceTo(next)).toBeLessThan(0.001)
      expect(cards.setOptions({ folderSpacing: 3200 })).toBe(false)
    } finally {
      cards.dispose()
    }
  })
})

describe('the homes of the cards', () => {
  it('forgets the home of a card that leaves', () => {
    const state = recentState()
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    expect(cards.cards.has('lib/a')).toBe(true)
    expect(cards.homes().has('lib/a')).toBe(true)

    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    cards.setOptions({ alwaysDepth: 0 })
    cards.update(state, 0.016, camera())
    clock.mockReturnValue(2000)
    cards.update(state, 0.016, camera())
    clock.mockRestore()

    expect(cards.cards.has('lib/a')).toBe(false)
    expect(cards.homes().has('lib/a')).toBe(false)
    expect(cards.homes().size).toBe(cards.cards.size)
    cards.dispose()
  })
})

describe('fadeProgress', () => {
  it('finishes at once when still is true and eases over the fade otherwise', () => {
    expect(fadeProgress(0, 0, true)).toBe(1)
    expect(fadeProgress(0, 200, false)).toBeCloseTo(0.5)
    expect(fadeProgress(0, 900, false)).toBe(1)
  })
})

describe('viewInput', () => {
  const state = (recent, recentAt, latest) => ({
    files: new Map([['src/a.js', { path: 'src/a.js', exists: true }], ['docs/b.md', { path: 'docs/b.md', exists: true }]]),
    agents: new Map([['hermes', { focus: ['src/a.js'] }]]),
    recent,
    recentAt: new Map(Object.entries(recentAt)),
    latest,
  })

  it('opens only the recent paths touched in the last minute and a half', () => {
    const input = viewInput(state(['docs/b.md', 'src/a.js'], { 'docs/b.md': 0, 'src/a.js': 100000 }, 100000))
    expect(input.focus).toEqual(['', 'src/a.js'])
    expect(input.touched).toEqual(['docs/b.md', 'src/a.js'])
  })

  it('keeps pinned folders open', () => {
    expect(viewInput(state([], {}, 0), ['docs']).focus).toEqual(['', 'docs', 'src/a.js'])
  })
})

describe('viewKey', () => {
  const fixture = () => {
    const tree = makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md', 'src/new.js'], created: ['src/new.js'] })
    const state = createState(tree, [{ key: 'hermes', name: 'Hermes' }])
    state.agents.get('hermes').focus = ['src/a.js']
    state.recent = ['docs/b.md', 'src/a.js']
    state.recentAt = new Map([['docs/b.md', 1000], ['src/a.js', 2000]])
    state.latest = 2000
    return state
  }

  it('makes the same key for the same state', () => {
    const state = fixture()
    expect(viewKey(state, ['docs'])).toBe(viewKey(state, ['docs']))
  })

  it('leaves a stale recent touch out of the plan key', () => {
    const state = fixture()
    const before = viewKey(state, ['docs'])
    state.recent = ['docs/b.md', 'src/a.js', 'old/c.js']
    state.recentAt = new Map([['docs/b.md', 1000], ['src/a.js', 2000], ['old/c.js', -100000]])
    expect(viewKey(state, ['docs'])).toBe(before)
  })

  it('keeps the key when a focused path ends but stays recent (R75-6)', () => {
    const state = fixture()
    const before = viewKey(state, ['docs'])
    state.agents.get('hermes').focus = []
    expect(viewKey(state, ['docs'])).toBe(before)
  })

  it('changes when a write creates a file', () => {
    const state = fixture()
    const before = viewKey(state)
    apply(state, {
      type: 'tool.start',
      agent: 'hermes',
      runId: 'r1',
      time: 3000,
      order: 3000,
      id: 'c1',
      tool: 'write',
      label: 'write src/new.js',
      touches: [{ path: 'src/new.js', kind: 'file', mode: 'write' }],
    })
    expect(viewKey(state)).not.toBe(before)
  })

  it('changes when an agent focus changes', () => {
    const state = fixture()
    const before = viewKey(state)
    state.agents.get('hermes').focus = ['src/new.js']
    expect(viewKey(state)).not.toBe(before)
  })

  it('changes when a pin is added or removed', () => {
    const state = fixture()
    const before = viewKey(state)
    expect(viewKey(state, ['src'])).not.toBe(before)
    expect(viewKey(state, ['src', 'docs'])).not.toBe(viewKey(state, ['src']))
    expect(viewKey(state)).toBe(before)
  })

  it('changes when a recent path is added and when it ages out', () => {
    const state = fixture()
    const before = viewKey(state)
    apply(state, {
      type: 'tool.start',
      agent: 'hermes',
      runId: 'r1',
      time: 3000,
      order: 3000,
      id: 'c1',
      tool: 'read',
      label: 'read gen/c.js',
      touches: [{ path: 'gen/c.js', kind: 'file', mode: 'read' }],
    })
    const added = viewKey(state)
    expect(added).not.toBe(before)
    apply(state, {
      type: 'tool.start',
      agent: 'hermes',
      runId: 'r1',
      time: 3000 + RECENT_KEEP_MS + 1,
      order: 3001,
      id: 'c2',
      tool: 'read',
      label: 'read',
      touches: [],
    })
    expect(viewKey(state)).not.toBe(added)
  })
})

describe('openChain', () => {
  const tree = makeTree({ root: 'demo', files: ['src/engine/a.js', 'docs/b.md'], created: [] })
  const state = createState(tree, [{ key: 'hermes', name: 'Hermes' }])

  it('walks from a focused file to its folder and up to the root', () => {
    state.agents.get('hermes').focus = ['src/engine/a.js']
    expect([...openChain(state)].sort()).toEqual(['', 'src', 'src/engine'].sort())
  })

  it('keeps a focused folder and adds a pinned folder', () => {
    state.agents.get('hermes').focus = ['docs']
    expect([...openChain(state)].sort()).toEqual(['', 'docs'].sort())
  })

  it('adds a pinned folder with its ancestors', () => {
    state.agents.get('hermes').focus = []
    expect([...openChain(state, ['src/engine'])].sort()).toEqual(['', 'src', 'src/engine'].sort())
  })

  it('is empty when no agent has a focus', () => {
    state.agents.get('hermes').focus = []
    expect([...openChain(state)]).toEqual([])
  })
})

describe('the folders on the ring', () => {
  it('draws a fresh recent folder and its file row when another agent works elsewhere', () => {
    const state = recentState()
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const src = cards.cards.get('src')
    expect(src.view.state).toBe('files')
    expect(src.view.items).toEqual([])
    const mine = cards.cards.get('src/mine')
    expect(mine.view.state).toBe('files')
    expect(mine.view.items).toEqual([{ path: 'src/mine/m.js', kind: 'file' }])
    expect(cards.center('src/mine').equals(cards.cards.get('src/mine').object.position)).toBe(true)
    expect(cards.center('src/mine').equals(cards.center(''))).toBe(false)
    cards.dispose()
  })

  it('sprays every child of a folder passed as clicked', () => {
    const state = recentState()
    const flat = cardPlan(state, { alwaysDepth: 0 })
    const sprayed = cardPlan(state, { alwaysDepth: 0, sprayed: new Set(['lib']) })
    expect(flat.drawn.has('lib/a')).toBe(false)
    for (const name of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) expect(sprayed.drawn.has(`lib/${name}`)).toBe(true)
    expect(sprayed.placed.get('lib').y).toBeGreaterThan(flat.placed.get('lib').y)
    expect(sprayed.placed.get('lib').y).toBe(flat.placed.get('lib').y + 140)
    expect(sprayed.placed.get('lib/a').y).toBe(flat.placed.get('lib').y)
  })
})

describe('cardPlan', () => {
  it('passes the unexpanded folder outlines through to the cards', () => {
    const files = ['work/one.js', 'work/a/two.js', 'work/b/two.js', 'work/c/two.js', 'work/d/two.js']
    const state = createState(makeTree({ root: 'demo', files }), [])
    const layout = cardPlan(state, { alwaysDepth: 1 })
    const work = layout.drawn.get('work')
    expect(work.hiddenFolders).toBe(4)
    expect(work.back).toBe(3)
    expect(layout.drawn.get('').back).toBe(0)
  })

  it('draws the whole plan and gives the cards the same keys', () => {
    const state = recentState()
    const layout = cardPlan(state, { alwaysDepth: 2 })
    expect(layout.drawn.has('src/mine')).toBe(true)
    expect(layout.drawn.size).toBe(layout.plan.length)
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    expect([...cards.cards.keys()].sort()).toEqual([...layout.drawn.keys()].sort())
    expect(layout.drawn.get('lib').back).toBe(0)
    cards.dispose()
  })

  it('keeps a root card with ten file rows below the hub plane', () => {
    const tree = makeTree({ root: 'demo', files: Array.from({ length: 10 }, (_, index) => `root-${index}.js`) })
    const state = createState(tree, [])
    const layout = cardPlan(state, { alwaysDepth: 2, maxFiles: 10 })
    const root = layout.drawn.get('')
    expect(cardRows(root)).toBe(10)
    const size = cardSize(root)
    const center = layout.placed.get('')
    expect(center.x).toBe(0)
    expect(center.z).toBe(0)
    expect(center.y + size.height / 2).toBeLessThan(HUB_CENTER.y)
  })
})

describe('the selected card', () => {
  it('marks one card with is-selected and clears the mark with null', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 1 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const card = cards.cards.get('src')
    expect(cards.setSelected('src')).toBe(true)
    cards.update(state, 0.016, camera())
    expect(card.element.className).toContain('is-selected')
    expect(cards.setSelected('src')).toBe(false)
    expect(cards.setSelected(null)).toBe(true)
    cards.update(state, 0.016, camera())
    expect(card.element.className).not.toContain('is-selected')
    cards.dispose()
  })
})

describe('existingFiles', () => {
  const tree = makeTree({ root: 'demo', files: ['src/a.js', 'src/b.js', 'docs/notes.md'], created: ['src/b.js'] })
  const agents = [{ key: 'hermes', name: 'Hermes' }]
  const write = (path, time = 1) => ({
    type: 'tool.start',
    agent: 'hermes',
    runId: 'r1',
    time,
    order: time,
    id: `c${time}`,
    tool: 'write',
    label: `write ${path}`,
    touches: [{ path, kind: 'file', mode: 'write' }],
  })

  it('counts the files that exist at the start, not the created ones', () => {
    expect(createState(tree, agents).existingFiles).toBe(2)
  })

  it('adds one when a write turns a created file into an existing one, and not again', () => {
    const state = createState(tree, agents)
    apply(state, write('src/b.js'))
    expect(state.existingFiles).toBe(3)
    apply(state, write('src/b.js', 2))
    expect(state.existingFiles).toBe(3)
  })

  it('adds one when a write brings a file the tree does not hold', () => {
    const state = createState(tree, agents)
    apply(state, write('gen/new.js'))
    expect(state.existingFiles).toBe(3)
  })
})

describe('the card class string', () => {
  it('builds only when a class input changes, not on every frame', () => {
    const state = recentState()
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    for (const card of cards.cards.values()) card.classBuilds = 0

    for (let frame = 0; frame < 5; frame += 1) cards.update(state, 0.016, camera())
    for (const card of cards.cards.values()) expect(card.classBuilds, card.path || 'root').toBe(0)

    expect(cards.setSelected('docs')).toBe(true)
    cards.update(state, 0.016, camera())
    expect(cards.cards.get('docs').classBuilds).toBe(1)
    for (const card of cards.cards.values()) {
      if (card.path !== 'docs') expect(card.classBuilds, card.path || 'root').toBe(0)
    }
    cards.dispose()
  })
})

describe('the next card in the dance', () => {
  it('orders the cards by ring angle and puts the root last', () => {
    const spots = [
      { path: '', angle: 0, radius: 0 },
      { path: 'src', angle: 0, radius: 900 },
      { path: 'docs', angle: Math.PI / 2, radius: 900 },
      { path: 'src/lib', angle: Math.PI, radius: 900 },
    ]
    expect(danceOrder(spots)).toEqual(['src', 'docs', 'src/lib', ''])
    expect(danceOrder([{ path: 'root', angle: 0 }, { path: '', angle: 0 }])).toEqual(['root', ''])
  })

  it('walks to the next card in ring order and wraps after the root', () => {
    const order = ['src', 'docs', '']
    expect(nextDanceCard(order, '')).toBe('src')
    expect(nextDanceCard(order, 'src')).toBe('docs')
    expect(nextDanceCard(order, 'docs')).toBe('')
    expect(nextDanceCard(order, 'missing')).toBe('src')
    expect(nextDanceCard([], '')).toBe('')
    expect(nextDanceCard(null)).toBe('')
  })

  it('lifts one card per beat and leaves the others alone', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    const clock = vi.spyOn(performance, 'now').mockReturnValue(1000)
    cards.sync(state)
    cards.update(state, 0.016, camera())
    expect(cards.beat(1)).toBe(true)
    const lifted = [...cards.cards.values()].filter((card) => card.danceAt === 1000)
    expect(lifted).toHaveLength(1)
    clock.mockRestore()
    cards.dispose()
  })

  it('does not lift a card under reduced motion', () => {
    const savedWindow = globalThis.window
    globalThis.window = { matchMedia: () => ({ matches: true }) }
    try {
      const state = createState(makeTree({ root: 'demo', files: ['src/a.js'] }), [])
      const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
      cards.sync(state)
      cards.update(state, 0.016, camera())
      expect(cards.beat(1)).toBe(false)
      for (const card of cards.cards.values()) expect(card.danceAt).toBe(0)
      cards.dispose()
    } finally {
      globalThis.window = savedWindow
    }
  })
})

describe('the file list behind the plan', () => {
  it('appends a new file to the same list instead of walking the map again', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [])
    const first = viewInput(state, [])
    const files = first.files
    state.files.set('src/new.js', { path: 'src/new.js', exists: true, reads: 0, writes: 0, failed: false, yellow: false })
    const next = viewInput(state, [])
    expect(next.files).toBe(files)
    expect(next.files).toEqual(['docs/b.md', 'src/a.js', 'src/new.js'])
  })

  it('rebuilds the list when a created file becomes real', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'src/new.js'], created: ['src/new.js'] }), [
      { key: 'hermes', name: 'Hermes' },
    ])
    expect(viewInput(state, []).files).toEqual(['src/a.js'])
    apply(state, {
      type: 'tool.start',
      agent: 'hermes',
      time: 1,
      id: 'call-1',
      label: 'write src/new.js',
      touches: [{ kind: 'file', path: 'src/new.js', mode: 'write' }],
    })
    expect(state.fileVersion).toBe(1)
    expect(viewInput(state, []).files).toEqual(['src/a.js', 'src/new.js'])
  })
})

describe('hiding folder contents', () => {
  it('keeps today rows when folderContents is on', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'src/b.js', 'docs/c.md'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: true })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const src = cards.cards.get('src')
    expect(src.rows).toHaveLength(2)
    expect(src.items.hidden).toBe(false)
    expect(src.element.className).not.toContain('is-collapsed')
    expect(src.height).toBe(cardHeight(2))
    cards.dispose()
  })

  it('shows no visible rows when folderContents is off and keeps the head count', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'src/b.js', 'docs/c.md'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const src = cards.cards.get('src')
    expect(src.rows).toHaveLength(0)
    expect(src.items.children).toHaveLength(0)
    expect(src.items.hidden).toBe(true)
    expect(src.items.style.maxHeight).toBe('0px')
    expect(src.element.className).toContain('is-collapsed')
    expect(src.height).toBe(cardHeight(0))
    expect(src.meta.textContent).toBe('2 items')
    cards.dispose()
  })

  it('opens on head selection over 0.25s and closes when selection is lost', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'src/b.js', 'docs/c.md'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const src = cards.cards.get('src')
    const docs = cards.cards.get('docs')

    cards.setSelected('src')
    cards.update(state, 0.125, camera())
    expect(src.element.className).not.toContain('is-collapsed')
    expect(src.items.className).toContain('is-opening')
    expect(src.rows).toHaveLength(2)
    expect(src.height).toBeGreaterThan(cardHeight(0))
    expect(src.height).toBeLessThan(cardHeight(2))

    cards.update(state, 0.125, camera())
    expect(src.items.className).toBe('mr-card-items')
    expect(src.height).toBe(cardHeight(2))

    cards.setSelected('docs')
    cards.update(state, 0.125, camera())
    expect(src.height).toBeLessThan(cardHeight(2))
    expect(src.height).toBeGreaterThan(cardHeight(0))
    expect(docs.height).toBeGreaterThan(cardHeight(0))

    cards.update(state, 0.125, camera())
    expect(src.rows).toHaveLength(0)
    expect(src.items.hidden).toBe(true)
    expect(src.element.className).toContain('is-collapsed')
    expect(src.height).toBe(cardHeight(0))
    expect(docs.height).toBe(cardHeight(1))

    cards.clearSelection()
    cards.update(state, 0.25, camera())
    expect(docs.rows).toHaveLength(0)
    expect(docs.element.className).toContain('is-collapsed')
    cards.dispose()
  })

  it('opens on touch only when openOnTouch is on and closes when the touch fades unless selected', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const src = cards.cards.get('src')
    const docs = cards.cards.get('docs')

    cards.flashFile('src', 'src/a.js', 'white')
    cards.update(state, 0.25, camera())
    expect(src.rows).toHaveLength(1)
    expect(src.height).toBe(cardHeight(1))

    cards.update(state, 1.0, camera())
    cards.update(state, 0.25, camera())
    expect(src.rows).toHaveLength(0)
    expect(src.element.className).toContain('is-collapsed')

    cards.setSelected('src')
    cards.flashFile('src', 'src/a.js', 'white')
    cards.update(state, 0.25, camera())
    cards.update(state, 1.2, camera())
    expect(src.rows).toHaveLength(1)
    expect(src.height).toBe(cardHeight(1))

    cards.setOptions({ openOnTouch: false })
    cards.flashFile('docs', 'docs/b.md', 'white')
    cards.update(state, 0.25, camera())
    expect(docs.rows).toHaveLength(0)
    expect(docs.element.className).toContain('is-collapsed')
    cards.dispose()
  })

  it('snaps open and closed without animation under reduced motion', () => {
    const savedWindow = globalThis.window
    globalThis.window = { matchMedia: () => ({ matches: true }) }
    try {
      const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'src/b.js'] }), [])
      const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false })
      cards.sync(state)
      cards.update(state, 0.016, camera())
      const src = cards.cards.get('src')
      expect(src.height).toBe(cardHeight(0))

      cards.setSelected('src')
      cards.update(state, 0.016, camera())
      expect(src.height).toBe(cardHeight(2))
      expect(src.rows).toHaveLength(2)

      cards.setSelected(null)
      cards.update(state, 0.016, camera())
      expect(src.height).toBe(cardHeight(0))
      expect(src.rows).toHaveLength(0)
      cards.dispose()
    } finally {
      globalThis.window = savedWindow
    }
  })

  it('selects and opens a clicked subfolder row while shutting its parent, and sets inspected only for files', () => {
    const seen = []
    const state = createState(makeTree({ root: 'demo', files: ['src/ui/App.jsx', 'src/ui/sub/Panel.jsx'] }), [])
    const cards = createCards(fakeScene(), {
      glScene: fakeScene(),
      alwaysDepth: 2,
      folderContents: false,
      onInspect: (path) => seen.push(path),
    })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const parent = cards.cards.get('src/ui')
    expect(cards.cards.get('src/ui/sub')).toBeUndefined()

    cards.setSelected('src/ui')
    cards.update(state, 0.25, camera())
    const fileRow = parent.rows.find((entry) => entry.item.path === 'src/ui/App.jsx')
    const subRow = parent.rows.find((entry) => entry.item.path === 'src/ui/sub')
    expect(fileRow).toBeTruthy()
    expect(subRow).toBeTruthy()

    fileRow.row.fire('click')
    cards.setSelected(null)
    cards.update(state, 0.25, camera())
    expect(fileRow.row.className).toContain('is-inspected')
    expect(parent.element.className).not.toContain('is-collapsed')

    subRow.row.fire('click')
    expect(seen).toEqual(['src/ui/App.jsx', 'src/ui/sub'])
    const sub = cards.cards.get('src/ui/sub')
    expect(sub).toBeTruthy()
    const changed = cards.update(state, 0.25, camera())
    expect(changed).toBe(true)
    expect(sub.element.className).toContain('is-selected')
    expect(sub.element.className).not.toContain('is-collapsed')
    expect(sub.rows).toHaveLength(1)
    expect(sub.rows[0].row.className).not.toContain('is-inspected')
    expect(parent.element.className).not.toContain('is-selected')
    expect(parent.element.className).toContain('is-collapsed')
    expect(parent.rows).toHaveLength(0)
    cards.dispose()
  })

  it('stays open while a working agent touches a path in it and shuts when the touch ends', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [{ key: 'claude', name: 'Claude' }])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const src = cards.cards.get('src')
    const docs = cards.cards.get('docs')
    expect(src.element.className).toContain('is-collapsed')

    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 1000,
      order: 1,
      id: 'c1',
      tool: 'read',
      label: 'read src/a.js',
      touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }],
    })
    cards.flashFile('src', 'src/a.js', 'white')
    for (let step = 0; step < 30; step += 1) cards.update(state, 0.1, camera(), null, 1)
    expect(src.rows).toHaveLength(1)
    expect(src.height).toBe(cardHeight(1))
    expect(src.element.className).not.toContain('is-collapsed')
    expect(docs.element.className).toContain('is-collapsed')

    apply(state, {
      type: 'run.end',
      agent: 'claude',
      runId: 'r1',
      time: 4000,
      order: 2,
      ok: true,
    })
    cards.update(state, 0.25, camera(), null, 1)
    expect(src.rows).toHaveLength(0)
    expect(src.element.className).toContain('is-collapsed')
    expect(src.height).toBe(cardHeight(0))

    cards.setOptions({ openOnTouch: false })
    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r2',
      time: 5000,
      order: 3,
      id: 'c2',
      tool: 'read',
      label: 'read src/a.js',
      touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }],
    })
    cards.update(state, 0.25, camera(), null, 1)
    expect(src.rows).toHaveLength(0)
    expect(src.element.className).toContain('is-collapsed')
    cards.dispose()
  })

  it('opens a touched folder before shutting on wall time at 1x and 8x replay speed', () => {
    for (const speed of [1, 8]) {
      const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [])
      const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
      cards.sync(state)
      cards.update(state, 0.016, camera(), null, speed)
      const src = cards.cards.get('src')
      expect(src.element.className).toContain('is-collapsed')

      cards.flashFile('src', 'src/a.js', 'white')
      for (let step = 0; step < 16; step += 1) cards.update(state, 0.016, camera(), null, speed)
      expect(src.openLevel, `speed ${speed}`).toBe(1)
      expect(src.height, `speed ${speed}`).toBe(cardHeight(1))
      expect(src.rows, `speed ${speed}`).toHaveLength(1)
      expect(src.element.className, `speed ${speed}`).not.toContain('is-collapsed')

      for (let step = 0; step < 75; step += 1) cards.update(state, 0.016, camera(), null, speed)
      expect(src.openLevel, `speed ${speed}`).toBe(0)
      expect(src.height, `speed ${speed}`).toBe(cardHeight(0))
      expect(src.rows, `speed ${speed}`).toHaveLength(0)
      expect(src.element.className, `speed ${speed}`).toContain('is-collapsed')
      cards.dispose()
    }
  })

  it('shuts a touched folder after tool.end while the agent thinks for 10 seconds', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [{ key: 'claude', name: 'Claude' }])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const src = cards.cards.get('src')

    apply(state, { type: 'run.start', agent: 'claude', runId: 'r1', time: 500 })
    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 1000,
      id: 'c1',
      tool: 'read',
      label: 'read src/a.js',
      touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }],
    })
    cards.flashFile('src', 'src/a.js', 'white')
    for (let step = 0; step < 20; step += 1) cards.update(state, 0.1, camera(), null, 1)
    expect(src.openLevel).toBe(1)
    expect(src.rows).toHaveLength(1)
    expect(src.element.className).not.toContain('is-collapsed')
    expect(src.element.className).toContain('is-active')

    apply(state, { type: 'tool.end', agent: 'claude', runId: 'r1', time: 1200, id: 'c1', ok: true })
    expect(state.agents.get('claude').status).toBe('working')
    expect(state.agents.get('claude').openCalls.size).toBe(0)
    expect(state.agents.get('claude').focus).toEqual([])

    for (let step = 0; step < 100; step += 1) cards.update(state, 0.1, camera(), null, 1)
    expect(src.openLevel).toBe(0)
    expect(src.height).toBe(cardHeight(0))
    expect(src.rows).toHaveLength(0)
    expect(src.element.className).toContain('is-collapsed')
    expect(src.element.className).not.toContain('is-active')

    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 2000,
      id: 'c2',
      tool: 'read',
      label: 'read src/a.js',
      touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }],
    })
    cards.update(state, 0.25, camera(), null, 1)
    expect(src.openLevel).toBe(1)

    apply(state, { type: 'tool.end', agent: 'claude', runId: 'r1', time: 2000, id: 'c2', ok: true })
    for (let step = 0; step < 20; step += 1) cards.update(state, 0.1, camera(), null, 1)
    expect(src.openLevel).toBe(0)
    expect(src.element.className).toContain('is-collapsed')
    cards.dispose()
  })

  it('keeps a folder shut after seeking past tool.end mid-run', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [{ key: 'claude', name: 'Claude' }])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    cards.sync(state)
    cards.update(state, 0.016, camera())

    apply(state, { type: 'run.start', agent: 'claude', runId: 'r1', time: 500 })
    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 1000,
      id: 'c1',
      tool: 'read',
      label: 'read src/a.js',
      touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }],
    })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const src = cards.cards.get('src')
    expect(src.openLevel).toBe(1)
    expect(src.rows).toHaveLength(1)
    expect(src.element.className).not.toContain('is-collapsed')

    apply(state, { type: 'tool.end', agent: 'claude', runId: 'r1', time: 1200, id: 'c1', ok: true })
    expect(state.agents.get('claude').status).toBe('working')
    expect(state.agents.get('claude').focus).toEqual([])

    cards.sync(state)
    cards.update(state, 0.016, camera())
    expect(src.openLevel).toBe(0)
    expect(src.height).toBe(cardHeight(0))
    expect(src.rows).toHaveLength(0)
    expect(src.element.className).toContain('is-collapsed')
    cards.dispose()
  })

  it('keeps a folder shut during a later non-file tool, shifts on overlapping ends and shuts on error', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [{ key: 'claude', name: 'Claude' }])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const src = cards.cards.get('src')
    const docs = cards.cards.get('docs')

    apply(state, { type: 'run.start', agent: 'claude', runId: 'r1', time: 500 })
    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 1000,
      id: 'c1',
      tool: 'read',
      label: 'read src/a.js',
      touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }],
    })
    cards.flashFile('src', 'src/a.js', 'white')
    for (let step = 0; step < 5; step += 1) cards.update(state, 0.1, camera(), null, 1)
    expect(src.openLevel).toBe(1)

    apply(state, { type: 'tool.end', agent: 'claude', runId: 'r1', time: 1200, id: 'c1', ok: true })
    for (let step = 0; step < 20; step += 1) cards.update(state, 0.1, camera(), null, 1)
    expect(src.openLevel).toBe(0)

    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 3000,
      id: 'sh1',
      tool: 'shell',
      label: 'npm test',
      touches: [],
    })
    for (let step = 0; step < 100; step += 1) cards.update(state, 0.1, camera(), null, 1)
    expect(state.agents.get('claude').openCalls.size).toBe(1)
    expect(src.openLevel).toBe(0)
    expect(src.element.className).toContain('is-collapsed')
    expect(src.element.className).not.toContain('is-active')
    apply(state, { type: 'tool.end', agent: 'claude', runId: 'r1', time: 13000, id: 'sh1', ok: true })

    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 14000,
      id: 'o1',
      tool: 'read',
      label: 'read src/a.js',
      touches: [{ kind: 'file', path: 'src/a.js', mode: 'read' }],
    })
    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 14100,
      id: 'o2',
      tool: 'read',
      label: 'read docs/b.md',
      touches: [{ kind: 'file', path: 'docs/b.md', mode: 'read' }],
    })
    cards.update(state, 0.25, camera(), null, 1)
    expect(src.openLevel).toBe(1)
    expect(docs.openLevel).toBe(1)

    apply(state, { type: 'tool.end', agent: 'claude', runId: 'r1', time: 14200, id: 'o2', ok: true })
    for (let step = 0; step < 20; step += 1) cards.update(state, 0.1, camera(), null, 1)
    expect(src.openLevel).toBe(1)
    expect(src.element.className).not.toContain('is-collapsed')
    expect(src.element.className).toContain('is-active')
    expect(docs.openLevel).toBe(0)
    expect(docs.element.className).toContain('is-collapsed')
    expect(docs.element.className).not.toContain('is-active')

    apply(state, { type: 'error', agent: 'claude', runId: 'r1', time: 15000, text: 'crashed' })
    expect(state.agents.get('claude').openCalls.size).toBe(0)
    expect(state.agents.get('claude').focus).toEqual([])
    for (let step = 0; step < 20; step += 1) cards.update(state, 0.1, camera(), null, 1)
    expect(src.openLevel).toBe(0)
    expect(src.element.className).toContain('is-collapsed')
    expect(src.element.className).not.toContain('is-active')
    cards.dispose()
  })

  it('records a touch on a pinned undrawn subfolder itself in flashCluster and not its parent', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/ui/App.jsx', 'src/ui/sub/Panel.jsx'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    cards.sync(state)
    cards.update(state, 0.016, camera())
    const parent = cards.cards.get('src/ui')
    expect(cards.cards.get('src/ui/sub')).toBeUndefined()

    cards.setSelected('src/ui')
    cards.update(state, 0.25, camera())
    expect(parent.openLevel).toBe(1)

    cards.pin('src/ui/sub')
    cards.setSelected('src/ui/sub')
    cards.flashCluster('src/ui/sub', 'white')
    cards.update(state, 0.25, camera())

    const sub = cards.cards.get('src/ui/sub')
    expect(sub).toBeTruthy()
    expect(sub.openLevel).toBe(1)
    expect(sub.rows).toHaveLength(1)
    expect(sub.element.className).not.toContain('is-collapsed')
    for (let step = 0; step < 40; step += 1) cards.update(state, 0.05, camera())
    expect(parent.openLevel).toBe(0)
    expect(parent.rows).toHaveLength(0)
    expect(parent.element.className).toContain('is-collapsed')
    cards.dispose()
  })

  it('opens each card only once its parent card is 70 percent of the way', () => {
    const state = createState(
      makeTree({ root: 'demo', files: ['README.md', 'src/b.js', 'src/engine/a.js'] }),
      [],
    )
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    cards.sync(state)
    cards.update(state, 0.05, camera())
    const root = cards.cards.get('')
    const src = cards.cards.get('src')
    const engine = cards.cards.get('src/engine')
    expect(root.openLevel).toBe(0)
    expect(src.openLevel).toBe(0)
    expect(engine.openLevel).toBe(0)

    cards.recordTouch('', 4000)
    cards.recordTouch('src', 4000)
    cards.recordTouch('src/engine', 4000)

    cards.update(state, 0.05, camera())
    expect(root.openLevel).toBeGreaterThan(0)
    expect(src.openLevel).toBe(0)
    expect(engine.openLevel).toBe(0)

    let frames = 1
    while (src.openLevel === 0 && frames < 20) {
      expect(root.openLevel).toBeLessThanOrEqual(1)
      expect(engine.openLevel).toBe(0)
      cards.update(state, 0.05, camera())
      frames += 1
    }
    expect(src.openLevel).toBeGreaterThan(0)
    expect(root.openLevel).toBeGreaterThan(0.7)

    while (engine.openLevel === 0 && frames < 40) {
      cards.update(state, 0.05, camera())
      frames += 1
    }
    expect(engine.openLevel).toBeGreaterThan(0)
    expect(src.openLevel).toBeGreaterThan(0.7)

    for (let step = 0; step < 40; step += 1) cards.update(state, 0.05, camera())
    expect(root.openLevel).toBe(1)
    expect(src.openLevel).toBe(1)
    expect(engine.openLevel).toBe(1)
    expect(engine.rows).toHaveLength(1)
    cards.dispose()
  })

  it('sends a pulse from the root to the touched folder and keeps only that folder open', () => {
    const state = createState(
      makeTree({ root: 'demo', files: ['README.md', 'src/b.js', 'src/engine/a.js'] }),
      [{ key: 'claude', name: 'Claude' }],
    )
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    cards.sync(state)
    cards.update(state, 0.05, camera())
    const root = cards.cards.get('')
    const src = cards.cards.get('src')
    const engine = cards.cards.get('src/engine')

    apply(state, { type: 'run.start', agent: 'claude', runId: 'r1', time: 500 })
    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 1000,
      id: 'c1',
      tool: 'read',
      label: 'read src/engine/a.js',
      touches: [{ kind: 'file', path: 'src/engine/a.js', mode: 'read' }],
    })
    cards.flashFile('src/engine', 'src/engine/a.js', 'white')

    const order = []
    let rootPeak = false
    let srcPeak = false
    for (let frame = 0; frame < 60; frame += 1) {
      cards.update(state, 0.05, camera())
      if (root.openLevel > 0 && !order.includes('')) order.push('')
      if (src.openLevel > 0 && !order.includes('src')) order.push('src')
      if (engine.openLevel > 0 && !order.includes('src/engine')) order.push('src/engine')
      if (root.openLevel >= 1) rootPeak = true
      if (src.openLevel >= 1) srcPeak = true
    }
    expect(order).toEqual(['', 'src', 'src/engine'])
    expect(rootPeak).toBe(true)
    expect(srcPeak).toBe(true)
    expect(root.openLevel).toBe(0)
    expect(src.openLevel).toBe(0)
    expect(engine.openLevel).toBe(1)
    expect(engine.rows).toHaveLength(1)

    apply(state, { type: 'tool.end', agent: 'claude', runId: 'r1', time: 1200, id: 'c1', ok: true })
    for (let frame = 0; frame < 80; frame += 1) cards.update(state, 0.05, camera())
    expect(root.openLevel).toBe(0)
    expect(src.openLevel).toBe(0)
    expect(engine.openLevel).toBe(0)
    expect(engine.element.className).toContain('is-collapsed')
    cards.dispose()
  })

  it('keeps the hold for a completed read eight folders deep until the wave reaches it', () => {
    const folders = Array.from({ length: 8 }, (_, index) => `dir${index + 1}`)
    const ancestorFiles = folders.map((_, index) => [...folders.slice(0, index), 'a.js'].join('/'))
    const dir = folders.join('/')
    const path = `${dir}/a.js`
    const state = createState(
      makeTree({ root: 'demo', files: [...ancestorFiles, path] }),
      [{ key: 'claude', name: 'Claude' }],
    )
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    const view = camera()
    const step = 1 / 120
    const holdFrames = 132
    cards.sync(state)

    apply(state, { type: 'run.start', agent: 'claude', runId: 'r1', time: 500 })
    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 1000,
      id: 'c1',
      tool: 'read',
      label: `read ${path}`,
      touches: [{ kind: 'file', path, mode: 'read' }],
    })
    apply(state, { type: 'tool.end', agent: 'claude', runId: 'r1', time: 1200, id: 'c1', ok: true })
    cards.update(state, step, view)
    const card = cards.cards.get(dir)
    expect(card.openLevel).toBe(0)
    cards.flashFile(dir, path, 'white')

    let waitingFrames = 0
    while (card.openLevel === 0 && waitingFrames < 240) {
      cards.update(state, step, view)
      waitingFrames += 1
    }
    expect(card.openLevel).toBeGreaterThan(0)
    expect(waitingFrames).toBeGreaterThan(holdFrames)

    for (let frame = 1; frame < holdFrames; frame += 1) {
      cards.update(state, step, view)
      if (frame >= 30) expect(card.openLevel).toBe(1)
    }
    expect(card.rows).toHaveLength(1)

    for (let frame = 0; frame < 35; frame += 1) cards.update(state, step, view)
    expect(card.openLevel).toBe(0)
    cards.dispose()
  })

  it('clears the pulse of a card with no rows, so it does not open later', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/b.js', 'src/engine/a.js'] }), [{ key: 'claude', name: 'Claude' }])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: true })
    cards.sync(state)
    cards.update(state, 0.05, camera())
    const root = cards.cards.get('')
    expect(root.rows).toHaveLength(0)
    apply(state, { type: 'run.start', agent: 'claude', runId: 'r1', time: 500 })
    apply(state, {
      type: 'tool.start',
      agent: 'claude',
      runId: 'r1',
      time: 1000,
      id: 'c1',
      tool: 'read',
      label: 'read src/engine/a.js',
      touches: [{ kind: 'file', path: 'src/engine/a.js', mode: 'read' }],
    })
    for (let frame = 0; frame < 20; frame += 1) cards.update(state, 0.05, camera())
    expect(cards.cards.get('src/engine').openLevel).toBe(1)
    expect(root.openLevel).toBe(0)
    expect(root.pulse).toBe(false)
    cards.dispose()
  })

  it('opens the three cards in a wave from the root when folder contents turns on', () => {
    const state = createState(
      makeTree({ root: 'demo', files: ['README.md', 'src/b.js', 'src/engine/a.js'] }),
      [],
    )
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: false })
    cards.sync(state)
    cards.update(state, 0.05, camera())
    const root = cards.cards.get('')
    const src = cards.cards.get('src')
    const engine = cards.cards.get('src/engine')
    expect(root.openLevel).toBe(0)
    expect(src.openLevel).toBe(0)
    expect(engine.openLevel).toBe(0)

    cards.setOptions({ folderContents: true })
    const order = []
    for (let frame = 0; frame < 60; frame += 1) {
      if (src.openLevel > 0 && !order.includes('src')) {
        order.push('src')
        expect(root.openLevel, 'the root before src starts').toBeGreaterThan(0.7)
      }
      if (engine.openLevel > 0 && !order.includes('src/engine')) {
        order.push('src/engine')
        expect(src.openLevel, 'src before engine starts').toBeGreaterThan(0.7)
      }
      if (root.openLevel > 0 && !order.includes('')) order.push('')
      cards.update(state, 0.05, camera())
    }
    expect(order).toEqual(['', 'src', 'src/engine'])
    expect(root.openLevel).toBe(1)
    expect(src.openLevel).toBe(1)
    expect(engine.openLevel).toBe(1)
    expect(engine.rows).toHaveLength(1)
    cards.dispose()
  })

  it('shuts the three cards in the same wave from the root when folder contents turns off', () => {
    const state = createState(
      makeTree({ root: 'demo', files: ['README.md', 'src/b.js', 'src/engine/a.js'] }),
      [],
    )
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: true, openOnTouch: false })
    cards.sync(state)
    cards.update(state, 0.05, camera())
    const root = cards.cards.get('')
    const src = cards.cards.get('src')
    const engine = cards.cards.get('src/engine')
    expect(root.openLevel).toBe(1)
    expect(src.openLevel).toBe(1)
    expect(engine.openLevel).toBe(1)

    cards.setOptions({ folderContents: false })
    const order = []
    for (let frame = 0; frame < 60; frame += 1) {
      if (src.openLevel < 1 && !order.includes('src')) {
        order.push('src')
        expect(root.openLevel, 'the root before src starts').toBeLessThan(0.3)
      }
      if (engine.openLevel < 1 && !order.includes('src/engine')) {
        order.push('src/engine')
        expect(src.openLevel, 'src before engine starts').toBeLessThan(0.3)
      }
      if (root.openLevel < 1 && !order.includes('')) order.push('')
      cards.update(state, 0.05, camera())
    }
    expect(order).toEqual(['', 'src', 'src/engine'])
    expect(root.openLevel).toBe(0)
    expect(src.openLevel).toBe(0)
    expect(engine.openLevel).toBe(0)
    expect(engine.element.className).toContain('is-collapsed')
    cards.dispose()
  })

  it('moves all three cards in the same frame on a toggle under reduced motion', () => {
    const savedWindow = globalThis.window
    globalThis.window = { matchMedia: () => ({ matches: true }) }
    try {
      const state = createState(
        makeTree({ root: 'demo', files: ['README.md', 'src/b.js', 'src/engine/a.js'] }),
        [],
      )
      const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2, folderContents: false, openOnTouch: false })
      cards.sync(state)
      cards.update(state, 0.05, camera())
      const root = cards.cards.get('')
      const src = cards.cards.get('src')
      const engine = cards.cards.get('src/engine')
      expect(root.openLevel).toBe(0)
      expect(src.openLevel).toBe(0)
      expect(engine.openLevel).toBe(0)

      cards.setOptions({ folderContents: true })
      cards.update(state, 0.05, camera())
      expect(root.openLevel).toBe(1)
      expect(src.openLevel).toBe(1)
      expect(engine.openLevel).toBe(1)

      cards.setOptions({ folderContents: false })
      cards.update(state, 0.05, camera())
      expect(root.openLevel).toBe(0)
      expect(src.openLevel).toBe(0)
      expect(engine.openLevel).toBe(0)
      cards.dispose()
    } finally {
      globalThis.window = savedWindow
    }
  })
})

describe('the overview spheres with paths outside the file tree', () => {
  it('yields the same top-level cards and overview spheres as the clean state and reads the drawn position in cardSphere', () => {
    const tree = makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] })
    const clean = createState(tree, [{ key: 'claude', name: 'Claude' }])
    const dirty = createState(tree, [{ key: 'claude', name: 'Claude' }])
    dirty.agents.get('claude').focus = ['C:\\Outside\\note.txt', '/etc/hosts', 'missing.txt', 'another-root.md']
    dirty.recent = ['C:\\Outside\\note.txt', '/etc/hosts', 'missing.txt', 'another-root.md']
    dirty.recentAt = new Map([
      ['C:\\Outside\\note.txt', 0],
      ['/etc/hosts', 0],
      ['missing.txt', 0],
      ['another-root.md', 0],
    ])

    const cleanCards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    const dirtyCards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cleanCards.sync(clean)
    dirtyCards.sync(dirty)

    const cleanTop = [...cleanCards.cards.keys()].filter((path) => !path.includes('/')).sort()
    const dirtyTop = [...dirtyCards.cards.keys()].filter((path) => !path.includes('/')).sort()
    const cleanSpheres = cleanCards.overviewSpheres()
    const dirtySpheres = dirtyCards.overviewSpheres()

    expect(cleanTop).toEqual(['', 'docs', 'src'])
    expect(dirtyTop).toEqual(cleanTop)
    expect(dirtySpheres).toEqual(cleanSpheres)

    const srcCard = cleanCards.cards.get('src')
    expect(srcCard.base.equals(srcCard.home)).toBe(false)
    expect(cleanCards.cardSphere('src')).toMatchObject({
      x: srcCard.base.x,
      y: srcCard.base.y,
      z: srcCard.base.z,
    })

    cleanCards.dispose()
    dirtyCards.dispose()
  })
})

describe('trace outlines and holds', () => {
  it('traces a card face from its tab anchor and follows the card as it orbits and drifts', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js', 'docs/b.md'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    const cam = camera()
    cards.sync(state)
    cards.update(state, 0.05, cam, null, 1, 10)
    const tab = cards.anchor('src', new THREE.Vector3())
    const outline = cards.faceOutline('src', [])
    expect(outline).toHaveLength(8)
    expect(outline[0].x).toBeCloseTo(tab.x, 4)
    expect(outline[0].y).toBeCloseTo(tab.y, 4)
    expect(outline[7].x).toBeCloseTo(tab.x, 4)

    cards.update(state, 0.05, cam, null, 1, 30)
    const nextTab = cards.anchor('src', new THREE.Vector3())
    const nextOutline = cards.faceOutline('src', [])
    expect(nextTab.x).not.toBeCloseTo(tab.x, 1)
    expect(nextOutline[0].x).toBeCloseTo(nextTab.x, 4)
    expect(nextOutline[0].z).toBeCloseTo(nextTab.z + 2, 4)
    cards.dispose()
  })

  it('builds a row outline on an open card and holds card and row opacity until revealed', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    const cam = camera()
    cards.sync(state)
    cards.update(state, 0.05, cam, null, 1, 1)
    const box = cards.rowOutline('src', 'src/a.js', [])
    expect(box).toHaveLength(5)
    expect(box[0].y).toBeGreaterThan(box[2].y)
    expect(box[1].x).toBeGreaterThan(box[0].x)
    expect(box[4]).toEqual(box[0])

    cards.holdCard('docs')
    cards.holdRow('src/a.js')
    cards.update(state, 0.05, cam, null, 1, 2)
    expect(cards.cards.get('src').drawn.get('src/a.js').row.style.opacity).toBe('0')
    cards.revealRow('src/a.js', 0.5)
    expect(cards.cards.get('src').drawn.get('src/a.js').row.style.opacity).toBe('0.5')
    cards.revealRow('src/a.js', 1)
    expect(cards.cards.get('src').drawn.get('src/a.js').row.style.opacity).toBe('')
    cards.dispose()
  })

  it('reveals held cards and rows on sync', () => {
    const state = createState(makeTree({ root: 'demo', files: ['src/a.js'] }), [])
    const cards = createCards(fakeScene(), { glScene: fakeScene(), alwaysDepth: 2 })
    cards.holdCard('src')
    cards.holdRow('src/a.js')
    cards.update(state, 0.05, camera())
    const card = cards.cards.get('src')
    expect(card.opacity).toBe(0)
    expect(card.drawn.get('src/a.js').row.style.opacity).toBe('0')
    cards.sync(state)
    expect(card.opacity).toBe(1)
    expect(card.drawn.get('src/a.js').row.style.opacity).toBe('')
    cards.dispose()
  })
})

