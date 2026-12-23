/** Responsive layout contract and map container resize lifecycle regressions.
 * CSS assertions protect the grid constraints; actual viewport geometry must
 * also be exercised in a rendering browser (see release smoke test).
 */
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8')
const css = read('apps/web/src/style.css')
const app = read('apps/web/src/App.vue')
const rules = sel => {
  const escaped = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return Array.from(css.matchAll(new RegExp('(?:^|\\n)\\s*'+escaped+'\\s*\\{([^}]+)\\}', 'g')), m => m[1])
}
const rule = sel => rules(sel)[0] || ''
test('RL-001 desktop preserves side panels with a bounded flexible middle track', () => {
  assert.match(rule('.workspace'), /grid-template-columns: 290px minmax\(0, 1fr\) 275px/)
  assert.match(rule('.center-column'), /grid-template-columns: minmax\(0, 1fr\)/)
  assert.match(rule('.center-column'), /min-width: 0/)
})
test('RL-002 center and right direct children cannot enlarge shared tracks', () => {
  assert.match(css, /\.workspace > \*,\s*\.center-column > \*,\s*\.right-column > \*\s*\{\s*min-width: 0;\s*max-width: 100%;/)
  assert.match(rule('.right-column'), /grid-template-columns: minmax\(0, 1fr\)/)
})
test('RL-003 checkpoint table scrolls horizontally within its panel', () => {
  assert.match(rule('.table-scroll'), /min-width: 0;\s*max-width: 100%;\s*overflow-x: auto/)
  assert.match(rule('table'), /white-space: nowrap/)
  assert.match(app, /class="table-scroll">\s*<table>/)
})
test('RL-004 map panel remains bounded and clips canvas overflow', () => {
  assert.match(rule('.map-panel'), /width: 100%;\s*min-width: 0;/)
  assert.match(rule('.map-panel'), /isolation: isolate;\s*overflow: hidden;/)
  assert.match(rule('.map-canvas'), /position: absolute;\s*inset: 0/)
})
test('RL-005 tablet uses two columns and moves right panels to next row', () => {
  assert.match(css, /@media \(max-width: 1280px\)\s*\{\s*\.workspace\s*\{\s*grid-template-columns: 260px minmax\(0, 1fr\);\s*\}\s*\.right-column\s*\{\s*grid-column: 1\/-1;\s*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/)
})
test('RL-006 compact layout stacks panels and accommodates all four footer actions', () => {
  assert.match(css, /@media \(max-width: 900px\)/)
  assert.ok(rules('.workspace').some(r => /display: flex;\s*flex-direction: column/.test(r)))
  assert.ok(rules('.footer-actions').some(r => /repeat\(4, minmax\(0, 1fr\)\)/.test(r)))
  assert.ok(rules('.footer-actions').some(r => /repeat\(2, minmax\(0, 1fr\)\)/.test(r)))
})
test('RL-007 dialog grid constrains fields and actions wrap vertically when needed', () => {
  assert.match(rule('.checkpoint-modal'), /max-height: min\(88dvh, 760px\);\s*max-width: 100%;/)
  assert.match(rule('.modal-grid'), /repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(rule('.modal-actions'), /flex-wrap: wrap/)
})
test('RL-008 viewport metadata and existing dialog/map entry points remain present', () => {
  assert.match(read('apps/web/index.html'), /name="viewport" content="width=device-width, initial-scale=1.0"/)
  assert.match(app, /observeMapContainer\(mapEl.value, \(\) => \{/)
  assert.match(app, /stopMapContainerObserver\?\.\(\)/)
  assert.match(app, /if \(mapReady.value && pendingRouteFit\) fitRoute\(\)/)
})
test('RL-009 map container changes coalesce, ignore hidden/unchanged sizes, restore and clean up', async t => {
  const { observeMapContainer } = await import('../apps/web/src/services/observeMapContainer.ts')
  const oldWindow = global.window, oldObserver = global.ResizeObserver
  t.after(() => { global.window = oldWindow; global.ResizeObserver = oldObserver })
  let notify, observed, disconnected = 0, id = 0, resizeCount = 0
  const frames = new Map()
  global.window = {
    requestAnimationFrame(fn) { frames.set(++id, fn); return id },
    cancelAnimationFrame(i) { frames.delete(i) },
  }
  global.ResizeObserver = class {
    constructor(fn) { notify = fn }
    observe(el) { observed = el }
    disconnect() { disconnected++ }
  }
  const el = { clientWidth: 800, clientHeight: 480 }
  const stop = observeMapContainer(el, () => resizeCount++)
  const flush = () => { for (const [key, fn] of [...frames]) { frames.delete(key); fn() } }
  assert.equal(observed, el)
  notify(); notify(); assert.equal(frames.size, 1); flush()
  assert.equal(resizeCount, 1)
  notify(); flush(); assert.equal(resizeCount, 1)
  el.clientWidth = 500; notify(); flush(); assert.equal(resizeCount, 2)
  el.clientHeight = 360; notify(); flush(); assert.equal(resizeCount, 3)
  el.clientWidth = 0; notify(); flush(); assert.equal(resizeCount, 3)
  el.clientWidth = 500; notify(); flush(); assert.equal(resizeCount, 4)
  el.clientWidth = 600; notify(); assert.equal(frames.size, 1)
  stop(); assert.equal(disconnected, 1); assert.equal(frames.size, 0)
  notify(); flush(); assert.equal(resizeCount, 4)
})
test('RL-010 older browser without ResizeObserver retains existing map resize path', async t => {
  const { observeMapContainer } = await import('../apps/web/src/services/observeMapContainer.ts')
  const old = global.ResizeObserver
  t.after(() => { global.ResizeObserver = old })
  global.ResizeObserver = undefined
  const stop = observeMapContainer({}, () => assert.fail('unexpected resize'))
  assert.doesNotThrow(stop)
})
