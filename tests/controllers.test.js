import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  Controllers,
  deviceKey,
  neutral,
  normalizeAxis,
  profileFor,
  readControllers,
  saveProfile,
} from '../src/core/Controllers.js'
import { bindings, Input } from '../src/core/Input.js'

const pad = (index = 0, mapping = 'standard', id = `test-${index}`, n = 4, b = 17) => ({
  index,
  mapping,
  id,
  connected: true,
  axes: Array(n).fill(0),
  buttons: Array.from({ length: b }, () => ({ pressed: false, value: 0 })),
})
const press = (p, i, value = true) => {
  p.buttons[i] = { pressed: value, value: Number(value) }
}
const settings = () => ({ deadzone: 0.16, sensitivity: 1, keys: bindings })
const bind = (s, p, groups) => saveProfile(s, p, { custom: true, ...groups })

test('standard browser mapping preserves original six-axis and held controls', () => {
  const c = new Controllers(),
    p = pad(),
    s = settings()
  assert.deepEqual(c.poll([p], s, true), [])
  p.axes = [1, -1, 0.58, -1]
  for (const i of [5, 7, 2, 6, 11]) press(p, i)
  c.poll([p], s, true)
  assert.deepEqual(c.control, {
    yaw: normalizeAxis(0.58, 0.16),
    pitch: 1,
    roll: 1,
    lift: 0,
    thrust: 1,
    strafe: 1,
    fire: true,
    special: true,
    track: true,
    boost: false,
    brake: true,
  })
  press(p, 10)
  c.poll([p], s, true)
  assert.equal(c.control.lift, 1)
  assert.equal(c.control.thrust, 0)
  p.axes[1] = 0
  c.poll([p], s, true)
  assert.equal(c.control.boost, true)
})

test('flight/menu commands are edge triggered and require release across contexts', () => {
  const c = new Controllers(),
    p = pad(),
    s = settings()
  c.poll([p], s, false)
  press(p, 0)
  assert.deepEqual(c.poll([p], s, false), ['confirm'])
  assert.deepEqual(c.poll([p], s, false), [])
  assert.deepEqual(c.poll([p], s, true), [])
  press(p, 0, false)
  c.poll([p], s, true)
  press(p, 0)
  assert.deepEqual(c.poll([p], s, true), ['cycle'])
})

test('raw unknown mapping is inert until explicitly assigned; profile round-trips', () => {
  const c = new Controllers(),
    p = pad(2, '', 'generic'),
    s = settings()
  p.axes[0] = 1
  press(p, 7)
  c.poll([p], s, true)
  c.poll([p], s, true)
  assert.deepEqual(c.control, neutral())
  bind(s, p, { axes: { yaw: 'a0-' }, held: { fire: 'b7' }, flight: { jump: 'b1' } })
  const restored = JSON.parse(JSON.stringify(s))
  assert.equal(profileFor(restored, p).axes.yaw, 'a0-')
  c.poll([p], restored, true)
  assert.deepEqual(c.control, neutral())
  p.axes[0] = 0
  press(p, 7, false)
  c.poll([p], restored, true)
  p.axes[0] = 1
  press(p, 7)
  press(p, 1)
  assert.deepEqual(c.poll([p], restored, true), ['jump'])
  assert.equal(c.control.yaw, -1)
  assert.equal(c.control.fire, true)
})

test('independent stick, throttle and pedal axes combine; equal magnitudes favor lower slot', () => {
  const c = new Controllers(),
    s = settings(),
    stick = pad(0, '', 'stick'),
    throttle = pad(3, '', 'throttle'),
    pedals = pad(7, '', 'pedals')
  bind(s, stick, { axes: { yaw: 'a0+', pitch: 'a1-' }, held: { fire: 'b0' } })
  bind(s, throttle, { axes: { thrust: 'a0+', yaw: 'a1+' }, held: { boost: 'b1' } })
  bind(s, pedals, { axes: { roll: 'a0+' } })
  c.poll([pedals, throttle, stick], s, true)
  stick.axes = [1, -1, 0, 0]
  throttle.axes = [1, -1, 0, 0]
  pedals.axes[0] = -1
  press(stick, 0)
  press(throttle, 1)
  c.poll([pedals, throttle, stick], s, true)
  assert.equal(c.control.yaw, 1)
  assert.equal(c.control.pitch, 1)
  assert.equal(c.control.thrust, 1)
  assert.equal(c.control.roll, -1)
  assert.equal(c.control.fire, true)
  assert.equal(c.control.boost, true)
  c.poll([throttle, pedals], s, true)
  assert.equal(c.control.yaw, -1)
  assert.equal(c.control.pitch, 0)
  assert.equal(c.control.fire, false)
})

