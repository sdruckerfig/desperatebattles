import { bindings, keyCap, label } from '../core/Input.js'
import { button, panel, esc, fullscreenAvailable } from './Menu.js'

export function settingsPanel(s, tab = 'Flight') {
  const range = (k, title, min = 0, max = 1) =>
    `<label class="range-setting">${title} <input type="range" min="${min}" max="${max}" step=".01" data-setting="${k}" value="${s[k]}"><output>${Math.round(s[k] * 100)}%</output></label>`
  const flag = (k, title) =>
    `<label>${title}<input type="checkbox" data-setting="${k}" ${s[k] ? 'checked' : ''}></label>`
  const select = (k, title, values) =>
    `<label class="choice-setting">${title}<select data-setting="${k}">${Object.entries(values)
      .map(([key, text]) => `<option value="${key}"${s[k] === key ? ' selected' : ''}>${text}</option>`)
      .join('')}</select></label>`
  const options = {
    Flight:
      select('touchControls', 'Touch controls', { auto: 'Automatic', on: 'Always on', off: 'Off' }) +
      range('sensitivity', 'Mouse sensitivity', 0.1, 3) +
      range('deadzone', 'Stick dead zone', 0, 0.55) +
      flag('invert', 'Invert vertical axis') +
      flag('advanced', 'Newtonian flight · unassisted thrust') +
      flag('freeSpin', 'Free rotation · coast after turning') +
      '<small>In Newtonian flight, cut thrust to coast. Turn to aim without changing course. Brake applies counterthrust and stops rotation.</small>' +
      flag('minimal', 'Minimal HUD'),
    Controllers:
      '<small>Press and release a button, then center the sticks. Right stick moves the cursor. Left stick scrolls. Cross/A or R2/RT activates. L2/LT selects the previous choice. Use the D-pad to focus controls and Circle/B to return.</small>' +
      '<small>Choose a preset or assign individual controls. Thrust is relative. Unrecognized devices need initial setup with mouse, keyboard or touch.</small>' +
      '<div id="controller-config"></div>' +
      '<img class="controller-map" src="../media/controller-map.svg" alt="Controller flight presets and menu controls">',
    Video:
      select('quality', 'Resolution', {
        low: 'Low · 70%',
        medium: 'Medium · 100%',
        high: 'High · native up to 160%',
      }) +
      flag('bloom', 'Particle glow') +
      flag('reduced', 'Reduce camera motion') +
      flag('flashes', 'Impact flashes') +
      flag('metrics', 'Performance overlay') +
      (fullscreenAvailable() ? button('fullscreen', 'Toggle fullscreen') : ''),
    Audio:
      flag('muted', 'Mute all') +
      range('music', 'Music') +
      range('ambience', 'Ambience') +
      range('effects', 'Effects') +
      range('comms', 'Communications'),
    Keys:
      '<small>Use a physical keyboard to rebind keys. Select a binding and press its replacement. Escape cancels. Conflicting keys swap. Binding a number overrides its throttle preset.</small>' +
      Object.keys(bindings)
        .map((k) => '<label>' + label(k) + button('bind-' + k, esc(keyCap(s.keys[k]))) + '</label>')
        .join('') +
      button('defaults', 'Reset bindings'),
  }
  return panel(
    'Settings',
    '<div class="tabs settings-tabs">' +
      Object.keys(options)
        .map((k) => button('options-' + k, k, tab === k ? 'on' : ''))
        .join('') +
      '</div>' +
      options[tab]
  )
}
