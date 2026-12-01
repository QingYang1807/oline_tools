import assert from "node:assert/strict"
import { once } from "node:events"
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"

const file = (name, content, mimeType = "text/plain") => ({ name, mimeType, buffer: Buffer.from(content) })

async function open(browser, baseURL, path, run, options = {}) {
  const context = await browser.newContext({ baseURL, viewport: { width: 1365, height: 950 }, ...options })
  context.setDefaultTimeout(8000)
  const page = await context.newPage()
  const dialogs = []
  page.on("dialog", (dialog) => {
    dialogs.push(dialog.message())
    dialog.accept().catch(() => {})
  })
  try {
    assert.equal((await page.goto("tools/development/" + path, { waitUntil: "domcontentloaded", timeout: 35000 })).ok(), true)
    return await run(page, dialogs)
  } finally {
    await context.close()
  }
}

async function codec(page) {
  const input = page.locator("#inputText")
  const output = page.locator("#outputText")
  await page.locator('button[onclick="encode()"]').click()
  await page.waitForFunction(() => document.querySelector("#resultInfo").textContent.includes("请输入"))
  const original = " 中文😀\n"
  await input.fill(original)
  await page.getByRole("button", { name: "Base64 编码", exact: true }).click()
  await page.locator('button[onclick="encode()"]').click()
  assert.equal(await output.inputValue(), Buffer.from(original).toString("base64"), "UTF-8 Base64 must preserve text and line breaks")
  await input.fill(await output.inputValue())
  await page.getByRole("button", { name: "Base64 解码", exact: true }).click()
  await page.locator('button[onclick="decode()"]').click()
  assert.equal(await output.inputValue(), original)
  await input.fill("%%%")
  await page.locator('button[onclick="decode()"]').click()
  await page.getByText("解码失败：无效的Base64编码").waitFor()
  await page.getByRole("button", { name: "URL 编码", exact: true }).click()
  await input.fill("中 & ?")
  const expected = encodeURIComponent("中 & ?")
  await page.locator('button[onclick="encode()"]').click()
  assert.equal(await output.inputValue(), expected)
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "下载文件" }).click()])
  assert.equal(await readFile(await download.path(), "utf8"), expected)
  await input.fill(expected)
  await page.getByRole("button", { name: "URL 解码", exact: true }).click()
  await page.locator('button[onclick="decode()"]').click()
  assert.equal(await output.inputValue(), "中 & ?")
  return "UTF-8 Base64 和 URL 双向转换、首尾空白、空输入、错误编码和下载内容"
}

function pdfText(text) {
  const stream = `BT /F1 12 Tf 20 150 Td (${text}) Tj ET`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let document = "%PDF-1.4\n";
  const offsets = objects.map((object, index) => {
    const offset = document.length;
    document += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  return document + `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.join("") + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${document.length}\n%%EOF\n`;
}

async function documentFixtures(page) {
  return await page.evaluate(() => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["fixture-spreadsheet"]]), "Test");
    const xlsx = XLSX.write(workbook, { bookType: "xlsx", type: "array" });

    const docx = XLSX.CFB.utils.cfb_new();
    const contents = {
      "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      "_rels/.rels": '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      "word/document.xml": '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>fixture-document</w:t></w:r></w:p></w:body></w:document>',
    };
    for (const [name, content] of Object.entries(contents)) {
      XLSX.CFB.utils.cfb_add(docx, name, new TextEncoder().encode(content));
    }
    const zipped = XLSX.CFB.write(docx, { fileType: "zip", type: "array" });
    return { xlsx: Array.from(new Uint8Array(xlsx)), docx: Array.from(zipped) };
  });
}

