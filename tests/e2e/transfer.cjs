const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')

// Each page owns a separate browser context and session cookie.
module.exports = async function transfer(browser, manager, password, temporary) {
  const original = await browser.newPage()
  const replacement = await browser.newPage()
  const { base, call, button } = require('./assignment-helpers.cjs')
  async function operations(page) {
    await page.reload({ waitUntil: 'domcontentloaded' })
    const nav = page.locator('aside')
    const workspace = button(nav, 'Workspace')
    if ((await workspace.getAttribute('aria-expanded')) !== 'true') await workspace.click()
    await button(nav, 'My operations').click()
  }
  try {
    const users = (await call(manager, 'accounts')).items
    const uid = (name) => users.find((u) => u.username === name).id
    const client = (await call(manager, 'clients', { name: 'Transfer QA' }, 201)).id
    const { id } = await call(manager, 'engagements', { client })
    const job = 'engagements/' + id
    await call(manager, job + '/approve', {
      version: 1,
      name: 'Shift change',
      reference: 'QA relay',
      client,
      scope: '192.0.2.0/24',
      analyst: uid('analyst'),
      reviewer: uid('reviewer'),
      start: '2020-01-01T00:00:00Z',
      end: '2099-01-01T00:00:00Z',
    })
    for (const page of [original, replacement]) {
      page.setDefaultTimeout(12000)
      await page.goto(base, { waitUntil: 'networkidle' })
    }
    const signedIn = await call(original, 'login', { username: 'analyst', password })
    if (signedIn.mustChange) await call(original, 'password', { current: password, password: randomUUID() })
    await call(replacement, 'login', { username: 'relay', password: temporary })
    await call(replacement, 'password', { current: temporary, password: randomUUID() })
    const tid = randomUUID()
    await call(
      original,
      'tasks',
      { id: tid, engagement: id, name: 'Handoff rehearsal', operations: Array(12).fill('inventory') },
      201,
    )
    const find = async (page) => (await call(page, 'tasks')).items.find((t) => t.id === tid)
    assert.equal(await find(replacement), undefined)
    const frames = []
    original.on('websocket', (ws) => {
      if (ws.url().endsWith('/tasks/' + tid + '/stream'))
        ws.on('framereceived', (f) => frames.push(f.payload))
    })
    await operations(original)
    const head = original.locator('#task-' + tid)
    await head.click()
    await button(original, 'Start').click()
    const live = (page) => page.locator('.monitorSignal').getByText('Live · WebSocket')
    await live(original).waitFor()
    const before = await find(original)
    assert.equal(before.status, 'Running')
    // Keep the WebSocket alive while the assignment and task refreshes fail.
    for (const route of ['tasks', 'engagements'])
      await original.route('**/api/v1/' + route, (r) => r.fulfill({ status: 200, body: 'offline' }))
    await original.getByText(/Sync unavailable. Decisions/).waitFor()
    await call(manager, job + '/assign', {
      version: 2,
      user: uid('relay'),
      role: 'analyst',
      reason: 'Shift change',
    })
    await original.locator('.monitorSignal').waitFor({ state: 'detached' })
    await head.waitFor({ state: 'detached' })
    assert(frames.includes('revoked'))
    for (const route of ['tasks', 'engagements']) await original.unroute('**/api/v1/' + route)
    assert.equal(await find(original), undefined)
    await call(original, 'tasks/' + tid, { action: 'pause', version: before.version }, 404)
    const after = await find(replacement)
    assert.equal(after.creator, before.creator)
    assert.deepEqual(after.events.slice(0, before.events.length), before.events)
    await operations(replacement)
    const row = replacement.locator('.task').filter({ hasText: 'Handoff rehearsal' })
    await row.locator('.taskHead').click()
    await button(row, 'Live monitor').click()
    await live(replacement).waitFor()
    await replacement.screenshot({ path: 'test-results/transfer.png' })
    // Now lose both channels, transfer back, then verify the old page cannot
    // replay a decision or reconnect to the withdrawn task stream.
    const actions = []
    let reopened = 0
    replacement.on('request', (r) => {
      if (r.method() === 'POST' && r.url().endsWith('/tasks/' + tid)) actions.push(r.method())
    })
    replacement.on('websocket', (ws) => {
      if (ws.url().endsWith('/tasks/' + tid + '/stream')) reopened++
    })
    await replacement.context().setOffline(true)
    await replacement.getByText('Offline · Last known state').waitFor()
    assert(await button(row, 'Pause').isDisabled())
    assert(await button(replacement, 'View task').isDisabled())
    await replacement.screenshot({ path: 'test-results/transfer-offline.png' })
    const authorized = await call(manager, job)
    await call(manager, job + '/assign', {
      version: authorized.version,
      user: uid('analyst'),
      role: 'analyst',
      reason: 'Return shift',
    })
    await replacement.context().setOffline(false)
    await replacement.locator('.monitorSignal').waitFor({ state: 'detached' })
    await row.waitFor({ state: 'detached' })
    assert.equal(await find(replacement), undefined)
    const resumed = await find(original)
    assert.equal(resumed.status, 'Running')
    assert.deepEqual(resumed.events.slice(0, after.events.length), after.events)
    assert.deepEqual(actions, [])
    assert.equal(reopened, 0)
    await operations(original)
    await require('./repeat.cjs')(original, id)
    console.log(
      'PASS both channels offline, disabled controls, return transfer without replay or stale subscription',
    )
    console.log(
      'PASS live reassignment, revoked socket with REST offline, old actions denied and history retained',
    )
  } finally {
    await original.close()
    await replacement.close()
  }
}
