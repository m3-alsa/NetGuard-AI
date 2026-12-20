const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { call, button } = require('./assignment-helpers.cjs')

// Compare the same six local operations in one isolated engagement. Timing
// starts on the list with the source collapsed and ends at the saved task.
module.exports = async function repeat(page, engagement) {
  const profiles = ['inventory', 'labels', 'summary', 'inventory', 'summary', 'labels']
  const source = await call(
    page,
    'tasks',
    { id: randomUUID(), engagement, name: 'Repeat study', operations: profiles },
    201,
  )
  const scope = page.locator('.op-context select').first()
  await scope.selectOption(engagement)
  const header = page.locator('#task-' + source.id)
  await header.waitFor()
  const results = []
  const errors = []
  const capture = (err) => errors.push(err.name)
  page.on('pageerror', capture)
  for (const reuse of [false, true, true, false, false, true]) {
    assert.equal(await header.getAttribute('aria-expanded'), 'false')
    const label = 'Repeat sample ' + (results.length + 1)
    const started = performance.now()
    let steps = 0
    async function click(control) {
      await control.click()
      steps++
    }
    if (reuse) {
      await click(header)
      await click(button(page, 'Reuse sequence'))
    } else {
      await click(button(page, 'New task'))
      for (const op of source.operations) await click(button(page, 'Add ' + op.name))
    }
    await page.getByLabel('Task name').fill(label)
    steps++
    const response = page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/tasks') && r.request().method() === 'POST',
    )
    await click(button(page, 'Save task'))
    const saved = await response
    assert.equal(saved.status(), 201)
    const task = await saved.json()
    const result = page.locator('#task-' + task.id)
    await result.waitFor()
    const ms = Math.round(performance.now() - started)
    assert.equal(task.engagement, engagement)
    assert.equal(task.name, label)
    assert.equal(task.status, 'Ready')
    assert.deepEqual(task.operations, source.operations)
    assert.equal(task.events.length, 1)
    results.push({ mode: reuse ? 'reuse' : 'manual', steps, ms })
  }
  page.off('pageerror', capture)
  assert.deepEqual(errors, [])
  console.log('PASS repeat study', JSON.stringify(results), 'page errors', errors.length)
}