async function advancedDiff(page) {
  const compare = page.getByRole("button", { name: "开始对比" })
  await page.getByRole("button", { name: "交换文件" }).click()
  await page.locator("#errorMessage.show").getByText("请先选择两个文件").waitFor()
  await page.locator("#file1").setInputFiles(file("old.txt", "ready\nremoved\n"))
  await page.locator("#file2").setInputFiles(file("new.txt", "ready\nadded\n"))
  await compare.click()
  await page.waitForFunction(() => document.querySelector("#resultsSection").classList.contains("show") || document.querySelector("#errorMessage").textContent.startsWith("对比失败"))
  assert.equal(await page.locator("#resultsSection").isVisible(), true, await page.locator("#errorMessage").textContent())
  assert.equal((await page.locator("#diffContent").textContent()).includes("added"), true)
  assert.equal(await page.locator("#addedLines").textContent(), "1")
  assert.equal(await page.locator("#removedLines").textContent(), "1")
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator('button[onclick="exportToJSON()"]').click()])
  const exported = JSON.parse(await readFile(await download.path(), "utf8"))
  assert.equal(exported.diff.some((part) => part.added && part.value.includes("added")), true)
  const [report] = await Promise.all([
    page.context().waitForEvent("page"), page.locator('button[onclick="exportToPDF()"]').click(),
  ]);
  await report.getByRole("heading", { name: "文件对比结果" }).waitFor();
  await report.getByRole("button", { name: "打印 / 另存为 PDF" }).waitFor();
  assert.equal((await report.pdf()).subarray(0, 5).toString(), "%PDF-");
  await report.close();
  await page.getByRole("button", { name: "交换文件" }).click()
  assert.equal(await page.locator("#fileName1").textContent(), "new.txt")
  await page.locator("#file1").setInputFiles(file("invalid.pdf", "This is not a PDF", "application/pdf"))
  await page.waitForFunction(() => document.querySelector("#errorMessage").textContent.startsWith("文件解析失败"))
  assert.equal(await compare.isDisabled(), true, "A broken replacement must not compare the previous file under the new filename")
  await page.getByRole("button", { name: "清空所有" }).click()
  assert.equal(await page.locator("#resultsSection").isVisible(), false)
  await page.getByRole("button", { name: "加载示例" }).click()
  await compare.click()
  await page.locator("#resultsSection.show").waitFor()
  const { xlsx, docx } = await documentFixtures(page);
  for (const [fixture, expected] of [
    [file("sample.pdf", pdfText("fixture-pdf"), "application/pdf"), "fixture-pdf"],
    [file("sample.docx", docx, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), "fixture-document"],
    [file("sample.xlsx", xlsx, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), "fixture-spreadsheet"],
  ]) {
    await page.locator("#file1").setInputFiles(fixture);
    await compare.click();
    assert.match(await page.locator("#diffContent").textContent(), new RegExp(expected));
  }
  return "TXT/PDF/DOCX/XLSX 内容解析、差异统计、交换、清空、示例、JSON 与 PDF 打印报告、无效 PDF 错误"
}

