import { TouchFlight } from './TouchFlight.js'
import { Credits } from '../ui/Credits.js'
import { Shipyard, shipyardMarkup } from '../ui/Shipyard.js'
import { selectedDesign, decodeChallenge } from '../persistence/Blueprints.js'
import { normalizeDesign } from '../configuration/Design.js'
import { priorities } from '../simulation/Shields.js'
import { challenges, makeTrial } from '../simulation/Trials.js'
import { Simulation } from '../simulation/Simulation.js'
import { Input, bindings, keyCap, thrustPreset } from './Input.js'
import { Sound } from '../audio/Sound.js'
import { Renderer } from '../rendering/Renderer.js'
import { home, panel, button, briefing, difficultyHint, results, duration, icon } from '../ui/Menu.js'
import { settingsPanel } from '../ui/Settings.js'
import { guide, Instructor } from '../ui/Guide.js'
import { consoles, updateConsole } from '../ui/Console.js'
import { drawScanner } from '../ui/Scanner.js'
import { read, store, settings, score } from '../persistence/Store.js'

const $ = (id) => document.getElementById(id)
const step = 1 / 60
const seed = () => Math.random().toString(36).substring(2, 10).toUpperCase()
const move = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
const views = ['scanner', 'tactical', 'map', 'rear', 'engineering']
const actions = ['nearest', 'cycle', 'shield', 'repair', 'dock', 'jump', 'priority', 'refit']

