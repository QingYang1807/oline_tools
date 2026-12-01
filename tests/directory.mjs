import assert from 'node:assert/strict'

export async function testDirectory({ browser, baseURL }) {
  const outcomes = []
  for (const viewport of [
    { width: 320, height: 720 },
    { width: 390, height: 844 },
    { width: 768, height: 900 },
    { width: 1440, height: 1000 },
  ]) {
    const page = await browser.newPage({ viewport, colorScheme: viewport.width === 768 ? 'dark' : 'light' })
    try {
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      await page.goto(baseURL)
      const search = page.getByRole('searchbox', { name: '查找工具' })
      const rows = page.locator('.tool-row:visible')
      const count = page.getByRole('status')
      assert.equal(await rows.count(), 20)
      assert.equal(await count.textContent(), '20 个工具')
      assert.equal(await page.locator('.tool-group:visible').count(), 4)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'directory overflows')
      await page.keyboard.press('Tab')
      assert.equal(await page.evaluate(() => document.activeElement.textContent), '跳到工具目录')
      await page.keyboard.press('Enter')
      assert.equal(await page.evaluate(() => document.activeElement.id), 'main')

      await page.keyboard.press('Control+k')
      assert.ok(await search.evaluate(element => element === document.activeElement))
      await search.fill('ＭＥＲＭＡＩＤ 流程图')
      assert.equal(await rows.count(), 3)
      await search.press('Escape')
      assert.equal(await search.inputValue(), '')
      const categories = page.getByRole('group', { name: '工具分类' })
      await categories.getByRole('button', { name: '开发工具' }).click()
      assert.equal(await rows.count(), 7)
      assert.equal(await categories.getByRole('button', { name: '开发工具' }).getAttribute('aria-pressed'), 'true')
      await search.fill('二维码')
      assert.ok(await page.getByText('没有找到匹配的工具').isVisible())
      assert.equal(await count.textContent(), '0 个工具')
      await page.getByRole('button', { name: '查看全部工具' }).click()
      assert.equal(await rows.count(), 20)
      assert.ok(await search.evaluate(element => element === document.activeElement))
      await search.fill('htmlpreview')
      assert.equal(await rows.count(), 1)
      await page.getByRole('button', { name: '清空' }).click()
      assert.equal(await rows.count(), 20)

      const archive = page.locator('details')
      await archive.locator('summary').press('Enter')
      assert.equal(await archive.getByRole('link').count(), 5)
      if (viewport.width === 1440) {
        const hrefs = await page.locator('main a[href^="tools/"]').evaluateAll(links => links.map(link => link.href))
        assert.equal(new Set(hrefs).size, 25)
        await Promise.all(hrefs.map(async href => {
          const response = await page.request.get(href)
          assert.equal(response.status(), 200, href)
          assert.match(response.headers()['content-type'], /text\/html/i, href)
          const markup = await response.text()
          assert.match(markup, /<title>[^<]+<\/title>/, href)
        }))
      }
      await search.fill('番茄钟待办')
      await Promise.all([page.waitForURL('**/pomodoro.html'), search.press('Enter')])
      await page.getByRole('link', { name: /工具箱/ }).first().click()
      await page.waitForURL('**/index.html')
      assert.equal(await rows.count(), 20)
      assert.deepEqual(errors, [])
      outcomes.push({ name: `工具目录 ${viewport.width}px`, detail: '搜索、分类、空状态恢复、快捷键、历史入口、进入工具并返回' })
    } finally {
      await page.close()
    }
  }

  const staticPage = await browser.newPage({ javaScriptEnabled: false })
  try {
    await staticPage.goto(new URL('tools-portal.html', baseURL).href)
    await staticPage.waitForURL('**/index.html')
    assert.equal(await staticPage.locator('.tool-row:visible').count(), 20)
    assert.equal(await staticPage.getByRole('search').count(), 0)
    outcomes.push({ name: '旧门户与无脚本浏览', detail: '旧入口跳转，全部 20 个常用入口可见，25 个公共工具 URL 响应 HTML' })
  } finally {
    await staticPage.close()
  }
  return outcomes
}
