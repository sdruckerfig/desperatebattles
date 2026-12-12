const controls = 'button, summary, select, input[type="checkbox"], input[type="range"]'

function changed(el) {
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

// Virtual cursor for in-game UI only. Never moves the OS pointer or fires weapons.
export class MenuPointer {
  get visible() {
    return !!this.node && !this.node.hidden
  }
  hide() {
    if (this.node) this.node.hidden = true
    this.last = undefined
  }
  update({ x = 0, y = 0, scroll = 0 }, now = performance.now()) {
    const dt = Math.min(0.05, Math.max(0, (now - (this.last ?? now - 16)) / 1000))
    this.last = now
    if (!x && !y && !scroll && !this.visible) return
    const w = document.documentElement.clientWidth,
      h = document.documentElement.clientHeight
    if (!w || !h) return
    if (!this.node) {
      this.node = document.createElement('div')
      this.node.className = 'controller-pointer'
      this.node.setAttribute('aria-hidden', 'true')
      this.node.hidden = true
      document.body.append(this.node)
    }
    if (this.visible && !x && !y && !scroll && this.x < w && this.y < h) return
    if (!this.visible) {
      this.x = w / 2
      this.y = h / 2
    }
    this.x = Math.min(w - 1, Math.max(0, this.x + x * 780 * dt))
    this.y = Math.min(h - 1, Math.max(0, this.y + y * 780 * dt))
    this.node.hidden = false
    this.node.style.transform = `translate(${this.x}px,${this.y}px)`
    if (scroll) {
      const target = document.elementFromPoint(this.x, this.y)
      for (let el = target; el && el.closest('#interface'); el = el.parentElement) {
        if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
          el.scrollTop += scroll * 850 * dt
          break
        }
      }
    }
  }
  navigate(root, action) {
    if (!root) return false
    const items = [...root.querySelectorAll(controls)].filter(
      (el) =>
        el.getClientRects().length &&
        !el.matches(':disabled') &&
        !el.closest('[inert]') &&
        getComputedStyle(el).visibility === 'visible'
    )
    if (!items.length) return false
    const active = document.activeElement
    const index = items.indexOf(active)
    // Keep the header close button reachable without making it the default command.
    const first =
      items.find((el) => el.matches('.primary, .settings-tabs .on')) ??
      items.find((el) => el.closest('article')) ??
      items[0]
    if (action === 'confirm') return this.apply(index < 0 ? first : active, 1, false)
    const direction = ['up', 'left'].includes(action) ? -1 : 1
    if (index >= 0 && ['left', 'right'].includes(action) && active.matches('select, input[type=range]')) {
      return this.apply(active, direction, false)
    }
    const next = items[((index < 0 ? items.indexOf(first) : index) + direction + items.length) % items.length]
    next.focus()
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    return true
  }
  activate(direction = 1, allowFocus = false) {
    if (!this.visible && !allowFocus) return false
    const target = this.visible ? document.elementFromPoint(this.x, this.y) : document.activeElement
    const el = target?.closest(controls) || target?.closest('label')?.control
    if (!this.visible && el?.tagName !== 'SELECT') return false
    return this.apply(el, direction, this.visible)
  }
  apply(el, direction, pointing) {
    if (!el?.closest('#interface') || el.disabled || el.matches?.(':disabled, [inert], [inert] *'))
      return false
    el.focus?.({ preventScroll: true })
    // Synthetic click cannot reliably open a native select; change its value explicitly.
    if (el.tagName === 'SELECT') {
      const n = el.options.length
      if (!n) return false
      for (let i = 1; i <= n; i++) {
        const index = (el.selectedIndex + direction * i + n) % n
        if (
          !el.options[index].disabled &&
          !el.options[index].matches?.(':disabled') &&
          !el.options[index].hidden
        ) {
          el.selectedIndex = index
          changed(el)
          return true
        }
      }
      return false
    }
    if (el.type === 'range' && !pointing) {
      if (direction < 0) el.stepDown()
      else el.stepUp()
      changed(el)
      return true
    }
    if (direction < 0 || (el.tagName === 'INPUT' && !['checkbox', 'range'].includes(el.type))) return false
    if (el.type === 'range') {
      const rect = el.getBoundingClientRect()
      const min = Number(el.min || 0),
        max = Number(el.max || 100),
        step = Number(el.step) || 1
      if (!rect.width || max <= min) return false
      const ratio = Math.min(1, Math.max(0, (this.x - rect.left) / rect.width))
      el.value = String(Math.min(max, Math.max(min, min + Math.round((ratio * (max - min)) / step) * step)))
      changed(el)
    } else el.click()
    return true
  }
}
