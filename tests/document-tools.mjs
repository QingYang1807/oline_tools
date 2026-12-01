import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const documentPath = 'tools/documentation/';
const flowchart = 'flowchart TD\n  A[开始] --> B[验收通过]';
const invalidGraph = 'flowchart TD\nA --> [';

async function download(page, button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return readFile(await file.path());
}

async function assertPng(page, bytes) {
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const drawn = await page.evaluate(async data => {
    const image = await createImageBitmap(new Blob([new Uint8Array(data)], { type: 'image/png' }));
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    const colors = new Set();
    for (let offset = 0; offset < pixels.length && colors.size < 16; offset += 4) {
      colors.add(pixels[offset] * 65536 + pixels[offset + 1] * 256 + pixels[offset + 2]);
    }
    return image.width > 50 && image.height > 25 && colors.size === 16;
  }, [...bytes]);
  assert.ok(drawn, 'PNG should contain visible chart or formula pixels');
}

async function assertNoHorizontalOverflow(page) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    `${page.url()} should fit the viewport`);
}

async function testMermaid(page) {
  const editor = page.locator('#input');
  const graph = page.locator('#graph');
  await graph.locator('svg').waitFor();
  const shareCode = 'flowchart TD\n  A[完成 100%] --> B[验收通过]';
  await editor.fill(shareCode);
  await graph.locator('svg').getByText('完成 100%').waitFor();
  await page.locator('#theme').selectOption('forest');
  await page.reload();
  assert.equal(await editor.inputValue(), shareCode, 'Share URL should round-trip a percent sign');
  assert.equal(await page.locator('#theme').inputValue(), 'forest', 'Share URL should include the selected theme');
  await graph.locator('svg').getByText('验收通过').waitFor();
  const svg = await download(page, page.locator('#dl-svg'));
  assert.match(svg.toString(), /<svg[\s\S]*验收通过/);
  await assertPng(page, await download(page, page.locator('#dl-png')));
  const [printPage] = await Promise.all([page.waitForEvent('popup'), page.locator('#dl-pdf').click()]);
  try {
    await printPage.locator('img').waitFor();
    assert.ok(await printPage.locator('img').evaluate(image => image.complete && image.naturalWidth > 50));
    assert.equal((await printPage.pdf()).subarray(0, 5).toString(), '%PDF-');
  } finally {
    await printPage.close();
  }

  await page.locator('#btn-clear').click();
  assert.equal(await editor.inputValue(), '');
  await editor.fill(invalidGraph);
  await graph.locator('.error').waitFor();
  assert.equal(await page.getByText('Syntax error in text', { exact: true }).count(), 0);
  await page.locator('#btn-history').click();
  await page.locator('.history-item').filter({ hasText: '完成 100%' }).getByRole('button', { name: '加载' }).click();
  assert.equal(await editor.inputValue(), shareCode);
  await graph.locator('svg').getByText('验收通过').waitFor();
  return '图表渲染、主题和链接恢复、错误后加载历史、SVG / PNG / 打印 PDF';
}

async function testModernMermaid(page, withRepair) {
  const editor = page.locator('#mermaidCode');
  const graph = page.locator('#mermaidContainer');
  const zoom = page.locator('#zoomBtn');
  const render = page.getByRole('button', { name: /渲染图表/ });
  const exportPng = page.getByRole('button', { name: /下载图片/ });
  await graph.locator('svg').waitFor();
  await page.getByRole('button', { name: '时序图', exact: true }).click();
  await graph.locator('svg .messageText').first().waitFor();
  await zoom.click();
  await page.locator('#fullscreenContainer svg').waitFor();
  const zoomLevel = page.locator('#zoomLevel');
  const initialZoom = await zoomLevel.textContent();
  await page.getByTitle('放大', { exact: true }).click();
  assert.notEqual(await zoomLevel.textContent(), initialZoom);
  await page.keyboard.press('Escape');
  await page.locator('#fullscreenModal').waitFor({ state: 'hidden' });

  await editor.fill(invalidGraph);
  await render.click();
  await graph.getByText('渲染错误').waitFor();
  assert.equal(await page.getByText('Syntax error in text', { exact: true }).count(), 0);
  assert.ok(await zoom.isDisabled(), 'Zoom should be unavailable when preview shows a rendering error');
  await exportPng.click();
  assert.match(await page.locator('#statusMessage').innerText(), /请先渲染图表/);

  if (withRepair) {
    const diagnostics = graph.locator('pre');
    assert.ok(await diagnostics.isHidden(), 'Raw parser details should start collapsed');
    await graph.getByText('技术详情').click();
    assert.match(await diagnostics.innerText(), /Parse error on line 2/);
    assert.equal(await page.getByText(/Parse error on line 2/).count(), 1);
    const repair = page.locator('.button-group').getByRole('button', { name: /查看修复建议/ });
    await repair.click();
    await page.getByText('未找到可自动修复的问题，请检查 Mermaid 语法', { exact: true }).waitFor();
    await editor.fill('flowchart TD\nA[开始 (验收)] --> B[完成]');
    await repair.click();
    assert.match(await page.locator('#fixedCode').inputValue(), /A\["开始 \(验收\)"\]/);
    await page.getByRole('button', { name: '应用修复' }).click();
    await graph.locator('svg').getByText('开始 (验收)').waitFor();
    await page.getByRole('button', { name: '复杂架构图', exact: true }).click();
    await graph.locator('svg').getByText('Session Manager').waitFor();
  }

  await editor.fill(flowchart);
  await render.click();
  await graph.locator('svg').getByText('验收通过').waitFor();
  await assertPng(page, await download(page, exportPng));
  await page.getByRole('button', { name: /复制为图片/ }).click();
  await page.waitForFunction(() => document.getElementById('statusMessage')?.textContent.includes('已复制'));
  const clipboard = await page.evaluate(async () => (await navigator.clipboard.read()).flatMap(item => item.types));
  assert.ok(clipboard.includes('image/png'));
  return `示例、放大、无效后恢复、复制图片、PNG${withRepair ? '、语法修复、复杂架构图' : ''}`;
}