test('disconnect, replacement slot, and focus reset never reactivate held controls', () => {
  const c = new Controllers(),
    p = pad(),
    s = settings()
  c.poll([p], s, true)
  press(p, 7)
  c.poll([p], s, true)
  assert.equal(c.control.fire, true)
  c.forget(p.index)
  assert.deepEqual(c.control, neutral())
  c.poll([p], s, true)
  assert.equal(c.control.fire, false)
  press(p, 7, false)
  c.poll([p], s, true)
  press(p, 7)
  c.poll([p], s, true)
  assert.equal(c.control.fire, true)
  c.reset()
  c.poll([p], s, true)
  assert.equal(c.control.fire, false)
  const replacement = pad(0, 'standard', 'new-device')
  press(replacement, 7)
  c.poll([replacement], s, true)
  assert.equal(c.control.fire, false)
  c.poll([], s, true)
  assert.deepEqual(c.control, neutral())
})

test('profile edits are validated and re-arm only after neutral', () => {
  const c = new Controllers(),
    p = pad(0, '', 'raw', 2, 2),
    s = settings()
  bind(s, p, {
    axes: { yaw: 'a0+', pitch: 'a99-', roll: '__proto__' },
    held: { fire: 'b99' },
    menu: { confirm: 'b1' },
  })
  const profile = profileFor(s, p)
  assert.equal(profile.axes.pitch, '')
  assert.equal(profile.axes.roll, '')
  assert.equal(profile.held.fire, '')
  c.poll([p], s, true)
  p.axes[0] = 1
  c.poll([p], s, true)
  assert.equal(c.control.yaw, 1)
  bind(s, p, { axes: { yaw: 'a0-' } })
  c.poll([p], s, true)
  assert.equal(c.control.yaw, 0)
  p.axes[0] = 0
  c.poll([p], s, true)
  p.axes[0] = 1
  c.poll([p], s, true)
  assert.equal(c.control.yaw, -1)
})

test('standard controller can opt into custom mapping and restore its original layout', () => {
  const p = pad(),
    s = settings(),
    c = new Controllers()
  assert.equal(profileFor(s, p).standard, true)
  bind(s, p, { axes: { yaw: 'a0+' } })
  assert.equal(profileFor(s, p).standard, false)
  saveProfile(s, p, { custom: false })
  assert.equal(profileFor(s, p).standard, true)
  c.poll([p], s, true)
  p.axes[2] = 1
  c.poll([p], s, true)
  assert.equal(c.control.yaw, 1)
})

test('missing or denied browser API and sparse GamepadList fail closed', () => {
  assert.deepEqual(readControllers({}).pads, [])
  assert.deepEqual(
    readControllers({
      getGamepads() {
        throw new Error('SecurityError')
      },
    }).pads,
    []
  )
  const p = pad(3),
    gone = pad(4)
  gone.connected = false
  assert.deepEqual(readControllers({ getGamepads: () => [null, undefined, p, gone] }).pads, [p])
})

test('numeric sanitization, limits and hostile device name remain data', () => {
  for (const n of [NaN, Infinity, -Infinity, undefined, '1']) assert.equal(normalizeAxis(n, 0.2), 0)
  assert.equal(normalizeAxis(2, 1), 1)
  assert.equal(normalizeAxis(-2, -1), -1)
  assert.equal(normalizeAxis(0.1, 0.2), 0)
  assert.equal(normalizeAxis(0.5, 0), 0.5)
  const p = pad(0, '', '<img src=x onerror=alert(1)>')
  assert.equal(JSON.parse(deviceKey(p))[0], p.id)
  const s = settings()
  for (let i = 0; i < 50; i++) bind(s, pad(i), {})
  assert.equal(s.controllerProfiles.length, 32)
})

function inputFixture() {
  const input = Object.create(Input.prototype)
  input.game = { settings: settings(), inFlight: true, screen: 'play', view: 'flight', padAction() {} }
  input.held = new Set()
  input.controllers = new Controllers()
  input.clear()
  return input
}

