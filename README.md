# RemNote AI Queue Grader

在复习卡片下方，用自己的 OpenAI 兼容 API 批改自由回答，或生成四选项单选/多选题。默认不展示标准答案；多选题提交后才展示正确选项与解析。AI 评估仅供学习参考；采纳评分按钮后会通过 RemNote 原生队列写入复习评分并进入下一张卡片。

## 本机后台自启（推荐）

RemNote「从 localhost 开发」要求 URL 以 `http://localhost` 开头，**不能直接填写 GitHub Pages 地址**。GitHub Pages 仅保留为在线构建产物托管。推荐使用本项目的零依赖 Node 静态服务：仅监听 `127.0.0.1:18765`、提供 CORS 与禁用缓存；登录后自动后台运行，无需每次打开终端。

首次进入项目目录并运行 `npm install`、`npm run build`。需要 Node.js 22.15+，请保留项目目录及安装时使用的 Node 路径。

**macOS 安装 / 卸载：**

```sh
bash scripts/install-macos-autostart.sh
bash scripts/uninstall-macos-autostart.sh
```

安装到 `~/Library/LaunchAgents/com.leawron.remnote-ai-queue-grader.plist`，当前用户登录时自动启动；日志为 `~/Library/Logs/remnote-ai-queue-grader.log`。卸载会停止本插件服务并保留项目和日志。

**Windows PowerShell 安装 / 卸载：**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-windows-autostart.ps1
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\uninstall-windows-autostart.ps1
```

注册当前用户登录时静默运行的 `RemNote-AI-Queue-Grader` 计划任务并立即启动，无需管理员权限。若已有 18765 服务，请先自行确认并停止对应服务；安装脚本不会强杀其他进程。

然后在 RemNote「设置 → 插件 → 构建 → 从 localhost 开发」填写 **`http://localhost:18765`**，配置 API 地址、密钥和模型即可。更新源码后运行 `npm run build`，刷新 RemNote 插件即可读取新产物，无需重装自启。手动运行可用 `npm run serve`（仅在 18765 空闲时）；静态服务、开发服务器和自启安装脚本均支持环境变量 `PORT` 覆盖默认端口，例如 `PORT=18766 bash scripts/install-macos-autostart.sh`（Windows 先设置 `$env:PORT = "18766"`）。

## 本地加载

需要 Node.js 22.15+（推荐 22 LTS）与 npm。

1. `npm install`
2. `npm run dev`
3. RemNote → 插件设置 → **Develop from localhost** → 输入 `http://localhost:18765`。
4. 打开复习队列，在卡片下方使用 **AI 批改** / **AI 多选**。

开发服务器启用 HMR，修改文件后自动更新。`npm run build` 生成 `dist/` 和根目录 `PluginZip.zip`，可在 RemNote 插件设置中上传 ZIP 安装。

## 配置

在 RemNote 的本插件设置中填写：

- `apiBaseUrl`：默认 `https://api.openai.com/v1`。DeepSeek、OpenRouter 等填写服务商提供的兼容基础地址；Ollama 推荐 `http://localhost:18765/ollama/v1`（通过本机代理）。也支持直接粘贴以 `/chat/completions` 结尾的完整地址。
- `apiKey`：服务商 API Key。此设置是 SDK 普通字符串设置，不是密码保险箱；不要截图分享。本地服务（`localhost`、`127.0.0.1`、`[::1]`）可留空，留空时不发送认证头。
- `modelName`：默认 `gpt-4o-mini`，替换为目标服务的准确模型名称。
- `ratingButtonMode`：默认 `4`。与 RemNote 原生按钮模式保持一致；插件内不再渲染评分按钮，推荐与 Enter 角标仅显示于原生大按钮。四按钮分数映射：<60 忘记、60–74 困难、75–89 良好、≥90 简单；选 `2` 时仅提供忘记/记住，以60分为界。
- `quizPrefetchMode`：AI 多选自动出题，默认 `on_quiz_mode`（处于多选时切卡/切入多选自动生成）；`always` 为所有卡片后台预生成，会额外消耗额度；`manual` 只手动生成。仅接口配置可用时自动请求，同卡缓存命中时切换 Tab 直接展示，进行中则显示加载态；自动失败或取消后不反复重试，可手动生成。
- `soundOnComplete`：默认开启「AI 响应完成提示音」。批改首行分数出现即提示一次，直到结束才得到分数时补响一次；最终修订分数不重复响。多选生成成功仅在当前处于多选 Tab 时提示，后台预生成保持安静。取消或切卡后不再提示。浏览器静音/自动播放限制可能使提示音不可用，不影响评估。
- `autoFocusInput`：默认开启，新卡片自动聚焦回答输入框；关闭可保留手动聚焦习惯。设置在切卡或切换模式时重新读取。

点击评估/生成或启用自动出题时发送当前卡片的正面、背面及最多三层子节点（最多 150 个节点）到配置的接口；自由回答也会发送。插件不记录密钥或响应日志。远程服务优先由浏览器直连；若 fetch 因 CORS/网络错误抛出 TypeError，会自动经本机 `/proxy/` 静默重试一次，兼容智谱等不返回 CORS 响应头的接口，用户无需改 API Base URL。请保持本机静态服务运行；Ollama 也可使用下述专用本机代理。HTTPS 客户端也可能限制 HTTP 地址。网络、认证或额度失败会在界面显示中文提示。

## 通用 HTTP/HTTPS CORS 自动兜底

智谱示例 `apiBaseUrl` 为 `https://open.bigmodel.cn/api/paas/v4`，模型和密钥按服务商配置即可。批改流式、多选 JSON 和追问都优先直连；未取消的直连 fetch 抛出 TypeError 时，自动向 `http://localhost:18765/proxy/https://open.bigmodel.cn/api/paas/v4/chat/completions` 重试一次。只在网络请求抛错时重试，不把正常返回的 HTTP 认证/额度错误当作 CORS；已使用 `/proxy/` 或 `/ollama/` 时不会再次套代理。

