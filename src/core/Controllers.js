// Browser Gamepad API adapter. No OS/USB permissions, dependencies or network I/O.
export const axes = ['yaw', 'pitch', 'roll', 'lift', 'thrust', 'strafe']
export const heldActions = ['fire', 'special', 'track', 'boost', 'brake']
export const flightActions = [
  'cycle',
  'dock',
  'map',
  'scanner',
  'pause',
  'jump',
  'engineering',
  'rear',
  'nearest',
  'shield',
  'repair',
  'tactical',
  'priority',
  'refit',
  'cockpit',
]
export const menuActions = ['confirm', 'back', 'pause', 'up', 'down', 'left', 'right']
const MAX_AXES = 32
const MAX_BUTTONS = 64
const MAX_PROFILES = 32
const standardFlight = {
  0: 'cycle',
  1: 'dock',
  3: 'map',
  8: 'scanner',
  9: 'pause',
  12: 'jump',
  13: 'engineering',
  14: 'rear',
  15: 'nearest',
}
const standardMenu = {
  0: 'confirm',
  1: 'back',
  3: 'back',
  9: 'pause',
  12: 'up',
  13: 'down',
  14: 'left',
  15: 'right',
}
const finite = (value) => typeof value === 'number' && Number.isFinite(value)
export const axisCount = (pad) => Math.min(pad.axes.length, MAX_AXES)
export const buttonCount = (pad) => Math.min(pad.buttons.length, MAX_BUTTONS)
export const deviceKey = (pad) =>
  JSON.stringify([String(pad.id ?? '').slice(0, 256), pad.mapping, pad.axes.length, pad.buttons.length])
export const neutral = () => ({
  yaw: 0,
  pitch: 0,
  roll: 0,
  lift: 0,
  thrust: 0,
  strafe: 0,
  fire: false,
  special: false,
  track: false,
  boost: false,
  brake: false,
})

export function readControllers(nav = globalThis.navigator) {
  try {
    if (typeof nav?.getGamepads !== 'function') return { pads: [], status: 'Gamepad API unavailable' }
    const pads = Array.from(nav.getGamepads() || []).filter(
      (p) =>
        p &&
        p.connected !== false &&
        Array.isArray(p.axes) &&
        Array.isArray(p.buttons) &&
        typeof p.id === 'string' &&
        typeof p.mapping === 'string' &&
        Number.isSafeInteger(p.index) &&
        p.index >= 0
    )
    return { pads, status: pads.length ? '' : 'No controller exposed. Connect one and press a button.' }
  } catch {
    return { pads: [], status: 'Gamepad API blocked or unavailable. Keyboard, mouse and touch still work.' }
  }
}

export function normalizeAxis(value, deadzone) {
  const x = finite(value) ? Math.max(-1, Math.min(1, value)) : 0
  const d = finite(deadzone) ? Math.max(0, Math.min(0.95, deadzone)) : 0.16
  return Math.sign(x) * Math.max(0, (Math.abs(x) - d) / (1 - d)) || 0
}

const pressed = (p, i) => p.buttons[i]?.pressed === true
const rawAxis = (p, i, d) => normalizeAxis(p.axes[i], d)
const validBinding = (v, p, axis) => {
  if (typeof v !== 'string') return ''
  const match = axis ? /^a(\d{1,2})([+-])$/.exec(v) : /^b(\d{1,2})$/.exec(v)
  if (!match || Number(match[1]) >= (axis ? axisCount(p) : buttonCount(p))) return ''
  return axis ? `a${Number(match[1])}${match[2]}` : `b${Number(match[1])}`
}