test('Input.sample preserves keyboard, mouse, touch and legacy pitch inversion', () => {
  const input = inputFixture(),
    p = pad()
  input.controllers.poll([p], input.game.settings, true)
  p.axes[3] = -1
  input.controllers.poll([p], input.game.settings, true)
  assert.equal(input.sample().pitch, 1)
  input.game.settings.invert = true
  assert.equal(input.sample().pitch, -1)
  input.held.add('ArrowUp')
  assert.equal(input.sample().pitch, 0)
  input.clear()
  input.held.add('KeyW')
  input.held.add('Space')
  input.game.touch = {
    enabled: true,
    state: { sample: () => ({ yaw: 0.25, lift: 0.5, boost: true }) },
    clear() {},
  }
  input.mx = 1
  const x = input.sample()
  assert.equal(x.thrust, 1)
  assert.equal(x.fire, true)
  assert.equal(x.yaw, 0.355)
  assert.equal(x.lift, 0.5)
  assert.equal(x.boost, true)
  input.clear()
  input.tap('special')
  assert.equal(input.sample().special, true)
  assert.equal(input.sample().special, false)
})

test('Input.gamepad focus and permission loss clear controller output; dispatch stops on view change', () => {
  const input = inputFixture(),
    p = pad(),
    oldNav = Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    oldDoc = globalThis.document
  let focus = true,
    denied = false
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      getGamepads() {
        if (denied) throw new Error('blocked')
        return [p]
      },
    },
  })
  globalThis.document = { hidden: false, hasFocus: () => focus, querySelector: () => null }
  try {
    const actions = []
    input.game.padAction = (a) => {
      actions.push(a)
      input.game.view = 'map'
    }
    input.gamepad()
    press(p, 7)
    input.gamepad()
    assert.equal(input.sample().fire, true)
    focus = false
    input.gamepad()
    assert.equal(input.sample().fire, false)
    focus = true
    input.gamepad()
    assert.equal(input.sample().fire, false)
    press(p, 7, false)
    input.gamepad()
    press(p, 7)
    input.gamepad()
    denied = true
    input.gamepad()
    assert.equal(input.sample().fire, false)
    denied = false
    press(p, 7, false)
    input.gamepad()
    press(p, 0)
    press(p, 3)
    input.gamepad()
    assert.deepEqual(actions, ['cycle'])
  } finally {
    if (oldNav) Object.defineProperty(globalThis, 'navigator', oldNav)
    else delete globalThis.navigator
    if (oldDoc === undefined) delete globalThis.document
    else globalThis.document = oldDoc
  }
})

test('controller configuration renders hostile IDs as text and persists explicit choices', async () => {
  const { renderControllerSettings } = await import('../src/ui/ControllerSettings.js')
  const oldDoc = globalThis.document
  class Element {
    constructor(tag) {
      this.tag = tag
      this.children = []
      this.events = {}
      this.textContent = ''
    }
    append(...children) {
      this.children.push(...children)
    }
    replaceChildren() {
      this.children = []
    }
    addEventListener(name, fn) {
      this.events[name] = fn
    }
    set innerHTML(_) {
      throw new Error('Unsafe HTML sink')
    }
  }
  const descendants = (el) => [el, ...el.children.flatMap(descendants)]
  globalThis.document = { createElement: (tag) => new Element(tag) }
  try {
    const root = new Element('div'),
      p = pad(0, '', '<script>alert(1)</script>', 2, 2)
    let saved = 0
    const game = {
      settings: settings(),
      persist() {
        saved++
      },
    }
    renderControllerSettings(root, [p], '', game)
    const nodes = descendants(root)
    assert.ok(nodes.some((el) => el.tag === 'legend' && el.textContent.includes(p.id)))
    const select = nodes.find((el) => el.tag === 'select')
    select.value = 'a0-'
    select.events.change()
    assert.equal(saved, 1)
    assert.equal(profileFor(game.settings, p).axes.yaw, 'a0-')
    renderControllerSettings(root, [p], '', game)
    assert.equal(
      descendants(root).find((el) => el.tag === 'select'),
      select
    )
    renderControllerSettings(root, [], 'No controller exposed', game)
    assert.equal(
      descendants(root).some((el) => el.tag === 'select'),
      false
    )
  } finally {
    if (oldDoc === undefined) delete globalThis.document
    else globalThis.document = oldDoc
  }
})
test('two identical devices share bindings but have independent edges and deduplicate simultaneous commands', () => {
  const c = new Controllers(),
    s = settings(),
    a = pad(1, '', 'same'),
    b = pad(2, '', 'same')
  bind(s, a, { menu: { confirm: 'b1' } })
  const poll = () => c.poll([a, b], s, false)
  poll()
  press(a, 1)
  press(b, 1)
  assert.deepEqual(poll(), ['confirm'])
  assert.deepEqual(poll(), [])
  press(b, 1, false)
  poll()
  press(b, 1)
  assert.deepEqual(poll(), ['confirm'])
})

