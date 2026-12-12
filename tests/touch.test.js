import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Input, bindings } from '../src/core/Input.js'
import { Controllers } from '../src/core/Controllers.js'
import {
  TouchFlight,
  TouchState,
  flightShortcut,
  flightControls,
  stickVector,
  wantsTouch,
} from '../src/core/TouchFlight.js'
import { Instructor } from '../src/ui/Guide.js'
import { Simulation } from '../src/simulation/Simulation.js'
import { makeTrial } from '../src/simulation/Trials.js'
import { stock } from '../src/configuration/Design.js'

function setup(sim = new Simulation({ mode: 'training' })) {
  const input = Object.create(Input.prototype)
  const touch = Object.create(TouchFlight.prototype)
  const state = new TouchState()
  const game = {
    settings: { keys: bindings, sensitivity: 1, deadzone: 0.15 },
    touch,
    sim,
    input,
    audio: { unlock() {}, event() {} },
    inFlight: true,
    command: (action) => sim.action(action),
    refresh() {},
  }
  const controls = {}
  for (const action of ['stick', 'fire', 'special', 'boost', 'brake', 'rollLeft', 'rollRight']) {
    controls[action] = {
      dataset: { hold: action },
      setPointerCapture() {},
      classList: { add() {}, remove() {} },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    }
  }
  controls.more = { setAttribute() {} }
  Object.assign(touch, {
    game,
    state,
    enabled: true,
    tray: { hidden: true },
    root: { querySelectorAll: () => [] },
    controls,
    stick: controls.stick,
    positionStick() {},
  })
  Object.assign(input, { game, held: new Set() })
  input.clear()
  const down = (pointerId, action, clientX = 50, clientY = 50) =>
    touch.down({
      button: 0,
      pointerId,
      clientX,
      clientY,
      preventDefault() {},
      target: { closest: () => controls[action] },
    })
  const up = (pointerId) => touch.up({ pointerId })
  return { game, input, touch, state, down, up, sim }
}
test('touch defaults follow the hardware and both manual preferences take precedence', () => {
  assert.equal(wantsTouch('auto', false, 0), false)
  assert.equal(wantsTouch('auto', false, 5), true)
  assert.equal(wantsTouch('auto', true, 0), true)
  assert.equal(wantsTouch('off', true, 5), false)
  assert.equal(wantsTouch('on', false, 0), true)
  const markup = flightControls()
  const actions = [...markup.matchAll(/data-(?:tap|hold)="(\w+)"/g)].map((match) => match[1])
  assert.equal(actions.length, new Set(actions).size)
  for (const key of [
    'stick',
    'cut',
    'map',
    'pause',
    'shield',
    'hull',
    'special',
    'track',
    'fire',
    'brake',
    'boost',
    'priority',
  ])
    assert.ok(actions.includes(key))
})
test('radial stick dead zone and deflection are independent of size', () => {
  assert.deepEqual(stickVector(1, 2, 30), { x: 0, y: 0 })
  assert.deepEqual(stickVector(1, 2, 0), { x: 0, y: 0 })
  assert.deepEqual(stickVector(22, -22, 45), stickVector(44, -44, 90))
  const max = stickVector(144, 123, 30)
  assert.ok(Math.abs(Math.hypot(max.x, max.y) - 1) < 1e-10)
})
test('a held steering pointer is independent of multiple simultaneous beam and torpedo touches', () => {
  const { down, up, touch, input } = setup()
  down(1, 'stick', 85, 50)
  down(2, 'fire')
  down(3, 'special')
  down(4, 'stick', 1, 1)
  down(5, 'fire')
  up(2)
  up(3)
  const tick = input.sample()
  assert.equal(tick.yaw, 1)
  assert.ok(tick.fire && tick.special)
  assert.equal(input.sample().special, false)
  assert.equal(input.sample().fire, true)
  up(5)
  assert.equal(input.sample().fire, false)
  touch.move({ pointerId: 1, clientX: 50, clientY: 15 })
  assert.equal(input.sample().pitch, 1)
  input.game.settings.invert = true
  assert.equal(input.sample().pitch, -1)
  up(1)
  assert.equal(input.sample().pitch, 0)
})
test('slide holds track during translation, steering disengages it and dismissing More ends a held roll', () => {
  const { down, up, state, touch, input } = setup()
  touch.command('track')
  touch.command('slide')
  down(1, 'stick', 85)
  const slide = input.sample()
  assert.ok(slide.track && slide.strafe === 1 && !slide.yaw)
  up(1)
  touch.command('slide')
  down(2, 'stick', 85)
  assert.equal(input.sample().track, false)
  touch.command('more')
  down(3, 'rollLeft')
  assert.equal(input.sample().roll, -1)
  touch.command('more')
  assert.equal(input.sample().roll, 0)
  assert.equal(state.pointers.size, 1)
  input.clear()
  assert.equal(state.pointers.size, 0)
})
test('keyboard, gamepad and touch input combine and interruptions clear taps, axes, boost and tracking', () => {
  const { input, down, up, touch, state } = setup()
  touch.command('track')
  input.held.add('KeyW')
  input.controllers = new Controllers()
  const pad = { index: 0, id: 'test', mapping: 'standard', buttons: [], axes: [0, 0, 0, 0] }
  input.controllers.poll([pad], input.game.settings, true)
  pad.axes[0] = 0.7
  input.controllers.poll([pad], input.game.settings, true)
  down(10, 'boost')
  down(11, 'fire')
  const before = input.sample()
  assert.ok(before.thrust && before.strafe && before.boost && before.fire && before.track)
  down(12, 'brake')
  up(12)
  assert.equal(input.sample().brake, true)
  assert.equal(input.sample().brake, false)
  down(13, 'special')
  input.clear()
  const after = input.sample()
  assert.equal(state.pointers.size, 0)
  assert.ok(!after.boost && !after.fire && !after.special && !after.thrust && !after.track && !after.strafe)
})
test('training uses tap prompts, shield toggle and the correct navigation action', () => {
  const { sim, touch } = setup()
  const instructor = new Instructor(sim)
  assert.match(instructor.text(sim, {}, true), /Thrust/)
  touch.command('shield')
  assert.equal(sim.player.shields, false)
  assert.deepEqual(flightShortcut(sim, false), ['dock', 'Dock'])
  touch.command('context')
  assert.equal(sim.docking, true)
  assert.equal(flightShortcut(sim, false)[1], 'Cancel')
  touch.command('context')
  assert.equal(sim.docking, false)
  assert.deepEqual(flightShortcut(sim, true), ['rear', 'Front'])
  sim.action('setThrottle', 0.7)
  touch.command('cut')
  assert.equal(sim.player.throttle, 0)
  touch.command('jump')
  assert.equal(flightShortcut(sim, false)[0], 'wait')
  for (let i = 0; i < 300 && sim.jump.phase !== 'warp'; i++) sim.step(1 / 60)
  assert.deepEqual(flightShortcut(sim, false), ['jump', 'Skip'])
  touch.command('context')
  sim.step(1 / 60)
  assert.match(instructor.text(sim, {}, true), /Track.*Fire/)
})
test('Last Signal can be won through the touch input path in either flight model', () => {
  for (const advanced of [true, false]) {
    const { game, input, down, touch, sim } = setup(makeTrial(stock, 3))
    game.settings.advanced = advanced
    assert.equal(flightShortcut(sim, false)[1], 'Power')
    touch.command('track')
    down(10, 'fire')
    down(11, 'special')
    for (let step = 0; step < 18 * 60 && !sim.result; step++) sim.step(1 / 60, input.sample())
    assert.equal(sim.result, 'victory')
    assert.equal(sim.stats.kills, 5)
    assert.ok(sim.time < 18)
  }
})
