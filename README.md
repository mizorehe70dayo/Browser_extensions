# Browser Extensions

一组自用的 Chromium（Chrome / Edge）Manifest V3 扩展与用户脚本集合。它们都直接读取网页自身已经加载的数据，不依赖第三方解析服务，不上传对话或媒体，也不引入远程脚本与构建流程：克隆后即可在浏览器扩展管理页「加载已解压的扩展程序」。

| 目录 | 类型 | 版本 | 作用 |
| --- | --- | --- | --- |
| [`AI-Context-Exporter`](AI-Context-Exporter/README.md) | 扩展 | 0.3.0 | 把 AgentMore、豆包、DeepSeek 的分享页对话导出为 Markdown |
| [`AI-Conversation-Renamer`](AI-Conversation-Renamer/README.md) | 扩展 | 1.0.0 | 用 OpenAI 兼容接口根据对话开头生成标题，填入 Perplexity 重命名窗口 |
| [`Douyin-Hover-Left-Panel`](Douyin-Hover-Left-Panel/README.md) | 扩展 | 1.0.0 | 悬停抖音右侧评论 / AI / 头像按钮，在画面左侧悬浮渲染原生面板 |
| [`Threads-Downloader`](Threads-Downloader/README.md) | 扩展 | 1.2 | 点赞 Threads 帖子后，把图片和视频下载到 `Threads` 文件夹 |
| [`X_Media_Downloader`](X_Media_Downloader/README.md) | 扩展 | 1.6 | 点赞 X 推文后直连下载原图、视频、动图，支持悬浮预览 |
| [`TPMscripts`](TPMscripts/hsex-favorite-manager.user.js) | 用户脚本 | 1.0.5 | hsex.tv 视频收藏、本地在线查看与收藏存档导入导出 |

## 通用约定

- **Manifest V3**，除注明外无需 `npm install` 与打包，目录本身就是要加载的扩展。
- **页面优先**：扩展在页面上下文中监听站点自身发出的网络响应，复用页面已经拿到的媒体 / 会话数据，不额外构造私有接口请求，也不模拟登录。
- **本地处理**：媒体下载交给 `chrome.downloads`，对话导出通过 Blob 生成本地文件，配置只存在 `chrome.storage`。没有统计、遥测或外部服务器。
- **最小权限**：`host_permissions` 只覆盖对应站点；需要用户自填 API 网关的扩展使用 `optional_host_permissions` 按域名授权。
- **失败即报错**：站点结构或接口变化时停止并给出原因，不用封面代替视频、不用 DOM 文本掩盖缺失、不自动重试。

## 安装

以 Chrome 为例（Edge 将 `chrome://` 换成 `edge://`）：

1. 打开 `chrome://extensions`，开启右上角「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择上表中的扩展目录（含 `manifest.json` 的那一层）。
3. 打开对应的网站，刷新已经打开的标签页，使内容脚本生效。
4. 扩展更新后，在扩展管理页点击「重新加载」，再刷新网页。

`TPMscripts/*.user.js` 需要 Tampermonkey 等用户脚本管理器：新建脚本并粘贴文件内容，或直接把 `.user.js` 拖入浏览器。

## 各扩展说明

### AI-Context-Exporter

将已分享的对话快照导出为 `.md`，便于交给其他 AI 或新对话窗口继续阅读。

- 支持 `agentmore.chatglm.cn` 的 `/shareDetail/...?share_conversation_id=...`、`doubao.com/thread/<ID>`、`chat.deepseek.com/share/<ID>`。
- 工具栏开关启用后，分享页右下角出现「导出对话」；可分别决定是否包含思考内容与工具调用记录。
- 按平台各自还原消息顺序（接口顺序 / 会话序号 / `parent_id` 父子关系），保留 Markdown、代码块、表格、引用与附件链接；时间统一转为 UTC ISO。
- 仅导出已分享消息，不等于模型当时的完整上下文。

细节见 [`AI-Context-Exporter/README.md`](AI-Context-Exporter/README.md)。

### AI-Conversation-Renamer

在 Perplexity 会话的原生重命名窗口中加入「AI 生成」按钮。

- 弹窗中配置 OpenAI 兼容的 Chat Completions 完整地址、API Key 与模型；可调用同服务 `/models` 拉取模型列表。
- 点击后读取首问与首条回答（合计最多 4,000 字符），生成标题填入原生输入框，仍需用户点击原生「保存」。
- HTTPS 网关与 `localhost` / `127.0.0.1` 可用；API Key 仅保存在本机扩展存储。

### Douyin-Hover-Left-Panel