test('malformed entries are ignored and capped choices keep distinct hardware dimensions', () => {
  const a = pad(0, '', 'large', 33, 65),
    b = pad(1, '', 'large', 34, 66)
  assert.notEqual(deviceKey(a), deviceKey(b))
  const s = settings()
  bind(s, a, { axes: { yaw: 'a32+' }, held: { fire: 'b64' } })
  assert.equal(profileFor(s, a).axes.yaw, '')
  assert.equal(profileFor(s, a).held.fire, '')
  assert.deepEqual(
    readControllers({ getGamepads: () => [{ ...a, axes: {} }, { ...b, index: -1 }, a] }).pads,
    [a]
  )
})

test('wake-up with opposing shoulders held requires both to be released', () => {
  const c = new Controllers(),
    s = settings(),
    p = pad()
  press(p, 4)
  press(p, 5)
  c.poll([p], s, true)
  press(p, 4, false)
  c.poll([p], s, true)
  assert.deepEqual(c.control, neutral())
  press(p, 5, false)
  c.poll([p], s, true)
  press(p, 5)
  c.poll([p], s, true)
  assert.equal(c.control.roll, 1)
})

// Follow-up simulated browser-device regressions; physical controllers require separate testing.
test('menu pointer edges are neutral-armed, fire only in flight and never repeat while held', () => {
  const c = new Controllers(),
    p = pad(),
    s = settings()
  c.poll([p], s, false)
  p.axes[2] = 1
  press(p, 7)
  assert.deepEqual(c.poll([p], s, false), ['pointerClick'])
  assert.equal(c.pointer.x, 1)
  assert.equal(c.control.fire, false)
  assert.deepEqual(c.poll([p], s, false), [])
  c.poll([p], s, true)
  assert.equal(c.pointer.x, 0)
  assert.equal(c.control.fire, false)
  p.axes[2] = 0
  press(p, 7, false)
  c.poll([p], s, true)
  press(p, 7)
  assert.deepEqual(c.poll([p], s, true), [])
  assert.equal(c.control.fire, true)
})

test('raw preset explicit opt-in and alternate flight layouts', () => {
  const c = new Controllers(),
    p = pad(0, '', 'raw'),
    s = settings()
  saveProfile(s, p, { custom: false, preset: 'southpaw' })
  c.poll([p], s, true)
  p.axes = [1, -1, -1, 1]
  c.poll([p], s, true)
  assert.equal(c.control.yaw, 1)
  assert.equal(c.control.pitch, 1)
  assert.equal(c.control.strafe, -1)
  assert.equal(c.control.thrust, -1)
  p.axes = [0, 0, 0, 0]
  saveProfile(s, p, { custom: false, preset: 'translation' })
  c.poll([p], s, true)
  p.axes[1] = -1
  c.poll([p], s, true)
  assert.equal(c.control.lift, 1)
  assert.equal(c.control.thrust, 0)
  press(p, 10)
  c.poll([p], s, true)
  assert.equal(c.control.thrust, 1)
})

test('Windows raw DS4 preset translates Cross, triggers, hat and right stick', () => {
  const c = new Controllers(),
    p = pad(0, '', 'raw DS4', 10, 14),
    s = settings()
  p.axes[3] = p.axes[4] = -1
  p.axes[9] = 1.285714
  saveProfile(s, p, { custom: false, preset: 'raw-ds4' })
  c.poll([p], s, false)
  press(p, 1)
  assert.deepEqual(c.poll([p], s, false), ['confirm'])
  press(p, 1, false)
  c.poll([p], s, false)
  p.axes[9] = -1
  assert.deepEqual(c.poll([p], s, false), ['up'])
  p.axes[9] = 1.285714
  c.poll([p], s, true)
  p.axes[5] = -1
  p.axes[4] = 1
  c.poll([p], s, true)
  assert.equal(c.control.pitch, 1)
  assert.equal(c.control.fire, true)
})

