// Local browser regression. Requires a migrated disposable fixture database
// with at least 60 published root posts and a running CAS.cool build.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

const base = new URL(process.env.BASE || 'http://127.0.0.1:3389')
assert.equal(base.hostname, '127.0.0.1', 'Use a local fixture only')
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const invalid of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    try {
      const page = await context.newPage()
      const requests = []
      const seen = new Set()
      let failedCursor
      let fail = true
      await context.route('**/*', route => {
        const url = new URL(route.request().url())
        if (url.origin !== base.origin) return route.abort()
        if (url.pathname === '/api/posts' && url.searchParams.get('tab') === 'foryou') {
          const cursor = url.searchParams.get('cursor')
          requests.push(cursor)
          if (cursor) {
            seen.add(cursor)
            if (seen.size === 2 && fail) failedCursor = cursor
            if (cursor === failedCursor && fail) {
              return route.fulfill({
                status: invalid ? 400 : 503,
                contentType: 'application/json',
                body: JSON.stringify({ error: { message: invalid ? 'Invalid cursor.' : 'Temporary service issue' } }),
              })
            }
          }
        }
        return route.continue()
      })
      const cards = page.locator('main article a[aria-label="Open post"]')
      const ids = () => cards.evaluateAll(links => links.map(link => link.getAttribute('href')))
      await page.goto(base.href)
      await cards.first().waitFor()
      const retry = page.getByRole('button', { name: 'Try again', exact: true })
      for (let i = 0; i < 10 && !(await retry.isVisible()); i++) {
        await page.locator('#feed-scroller').evaluate(el => { el.scrollTop = el.scrollHeight })
        await page.waitForTimeout(300)
      }
      await retry.waitFor()
      const before = await ids()
      assert.equal(before.length, 40)
      assert.ok(failedCursor)
      const mark = requests.length
      fail = false
      const response = page.waitForResponse(res => {
        const url = new URL(res.url())
        return res.ok() && url.pathname === '/api/posts' && url.searchParams.get('tab') === 'foryou'
          && url.searchParams.get('cursor') === (invalid ? null : failedCursor)
      })
      await retry.click()
      await response
      if (!invalid) {
        await page.waitForFunction(() => document.querySelectorAll('main article a[aria-label="Open post"]').length >= 50)
        const after = await ids()
        assert.deepEqual(after.slice(0, before.length), before)
        assert.equal(new Set(after).size, after.length)
        assert.ok(requests.slice(mark).every(Boolean), 'Transient continuation error must not refetch page one')
      }
      assert.equal(requests[mark], invalid ? null : failedCursor)
      console.log(invalid ? 'Invalid cursor restarts the snapshot' : 'Temporary failure retries the same cursor and preserves 40 ordered records')
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