// Explicit presets only for unknown raw layouts; never guess from the name.
export function presetsFor(pad) {
  const list = []
  if (pad.mapping === 'standard' || (axisCount(pad) >= 4 && buttonCount(pad) >= 16))
    list.push(
      ['classic', 'Classic / standard order'],
      ['southpaw', 'Southpaw / left-stick aim'],
      ['translation', 'Spaceflight / lift first']
    )
  if (pad.mapping !== 'standard' && axisCount(pad) >= 10 && buttonCount(pad) >= 12)
    list.push(['raw-ds4', 'DualShock 4 Windows raw HID (verify readings)'])
  return list
}
// Opt-in Windows Chromium raw DS4 layout. Other drivers may expose different indices.
// Reference: Chromium gamepad_standard_mappings_win.cc, MapperDualshock4.
export function canonicalPad(pad, preset) {
  if (preset !== 'raw-ds4') return pad
  const b = (i) => pressed(pad, i)
  const trigger = (i) => finite(pad.axes[i]) && pad.axes[i] > 0.1
  const hat = pad.axes[9]
  // Only accept the eight discrete hat positions. Out-of-range and centered values are idle.
  const slot = finite(hat) ? (hat + 1) * 3.5 : NaN
  const d = slot >= 0 && slot <= 7 && Math.abs(slot - Math.round(slot)) < 0.12 ? Math.round(slot) : -1
  return {
    axes: [pad.axes[0], pad.axes[1], pad.axes[2], pad.axes[5]],
    buttons: [
      b(1),
      b(2),
      b(0),
      b(3),
      b(4),
      b(5),
      trigger(3),
      trigger(4),
      b(8),
      b(9),
      b(10),
      b(11),
      [0, 1, 7].includes(d),
      [3, 4, 5].includes(d),
      [5, 6, 7].includes(d),
      [1, 2, 3].includes(d),
      b(12),
    ].map((pressed) => ({ pressed })),
  }
}
export function profileFor(settings, pad) {
  const profiles = Array.isArray(settings?.controllerProfiles)
    ? settings.controllerProfiles.slice(0, MAX_PROFILES)
    : []
  const key = deviceKey(pad)
  const stored = profiles.find((p) => p?.key === key)
  const available = presetsFor(pad)
  const preset = available.some(([key]) => key === stored?.preset) ? stored.preset : ''
  // Keep a known menu layout while editing an empty or partial manual profile.
  const menuPreset = preset || (pad.mapping === 'standard' ? 'classic' : '')
  const standard = pad.mapping === 'standard' && stored?.custom !== true
  const groups = { axes: {}, held: {}, flight: {}, menu: {} }
  for (const [group, actions] of Object.entries({
    axes,
    held: heldActions,
    flight: flightActions,
    menu: menuActions,
  })) {
    for (const a of actions) groups[group][a] = validBinding(stored?.[group]?.[a], pad, group === 'axes')
  }
  return {
    key,
    standard,
    menuPreset,
    preset: stored?.custom === true ? '' : preset,
    hasMenu: Object.values(groups.menu).some(Boolean),
    ...groups,
  }
}

export function saveProfile(settings, pad, changes) {
  const key = deviceKey(pad)
  const current = profileFor(settings, pad)
  const profiles = Array.isArray(settings.controllerProfiles)
    ? settings.controllerProfiles.slice(0, MAX_PROFILES)
    : []
  const next = {
    ...current,
    ...changes,
    key,
    custom: changes.custom ?? !(current.standard || current.preset),
  }
  if (next.custom && current.menuPreset) next.preset = current.menuPreset
  delete next.hasMenu
  delete next.menuPreset
  delete next.standard
  settings.controllerProfiles = [next, ...profiles.filter((p) => p?.key !== key)].slice(0, MAX_PROFILES)
}

const boundAxis = (pad, binding, d) =>
  binding ? rawAxis(pad, Number(binding.slice(1, -1)), d) * (binding.endsWith('-') ? -1 : 1) : 0
const boundButton = (pad, binding) => !!binding && pressed(pad, Number(binding.slice(1)))