async function testMermaidHistory(page) {
  const editor = page.locator('#mermaidCode');
  const graph = page.locator('#mermaidContainer');
  const render = page.getByRole('button', { name: /渲染图表/ });
  const exportPng = page.getByRole('button', { name: /下载 PNG/ });
  await graph.locator('svg').waitFor();
  await editor.fill(invalidGraph);
  await render.click();
  await graph.getByText('渲染错误').waitFor();
  assert.equal(await page.getByText('Syntax error in text', { exact: true }).count(), 0);
  await exportPng.click();
  assert.match(await page.locator('#statusMessage').innerText(), /请先渲染图表/);
  await editor.fill(flowchart);
  await render.click();
  await graph.locator('svg').getByText('验收通过').waitFor();
  const svg = await download(page, page.getByRole('button', { name: /下载 SVG/ }));
  assert.match(svg.toString(), /<svg[\s\S]*验收通过/);
  await assertPng(page, await download(page, exportPng));
  page.once('dialog', dialog => dialog.accept('验收 <draft>'));
  await page.getByRole('button', { name: /保存到历史/ }).click();
  await page.reload();
  await page.locator('.history-toggle').click();
  const savedItem = page.locator('.history-item').filter({ hasText: '验收 <draft>' });
  await savedItem.waitFor();
  const data = JSON.parse((await download(page, page.locator('#historyPanel').getByRole('button', { name: '导出' }))).toString());
  assert.equal(data.count, 1);
  assert.equal(data.data[0].title, '验收 <draft>');
  assert.equal(data.data[0].code, flowchart);
  await savedItem.click();
  assert.equal(await editor.inputValue(), flowchart);
  await graph.locator('svg').getByText('验收通过').waitFor();
  return '无效后恢复、PNG / SVG、历史持久化、加载和 JSON 导出';
}

async function testMarkdown(page) {
  const editor = page.locator('#markdownEditor');
  const preview = page.locator('#previewContent');
  const toggle = page.locator('#togglePreviewBtn');
  const source = '# 项目进度\n\n| 节点 | 状态 |\n| --- | --- |\n| 编辑器 | 可用 |\n\n```js\nconst status = "ok";\n```';
  await editor.fill(source);
  await preview.getByRole('heading', { name: '项目进度' }).waitFor();
  await preview.getByRole('cell', { name: '可用' }).waitFor();
  const code = preview.locator('pre code');
  await code.getByText('const status = "ok";').waitFor();
  const contrast = await code.evaluate(element => {
    const luminance = color => color.match(/\d+/g).map(Number).map(value => {
      const channel = value / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, channel, index) => sum + channel * [0.2126, 0.7152, 0.0722][index], 0);
    const foreground = luminance(getComputedStyle(element).color);
    const background = luminance(getComputedStyle(element.parentElement).backgroundColor);
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });
  assert.ok(contrast >= 4.5, `Markdown code contrast is ${contrast.toFixed(2)}:1`);
  await toggle.click();
  assert.ok(await toggle.isVisible(), 'The show-preview control should stay visible when preview closes');
  assert.ok(await preview.isHidden());
  const pdf = await download(page, page.getByTitle('导出 PDF', { exact: true }));
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 4096, 'The PDF should include the rendered document');
  assert.ok(await preview.isHidden(), 'Exporting should preserve the hidden preview preference');
  await toggle.click();
  await preview.getByRole('heading', { name: '项目进度' }).waitFor();
  const md = await download(page, page.getByTitle('下载 Markdown', { exact: true }));
  assert.equal(md.toString(), source);
  await editor.press('End');
  await page.getByTitle('粗体', { exact: true }).click();
  const edited = await editor.inputValue();
  assert.match(edited, /\*\*\*\*/);
  await page.waitForFunction(value => localStorage.getItem('markdownEditor_content') === value, edited);
  await page.reload();
  assert.equal(await editor.inputValue(), edited);
  page.once('dialog', dialog => dialog.accept());
  await page.getByTitle('清空编辑器', { exact: true }).click();
  assert.equal(await editor.inputValue(), '');
  await page.reload();
  assert.equal(await editor.inputValue(), '');
  return '表格和代码预览、隐藏与恢复、格式工具、自动保存、Markdown / PDF 导出和清空';
}

