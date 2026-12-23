/** Drive the real mobile scroll surface and publish dialog, while keeping
 * a desktop fallback for diagnostic runs on larger viewports. */
export function scrollY(page) {
  return page.evaluate(() => window.matchMedia('(max-width: 767px)').matches
    ? document.getElementById('feed-scroller')?.scrollTop ?? 0 : window.scrollY)
}

export function scrollToY(page, top) {
  return page.evaluate((top) => {
    const mobile = window.matchMedia('(max-width: 767px)').matches
    const feed = mobile ? document.getElementById('feed-scroller') : null
    if (feed) feed.scrollTo({ top, behavior: 'instant' })
    else window.scrollTo({ top, behavior: 'instant' })
  }, top)
}

export function scrollToEnd(page) {
  return page.evaluate(() => {
    const mobile = window.matchMedia('(max-width: 767px)').matches
    const feed = mobile ? document.getElementById('feed-scroller') : null
    if (feed) feed.scrollTo({ top: feed.scrollHeight, behavior: 'instant' })
    else window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
  })
}

export async function openComposer(page) {
  const mobile = await page.evaluate(() => window.matchMedia('(max-width: 767px)').matches)
  if (!mobile) return page.locator('main')
  await page.getByRole('button', { name: 'New post', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'New Post', exact: true })
  await dialog.locator('textarea').waitFor()
  return dialog
}

export async function verifyComposerCancel(page) {
  const mobile = await page.evaluate(() => window.matchMedia('(max-width: 767px)').matches)
  if (!mobile) return null
  await scrollToY(page, 600)
  await page.waitForTimeout(300)
  const before = await scrollY(page)
  const url = page.url()
  const dialog = await openComposer(page)
  const nativeModal = await dialog.evaluate((el) => el.matches(':modal'))
  await dialog.locator('textarea').fill('Temporary draft to discard')
  const casButton = dialog.getByRole('button', { name: 'Add CAS number', exact: true })
  // A long draft must not displace the tools away from the visible viewport.
  // This also guards the 44px gesture target after mobile toolbar styling changes.
  const editorInput = dialog.locator('textarea')
  await editorInput.fill('Temporary draft to discard '.repeat(12))
  const toolbarVisible = await casButton.evaluate(button => {
    const viewport = window.visualViewport
    const rect = button.getBoundingClientRect()
    return rect.width >= 44 && rect.height >= 44 &&
      rect.top >= (viewport?.offsetTop ?? 0) &&
      rect.bottom <= (viewport ? viewport.offsetTop + viewport.height : window.innerHeight) + 1
  })
  if (!toolbarVisible) throw new Error('Composer tools must stay in the visual viewport')
  await editorInput.fill('Temporary draft to discard')
  await casButton.click()
  const casInput = dialog.getByPlaceholder('Enter CAS number (e.g. 64-17-5)')
  await casInput.fill('64-17-5')
  await casInput.press('Escape')
  await casInput.waitFor({ state: 'detached' })
  const nestedEscape = await dialog.isVisible() &&
    await dialog.locator('textarea').inputValue() === 'Temporary draft to discard' &&
    await casButton.evaluate(el => document.activeElement === el)
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  const after = await scrollY(page)
  const focusRestored = await page.getByRole('button', { name: 'New post', exact: true })
    .evaluate((el) => document.activeElement === el)
  const reopened = await openComposer(page)
  const cleared = await reopened.locator('textarea').inputValue() === ''
  await reopened.getByRole('button', { name: 'Cancel', exact: true }).click()
  await reopened.waitFor({ state: 'detached' })
  const editor = await openComposer(page)
  // Keep the reopened editor for the actual publish phase.
  return { editor, nativeModal, nestedEscape, before, after, focusRestored, cleared, sameUrl: page.url() === url }
}

export async function publishFromComposer(page, editor, text) {
  await editor.locator('textarea:visible').fill(text)
  const write = page.waitForResponse((response) =>
    response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/posts')
  await editor.getByRole('button', { name: 'Post', exact: true }).click()
  const response = await write
  if (response.ok() && await page.evaluate(() => window.matchMedia('(max-width: 767px)').matches)) {
    await editor.waitFor({ state: 'detached' })
  }
  return response.status()
}