function evaluate(pad, profile, deadzone, flight, configuring) {
  if (!flight) {
    deadzone = finite(deadzone) ? Math.max(0.16, deadzone) : 0.16
    if (!profile.standard && !profile.preset && profile.menuPreset && (configuring || !profile.hasMenu)) {
      profile = { ...profile, preset: profile.menuPreset }
    }
  }
  const control = neutral()
  let edges, buttonsDown
  let pointer = { x: 0, y: 0, scroll: 0 }
  if (profile.standard || profile.preset) {
    pad = canonicalPad(pad, profile.preset)
    const axis = (i) => rawAxis(pad, i, deadzone)
    const down = (i) => pressed(pad, i)
    const aim = profile.preset === 'southpaw' ? 0 : 2,
      move = 2 - aim
    const shift = down(10),
      vertical = axis(move + 1),
      liftFirst = profile.preset === 'translation'
    if (!flight) pointer = { x: axis(2), y: axis(3), scroll: axis(1) }
    if (flight)
      Object.assign(control, {
        yaw: axis(aim),
        pitch: -axis(aim + 1),
        roll: Number(down(5)) - Number(down(4)),
        lift: shift !== liftFirst ? -vertical : 0,
        thrust: shift !== liftFirst ? 0 : -vertical,
        strafe: axis(move),
        fire: down(7),
        special: down(2),
        track: down(6),
        boost: shift && vertical === 0,
        brake: down(11),
      })
    edges = Object.entries(flight ? standardFlight : standardMenu)
      .filter(([i]) => down(Number(i)))
      .map(([, a]) => a)
    if (!flight && down(7)) edges.push('pointerClick')
    if (!flight && down(6)) edges.push('pointerPrevious')
    // Even if two opposing controls cancel, do not arm until both are released.
    buttonsDown = pad.buttons.some((b) => b?.pressed === true)
  } else {
    if (flight) {
      for (const a of axes) control[a] = boundAxis(pad, profile.axes[a], deadzone)
      for (const a of heldActions) control[a] = boundButton(pad, profile.held[a])
    }
    const bindings = flight ? profile.flight : profile.menu
    edges = Object.entries(bindings)
      .filter(([, b]) => boundButton(pad, b))
      .map(([a]) => a)
    if (!flight) {
      pointer = {
        x: boundAxis(pad, profile.axes.yaw, deadzone),
        y: -boundAxis(pad, profile.axes.pitch, deadzone),
        scroll: -boundAxis(pad, profile.axes.thrust, deadzone),
      }
      if (boundButton(pad, profile.held.fire)) edges.push('pointerClick')
      if (boundButton(pad, profile.held.track)) edges.push('pointerPrevious')
    }
    buttonsDown = edges.length > 0 || (flight && heldActions.some((a) => control[a]))
  }
  return {
    control,
    edges,
    pointer,
    quiet:
      !buttonsDown && axes.every((a) => control[a] === 0) && Object.values(pointer).every((v) => v === 0),
  }
}

export class Controllers {
  constructor() {
    this.reset()
  }
  reset() {
    this.devices = new Map()
    this.control = neutral()
    this.pointer = { x: 0, y: 0, scroll: 0 }
    this.flight = null
  }
  forget(index) {
    this.devices.delete(index)
    // Clear cached output immediately; the next poll restores remaining devices.
    this.control = neutral()
    this.pointer = { x: 0, y: 0, scroll: 0 }
  }
  poll(pads, settings, flight, configuring = false) {
    if (this.flight !== flight || this.configuring !== configuring) this.reset()
    this.configuring = configuring
    this.flight = flight
    const next = new Map(),
      control = neutral(),
      actions = new Set(),
      pointer = { x: 0, y: 0, scroll: 0 }
    // Stable index order breaks equal-magnitude ties and makes results reproducible.
    for (const pad of [...pads].sort((a, b) => a.index - b.index)) {
      const previous = this.devices.get(pad.index)
      // saveProfile replaces the array. Revalidate only when identity or options change.
      const profiles = settings.controllerProfiles
      const valid = previous && previous.profile.key === deviceKey(pad) && previous.profiles === profiles
      const profile = valid ? previous.profile : profileFor(settings, pad)
      const current = evaluate(pad, profile, settings.deadzone, flight, configuring)
      const armed = (valid && previous.armed) || current.quiet
      next.set(pad.index, { profile, profiles, armed, edges: new Set(current.edges) })
      // Require a neutral observation after connection, remap, focus or mode changes.
      if (!valid || !previous.armed || !armed) continue
      for (const a of axes)
        if (Math.abs(current.control[a]) > Math.abs(control[a])) control[a] = current.control[a]
      for (const a of heldActions) control[a] ||= current.control[a]
      for (const a of Object.keys(pointer))
        if (Math.abs(current.pointer[a]) > Math.abs(pointer[a])) pointer[a] = current.pointer[a]
      for (const a of current.edges) if (!previous.edges.has(a)) actions.add(a)
    }
    this.devices = next
    this.control = control
    this.pointer = pointer
    return [...actions]
  }
}
