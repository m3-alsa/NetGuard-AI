const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { base, call, button } = require('./assignment-helpers.cjs')

// Exercise reviewer changes only inside check_browser.py's temporary installation.
module.exports = async function reviewerAccess(browser, manager, password) {
  const first = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const next = await browser.newPage({ viewport: { width: 375, height: 760 } })
  const summary = (page) => page.getByLabel('Executive summary')
  const oldTitle = 'Unsent change from the prior assignment'
  async function drafts(page) {
    await page.reload({ waitUntil: 'domcontentloaded' })
    const mobile = page === next
    if (mobile) await button(page, 'Open navigation').click()
    const nav = page.locator(mobile ? '.navMobile' : 'aside')
    const group = button(nav, 'Assessment')
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click()
    await button(nav, 'Drafts').click()
    await summary(page).waitFor()
  }
  try {
    const item = (await call(manager, 'engagements')).items.find((j) => j.code === 'E0001')
    const url = 'engagements/' + item.id
    const second = await call(
      manager,
      'accounts',
      { name: 'Review relay', username: 'reviewrelay', role: 'reviewer', employee: 'review-qa' },
      201,
    )
    async function assign(user) {
      const { version } = await call(manager, url)
      await call(manager, url + '/assign', {
        role: 'reviewer',
        user,
        version,
        reason: 'Reviewer availability',
      })
    }
    for (const page of [first, next]) {
      page.setDefaultTimeout(18000)
      await page.goto(base, { waitUntil: 'networkidle' })
    }
    await call(first, 'login', { username: 'reviewer', password })
    await call(next, 'login', { username: 'reviewrelay', password: second.temporary })
    await call(next, 'password', { current: second.temporary, password: randomUUID() })
    const signals = []
    first.on('websocket', (ws) => {
      if (ws.url().endsWith('/notifications/stream')) ws.on('framereceived', (f) => signals.push(f.payload))
    })
    await drafts(first)
    const approved = await call(first, url + '/report')
    assert(approved.approved)
    assert.equal(await summary(first).inputValue(), approved.working.summary)
    await summary(first).fill(oldTitle)
    await button(first, 'v1 · Returned').click()
    await first.getByRole('dialog', { name: 'Unsaved changes' }).waitFor()
    const start = Date.now()
    await assign(second.id)
    await summary(first).waitFor({ state: 'detached' })
    await first.getByRole('dialog').waitFor({ state: 'detached' })
    await first.getByText(/This assignment is no longer available/).waitFor()
    assert(signals.includes('access'))
    assert(
      !(await first
        .locator('body')
        .innerText()
        .then((t) => t.includes(oldTitle))),
    )
    console.log(
      'PASS reviewer editor and pending navigation removed on live transfer in',
      Date.now() - start,
      'ms',
    )
    await first.screenshot({ path: 'test-results/reviewer-withdrawn.png' })
    await call(first, url + '/report', undefined, 404)
    await drafts(next)
    assert.equal(await summary(next).inputValue(), approved.working.summary)
    assert.equal((await call(next, url + '/report')).digest, approved.digest)
    await next.locator('#editor').scrollIntoViewIfNeeded()
    assert(await next.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await next.screenshot({ path: 'test-results/reviewer-relay-mobile.png' })
    await summary(next).fill(oldTitle)
    await next.context().setOffline(true)
    await next.getByText(/Editing is paused/).waitFor()
    assert.equal(await summary(next).count(), 0)
    await assign(item.reviewer)
    await assign(second.id)
    await next.context().setOffline(false)
    await summary(next).waitFor()
    assert.equal(await summary(next).inputValue(), approved.working.summary)
    await summary(next).fill('Session will be terminated')
    await call(manager, 'accounts/' + second.id + '/terminate', {})
    await next.getByRole('heading', { name: 'Sign in' }).waitFor()
    assert.equal(await summary(next).count(), 0)
    assert.equal(await next.getByRole('dialog').count(), 0)
    await assign(item.reviewer)
    await summary(first).waitFor()
    assert.equal(await summary(first).inputValue(), approved.working.summary)
    assert.equal((await call(first, url + '/report')).digest, approved.digest)
    await call(first, 'logout', {}, 204)
    console.log(
      'PASS reviewer handoff back while offline, forced termination, working copy and Word integrity',
    )
  } catch (error) {
    for (const [page, tag] of [
      [first, 'first'],
      [next, 'next'],
    ])
      await page.screenshot({ path: 'test-results/relay-' + tag + '-error.png' }).catch(() => {})
    throw error
  } finally {
    await first.close()
    await next.close()
  }
}