test('virtual cursor activates only game UI, cycles enabled choices and hides safely', async () => {
  const { MenuPointer } = await import('../src/core/MenuPointer.js')
  const previous = globalThis.document
  let clicks = 0,
    events = [],
    inGame = true,
    target
  const node = { style: {}, setAttribute() {} }
  globalThis.document = {
    documentElement: { clientWidth: 800, clientHeight: 600 },
    createElement: () => node,
    body: { append() {} },
    elementFromPoint: () => ({ closest: () => target }),
  }
  try {
    const pointer = new MenuPointer()
    target = {
      tagName: 'BUTTON',
      closest: () => (inGame ? {} : null),
      click() {
        clicks++
      },
    }
    assert.equal(pointer.activate(), false)
    pointer.update({ x: 1, y: 0, scroll: 0 }, 100)
    assert.equal(pointer.visible, true)
    assert.equal(pointer.activate(), true)
    assert.equal(clicks, 1)
    inGame = false
    assert.equal(pointer.activate(), false)
    inGame = true
    target = {
      tagName: 'SELECT',
      closest: () => ({}),
      options: [{}, { disabled: true }, {}],
      selectedIndex: 0,
      dispatchEvent(event) {
        events.push(event.type)
      },
    }
    assert.equal(pointer.activate(), true)
    assert.equal(target.selectedIndex, 2)
    assert.deepEqual(events, ['input', 'change'])
    assert.equal(pointer.activate(-1), true)
    assert.equal(target.selectedIndex, 0)
    pointer.hide()
    assert.equal(pointer.activate(), false)
  } finally {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
  }
})
test('preset menu sticks never swap, small drift is ignored and arming requires neutral', () => {
  for (const preset of ['classic', 'southpaw', 'translation']) {
    const c = new Controllers(),
      p = pad(),
      s = { ...settings(), deadzone: 0 }
    saveProfile(s, p, { custom: false, preset })
    p.axes[2] = 1
    c.poll([p], s, false)
    assert.equal(c.pointer.x, 0)
    p.axes[2] = 0.09
    c.poll([p], s, false)
    assert.equal(c.pointer.x, 0)
    p.axes = [0, 1, -1, 1]
    c.poll([p], s, false)
    assert.deepEqual(c.pointer, { x: -1, y: 1, scroll: 1 })
    c.forget(p.index)
    assert.deepEqual(c.pointer, { x: 0, y: 0, scroll: 0 })
  }
})

test('manual configuration retains a known menu layout without enabling flight commands', () => {
  for (const raw of [false, true]) {
    const c = new Controllers(),
      p = raw ? pad(1, '', 'raw', 10, 14) : pad(),
      s = settings()
    if (raw) {
      p.axes[3] = p.axes[4] = -1
      p.axes[9] = 1.2857
    }
    saveProfile(s, p, { custom: false, preset: raw ? 'raw-ds4' : 'southpaw' })
    bind(s, p, { menu: { confirm: 'b5' } })
    const restored = JSON.parse(JSON.stringify(s))
    const poll = () => c.poll([p], restored, false, true)
    poll()
    press(p, raw ? 1 : 0)
    assert.deepEqual(poll(), ['confirm'])
    assert.deepEqual(poll(), [])
    press(p, raw ? 1 : 0, false)
    poll()
    press(p, raw ? 2 : 1)
    assert.deepEqual(poll(), ['back'])
    assert.deepEqual(c.control, neutral())
    press(p, raw ? 2 : 1, false)
    c.poll([p], restored, false)
    press(p, 5)
    assert.deepEqual(c.poll([p], restored, false), ['confirm'])
  }
})