代理基址优先取插件页面的 localhost origin，沙箱 origin 为 `null` 时取 SDK `rootURL` 中的 localhost origin，最后回退至 `http://localhost:18765`。非默认端口会随有效 localhost origin/rootURL 自动识别。手动调用支持 `/proxy/` 后直接拼完整 HTTP/HTTPS URL，或拼 `encodeURIComponent` 编码后的 URL。

代理仅监听本机，移除浏览器 Origin/Referer/Host，保留 Content-Type/Authorization/Accept，流式透传 SSE 并在客户端取消时断开上游。目标仅允许 HTTP/HTTPS，不允许指向本服务代理路由的自环请求。首次升级需重载后台服务以启用新路由。

## Ollama：使用本机代理

将 `apiBaseUrl` 设置为 **`http://localhost:18765/ollama/v1`**，`apiKey` 可留空，`modelName` 填已安装的 Ollama 模型名。静态后台服务将 `/ollama/*` 转发至默认 `http://127.0.0.1:11434`，保留 SSE 流式输出；请确认 Ollama 已启动。

RemNote 沙箱可能发送 `Origin: null`，直接访问 Ollama 会被其 CORS 中间件拒绝。本代理在本机处理预检，转发时不携带浏览器的 Origin/Referer/Host，无需设置 `OLLAMA_ORIGINS`。客户端取消时上游请求一并中止；上游无法连接时返回带 CORS 的 502 JSON 错误。

手动启动时可用 `OLLAMA_TARGET=http://127.0.0.1:11434 npm run serve` 覆盖上游（Windows：先设置 `$env:OLLAMA_TARGET`）。后台自启默认使用上述上游；如需修改，请在 LaunchAgent/计划任务运行环境中配置 `OLLAMA_TARGET` 后重载。服务始终仅监听环回地址。

## 操作与实现

- 输入回答后点击「AI 评估」或 Cmd/Ctrl + Enter，立即展开原生答案以便对照，并立即显示「正在思考与判分…」；随后流式输出精简 Markdown 分数判断、遗漏/错误和补充细节。
- 「AI 多选」生成后勾选作答；采用全部选对 100 分，否则 0 分，提交后自动展开原生答案和评分按钮。
- AI 批改首行评分换行到达后，立即显示彩色分数徽章、响一次提示音、高亮原生推荐按钮并聚焦插件容器；下方继续流式生成解析并显示「生成解析中…」。可提前按 Enter 采纳，未完成的请求随之中止；最终分数有修订时更新徽章与推荐，不重复响铃。服务器返回普通 JSON 或不支持流式/返回空内容时自动降级为普通请求；多选题始终等待完整 JSON。
- 输入框内 Cmd/Ctrl + Enter 提交评估，普通 Enter 换行。首行评分出现或多选提交后，焦点自动移到插件容器；在输入框外按 Enter 采纳推荐，或点击下方原生大按钮评分；对应的原生大按钮会显示蓝色高亮及「AI 推荐 · Enter」角标。不采纳时可直接点击下方其他原生大按钮，并查看精确天数。首行分数尚未出现、取消或请求失败时不启用批改推荐评分。
- 初评已有输出或多选提交后可继续多轮追问，携带当前卡片、标准答案、原始作答/题目、追问发起时已有的初评输出和历史问答；追问只澄清概念、举例或延伸，使用独立流式请求，不重新打分、翻卡或改变推荐高亮。批改/多选分别缓存追问历史，切卡时清空并中止，重新评估/重新生成时清空对应模式的追问。
- 追问框 Cmd/Ctrl + Enter 发送，普通 Enter 换行；Esc 将焦点交回容器，随后 Enter 采纳推荐。追问生成中或结束后都可直接采纳，切卡会中止追问。编辑原回答或插入换行不会清空已有分数/推荐；主动重新评估才重新计算。
- 切卡、退出队列、取消、重新生成或卸载插件时清除原生按钮高亮；评分前核对当前卡片 ID，评分进行中锁定按钮防重复。评分失败可重试。
- 批改和多选使用独立请求与加载/错误状态，互不阻塞；同卡切换 Tab 保留已生成题目、选择状态和批改结果。后台出题失败不打扰批改，切入多选可手动重试。
- 支持取消及 90 秒超时。切卡立即清空作答、结果与错误并中止请求；监听 QueueLoadCard/QueueExit，轮询兜底，写回前核对卡片 ID。
- SDK 0.0.46，挂载 `WidgetLocation.FlashcardUnder`，宽 100%、高 auto。标准正向、反向和文字 Cloze 卡片均处理；Cloze 用 cId 隐藏题干空缺并向 AI 提供完整上下文。图片/LaTeX 遮挡题仅能使用 SDK 转出的文本，不提供视觉识别。
- 申请 `ReadCreateModify` 权限用于 `queue.rateCurrentCard` 写入复习评分；升级后请在 RemNote 中接受新的权限请求。只有用户点击评分按钮或按 Enter 采纳时才写入评分。

## 验证

```sh
npm test
npx tsc --noEmit
npm run build
```

`src/utils/core.ts` 为 URL、内容拼装、提示词、JSON 校验与判分纯函数；`card.ts` 为 SDK 提取；`api.ts` 为请求层。`tests/core.test.ts` 覆盖纯逻辑。

结构参考官方模板：https://github.com/remnoteio/remnote-plugin-template-react

项目仓库：https://github.com/LeaWron/remnote-ai-queue-grader

构建前会调用 SDK 自带的 `parseManifest` 校验字段。
