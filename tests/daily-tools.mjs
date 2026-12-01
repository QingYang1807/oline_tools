import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const fixture = name => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const getText = (page, selector) => page.locator(selector).textContent();
const readClipboard = page => page.evaluate(() => navigator.clipboard.readText());

async function withTool(browser, baseURL, path, verify, options = {}) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, timezoneId: 'Asia/Shanghai', ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(3500);
  try {
    const root = baseURL.endsWith('/') ? baseURL : `${baseURL}/`;
    const response = await page.goto(new URL(`tools/${path}.html`, root).href);
    assert.equal(response?.status(), 200);
    await verify(page, context);
    assert.deepEqual(errors, [], `Browser exceptions in ${path}`);
    assert.ok(await page.evaluate(width => document.documentElement.scrollWidth <= width + 1, page.viewportSize().width), `${path} overflows the viewport`);
  } finally {
    await context.close();
  }
}

const checks = [
  ['QR decoder', 'Exact URL and Chinese content, link visibility, clipboard, image paste, reset, and invalid images', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'utilities/qr-decoder', async (page, context) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const input = page.locator('#fileInput');
      const chooser = page.waitForEvent('filechooser');
      await page.locator('#uploadArea').tap();
      await (await chooser).setFiles(fixture('known-qr.png'));
      await page.locator('#resultSection').waitFor({ state: 'visible' });
      const expectedURL = 'https://example.com/qr-check?from=fixture#verified';
      assert.equal(await getText(page, '#resultContent'), expectedURL);
      assert.ok(await page.locator('#openBtn').isVisible());
      await page.locator('#copyBtn').click();
      assert.equal(await readClipboard(page), expectedURL);
      await context.route('https://example.com/qr-check?*', route => route.fulfill({ body: 'QR fixture target' }));
      const opened = context.waitForEvent('page');
      await page.locator('#openBtn').click();
      const popup = await opened;
      await popup.waitForLoadState();
      assert.equal(popup.url(), expectedURL);
      await popup.close();
      await page.locator('#clearBtn').click();
      assert.ok(await page.locator('#resultSection').isHidden());

      const bytes = [...await readFile(fixture('text-qr.png'))];
      await page.evaluate(data => {
        const clipboardData = new DataTransfer();
        clipboardData.items.add(new File([new Uint8Array(data)], 'clipboard.png', { type: 'image/png' }));
        document.dispatchEvent(new ClipboardEvent('paste', { clipboardData }));
      }, bytes);
      await page.locator('#resultSection').waitFor({ state: 'visible' });
      assert.equal(await getText(page, '#resultContent'), '扫码验证通过');
      assert.ok(await page.locator('#openBtn').isHidden());
      await page.keyboard.press('Escape');
      assert.ok(await page.locator('#resultSection').isHidden());

      await input.setInputFiles(fixture('blank.png'));
      await page.locator('#errorMessage').waitFor({ state: 'visible' });
      assert.match(await getText(page, '#errorMessage'), /未找到二维码/);
      assert.ok(await page.locator('#resultSection').isHidden());
      await input.setInputFiles({ name: 'corrupt.png', mimeType: 'image/png', buffer: Buffer.from('broken image') });
      await page.waitForFunction(() => document.querySelector('#errorMessage').textContent.includes('无法读取'));
    }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  }],
  ['Password generator', 'Length bounds, all selected classes, exclusion filters, emoji, copying, batch, and history reset', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'utilities/password-generator', async (page, context) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const length = page.locator('#passwordLength');
      const generate = page.getByRole('button', { name: '生成密码', exact: false });
      const alerts = [];
      page.on('dialog', dialog => {
        alerts.push(dialog.message());
        return dialog.type() === 'prompt' ? dialog.accept('3') : dialog.accept();
      });
      await length.fill('');
      await generate.click();
      assert.match(alerts.shift() ?? '', /4-128/);
      await length.fill('128');
      await page.locator('#excludeSimilar').check();
      await page.locator('#excludeAmbiguous').check();
      await generate.click();
      const password = await getText(page, '#passwordText');
      assert.equal(password.length, 128);
      assert.doesNotMatch(password, /[0O1Il{}\[\]()/\\|]/);
      for (const pattern of [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/]) assert.match(password, pattern);
      assert.ok(Number((await getText(page, '#strengthText')).match(/\d+/)[0]) <= 100);
      await page.locator('.copy-btn').click();
      assert.equal(await readClipboard(page), password);

      for (const id of ['useUppercase', 'useLowercase', 'useNumbers', 'useSymbols']) await page.locator(`#${id}`).uncheck();
      await length.fill('4');
      await page.locator('#customChars').fill('😀');
      await generate.click();
      assert.equal(await getText(page, '#passwordText'), '😀😀😀😀');
      await page.locator('#customChars').fill('0');
      await generate.click();
      assert.match(alerts.pop() ?? '', /字符/);
      await page.locator('#customChars').fill('<x>');
      await length.fill('40');
      await page.getByRole('button', { name: '批量生成', exact: false }).click();
      assert.equal(await page.locator('.history-item').count(), 5);
      assert.equal(await page.locator('.history-item x').count(), 0);
      await page.getByRole('button', { name: '清空历史', exact: false }).click();
      assert.equal(await page.locator('.history-item').count(), 0);
    });
  }],
  ['Data calculator regex', 'Global and single regex matches, literal match text, invalid expression, and stale-result clearing', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'utilities/data-calculator', async page => {
      await page.locator('[data-tab="regex"]').click();
      assert.equal(await page.locator('[data-tab="regex"]').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('[data-tab="json"]').getAttribute('aria-pressed'), 'false');
      await page.locator('#regex-pattern').fill('\\d+');
      await page.locator('#regex-text').fill('a12b34');
      await page.locator('#test-regex').click();
      assert.match(await getText(page, '#regex-result'), /2 个匹配/);
      await page.locator('#flag-g').uncheck();
      await page.locator('#test-regex').click();
      assert.match(await getText(page, '#regex-result'), /1 个匹配/);
      assert.match(await getText(page, '.match-text'), /"12"/);
      await page.locator('#regex-pattern').fill('.+');
      await page.locator('#regex-text').fill('<b>测试</b>');
      await page.locator('#test-regex').click();
      assert.match(await getText(page, '.match-text'), /<b>测试<\/b>/);
      assert.equal(await page.locator('.match-text b').count(), 0);
      await page.locator('#regex-pattern').fill('[');
      await page.locator('#test-regex').click();
      assert.match(await getText(page, '#regex-result'), /正则表达式错误/);
      assert.equal(await page.locator('.match-item').count(), 0);
    });
  }],
  ['Data calculator unit conversions', 'Explicit length, weight, area, and volume calculations with known numeric results', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'utilities/data-calculator', async page => {
      await page.locator('[data-tab="unit"]').click();
      await page.locator('#unit-value').fill('2');
      for (const [category, from, to, expected] of [
        ['length', 'km', 'm', '2000.000000'], ['weight', 'kg', 'g', '2000.000000'],
        ['area', 'ha', 'm2', '20000.000000'], ['volume', 'l', 'ml', '2000.000000'],
      ]) {
        const categorySelect = page.locator('#unit-type');
        if (await categorySelect.count()) await categorySelect.selectOption(category);
        await page.locator(`#${category}-from`).selectOption(from);
        await page.locator(`#${category}-to`).selectOption(to);
        await page.locator('#convert-unit').click();
        assert.equal(await getText(page, '#unit-result'), `2 ${from} = ${expected} ${to}`);
      }
    });
  }],
  ['Data calculator JSON and timestamp', 'Format, minify, validate and clear JSON; convert Unix seconds and milliseconds, local dates, and invalid values', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'utilities/data-calculator', async page => {
      const json = page.locator('#json-input');
      await json.fill('{"value": 2, "items": [1, 3]}');
      await page.locator('#format-json').click();
      assert.equal(await getText(page, '#json-result'), JSON.stringify({ value: 2, items: [1, 3] }, null, 2));
      await page.locator('#minify-json').click();
      assert.equal(await getText(page, '#json-result'), '{"value":2,"items":[1,3]}');
      await page.locator('#validate-json').click();
      assert.match(await getText(page, '#json-result'), /格式正确/);
      await json.fill('{');
      await page.locator('#validate-json').click();
      assert.match(await getText(page, '#json-result'), /格式错误/);
      await page.locator('#clear-json').click();
      assert.equal(await json.inputValue(), '');
      assert.ok(await page.locator('#json-result').isHidden());
      await page.locator('[data-tab="timestamp"]').click();
      for (const timestamp of ['1714564800', '1714564800000']) {
        await page.locator('#timestamp-input').fill(timestamp);
        await page.locator('#timestamp-to-date').click();
        assert.match(await getText(page, '#timestamp-result'), /2024-05-01T12:00:00\.000Z/);
      }
      await page.locator('#date-input').fill('2024-05-01T20:00');
      await page.locator('#date-to-timestamp').click();
      assert.match(await getText(page, '#timestamp-result'), /1714564800000/);
      await page.locator('#timestamp-input').fill('1714564800suffix');
      await page.locator('#timestamp-to-date').click();
      assert.match(await getText(page, '#timestamp-result'), /无效的时间戳/);
    }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  }],
  ['Calendar', 'Saved plan after reload, adjacent dates, month-end navigation, viewed-month totals, clear and local persistence', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'utilities/calendar', async page => {
      await page.clock.setFixedTime(new Date('2026-03-31T16:00:00+08:00'));
      await page.reload();
      assert.match(await getText(page, '#currentMonth'), /三月/);
      const plans = page.locator('#plansInput');
      await plans.fill('三月末计划');
      await page.getByRole('button', { name: '保存计划', exact: false }).click();
      assert.equal(await getText(page, '#totalPlans'), '1');
      await page.reload();
      assert.equal(await plans.inputValue(), '三月末计划');
      assert.equal(await getText(page, '#dateInfo'), '今天');
      await page.locator('.calendar-day:not(.other-month)').filter({ hasText: /^30$/ }).click();
      assert.equal(await getText(page, '#dateInfo'), '昨天');
      await page.getByRole('button', { name: '下月', exact: false }).click();
      assert.match(await getText(page, '#currentMonth'), /四月/);
      assert.equal(await getText(page, '#thisMonthPlans'), '0');
      await page.getByRole('button', { name: '今天', exact: true }).click();
      assert.match(await getText(page, '#currentMonth'), /三月/);
      assert.equal(await plans.inputValue(), '三月末计划');
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', { name: '清空', exact: false }).click();
      await page.reload();
      assert.equal(await plans.inputValue(), '');
      assert.equal(await getText(page, '#totalPlans'), '0');
    }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  }],
  ['Pomodoro and tasks', 'Invalid duration, start/pause/reset, elapsed time after backgrounding, short-break transition and persisted statistics and task completion', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'productivity/pomodoro', async page => {
      await page.clock.install();
      const workTime = page.locator('#workTime');
      await workTime.fill('');
      await workTime.press('Tab');
      assert.equal(await getText(page, '#timerTime'), '25:00');
      await workTime.fill('1');
      await workTime.press('Tab');
      assert.equal(await getText(page, '#timerTime'), '01:00');
      await page.locator('#startBtn').click();
      await page.clock.runFor(2000);
      await page.locator('#pauseBtn').click();
      assert.equal(await getText(page, '#timerTime'), '00:58');
      await page.clock.runFor(2000);
      assert.equal(await getText(page, '#timerTime'), '00:58');
      await page.locator('#resetBtn').click();
      assert.equal(await getText(page, '#timerTime'), '01:00');
      await page.locator('#startBtn').click();
      await page.clock.fastForward(60000);
      assert.equal(await getText(page, '#timerMode'), '短休息');
      assert.equal(await getText(page, '#completedPomodoros'), '1');
      assert.equal(await getText(page, '#totalFocusTime'), '1');
      await page.locator('#todoInput').fill('阅读 <原文>');
      await page.locator('#todoInput').press('Enter');
      await page.locator('.todo-item input').check();
      assert.equal(await getText(page, '#completedTodos'), '1');
      await page.reload();
      assert.equal(await getText(page, '#completedPomodoros'), '1');
      assert.equal(await getText(page, '.todo-text'), '阅读 <原文>');
      assert.ok(await page.locator('.todo-item input').isChecked());
      await page.locator('.todo-item button').click();
      assert.equal(await getText(page, '#totalTodos'), '0');
    });
  }],
  ['Study check-in', 'Task text, local-date check-ins, reload, consecutive days and gaps, and sample-task replacement', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'productivity/study-checkin', async page => {
      const setDate = async day => {
        await page.clock.setFixedTime(new Date(`2026-09-${day}T01:00:00+08:00`));
        await page.reload();
      };
      await setDate('05');
      await page.locator('#taskTitle').fill('学习 <b>数据</b>');
      await page.locator('#taskDescription').fill('阅读 <i>原文</i>');
      await page.getByRole('button', { name: '添加任务' }).click();
      await page.locator('.task-checkbox').check();
      assert.equal(await getText(page, '#todayCompleted'), '1');
      assert.equal(await getText(page, '#currentStreak'), '1');
      const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('studyCheckinData')));
      assert.ok(stored['2026-09-05'], 'Check-in must be saved under the local calendar date');
      assert.equal(await getText(page, '.task-title'), '学习 <b>数据</b>');
      assert.equal(await getText(page, '.task-description'), '阅读 <i>原文</i>');
      await setDate('05');
      assert.ok(await page.locator('.task-checkbox').isChecked());
      await setDate('06');
      assert.ok(await page.locator('.task-checkbox').isChecked() === false);
      await page.locator('.task-checkbox').check();
      assert.equal(await getText(page, '#currentStreak'), '2');
      await setDate('08');
      assert.equal(await getText(page, '#currentStreak'), '0');
      await page.locator('.task-checkbox').check();
      assert.equal(await getText(page, '#currentStreak'), '1');
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', { name: '加载示例任务' }).click();
      assert.equal(await getText(page, '#totalTasks'), '5');
      assert.equal(await getText(page, '#completionRate'), '0%');
    });
  }],
  ['Whiteboard desktop', 'Mouse drawing at device scale 2, shape and text, eraser, undo and redo, zoom, clear, and PNG/JPG/project exports', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'productivity/whiteboard', async page => {
      const canvas = page.locator('canvas');
      const box = await canvas.boundingBox();
      const segment = async (x, y, endX, endY) => {
        await page.mouse.move(box.x + x, box.y + y);
        await page.mouse.down();
        await page.mouse.move(box.x + endX, box.y + endY, { steps: 5 });
        await page.mouse.up();
      };
      const pixel = (x, y) => canvas.evaluate((el, point) => el.getContext('2d').getImageData(point.x * devicePixelRatio, point.y * devicePixelRatio, 1, 1).data[3], { x, y });
      const waitForPixel = (x, y, painted) => page.waitForFunction(({ x, y, painted }) => {
        const canvas = document.getElementById('canvas');
        const alpha = canvas.getContext('2d').getImageData(x * devicePixelRatio, y * devicePixelRatio, 1, 1).data[3];
        return painted ? alpha > 0 : alpha === 0;
      }, { x, y, painted });
      await segment(100, 80, 160, 80);
      assert.ok(await pixel(130, 80) > 0);
      await page.locator('#undoBtn').click();
      await waitForPixel(130, 80, false);
      await page.locator('#redoBtn').click();
      await waitForPixel(130, 80, true);

      await page.locator('[data-tool="eraser"]').click();
      await segment(120, 80, 150, 80);
      assert.equal(await pixel(130, 80), 0);
      await page.locator('[data-tool="shapes"]').click();
      await page.locator('[data-shape="rectangle"]').click();
      await segment(210, 95, 270, 145);
      assert.ok(await pixel(240, 95) > 0);
      assert.ok(await pixel(105, 80) > 0);
      await page.locator('[data-tool="text"]').click();
      await canvas.click({ position: { x: 100, y: 160 } });
      await page.locator('#textInput').fill('Whiteboard');
      await page.locator('#textInput').press('Enter');
      const textPainted = await canvas.evaluate(el => el.getContext('2d').getImageData(200, 320, 300, 80).data.some((component, index) => index % 4 === 3 && component > 0));
      assert.ok(textPainted);
      await page.locator('#zoomInBtn').click();
      assert.match(await canvas.evaluate(el => el.style.transform), /1\.2/);
      await page.locator('#fitToScreenBtn').click();
      assert.equal(await canvas.evaluate(el => el.style.transform), 'scale(1)');
      for (const [label, filename, signature] of [
        ['导出为 PNG', /\.png$/, '89504e470d0a1a0a'], ['导出为 JPG', /\.jpg$/, 'ffd8ff'], ['保存项目', /\.json$/, null],
      ]) {
        await page.locator('[data-tool="export"]').click();
        const downloadEvent = page.waitForEvent('download');
        await page.getByRole('button', { name: label }).click();
        const download = await downloadEvent;
        assert.match(download.suggestedFilename(), filename);
        const content = await readFile(await download.path());
        if (signature) assert.ok(content.toString('hex').startsWith(signature));
        else assert.match(JSON.parse(content).image, /^data:image\/png;base64,/);
        if (label === '导出为 JPG') {
          const samples = await page.evaluate(async url => {
            const image = new Image();
            image.src = url;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d');
            context.drawImage(image, 0, 0);
            return [context.getImageData(20, 20, 1, 1).data[0], context.getImageData(210, 160, 1, 1).data[0]];
          }, `data:image/jpeg;base64,${content.toString('base64')}`);
          assert.ok(samples[0] > 240 && samples[1] < 50, 'JPG must preserve black pen on a white background');
        }
      }
      page.once('dialog', dialog => dialog.accept());
      await page.locator('#clearBtn').click();
      assert.equal(await pixel(105, 80), 0);
    }, { deviceScaleFactor: 2 });
  }],
  ['Whiteboard mobile', 'Real Chromium touch stroke is committed and available to undo or redo', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'productivity/whiteboard', async (page, context) => {
      const canvas = page.locator('canvas');
      const box = await canvas.boundingBox();
      const cdp = await context.newCDPSession(page);
      const y = Math.round(box.y + 160);
      const x = Math.round(box.x + 60);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 55, y }] });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      const hasExpectedInk = ({ x, y, ink }) => {
        const canvas = document.getElementById('canvas');
        const region = canvas.getContext('2d').getImageData(x - 3, y - 3, 7, 7).data;
        return region.some((value, index) => index % 4 === 3 && value > 0) === ink;
      };
      const midPoint = { x: 85, y: 160, ink: true };
      assert.ok(await page.evaluate(hasExpectedInk, midPoint), 'Touch stroke must paint within the canvas');
      await page.locator('#undoBtn').tap();
      await page.waitForFunction(hasExpectedInk, { ...midPoint, ink: false });
      await page.locator('#redoBtn').tap();
      await page.waitForFunction(hasExpectedInk, midPoint);
      const current = await canvas.boundingBox();
      await page.touchscreen.tap(Math.round(current.x + 160), Math.round(current.y + 160));
      assert.ok(await page.evaluate(hasExpectedInk, { x: 160, y: 160, ink: true }), 'Touch tap should leave a dot');
    }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  }],
  ['Markdown clean', 'Fragment-only and nested URLs, unchanged plain links, clipboard paste and copy, and downloaded Markdown bytes', async (browser, baseURL) => {
    await withTool(browser, baseURL, 'productivity/markdown_clean', async (page, context) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      await page.locator('#loadSample').click();
      await page.locator('#run').click();
      assert.match(await getText(page, '#stats'), /3 个链接/);
      const source = '[文档](https://example.com/path#part)\n[锚点](#part)\n[括号](https://example.com/a_(b)#part(c))\n[保留](https://example.com/path)';
      const cleaned = '[文档](https://example.com/path)\n[锚点]()\n[括号](https://example.com/a_(b))\n[保留](https://example.com/path)';
      await page.evaluate(text => navigator.clipboard.writeText(text), source);
      await page.locator('#pasteBtn').click();
      await page.waitForFunction(text => document.getElementById('input').value === text, source);
      await page.locator('#run').click();
      assert.equal(await page.locator('#output').inputValue(), cleaned);
      assert.match(await getText(page, '#stats'), /3 个链接/);
      await page.locator('#copy').click();
      await page.waitForFunction(() => document.getElementById('copy').textContent.includes('已复制'));
      assert.equal(await readClipboard(page), cleaned);
      const downloadEvent = page.waitForEvent('download');
      await page.locator('#download').click();
      const download = await downloadEvent;
      assert.equal(download.suggestedFilename(), 'cleaned.md');
      assert.equal(await readFile(await download.path(), 'utf8'), cleaned);
    }, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  }],
  ['Daily tools mobile layout', 'Eight pages fit at 320 and 390 pixels in dark mode; calculator controls and whiteboard panels remain reachable', async (browser, baseURL) => {
    for (const width of [320, 390]) {
      const options = { viewport: { width, height: 844 }, isMobile: true, hasTouch: true, colorScheme: 'dark' };
      await withTool(browser, baseURL, 'utilities/data-calculator', async page => {
        assert.ok(await page.locator('.tool-tabs').evaluate(el => el.scrollWidth <= el.clientWidth));
        for (const tab of ['regex', 'unit', 'timestamp']) {
          await page.locator(`[data-tab="${tab}"]`).tap();
          assert.ok(await page.locator(`#${tab}`).isVisible());
        }
      }, options);
      await withTool(browser, baseURL, 'productivity/whiteboard', async page => {
        const toolbar = await page.locator('.top-toolbar').boundingBox();
        const canvas = await page.locator('canvas').boundingBox();
        assert.ok(canvas.y >= toolbar.y + toolbar.height);
        assert.ok((await page.locator('[data-tool="pen"] svg').boundingBox()).width >= 20);
        for (const [trigger, panel] of [['[data-tool="shapes"]', '#shapeMenu'], ['[data-tool="export"]', '#exportMenu'], ['#colorDisplay', '#colorPalette']]) {
          await page.locator(trigger).tap();
          const popup = await page.locator(panel).boundingBox();
          assert.ok(popup.x >= 0 && popup.x + popup.width <= width, `${panel} exceeds ${width}px viewport`);
        }
      }, options);
      for (const path of ['utilities/qr-decoder','utilities/password-generator','utilities/calendar','productivity/pomodoro','productivity/study-checkin','productivity/markdown_clean']) {
        await withTool(browser, baseURL, path, async page => {
          assert.ok(await page.locator('.toolbox-home').isVisible());
        }, options);
      }
    }
  }],
];

export async function testDailyTools({ browser, baseURL }) {
  const outcomes = [];
  const failures = [];
  for (const [name, detail, verify] of checks) {
    try {
      await verify(browser, baseURL);
      outcomes.push({ name, detail });
    } catch (error) {
      failures.push(new Error(`${name}: ${error.message}`, { cause: error }));
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Daily tool browser checks failed');
  return outcomes;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
  const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL || 'chrome' });
  try {
    const baseURL = process.env.BASE_URL || 'http://127.0.0.1:8762';
    for (const { name, detail } of await testDailyTools({ browser, baseURL })) console.log(`PASS ${name}: ${detail}`);
  } catch (error) {
    for (const failure of error.errors || [error]) console.error(failure.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}