test('raw DS4 is opt-in and all hat directions, triggers and face buttons translate', () => {
  const c = new Controllers(),
    p = pad(0, '', 'DS4', 10, 14),
    s = settings()
  p.axes[3] = p.axes[4] = -1
  const poll = () => c.poll([p], s, false)
  poll()
  press(p, 1)
  assert.deepEqual(poll(), [])
  press(p, 1, false)
  saveProfile(s, p, { custom: false, preset: 'raw-ds4' })
  poll()
  for (const [slot, edges] of [
    ['up'],
    ['up', 'right'],
    ['right'],
    ['down', 'right'],
    ['down'],
    ['down', 'left'],
    ['left'],
    ['up', 'left'],
  ].entries()) {
    p.axes[9] = slot / 3.5 - 1
    assert.deepEqual(poll(), edges)
    p.axes[9] = 1.285714
    poll()
  }
  for (const value of [0, 0.01, -0.04, NaN, Infinity]) {
    p.axes[9] = value
    assert.deepEqual(poll(), [])
  }
  for (const [index, edge] of [
    [3, 'pointerPrevious'],
    [4, 'pointerClick'],
  ]) {
    p.axes[index] = 1
    assert.deepEqual(poll(), [edge])
    assert.deepEqual(poll(), [])
    p.axes[index] = -1
    poll()
  }
  const fly = () => c.poll([p], s, true)
  fly()
  for (const [index, action] of [
    [1, 'cycle'],
    [2, 'dock'],
    [3, 'map'],
    [8, 'scanner'],
    [9, 'pause'],
  ]) {
    press(p, index)
    assert.deepEqual(fly(), [action])
    press(p, index, false)
    fly()
  }
  press(p, 0)
  p.axes[3] = 1
  fly()
  assert(c.control.special && c.control.track)
})

test('unsupported or corrupt preset IDs cannot enable raw pads', () => {
  const p = pad(0, '', 'unverified', 4, 12),
    s = settings()
  for (const preset of ['raw-ds4', 'classic', 'translation', '__proto__', 1]) {
    saveProfile(s, p, { custom: false, preset })
    assert.equal(profileFor(s, p).preset, '')
    const c = new Controllers()
    c.poll([p], s, false)
    press(p, 0)
    assert.deepEqual(c.poll([p], s, false), [])
    press(p, 0, false)
  }
})

test('two pads combine pointer axes, keep release edges independent and clear on removal', () => {
  const c = new Controllers(),
    a = pad(0),
    b = pad(2),
    s = settings()
  const poll = () => c.poll([b, a], s, false)
  poll()
  a.axes[2] = -1
  b.axes[2] = b.axes[3] = 1
  press(a, 7)
  press(b, 7)
  assert.deepEqual(poll(), ['pointerClick'])
  assert.deepEqual(c.pointer, { x: -1, y: 1, scroll: 0 })
  assert.deepEqual(c.poll([b], s, false), [])
  assert.equal(c.pointer.x, 1)
  c.poll([], s, false)
  assert.deepEqual(c.pointer, { x: 0, y: 0, scroll: 0 })
  assert.deepEqual(poll(), [])
  assert.deepEqual(c.pointer, { x: 0, y: 0, scroll: 0 })
})

test('menu confirmation prefers the panel action over the header close button and respects explicit focus', async (t) => {
  const { MenuPointer } = await import('../src/core/MenuPointer.js')
  const doc = { activeElement: null }
  const previous = globalThis.document
  const style = globalThis.getComputedStyle
  t.after(() => {
    if (previous === undefined) delete globalThis.document
    else globalThis.document = previous
    if (style === undefined) delete globalThis.getComputedStyle
    else globalThis.getComputedStyle = style
  })
  globalThis.document = doc
  globalThis.getComputedStyle = () => ({ visibility: 'visible' })
  const clicks = []
  const button = (name, header = false) => ({
    tagName: 'BUTTON',
    getClientRects: () => [{}],
    matches: () => false,
    closest: (selector) => selector === '#interface' || (selector === 'article' && !header),
    click: () => clicks.push(name),
    focus() {
      doc.activeElement = this
    },
    scrollIntoView() {},
  })
  const close = button('back', true)
  const items = [close, button('shield'), button('repair')]
  const root = { querySelectorAll: () => items }
  const cursor = new MenuPointer()
  cursor.navigate(root, 'confirm')
  assert.deepEqual(clicks, ['shield'])
  cursor.navigate(root, 'up')
  assert.equal(doc.activeElement, close)
  cursor.navigate(root, 'confirm')
  assert.deepEqual(clicks, ['shield', 'back'])
})
