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

- `apiBaseUrl`：默认 `https://api.openai.com/v1`。DeepSeek、OpenRouter 等填写服务商提供的兼容基础地址；Ollama 示例 `http://localhost:11434/v1`。也支持直接粘贴以 `/chat/completions` 结尾的完整地址。
- `apiKey`：服务商 API Key。此设置是 SDK 普通字符串设置，不是密码保险箱；不要截图分享。本地服务（`localhost`、`127.0.0.1`、`[::1]`）可留空，留空时不发送认证头。
- `modelName`：默认 `gpt-4o-mini`，替换为目标服务的准确模型名称。
- `ratingButtonMode`：默认 `4`。与 RemNote 原生按钮模式保持一致；插件内不再渲染评分按钮，推荐与 Enter 角标仅显示于原生大按钮。四按钮分数映射：<60 忘记、60–74 困难、75–89 良好、≥90 简单；选 `2` 时仅提供忘记/记住，以60分为界。
- `soundOnComplete`：默认开启「AI 响应完成提示音」。当前卡片的批改完整输出或多选生成成功后播放柔和双音；取消、失败或切卡不播放。浏览器静音/自动播放限制可能使提示音不可用，不影响评估。
- `autoFocusInput`：默认开启，新卡片自动聚焦回答输入框；关闭可保留手动聚焦习惯。设置在切卡或切换模式时重新读取。

点击评估/生成时发送当前卡片的正面、背面及最多三层子节点（最多 150 个节点）到配置的接口；自由回答也会发送。插件不记录密钥或响应日志。浏览器直接请求，服务必须允许来自 RemNote 插件的 CORS；本地 Ollama 需配置允许的来源，HTTPS 客户端也可能限制 HTTP 地址。网络、认证或额度失败会在界面显示中文提示。

## 操作与实现

- 输入回答后点击「AI 评估」或 Cmd/Ctrl + Enter，输出精简 Markdown 分数判断、遗漏/错误、补充细节，成功后自动展开原生答案和评分按钮。
- 「AI 多选」生成后勾选作答；采用全部选对 100 分，否则 0 分，提交后自动展开原生答案和评分按钮。
- AI 批改实时流式显示 Markdown；输出结束后才翻卡、解析最终分数并聚焦插件容器以接收 Enter。服务器返回普通 JSON 或不支持流式/返回空内容时自动降级为普通请求；多选题始终等待完整 JSON。
- 输入框内 Cmd/Ctrl + Enter 提交评估，普通 Enter 换行。完整评估或多选提交后，焦点自动移到插件容器；在输入框外按 Enter 采纳推荐，或点击下方原生大按钮评分；对应的原生大按钮会显示蓝色高亮及「AI 推荐 · Enter」角标。不采纳时可直接点击下方其他原生大按钮，并查看精确天数。流式输出中、取消或请求失败时不会启用评分。
- 切卡、退出队列、取消、重新生成或卸载插件时清除原生按钮高亮；评分前核对当前卡片 ID，评分进行中锁定按钮防重复。评分失败可重试。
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
