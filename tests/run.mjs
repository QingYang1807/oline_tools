import { chromium } from 'playwright-core'
import { testDirectory } from './directory.mjs'

const baseURL = new URL(process.env.BASE_URL || 'http://127.0.0.1:8000/')
if (!baseURL.pathname.endsWith('/')) baseURL.pathname += '/'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const suites = process.argv.includes('--directory') ? [testDirectory] : [
    testDirectory,
    (await import('./document-tools.mjs')).testDocumentTools,
    (await import('./development-tools.mjs')).testDevelopmentTools,
    (await import('./daily-tools.mjs')).testDailyTools,
  ]
  let failed = 0
  // The test contexts share Chrome's system clipboard and print resources.
  for (const test of suites) {
    try {
      const outcomes = await test({ browser, baseURL: baseURL.href })
      for (const outcome of outcomes) console.log(`PASS ${outcome.name} · ${outcome.detail}`)
    } catch (error) {
      console.error(error)
      failed += 1
    }
  }
  if (failed) process.exitCode = 1
} finally {
  await browser.close()
}
