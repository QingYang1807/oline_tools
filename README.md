# 清扬工具箱

[打开在线工具箱](https://tools.qingyang.ai/) · [设计规范](DESIGN.md) · [工具与验收范围](TOOLS_README.md)

首页包含文档编辑、开发、日常实用和效率工具。`tools-portal.html` 跳转至首页，原工具路径仍可直接访问。

## 本地运行

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

打开 <http://127.0.0.1:8000/>。首页支持 Ctrl 或 ⌘ + K 定位搜索、Escape 清空、Enter 打开单条结果。

## 浏览器回归

浏览器测试需要 Node.js 18+、已安装的 Google Chrome，以及能访问工具所需 CDN 的网络。在本地静态服务器启动后运行：

```sh
npm ci
npm test
```

`npm test -- --directory` 只检查目录和入口。使用其他端口或验证线上构建时，通过 `BASE_URL` 指定根地址。测试使用独立浏览器上下文、合成内容和本地接口。SQL 的 AI 模式、智谱及腾讯 COS 的真实服务需要相应配置和凭据。