async function withHttpFixture(run) {
  const server = createServer(async (request, response) => {
    const origin = request.headers.origin || "*"
    response.setHeader("Access-Control-Allow-Origin", origin)
    response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
    response.setHeader("Access-Control-Allow-Headers", "content-type, x-fixture")
    response.setHeader("Content-Type", "application/json")
    if (request.method === "OPTIONS") return response.writeHead(204).end()
    if (request.url === "/unavailable") return response.destroy()
    if (request.url === "/redirect") return response.writeHead(307, { Location: "/echo" }).end()
    if (request.url === "/malformed") return response.end("{not-json")
    const body = []
    for await (const chunk of request) body.push(chunk)
    if (request.url === "/slow") await new Promise((resolve) => setTimeout(resolve, 350))
    response.end(JSON.stringify({ method: request.method, body: Buffer.concat(body).toString(),
      contentType: request.headers["content-type"], fixtureHeader: request.headers["x-fixture"] }))
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  try {
    return await run("http://127.0.0.1:" + server.address().port)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

async function apiTester(page, dialogs) {
  return await withHttpFixture(async (base) => {
    const send = page.locator("#sendBtn")
    const url = page.locator("#urlInput")
    const body = page.locator("#responseBody")
    await page.locator("#noResponse").waitFor()
    await page.locator("#useProxy").uncheck()
    await url.fill("")
    await send.click()
    assert.equal(dialogs.at(-1), "请输入请求 URL")
    await url.fill(base + "/slow")
    await send.click()
    await page.locator("#sendBtnLoading").waitFor()
    await page.waitForFunction(() => document.querySelector("#statusBadge").textContent.includes("200") && !document.querySelector("#sendBtn").disabled)
    assert.equal(JSON.parse(await body.textContent()).method, "GET")

    await url.fill(base + "/echo")
    await page.locator("#methodSelect").selectOption("POST")
    await page.locator(".header-key").first().fill("X-Fixture")
    await page.locator(".header-value").first().fill("test-header")
    await page.locator("#jsonBody").fill('{"name":"清扬"}')
    await send.click()
    await page.waitForFunction(() => document.querySelector("#responseBody").textContent.includes("test-header"))
    assert.deepEqual(JSON.parse(JSON.parse(await body.textContent()).body), { name: "清扬" })
    await page.locator("#jsonBody").fill("{broken")
    await send.click()
    assert.equal(dialogs.at(-1), "JSON 格式错误")
    assert.equal(await send.isEnabled(), true)
    await page.getByRole("button", { name: "Form Data", exact: true }).click()
    await page.locator(".form-key").first().fill("fixture")
    await page.locator(".form-value").first().fill("form-value")
    const formResponse = page.waitForResponse(base + "/echo")
    await send.click()
    const form = await (await formResponse).json()
    assert.match(form.contentType || "", /^multipart\/form-data;/, "The active Form Data tab must generate a multipart request")
    assert.match(form.body, /form-value/)
    await page.getByRole("button", { name: "Raw", exact: true }).click()
    await page.locator("#rawBody").fill("  raw body  ")
    const rawResponse = page.waitForResponse(base + "/echo")
    await send.click()
    assert.equal((await (await rawResponse).json()).body, "  raw body  ")
    await page.locator("#methodSelect").selectOption("GET")
    await url.fill(base + "/malformed")
    await send.click()
    await page.waitForFunction(() => /not-json|body stream|Body is unusable/.test(document.querySelector("#responseBody").textContent))
    assert.equal(await body.textContent(), "{not-json", "Invalid response JSON must still display the response text")
    await url.fill(base + "/redirect")
    await send.click()
    await page.locator("#responseRedirect").getByText(/重定向后的地址/).waitFor()
    assert.ok((await page.locator("#responseRedirect").textContent()).includes(base + "/echo"))
    await page.locator("#followRedirects").uncheck()
    await send.click()
    await page.getByText("浏览器已阻止跟随重定向，目标地址不可见。").waitFor()
    await page.locator("#followRedirects").check()
    await url.fill(base + "/unavailable")
    await send.click()
    await page.getByText("请求失败:", { exact: false }).waitFor()
    await page.reload({ waitUntil: "domcontentloaded" })
    assert.ok(await page.locator(".history-item").count() >= 4)
    await page.locator("details:has(#requestHistory) > summary").click()
    const postHistory = page.locator(".history-item").filter({ hasText: "POST" }).first()
    await postHistory.click()
    assert.equal(await page.locator("#methodSelect").inputValue(), "POST")
    assert.equal(await page.locator("#requestBodyGroup").isVisible(), true)

    let attempts = 0
    let healthy = true
    await page.route(/^https:\/\/(api\.allorigins\.win|cors-anywhere\.herokuapp\.com|thingproxy\.freeboard\.io|api\.codetabs\.com)\//, async (route) => {
      ++attempts
      await route.fulfill({
        status: healthy ? 200 : 503,
        headers: { "Access-Control-Allow-Origin": "*" },
        json: { mockedProxy: healthy },
      })
    })
    await page.locator("#useProxy").check()
    await page.locator("#methodSelect").selectOption("GET")
    await url.fill(base + "/echo")
    await send.click()
    await body.getByText(/mockedProxy/).waitFor()
    assert.equal(JSON.parse(await body.textContent()).mockedProxy, true)
    assert.equal(attempts, 1)
    healthy = false
    await send.click()
    await body.getByText(/所有代理服务器都失败了/).waitFor()
    assert.equal(attempts, 5, "Each of the four proxy alternatives gets only one attempt")
    assert.equal(await send.isEnabled(), true)
    return "真实本机 HTTP GET、POST JSON/Form/Raw、307、历史、加载与错误；代理通过拦截测试成功及四次重试上限"
  })
}

async function python(page) {
  const status = page.locator("#status-text")
  await page.getByText(/正在加载Python环境|Python环境加载失败|Python环境已就绪/).first().waitFor({ timeout: 15000 })
  await page.waitForFunction(() => /Python环境已就绪|Python环境加载失败/.test(document.querySelector("#status-text").textContent), undefined, { timeout: 65000 })
  assert.equal(await status.textContent(), "Python环境已就绪", await page.locator("#output").textContent())
  const editor = page.locator(".CodeMirror")
  const run = page.getByRole("button", { name: "运行代码" })
  await editor.click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.insertText('print("你好，Python")\n21 * 2')
  await run.click()
  await page.getByText("你好，Python", { exact: true }).waitFor()
  await page.getByText("执行结果: 42", { exact: true }).waitFor()
  assert.equal(await page.locator("#output img").count(), 0)
  await editor.click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.insertText('raise ValueError("fixture-error")')
  await run.click()
  await page.locator("#output .error").getByText(/fixture-error/).waitFor()
  assert.equal(await status.textContent(), "代码执行失败")
  await page.getByRole("button", { name: "清空输出" }).click()
  assert.equal(await page.locator("#output").textContent(), "")
  await editor.click()
  await page.keyboard.press("ControlOrMeta+a")
  await page.keyboard.press("Backspace")
  await run.click()
  await page.getByText("请输入要执行的Python代码", { exact: true }).waitFor()
  await page.getByRole("button", { name: "加载示例" }).click()
  await run.click()
  await page.locator("#output img").waitFor({ timeout: 25000 })
  return "真实 Pyodide WebAssembly、stdout、表达式、异常、空输入、清空输出和 Matplotlib 示例图"
}

async function sql(page) {
  const generate = page.getByRole("button", { name: "生成回滚SQL" })
  const original = page.locator("#originalSql")
  const output = page.locator("#rollbackSql")
  const status = page.locator("#statusText")
  await generate.click()
  assert.match(await status.textContent(), /请输入SQL语句/)
  await page.locator("#databaseType").selectOption("sqlite")
  await original.fill("INSERT INTO items (id, name) VALUES (1, 'fixture');")
  await page.getByRole("button", { name: "验证SQL" }).click()
  assert.match(await status.textContent(), /SQL验证通过.*INSERT/)
  await generate.click()
  assert.match(await output.inputValue(), /DELETE FROM items WHERE id = '?1'? AND name = 'fixture';/)
  await original.fill("UPDATE items SET name = 'next' WHERE id = 1;")
  await generate.click()
  assert.match(await output.inputValue(), /原始字段值/)
  assert.ok(!(await output.inputValue()).includes(";;"))
  await original.fill("INSERT INTO items (id, name) VALUES\n(1, 'Doe, Jane'), (2, NULL);")
  await generate.click()
  assert.match(await output.inputValue(), /\(id = 1 AND name = 'Doe, Jane'\) OR \(id = 2 AND name IS NULL\)/)
  await original.fill("INSERT INTO items (id, name) VALUES (1);")
  await generate.click()
  assert.match(await status.textContent(), /生成失败/)
  await original.fill("SELECT 1;")
  await generate.click()
  assert.match(await status.textContent(), /不支持的SQL操作类型/)
  await page.locator("#generationMode").selectOption("llm")
  await page.locator("#llmModel").selectOption("gpt-3.5-turbo")
  assert.equal(await page.locator("#llmModel").inputValue(), "gpt-3.5-turbo")
  await generate.click()
  assert.match(await status.textContent(), /请先配置API Key/)

  const endpoint = "https://fixture.invalid/sql/chat/completions"
  const originalStatement = "INSERT INTO items (id) VALUES (3);"
  const simulatedRollback = "DELETE FROM items WHERE id = 3;"
  let requestBody
  await page.route(endpoint, async route => {
    requestBody = route.request().postDataJSON()
    await route.fulfill({ json: { choices: [{ message: { content: simulatedRollback } }] } })
  })
  await page.locator("#llmProvider").selectOption("custom")
  await page.locator("#customApiUrl").fill(endpoint)
  await original.fill(originalStatement)
  await generate.click()
  await page.waitForFunction(expected => document.querySelector("#rollbackSql").value === expected, simulatedRollback)
  assert.equal(requestBody.model, "custom-model")
  assert.ok(requestBody.messages[0].content.includes(originalStatement))
  assert.ok(requestBody.messages[0].content.includes("sqlite"))

  await page.locator("#generationMode").selectOption("local")
  await page.getByRole("button", { name: "清空" }).click()
  assert.equal(await output.inputValue(), "")
  return "单条和批量 INSERT（逗号及 NULL）、UPDATE 模板、配置保留、验证、空输入、非法语句、清空；LLM 缺密钥和拦截的自定义请求/响应"
}

async function chat(page) {
  let calls = 0
  await page.route("https://open.bigmodel.cn/api/paas/v4/**", async (route) => {
    assert.equal(route.request().headers().authorization, "Bearer local-fixture-key")
    const requestBody = route.request().postDataJSON()
    assert.equal(requestBody.messages.at(-1).role, "user")
    const attempt = ++calls
    assert.equal(requestBody.stream, attempt === 3)
    await new Promise((resolve) => setTimeout(resolve, 350))
    if (attempt === 1) {
      await route.fulfill({ json: { choices: [{ message: { content: "**本地模拟回复**" } }] } })
      return
    }
    if (attempt === 3) {
      const events = ["流式", "模拟回复"].map(content =>
        "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n"
      )
      await route.fulfill({ contentType: "text/event-stream", body: events.join("") + "data: [DONE]\n\n" })
      return
    }
    await route.abort("failed")
  })
  const input = page.locator("#chatInput")
  const send = page.locator("#sendBtn")
  const messages = page.locator("#chatMessages")
  await messages.getByText("开始对话").waitFor()
  await send.click()
  assert.equal(calls, 0)
  await input.fill("你好")
  await send.click()
  await messages.getByText("请先配置API Key和模型").waitFor()
  await page.locator("#apiKey").fill("local-fixture-key")
  await page.locator(".toggle-switch:has(#streamToggle)").click()
  await page.locator("#saveSettingsBtn").click()
  await messages.getByText("设置已保存到当前对话").waitFor()
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.locator("#settingsBtn").click()
  assert.equal(await page.locator("#apiKey").inputValue(), "local-fixture-key")
  assert.equal(await page.locator("#streamToggle").isChecked(), false)
  await page.locator("#settingsBtn").click()
  await input.fill("你好")
  await send.click()
  await messages.getByText("正在思考中...").waitFor()
  await messages.getByText("本地模拟回复").waitFor()
  await input.fill("模拟断网")
  await send.click()
  await messages.getByText(/^错误:/).waitFor()
  assert.equal(await messages.getByText("正在思考中...").count(), 0, "Network failure must clear the pending bubble")
  assert.equal(calls, 2)
  await page.locator("#settingsBtn").click()
  await page.locator(".toggle-switch:has(#streamToggle)").click()
  await page.locator("#saveSettingsBtn").click()
  await input.fill("模拟流式回复")
  await send.click()
  await messages.getByText("流式模拟回复", { exact: true }).waitFor()
  assert.equal(calls, 3)
  return "本地空会话、配置校验、设置持久化；拦截模拟普通与 SSE 流式成功、加载、断网，零智谱或腾讯云调用"
}

async function legacyChat(page) {
  let requests = 0
  await page.route("https://open.bigmodel.cn/**", async route => {
    ++requests
    await route.abort()
  })
  await page.locator("#settingsBtn").click()
  await page.locator("#apiKey").waitFor()
  assert.equal(await page.locator("#apiKey").inputValue(), "")
  await page.locator("#saveSettingsBtn").click()
  await page.locator("#chatMessages").getByText("请输入API Key").waitFor()
  assert.equal(requests, 0)
  return "直接路由冒烟：页面及设置可打开，缺密钥提示，零外部模型请求"
}

async function htmlPreview(page, dialogs) {
  await page.locator("#previewFrame").contentFrame().locator("body").waitFor({ state: "attached" })
  await page.getByRole("button", { name: "表单示例" }).click()
  assert.match(await page.locator("#htmlCode").inputValue(), /<form/)
  await page.locator("#htmlCode").fill("<main><h1>预览验证</h1></main>")
  await page.locator("#previewFrame").contentFrame().getByRole("heading", { name: "预览验证" }).waitFor()
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "下载HTML" }).click()])
  assert.equal(await readFile(await download.path(), "utf8"), "<main><h1>预览验证</h1></main>")
  const [popup] = await Promise.all([
    page.context().waitForEvent("page"), page.getByRole("button", { name: "新窗口打开" }).click(),
  ])
  await popup.frameLocator("iframe").getByRole("heading", { name: "预览验证" }).waitFor()
  await popup.close()
  await page.getByRole("button", { name: "清空" }).click()
  assert.equal(await page.locator("#charCount").textContent(), "0")
  await page.getByRole("button", { name: "下载HTML" }).click()
  assert.equal(dialogs.at(-1), "请先输入HTML代码")
  return "示例、自动预览、独立预览窗口、下载内容、清空和空白下载校验"
}