async function testLatex(page) {
  const editor = page.locator('#latexInput');
  const preview = page.locator('#outputDisplay');
  const formula = String.raw`\frac{x^2+1}{2}`;
  await editor.fill(`$$${formula}$$`);
  await preview.locator('mjx-container[display="true"] mjx-mfrac').waitFor();
  assert.equal(await preview.locator('mjx-container').count(), 1);
  assert.doesNotMatch(await preview.innerText(), /\$/, 'Formula preview should omit the input delimiters');
  await page.locator('#copyMarkdownBtn').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `$$${formula}$$`);
  await page.locator('#copyInlineBtn').click();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `$${formula}$`);
  await assertPng(page, await download(page, page.locator('#exportPngBtn')));

  await editor.fill(String.raw`\frac{1`);
  await page.locator('#renderBtn').click();
  await page.locator('#outputDisplay.error').waitFor();
  await page.locator('#exportPngBtn').click();
  await page.getByText('导出失败，请检查公式语法', { exact: true }).waitFor();
  await page.getByText('2x2矩阵', { exact: true }).click();
  await preview.locator('mjx-mtable').waitFor();
  await page.locator('#clearBtn').click();
  assert.equal(await editor.inputValue(), '');
  assert.equal(await preview.locator('mjx-container').count(), 0);
  return '公式分隔符、Markdown 和行内复制、PNG、错误恢复、矩阵和清空';
}

export async function testDocumentTools({ browser, baseURL }) {
  const checks = [
    ['mermaid', testMermaid],
    ['mermaid-v2', page => testModernMermaid(page, false)],
    ['mermaid-v3', page => testModernMermaid(page, true)],
    ['mermaid-history', testMermaidHistory],
    ['markdown-editor', testMarkdown],
    ['latex-editor', testLatex]
  ];
  const results = [];
  const failures = [];
  for (const [name, test] of checks) {
    const url = new URL(`${documentPath}${name}.html`, baseURL.endsWith('/') ? baseURL : `${baseURL}/`).href;
    const desktop = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    try {
      const page = await desktop.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('requestfailed', request => errors.push(`${request.url()} ${request.failure()?.errorText}`));
      page.setDefaultTimeout(7000);
      await page.goto(url);
      const detail = await test(page);
      assert.deepEqual(errors, [], 'Page should load without runtime or resource failures');
      const mobilePage = await mobile.newPage();
      mobilePage.setDefaultTimeout(7000);
      await mobilePage.goto(url);
      if (name.startsWith('mermaid')) {
        await mobilePage.locator('#graph > svg, #mermaidContainer > svg').waitFor();
      } else if (name === 'markdown-editor') {
        await mobilePage.locator('#markdownEditor').fill('# 手机预览');
        const toggle = mobilePage.locator('#togglePreviewBtn');
        await toggle.tap();
        await toggle.tap();
        await mobilePage.locator('#previewContent').getByRole('heading', { name: '手机预览' }).waitFor();
      } else {
        await mobilePage.getByText('2x2矩阵', { exact: true }).tap();
        await mobilePage.locator('#outputDisplay mjx-mtable').waitFor();
      }
      await assertNoHorizontalOverflow(mobilePage);
      results.push({ name, detail: `${detail}，390 像素宽度检查` });
    } catch (error) {
      failures.push(new Error(`${name}: ${error.message}`, { cause: error }));
    } finally {
      await desktop.close();
      await mobile.close();
    }
  }
  if (failures.length) throw new AggregateError(failures, 'Documentation tool checks failed');
  return results;
}