export class Game {
  constructor() {
    this.ui = $('interface')
    this.settings = settings()
    this.renderer = new Renderer()
    this.audio = new Sound(this.settings)
    this.input = new Input(this)
    this.touch = new TouchFlight(this, $('flight-pad'))
    this.active = selectedDesign()
    this.diff = 1
    this.clock = 0
    this.acc = 0
    this.last = 0
    this.frames = 0
    this.stamp = 0
    this.ui.addEventListener('focusin', (e) => {
      if (e.target.matches('nav button:enabled:not(.selected)')) this.select(e.target)
    })
    // A stationary mouse can receive pointerover when D-pad selection changes the layout.
    this.ui.addEventListener('pointermove', (e) => {
      const b = e.target.closest('nav button:enabled')
      if (b && !b.classList.contains('selected')) this.select(b)
    })
    this.ui.addEventListener('click', (e) => {
      const b = e.target.closest('button')
      if (!b || b.disabled) return
      this.audio.unlock()
      this.audio.event({ type: 'click' }, this.sim)
      this.activate(b.dataset.id, b)
    })
    this.ui.addEventListener('input', (e) => {
      const k = e.target.dataset.setting,
        el = e.target
      if (!k) return
      this.settings[k] = el.type === 'checkbox' ? el.checked : el.type === 'range' ? +el.value : el.value
      if (el.type === 'range') el.nextElementSibling.textContent = Math.round(el.value * 100) + '%'
      if (k === 'touchControls') this.touch.configure()
      this.persist()
    })
    this.menu()
    requestAnimationFrame(this.tick)
  }
  get live() {
    return this.screen === 'play'
  }
  get inFlight() {
    return this.live && ['flight', 'rear'].includes(this.view)
  }
  get caps() {
    return Object.fromEntries(Object.entries(this.settings.keys).map(([k, v]) => [k, keyCap(v)]))
  }
  persist() {
    store('options', this.settings)
  }
  show(screen, html = '') {
    this.input.release()
    this.yard?.dispose()
    this.yard = null
    this.credits = null
    this.ui.innerHTML = html
    this.screen = screen
    this.binding = null
    this.view = 'flight'
    this.syncSurface()
    for (const el of ['tips', 'lesson', 'comms', 'travel']) $(el).textContent = ''
  }
  syncSurface() {
    if (document.body?.dataset) {
      document.body.dataset.screen = this.screen
      document.body.dataset.view = this.view
    }
    this.touch?.sync()
  }
  menu() {
    this.save()
    this.sim = null
    this.renderer.setHero(this.active)
    this.show('home', home(!!read('save'), this.settings.muted, this.active, this.activeSaved))
  }
  brief(value = seed()) {
    this.show(
      'brief',
      briefing(this.mode, this.diff, value, !!read('save'), this.caps, this.active, this.activeSaved)
    )
  }
  openYard(fragment = '', trialId = null) {
    if (this.live) {
      if (!this.sim.canRefit) return this.notify('Refit at a secure campaign relay while docked', true)
      this.save()
    }
    const trial = challenges.findIndex((entry) => entry.id === trialId)
    let shared = null,
      message = trial < 0 ? '' : challenges[trial].name + ' selected. Choose Test flight when ready.'
    if (fragment) {
      try {
        shared = decodeChallenge(fragment)
        if (shared) message = 'Challenge from ' + shared.name + '. Run comparison or load B to try the ship.'
      } catch (error) {
        message = error.message
      }
    }
    this.showYard({
      origin: this.screen,
      refit: this.live,
      view: this.view,
      seed: this.screen === 'brief' ? $('seed').value : null,
      draft: normalizeDesign(this.live ? this.sim.design : this.active),
      page: shared || trial >= 0 ? 'Trials' : 'Outfit',
      message,
      reference: shared,
      shared,
      trial: Math.max(0, trial),
      undo: [],
      confirm: null,
      runs: null,
    })
  }
  showYard(ctx) {
    this.show('yard', shipyardMarkup(ctx.refit))
    $('hud').hidden = true
    this.yard = new Shipyard(this.ui, ctx, this.settings.reduced, (op) => this.leaveYard(op))
  }
  leaveYard(op) {
    const ctx = this.yard.ctx
    if (op === 'trial') {
      // Suspend the original sortie in memory. Trial events and the debrief
      // belong only to the temporary skirmish, even on restart or defeat.
      this.trialSession = {
        ctx,
        sim: this.sim,
        history: this.history,
        notice: this.notice,
        alert: this.alert,
        noticeEnd: this.noticeEnd,
      }
      return this.start(makeTrial(ctx.draft, ctx.trial))
    }
    if (op === 'apply') {
      if (ctx.refit && !this.sim.action('refit', ctx.draft))
        return this.yard.notice('Refit unavailable. Return to a secure berth.')
      this.active = normalizeDesign(ctx.draft)
      this.renderer.setHero(this.active)
      this.activeSaved = store('activeShip', this.active)
      if (ctx.refit) this.save()
    }
    if (ctx.refit) {
      this.show('play')
      if (op === 'back' && ctx.view !== 'flight') this.switchView(ctx.view)
      if (op === 'apply' && this.saveFailed)
        this.notify('Storage unavailable · refit active for this flight', true)
    } else if (ctx.origin === 'brief') this.brief(ctx.seed)
    else this.menu()
  }
  endTrial() {
    const { ctx, ...flight } = this.trialSession
    this.trialSession = null
    Object.assign(this, flight)
    ctx.page = 'Trials'
    ctx.picking = false
    ctx.message = 'Test flight ended. Draft retained.'
    this.showYard(ctx)
  }
  debrief() {
    this.show('result', results(this.sim, !!this.trialSession))
  }
  save() {
    if (this.sim?.mode !== 'campaign' || this.sim.result) return
    this.saved = this.sim.time
    this.saveFailed = !store('save', this.sim.save())
  }
  pause() {
    if (!this.live) return
    this.save()
    this.pauseMenu()
  }
  pauseMenu() {
    this.show(
      'pause',
      panel(
        'Flight paused',
        `
      <h3>${this.sim.mode} &nbsp; / &nbsp; ${this.sim.current.code} &nbsp; / &nbsp; ${duration(this.sim.time)}</h3>
      ${button('resume', 'Resume flight', 'primary')}${button('manual', 'Flight manual')}${button('settings', 'Settings')}
      ${button('retry', 'Restart sortie')}${this.trialSession ? button('endTrial', 'Back to Shipyard') : button('home', 'Main menu')}
      ${this.sim.mode === 'campaign' ? '<p>' + (this.saveFailed ? 'Storage unavailable. Leaving this flight will lose progress.' : 'Campaign saved locally.') + '</p>' : ''}`
      )
    )
  }
  start(s) {
    this.sim = s
    this.history = []
    this.acc = 0
    this.noticeEnd = 0
    this.instructor = s.mode === 'training' ? new Instructor(s) : null
    this.show('play')
    this.nextRefresh = 0
    this.notify(
      s.mode === 'campaign'
        ? 'Defend the relays · ' + s.galaxy.fleets.length + ' fleets remain'
        : s.mode === 'training'
          ? 'Flight school · Meridian'
          : this.trialSession
            ? s.rescue
              ? 'Clear the siege before ' + s.rescue.name + ' goes dark'
              : 'Test flight · ' + challenges[this.trialSession.ctx.trial].name
            : 'Clear the sector'
    )
    this.save()
  }
  finish(lastBlast = false) {
    const s = this.sim
    if (s.mode !== 'training' && !this.trialSession) score(s)
    if (s.mode === 'campaign') store('save', null)
    // Freeze the authoritative clock immediately, but allow the last hull
    // to break apart in view. The debrief never counts this as flight time.
    if (lastBlast && this.inFlight) {
      this.show('afterglow')
      this.blastTime = 0
    } else this.debrief()
  }
  notify(text, alert = false) {
    this.history.push(duration(this.sim.time) + '  ' + text)
    if (this.history.length > 40) this.history.shift()
    this.notice = text
    this.alert = alert
    this.noticeEnd = this.sim.time + (alert ? 5 : 3.2)
  }
  select(b) {
    this.ui.querySelector('nav .selected')?.classList.remove('selected')
    b.classList.add('selected')
    if (this.ui.querySelector('nav :focus')) b.focus()
    this.audio.event({ type: 'hover' }, this.sim)
  }
  back() {
    if (this.yard) return this.yard.action('back')
    if (this.screen === 'afterglow') return this.debrief()
    if (this.live) {
      if (this.view !== 'flight') this.switchView('flight')
      else this.pause()
    } else if (this.screen === 'pause') this.show('play')
    else if (this.screen === 'result') this.trialSession ? this.endTrial() : this.menu()
    else if (this.screen === 'retry') this.pauseMenu()
    else if (this.sim) this.pauseMenu()
    else this.menu()
  }
  activate(id, b) {
    if (this.yard) return this.yard.action(id)
    if (this.credits && id === 'credit-sound') {
      this.settings.muted = this.credits.audible
      this.persist()
      return
    }
    if (this.credits && id.endsWith('-credit')) return this.credits.action(id)
    if (id === 'shipyard') return this.openYard()
    if (id === 'endTrial') return this.endTrial()
    if (id === 'fullscreen') {
      const req = document.fullscreenElement
        ? document.exitFullscreen()
        : document.documentElement.requestFullscreen?.()
      req?.catch(() => {
        if (b) b.title = 'Fullscreen unavailable in this browser'
      })
    } else if (id === 'audio') {
      this.settings.muted = !this.settings.muted
      this.persist()
      b.innerHTML = icon(this.settings.muted ? 'mute' : 'sound')
    } else if (id === 'back') this.back()
    else if (id === 'home') this.menu()
    else if (id === 'resume') this.show('play')
    else if (id === 'training') this.start(new Simulation({ mode: id, seed: 'KESTREL' }))
    else if (id === 'campaign' || id === 'skirmish') {
      this.mode = id
      this.brief()
    } else if (id === 'continue') {
      try {
        this.start(Simulation.load(read('save')))
      } catch {
        this.show(
          'error',
          panel('Save unavailable', '<p>The local record is damaged or from an incompatible version.</p>')
        )
      }
    } else if (id.startsWith('diff')) {
      this.diff = Number(id.slice(4))
      this.ui.querySelectorAll('.tabs button').forEach((el) => el.classList.toggle('on', el === b))
      $('difftext').textContent = difficultyHint(this.diff)
    } else if (id === 'launch')
      this.start(
        new Simulation({
          mode: this.mode,
          difficulty: this.diff,
          design: this.active,
          seed: $('seed').value.trim() || seed(),
        })
      )
    else if (id === 'retry')
      this.show(
        'retry',
        panel(
          'Restart sortie?',
          `<p>Restart the same sector seed and discard progress on this sortie?</p>${button('restart', 'Restart', 'primary')}${button('back', 'Cancel')}`
        )
      )
    else if (id === 'restart') {
      const ctx = this.trialSession?.ctx
      this.start(ctx ? makeTrial(ctx.draft, ctx.trial) : new Simulation(this.sim))
    } else if (id === 'credits') {
      this.show(id, guide(id, this.settings))
      this.credits = new Credits(this.settings.reduced)
      this.credits.paint(this.ui, this.audio.ctx?.state === 'running' && !this.settings.muted)
    } else if (['manual', 'scores'].includes(id)) this.show(id, guide(id, this.settings))
    else if (id === 'settings' || id.startsWith('options-'))
      this.show('settings', settingsPanel(this.settings, id.split('-')[1]))
    else if (id === 'defaults') {
      this.settings.keys = { ...bindings }
      this.persist()
      this.activate('options-Keys')
    } else if (id.startsWith('bind-')) {
      if (this.binding) this.resetBind()
      this.binding = id.slice(5)
      b.textContent = 'Press key'
    } else if (this.live) {
      if (id.startsWith('cell-')) this.sim.action('destination', +id.slice(5))
      else if (id.startsWith('priority-')) this.sim.action('priority', id.slice(9))
      else if (id.startsWith('reinforce-')) this.sim.action('reinforce', +id.slice(10))
      else if (id.startsWith('power-')) this.sim.action('power', id.slice(6))
      else if (id.startsWith('repair')) this.sim.action('repair', id.split('-')[1])
      else this.command(id)
      this.refresh()
    }
  }
  resetBind() {
    if (this.binding)
      this.ui.querySelector('[data-id="bind-' + this.binding + '"]').textContent = keyCap(
        this.settings.keys[this.binding]
      )
    this.binding = null
  }
  switchView(view) {
    if (view === this.view) view = 'flight'
    if (this.sim.jump && view !== 'flight') return
    if (view === 'map' && this.sim.mode === 'skirmish') {
      this.notify('Jump network offline in skirmish')
      return
    }
    this.show(
      'play',
      ['flight', 'rear'].includes(view)
        ? ''
        : consoles(view, this.sim, { ...this.caps, touch: this.touch?.enabled })
    )
    this.view = view
    this.syncSurface()
    this.instructor?.done.add(view)
    if (view === 'scanner') this.audio.event({ type: 'scan' }, this.sim)
    this.refresh()
  }
  command(k) {
    if (k === 'refit') return this.openYard()
    if (k === 'priority') {
      const next = priorities[(priorities.indexOf(this.sim.player.priority) + 1) % priorities.length]
      if (this.sim.action('priority', next)) this.notify('Shield recharge · ' + next)
      return
    }
    if (views.includes(k)) this.switchView(k)
    else if (k === 'cockpit') {
      this.settings.minimal = !this.settings.minimal
      this.persist()
    } else if (actions.includes(k)) {
      const success = this.sim.action(k)
      if (k === 'jump' && success && this.view !== 'flight') this.switchView('flight')
      if (k === 'shield' && success)
        this.notify('Shields ' + (this.sim.player.shields ? 'online' : 'offline'))
    }
  }
  key(code, target) {
    this.audio.unlock()
    if (this.binding) {
      if (code === 'Escape') {
        this.resetBind()
        return true
      }
      if (/^(Control|Meta|Alt|F\d+$)/.test(code)) return true
      const keys = this.settings.keys
      const other = Object.keys(keys).find((k) => keys[k] === code)
      if (other) {
        keys[other] = keys[this.binding]
        this.ui.querySelector('[data-id="bind-' + other + '"]').textContent = keyCap(keys[other])
      }
      keys[this.binding] = code
      this.persist()
      this.resetBind()
      return true
    }
    if (code === 'Escape') {
      this.back()
      return true
    }
    if (this.yard) return false
    if (this.credits) {
      const id = { ArrowLeft: 'prev-credit', ArrowRight: 'next-credit', Space: 'toggle-credit' }[code]
      if (id) {
        this.credits.action(id)
        return true
      }
    }
    if (code === this.settings.keys.metrics && target.tagName !== 'INPUT') {
      this.settings.metrics = !this.settings.metrics
      this.persist()
      return true
    }
    if (!this.live) {
      if (this.screen === 'home' && (move[code] || (code === 'Enter' && !target.closest('.tools')))) {
        this.padAction(move[code] || 'confirm')
        return true
      }
      if (code === 'Enter' && this.screen === 'brief' && target.tagName !== 'BUTTON') {
        if (this.touch?.enabled && target.id === 'seed') {
          target.blur()
          return true
        }
        this.activate('launch')
        return true
      }
      return false
    }
    if (target.type === 'range' && (move[code] || code === 'Home' || code === 'End')) return false
    const k = Object.keys(this.settings.keys).find((k) => this.settings.keys[k] === code)
    if (this.view === 'map' && move[code]) {
      this.padAction(move[code])
      return true
    }
    if (!k) {
      const preset = thrustPreset(code)
      if (!this.inFlight || preset === null) return false
      if (this.sim.action('setThrottle', preset)) this.audio.event({ type: 'click' }, this.sim)
      return true
    }
    this.input.held.add(code)
    this.input.tap(k)
    if (views.includes(k) || actions.includes(k) || k === 'cockpit') {
      this.command(k)
      this.audio.event({ type: 'click' }, this.sim)
    }
    return true
  }
  padAction(a) {
    if (this.credits && ['left', 'right', 'confirm', 'pause'].includes(a)) {
      this.audio.unlock()
      return this.credits.action(
        a === 'left' ? 'prev-credit' : a === 'right' ? 'next-credit' : 'toggle-credit'
      )
    }
    if (a === 'pause') {
      if (this.live) this.pause()
      else if (this.screen === 'pause') this.back()
      return
    }
    if (a === 'back') return this.back()
    if (this.inFlight) return this.command(a)
    if (this.live && this.view === 'map') {
      if (a === 'confirm') this.command('jump')
      else {
        const { x, y } = this.sim.galaxy.sectors[this.sim.destination]
        const nextX = x + Number(a === 'right') - Number(a === 'left')
        const nextY = y + Number(a === 'down') - Number(a === 'up')
        if (nextX >= 0 && nextX < 10) this.sim.action('destination', nextY * 10 + nextX)
        this.refresh()
      }
      return
    }
    const home = this.screen === 'home'
    const buttons = [...this.ui.querySelectorAll((home ? 'nav ' : 'article ') + 'button:enabled')].filter(
      (b) => b.offsetWidth !== 0
    )
    let current = home ? this.ui.querySelector('nav .selected') : document.activeElement
    if (!buttons.includes(current)) current = this.ui.querySelector('article .primary:enabled') || buttons[0]
    if (!current) return
    if (a === 'confirm') {
      current.click()
      return
    }
    const dir = ['up', 'left'].includes(a) ? -1 : 1
    const next = buttons[(buttons.indexOf(current) + dir + buttons.length) % buttons.length]
    if (home) this.select(next)
    else next.focus()
  }
  message(text, alert) {
    const el = $('comms')
    if (el.textContent !== text) el.textContent = text
    el.classList.toggle('alert', alert)
  }
  refresh() {
    if (!this.live) return
    const s = this.sim,
      keys = this.caps,
      touch = !!this.touch?.enabled
    if (s.mode === 'campaign' && s.time - this.saved >= 8) this.save()
    const caution = !this.inFlight && s.time - s.player.hitTime < 2
    const rescue = s.rescue
    const left = rescue ? Math.max(0, rescue.deadline - s.time) : 0
    const countdown = rescue
      ? rescue.name +
        ' · ' +
        Math.ceil(s.current.station.hp) +
        '% relay · ' +
        (Math.max(0, Math.ceil(left * 10 - 1e-8)) / 10).toFixed(1) +
        's left'
      : ''
    $('comms').classList.toggle('overlay', !this.inFlight)
    if (!this.inFlight) {
      const warning = countdown || (this.alert && this.noticeEnd > s.time ? this.notice : '')
      this.message(
        caution
          ? 'UNDER FIRE · HULL ' +
              Math.ceil(s.player.hull) +
              (touch ? '% · TAP × TO RETURN' : '% · ESC TO RETURN')
          : warning,
        true
      )
      updateConsole(this.view, s, this.ui, this.history)
      return
    }
    this.touch?.refresh()
    this.message(this.noticeEnd > s.time ? this.notice : '', this.alert)
    const j = s.jump
    $('travel').textContent = j
      ? (j.emergency ? 'TOW' : j.phase.toUpperCase()) +
        '  /  ' +
        s.galaxy.sectors[j.to].code +
        '  ·  ' +
        Math.round(j.progress * 100) +
        '%' +
        (j.emergency
          ? ''
          : touch
            ? j.phase === 'warp'
              ? ' · Tap Skip'
              : ' · Track to speed up'
            : j.phase === 'warp'
              ? '   [' + keys.jump + '] SKIP'
              : '   [' + keys.track + '] ACCELERATE')
      : s.docking
        ? touch
          ? 'Docking · Tap Cancel to stop'
          : 'AUTO DOCK  /  ' + keys.dock + ' CANCEL'
        : s.docked
          ? touch
            ? 'Docked · Raise thrust to launch'
            : 'DOCKED  /  THRUST TO LAUNCH' + (s.canRefit ? '   ·   ' + keys.refit + ' REFIT' : '')
          : ''
    const lesson = $('lesson')
    lesson.classList.toggle('rescue', !!rescue)
    lesson.classList.toggle('urgent', !!rescue && left <= 5)
    lesson.textContent = rescue
      ? countdown + ' · ' + s.enemies.length + (s.enemies.length === 1 ? ' hostile' : ' hostiles')
      : this.instructor?.text(s, keys, touch) || ''
    $('tips').textContent =
      j || touch
        ? ''
        : this.view === 'rear'
          ? keys.rear + '  FORWARD'
          : s.enemies.length
            ? keys.track +
              ' TRACK   ·   ' +
              keys.fire +
              ' FIRE   ·   ' +
              keys.cycle +
              ' CYCLE   ·   ' +
              keys.special +
              ' TORPEDO'
            : keys.map +
              ' MAP   ·   ' +
              keys.jump +
              ' JUMP   ·   ' +
              keys.scanner +
              ' SCAN   ·   ' +
              keys.engineering +
              ' POWER' +
              (s.station ? '   ·   ' + keys.dock + ' DOCK' : '')
  }
  simulate() {
    const s = this.sim
    const control = this.inFlight
      ? this.input.sample()
      : {
          scanner: this.view === 'scanner',
          advanced: this.settings.advanced,
          freeSpin: this.settings.freeSpin,
        }
    s.step(step, control)
    this.instructor?.update(s)
    let lastBlast = false
    for (const e of s.events.splice(0)) {
      if (e.type === 'explosion') lastBlast = true
      if (e.text) this.notify(e.text, e.type === 'warning')
      if (e.type === 'warning' && !this.inFlight) this.refresh()
      this.audio.event(e, s)
      this.renderer.event(e, s.time)
      if (['dock', 'arrival'].includes(e.type)) this.save()
    }
    if (s.result) this.finish(lastBlast)
  }
  tick = (now) => {
    const dt = Math.min(0.15, (now - this.last) * 0.001)
    this.last = now
    this.clock += dt
    this.frames++
    this.input.gamepad()
    if (this.screen === 'afterglow') {
      this.blastTime += dt
      if (this.blastTime >= 2.45) this.debrief()
    }
    if (this.live) {
      this.acc += dt
      while (this.live && this.acc >= step) {
        this.simulate()
        this.acc -= step
      }
      if (this.live && this.view === 'scanner') drawScanner($('scan'), this.sim)
      if (this.clock >= (this.nextRefresh || 0)) {
        this.refresh()
        this.nextRefresh = this.clock + 0.1
      }
    }
    if (this.credits && !document.hidden) {
      this.credits.advance(dt)
      this.credits.paint(this.ui, this.audio.ctx?.state === 'running' && !this.settings.muted)
    }
    this.audio.update(this.sim, !this.live && !!this.sim, this.credits)
    // Keep an inactive flight paused without spending a frame on a covered scene.
    if (!this.yard && (document.hasFocus() || this.live || !this.sim || now - (this.lastPaint || 0) > 250)) {
      const elapsed = this.screen === 'afterglow' ? this.blastTime : this.screen === 'result' ? 4 : 0
      this.renderer.draw(
        this.sim,
        this.view,
        this.settings,
        this.sim ? this.sim.time + elapsed : this.clock,
        dt,
        this.credits,
        this.touch?.enabled
      )
      this.lastPaint = now
    }
    const stats = $('metrics')
    stats.hidden = !this.settings.metrics || !!this.yard || !!this.credits
    if (now - this.stamp > 500) {
      const fps = (this.frames * 1000) / (now - this.stamp),
        s = this.sim,
        r = this.renderer.gl.info.render
      stats.textContent =
        Math.round(fps) +
        ' FPS  ' +
        (1000 / fps).toFixed(1) +
        ' ms\n' +
        r.calls +
        ' calls  ' +
        r.triangles +
        ' triangles' +
        (s
          ? '\n' +
            (s.enemies.length + s.shots.length + s.rocks.length + 1 + Number(!!s.station)) +
            ' entities  ' +
            s.current.code +
            '  ' +
            duration(s.time) +
            '\nSeed ' +
            s.seed
          : '')
      this.frames = 0
      this.stamp = now
    }
    requestAnimationFrame(this.tick)
  }
}
