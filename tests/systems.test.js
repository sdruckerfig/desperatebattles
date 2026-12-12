import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Simulation } from '../src/simulation/Simulation.js'
import { coverage, adjustment } from '../src/simulation/Navigation.js'
import { flight, travel, physics } from '../src/configuration/balance.js'
import { Input, bindings } from '../src/core/Input.js'
import { Controllers } from '../src/core/Controllers.js'
import { Instructor } from '../src/ui/Guide.js'
import { read, store, score } from '../src/persistence/Store.js'
import { enemyShip, heroShip, stationModel, salvageModel } from '../src/rendering/Models.js'
import { craft } from '../src/configuration/balance.js'

test('map weights reflect live coverage and disruption at both endpoints', () => {
  const s = new Simulation({ mode: 'training' })
  const id = s.sector + 1
  assert.deepEqual(coverage(s, id), { linked: true, losses: 0 })
  assert.equal(adjustment(s, id), -2 * travel.relayDiscount)
  const energy = s.cost(id)
  s.station.hp = 0
  assert.equal(adjustment(s, id), 2 * travel.lossPenalty)
  assert.ok(s.cost(id) > energy)
})

test('departure assistance shortens charge and cannot skip emergency tow', () => {
  function charge(assist, emergency) {
    const s = new Simulation({ seed: 'TIDE' })
    if (emergency) {
      s.player.energy = 0
      s.action('destination', s.galaxy.sectors.find((t) => t.id !== s.sector && t.station).id)
    }
    s.action('jump')
    for (let i = 0; i < 600 && s.jump.phase !== 'warp'; i++) s.step(1 / 60, { track: assist })
    assert.equal(s.jump.phase, 'warp')
    assert.equal(s.action('skip'), !emergency)
    return s.time
  }
  assert.ok(charge(true, false) < charge(false, false))
  assert.equal(charge(true, true), charge(false, true))
})

test('tracking competes with propulsion and benefits from sensors', () => {
  const s = new Simulation({ mode: 'skirmish' })
  s.action('shield')
  s.step(1 / 60, { track: true })
  const first = (flight.trackingCost + physics.steeringCost) / 60
  assert.ok(Math.abs(s.stats.energy - first) < 1e-9)
  s.action('power', 'sensors')
  s.step(1 / 60, { track: true })
  assert.ok(s.stats.energy > first && s.stats.energy < 2 * first)
})

test('standard gamepad axes, dead zone, invert, click retention and brake', () => {
  const input = Object.create(Input.prototype)
  input.game = { settings: { keys: bindings, deadzone: 0.15, sensitivity: 1 } }
  input.held = new Set()
  input.controllers = new Controllers()
  input.clear()
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false }))
  const pad = { index: 0, id: 'test', mapping: 'standard', axes: [0, 0, 0, 0], buttons }
  const poll = () => input.controllers.poll([pad], input.game.settings, true)
  poll()
  pad.axes = [0.14, -1, 0.6, 1]
  poll()
  input.tap('fire')
  const axes = input.sample()
  assert.equal(axes.thrust, 1)
  assert.equal(axes.strafe, 0)
  assert.equal(axes.pitch, -1)
  assert.ok(axes.yaw > 0)
  assert.equal(axes.fire, true)
  assert.equal(input.sample().fire, false)
  buttons[2].pressed = buttons[11].pressed = true
  input.game.settings.invert = true
  poll()
  assert.equal(input.sample().pitch, 1)
  assert.equal(input.sample().special, true)
  assert.equal(input.sample().brake, true)
  buttons[10].pressed = true
  poll()
  assert.equal(input.sample().lift, 1)
  assert.equal(input.sample().thrust, 0)
  assert.equal(input.sample().boost, false)
  pad.axes[1] = 0
  poll()
  assert.equal(input.sample().boost, true)
})

test('training prompts follow actual movement and power changes', () => {
  const s = new Simulation({ mode: 'training' })
  const teacher = new Instructor(s)
  for (let i = 0; i < 50; i++) {
    s.step(1 / 60, { thrust: 1 })
    teacher.update(s)
  }
  assert.match(teacher.text(s, bindings), /brake/)
  for (let i = 0; i < 50; i++) {
    s.step(1 / 60, { brake: true })
    teacher.update(s)
  }
  assert.match(teacher.text(s, bindings), /scan/)
  teacher.done.add('scanner')
  assert.match(teacher.text(s, bindings), /Combat/)
  s.action('power', 'combat')
  teacher.update(s)
  assert.match(teacher.text(s, bindings), /map/)
})

test('local save slot round-trip, leaderboard cap and unavailable storage', () => {
  const data = new Map()
  const s = new Simulation({ seed: 'RU-9' })
  globalThis.localStorage = {
    getItem: (k) => data.get(k),
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  }
  try {
    store('save', s.save())
    assert.equal(Simulation.load(read('save')).save(), s.save())
    for (let i = 1; i <= 22; i++) {
      s.stats.kills = i
      score(s)
    }
    const list = read('scores')
    assert.equal(list.length, 20)
    assert.equal(list[0].score, s.report().score)
    store('save', null)
    assert.equal(read('save'), null)
    globalThis.localStorage.setItem = () => {
      throw Error('quota')
    }
    assert.equal(store('save', s.save()), false)
  } finally {
    delete globalThis.localStorage
  }
})

test('all model variants have finite batched geometry and reusable resources', () => {
  for (const build of [
    heroShip,
    stationModel,
    () => salvageModel(true),
    () => salvageModel(false),
    ...Object.keys(craft).map((k) => () => enemyShip(k)),
  ]) {
    const a = build(),
      b = build()
    assert.notEqual(a, b)
    let count = 0
    a.traverse((node) => {
      if (!node.isMesh) return
      count++
      for (const attr of Object.values(node.geometry.attributes)) assert.ok(attr.array.every(Number.isFinite))
    })
    assert.ok(count > 0 && count <= 16)
    assert.equal(a.children[0].geometry, b.children[0].geometry)
  }
})