把抖音需要点击右侧按钮才展开的侧边栏，改为悬停时在按钮左侧以悬浮窗渲染。

- 评论、AI、作者头像（TA 的作品）三类目标；直接搬运原生面板，发评论、点赞、加载更多等交互保持可用，且不挤压视频宽度。
- 可调触发延迟、跨屏移动宽限、窗口宽度、背景不透明度与毛玻璃；支持双击或图钉固定当前视频，切视频自动收起。
- 评论图片悬浮大图预览；默认把分享口令清洗为 `v.douyin.com` 短链。

### Threads-Downloader

点赞 Threads 帖子时，把该帖媒体下载到 `Downloads/Threads`。

- 页面加载即监听站点自身的 GraphQL / API 响应，按帖子 `code` 精确匹配，滚动加载与站内导航同样覆盖。
- 视频取 `video_versions` 中分辨率最高的完整 MP4；混合轮播逐项解析 `carousel_media`；封面图不会被当作视频。
- 只响应新点赞，不追溯历史点赞；不支持仅提供分离音视频轨的 DASH 流。

### X_Media_Downloader

点赞 X 推文时直连下载媒体，无需第三方解析站点。

- 在 `document_start` 以 `MAIN` world 监听 X 自身的 `fetch` / `XMLHttpRequest` 响应，按推文 ID 缓存媒体，兼容 `legacy.extended_entities.media` 与 `media_entities2`。
- 选择最高码率 MP4，动图按 MP4 保存并标记 `{mediaType}` 为 `gif`；图片取 `name=orig`。单帖最多 64 个附件，重复地址只下载一次。
- 弹窗可配置存储文件夹与文件名模板（`{username}`、`{tweetId}`、`{tweetTime}`、`{likeTime}`、`{mediaType}`、`{index}`），并实时预览最终路径。
- 支持推文图片悬浮预览与作者相册预览窗口。仅有 `blob:`、HLS 清单或分片时明确失败，不伪造 MP4。

### TPMscripts

`hsex-favorite-manager.user.js` 为 hsex.tv 提供视频收藏、收藏页本地在线播放、收藏管理与存档导入 / 导出，数据保存在用户脚本管理器的 `GM_setValue` 中。

## 测试

所有扩展使用 Node.js 内置测试运行器，无需安装依赖。在仓库根目录执行：

```bash
node --test AI-Context-Exporter/tests/*.test.js
node --test AI-Conversation-Renamer/tests/*.test.js
node --test Douyin-Hover-Left-Panel/tests/*.test.js
node --test Threads-Downloader/tests/*.test.js
node --test X_Media_Downloader/tests/*.test.js
```

`AI-Context-Exporter` 另有语法检查与样例校验：

```bash
cd AI-Context-Exporter
npm run check
npm test
```

测试使用模拟页面、构造的真实结构样例与 Chrome 接口桩，在 Node.js v24.18.0 下共 76 项全部通过。真实站点兼容性、网络速度与实际下载结果仍需在浏览器中手动验证；涉及站点私有结构的部分可能随站点更新失效。

## 兼容性

| 项目 | 最低浏览器版本 | 说明 |
| --- | --- | --- |
| AI-Context-Exporter | Chrome 110 | 模块化 Service Worker |
| AI-Conversation-Renamer | Chrome 120 | 需用户授权 API 域名 |
| Douyin-Hover-Left-Panel | Chrome 111 | 使用 `world: "MAIN"` |
| Threads-Downloader | Chrome 111 | 使用 `world: "MAIN"` |
| X_Media_Downloader | Chrome 111 | `MAIN` world 内容脚本 |
| TPMscripts | 任意现代浏览器 | 需 Tampermonkey 等管理器 |

## 隐私与合规

- 不收集、不上报任何数据；对话内容、媒体链接与配置都留在本机。
- 下载与导出的是当前账号已经可以正常访问的内容，不绕过登录、付费墙或访问控制。
- 请自行确认对目标网站的使用条款、版权与所在地区的法律规定；仓库作者不对使用后果负责。站点私有接口与页面结构变化时，扩展可能随时失效。

## 新增平台或功能

`AI-Context-Exporter` 的平台适配按 `src/providers/<platform>/` 分目录实现路由识别、请求与归一化，再注册到 `src/providers/index.js` 与 `catalog.js`。其他扩展的站点逻辑集中在各自的站点适配模块中，新增站点时参照对应 README 的适配器接口说明。

## 许可证

本项目以 [MIT License](LICENSE) 发布，允许使用、复制、修改、合并、发布、分发、再许可与销售，需保留版权与许可声明。软件按「原样」提供，不附带任何担保。