async function simpleDiff(page, dialogs) {
  await page.getByRole("button", { name: "开始对比" }).click()
  assert.equal(dialogs.at(-1), "请至少输入一些文本内容")
  await page.locator("#file1").setInputFiles(file("before.txt", "head\nold"))
  await page.locator("#file2").setInputFiles(file("after.txt", "head\nnew"))
  await page.waitForFunction(() => document.querySelector("#text2").value.includes("new"))
  await page.getByRole("button", { name: "开始对比" }).click()
  assert.match(await page.locator(".diff-added").textContent(), /new/)
  assert.match(await page.locator(".diff-removed").textContent(), /old/)
  await page.getByRole("button", { name: "交换文本" }).click()
  assert.equal(await page.locator("#text1").inputValue(), "head\nnew")
  await page.getByRole("button", { name: "清空所有" }).click()
  assert.equal(await page.locator("#diffResult").isVisible(), false)
  return "旧版文本上传、差异高亮、交换和空输入"
}

export async function testDevelopmentTools({ browser, baseURL }) {
  const cases = [
    ["Base64 / URL 编解码", "base64-url-encoder.html", codec],
    ["智能文件对比", "advanced-file-diff.html", advancedDiff],
    ["API 接口测试器", "api-tester.html", apiTester],
    ["Python 代码执行器", "python-executor.html", python],
    ["SQL 回滚生成", "sql-rollback-generator.html", sql],
    ["智谱 AI 对话", "zhipu-ai-chat.html", chat],
    ["HTML 预览", "html-preview/index.html", htmlPreview],
    ["文件文本对比（旧版）", "file-diff.html", simpleDiff],
    ...[1, 2, 3].map(version => [`智谱 AI v${version}（旧版）`, `zhipu-ai-chat-v${version}.html`, legacyChat]),
  ]
  const results = await Promise.allSettled(cases.map(async ([name, path, run]) =>
    ({ name, detail: await open(browser, baseURL, path, run) })
  ))
  const failures = results.flatMap((result, index) => result.status === "rejected" ? [new Error(cases[index][0] + ": " + result.reason.message, { cause: result.reason })] : [])
  if (failures.length) throw new AggregateError(failures, failures.map(error => error.message).join("\n"))
  return results.map(result => result.value)
}
