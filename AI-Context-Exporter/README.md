# AI Context Exporter · 对话记忆导出

Manifest V3 浏览器扩展，将 AI 分享页中的对话快照直接导出为 **Markdown（.md）**，交给其他 AI / 新对话窗口继续读取。当前支持 **智谱 AgentMore 的单聊 Agent 分享页**、**豆包 `/thread/<分享ID>` 分享页**、**DeepSeek `/share/<分享ID>` 分享页**、**Grok `/share/<分享ID>` 分享页**及 **Gemini `/share/<分享ID>` 分享页**，界面采用 shadcn 风格并跟随系统切换深浅主题。

## 安装与使用

1. 在 Chrome 打开 `chrome://extensions`，或在 Edge 打开 `edge://extensions`。
2. 开启「开发者模式」，点击「加载已解压的扩展程序」，选择 **`E:\Browser_extensions\AI-Context-Exporter`**（包含 `manifest.json` 的这一层）。无需 npm 安装或构建。
3. 在 AgentMore、豆包、DeepSeek、Grok 或 Gemini 会话中选择需要迁移的消息，生成分享链接并打开（`share.gemini.google` 短链会自动跳转到 `gemini.google.com/share/<分享ID>`）。
4. 点击浏览器扩展图标，开启「启用分享页导出」。页面右下角会出现「导出对话」。已打开的页面一般无需刷新；扩展更新后如无法连接，刷新一次。
5. 点击右下角按钮，按需开启思考内容、工具记录，再点击「导出并下载」。默认直接保存 `.md` 文件到浏览器下载位置，无需选择格式。

开关默认关闭，启用状态保留并应用于所有受支持页面；关闭后移除浮动界面。AgentMore 需要完整的 `/shareDetail/<agent_id>/<chat_id>?share_conversation_id=<24位ID>` 链接，其会话页面本身、群聊分享、通用聊天分享和缺少 `share_conversation_id` 的短链接暂不支持。豆包使用 `https://www.doubao.com/thread/<分享ID>` 链接。

扩展当前版本为 **0.5.0**。更新后请在扩展管理页重新加载，并刷新分享页；首次升级新平台支持时，需允许对应站点的访问权限（豆包 `www.doubao.com`，DeepSeek `chat.deepseek.com`，Grok `grok.com`，Gemini `gemini.google.com`）。

## Gemini 的数据获取与字段处理

Gemini 平台代码独立位于 `src/providers/gemini/`，支持 `https://gemini.google.com/share/<分享ID>` 及多账号路径 `https://gemini.google.com/u/<N>/share/<分享ID>`（`https://share.gemini.google/<短链>` 会自动重定向至前者），导出文件名前缀为 `Gemini_`。

- 匿名 POST `https://gemini.google.com/_/BardChatUi/data/batchexecute?rpcids=ujx1Bf`（对应 `/BardFrontendService.GetSharedConversation`），请求体为 `f.req=[[["ujx1Bf","[null,\"<分享ID>\",[4]]",null,"generic"]]]`，不携带 Cookie 或登录态，不抓取不稳定且易丢失思考过程的页面 DOM。
- 同时兼容普通 JSON 帧与 `rt=c` 长度前缀分块帧，核对返回的 `externalUrlId` 与当前链接一致；明确识别 gRPC 错误码（如 `5` 失效/已撤销、`7`/`16` 权限受限、`8` 限流）并停止导出。
- 识别每轮的用户提示词、选中助手回复草稿（多草稿时仅导出选中版本并提示）、`[秒, 纳秒]` UTC 时间戳、分享生成时间、会话标题、Gem / Notebook 名称与资源 ID、界面模式标签（如「更深入的分析」）、模式类别、思考档位及内部模式标识；不根据哈希标识猜测具体模型版本。
- 思考内容（包括原始思考文本与结构化思考步骤）跟随「包含思考内容」开关；思考步骤中记录的工具名称归入工具块并跟随「包含工具调用与结果」开关；用户与助手附件、引用来源默认独立保留并按 URL 去重。
- **公开分享脱敏边界**：当对话中的某一轮调用了私有扩展或 MCP 工具（如 `@Notion MCP`、Google Workspace 等）时，Gemini 服务端会在公开分享快照中将对应轮次的助手回复正文置空。扩展会保留该轮记录并在文件头和消息详情中明确提示缺失原因，不凭空补造内容。暂不支持 `/share/d/<driveId>`（Google Drive 方式分享）。

## Grok 的数据获取与字段处理

Grok 平台代码独立位于 `src/providers/grok/`，支持 `https://grok.com/share/<分享ID>`，导出文件名前缀为 `grok_`。

- 匿名 GET `/rest/app-chat/share_links/<分享ID>`，原样保留完整 `<分享ID>`（含 `bGVnYWN5_` 等前缀及 UUID），带 `Accept: application/json`，不读取 Cookie 或登录态。
- 显式检查 `responses` 数组是否为空：个人版公开分享若已撤销，接口可能返回 HTTP `200` 且 `responses: []`，扩展会判定失效并停止导出；若返回 `401` / `403`，会提示可能为需登录的 Grok Business 团队空间链接或访问验证。
- 当快照包含重新生成或编辑产生的多分支（`responseId` / `parentResponseId`）时，默认按最新叶子节点回溯主分支并在文件头注明被跳过分支数量；若存在父子环则停止导出。
- 角色将 `human` / `user` 映射为用户、`ASSISTANT` / `grok` 映射为助手；未知角色保留原值。标题优先取 `conversation.title`，缺失时回退至首条用户消息前 20 字。
- `thinkingTrace` 与 `steps` 归入思考块，跟随「包含思考内容」开关；`toolCalls`、`toolUsageCard`、`codeExecutionResults` 跟随「包含工具调用与结果」开关；`webSearchResults`、`citedWebSearchResults`、X 帖子引用与附件链接默认独立保留并去重。

## DeepSeek 的数据获取与字段处理

DeepSeek 平台代码独立位于 `src/providers/deepseek/`，支持 `https://chat.deepseek.com/share/<分享ID>`，导出文件名前缀为 `DeepSeek_`。

- 匿名 GET `/api/v0/share/content?share_id=<ID>`，带 `x-client-version: 2.8.0`、`x-client-platform: web` 和 `x-client-locale: zh_CN`；不读取 Cookie 或 Authorization，不抓取 HTML 的截断预览。
- 同时检查 `code` 和 `data.biz_code`，从 `data.biz_data.messages[].fragments` 读取内容。消息本身的空 `content` 不用于替代正文。
- `REQUEST` / `RESPONSE` 保留为正文，`THINK` 跟随思考开关，`TOOL_*` 跟随工具记录开关。`TOOL_OPEN` 的 `result` / `reference` 独立保留，不依赖其可能缺失的 `content`。未知片段保留原始结构。
- 正文的 `[reference:N]` 按该正文片段的 `references[N]`，在同一消息内匹配工具片段 ID / 类型，解析网页 URL、标题及摘要。引用来源独立于工具开关保留，不能解析时保留原始引用并说明；不额外请求这些网页。
- 按 `parent_id` 还原父先子后的消息顺序，同级保持来源顺序，不按可能有毫秒逆序的时间戳排序。分支不合并，逐条写出消息 ID 与父消息 ID；缺失父消息不补造，重复 ID 或循环关系会停止导出。
- `inserted_at` 的浮点 Unix 秒转为 UTC ISO 时间（毫秒精度）。接口未提供分享生成日期、会话创建日期或更新时间时，不猜测补全。
- `model_type` 单独标注为平台模型类型，`default` 不映射成具体模型名；仅记录非空消息 `model`。保留检索开关、思考开关、会话模式、消息状态和逐条 `accumulated_token_usage`，不把累计字段相加为总 Token 用量。
- 响应无分页字段不能证明所有超长分享都没有截断；导出范围为接口返回的分享快照。未完成消息会说明。遇到限流、访问验证、业务错误或正文结构变化时停止并显示错误，不自动重试或切换登录态接口。

适配基于用户提供的分析资料和 2026-11-16 读取的公开分享接口字段编写。按用户要求，未运行适配测试；扩展实际加载和下载流程由用户手动验证。

## 豆包的数据获取与字段处理

豆包与 AgentMore 独立实现：匿名 GET 当前分享主文档，解析所有 `mergeLoaderData` 流式脚本标签的 `data-fn-args` 属性，先解码 HTML 实体，再解析外层参数和内层 `routerDataFnArgs`，最后解析消息 `content` 的 JSON 字符串。不执行内联脚本，不访问页面登录凭据，也不调用站点内部 `/im/message/share/get` 接口。

- 读取 `share_info.share_name`、分享 ID / 状态 / 时间、Bot 名称及 ID，整理成统一会话结构供 Markdown 导出。
- `user_type=1` 映射为用户，`2` 映射为助手；未知角色保留原值。按 `index_in_conv` 排序并保留原序号。序号可不连续，不据此补造消息或判定漏抓；轮次按用户消息边界计数。
- `create_time` / `update_time` 的 Unix 秒与 `share_time` 的 Unix 毫秒转为 UTC ISO 时间；分享时间不冒充原会话创建时间。
- 模型配置取 `ext.model_config.model_item_key`，报告名称取 `ext.commerce_model_data_v1.model_names`，数字内部模型 ID 单独记录；保留推理强度、模型配置上下文窗口参数、计时与完成状态，不按数字 ID 猜模型名称。
- `content` 与 `content_block` 是同一消息的两种表达，优先解析 `content`，不重复导出；正文无法解析且存在结构化备用字段时使用 `content_block` 并说明。
- 文本依据 `content.text_block` 读取；思考依据 `thinking_content`、`thinking_block` 及其父子关系识别；工具操作依据 `file_operation_block` 等明确字段读取。耗时步骤跟随「包含思考内容」，工具操作跟随「包含工具调用与结果」。未知数字类型不硬猜，保留原始结构。
- 不导出完整原始载荷；思考和工具内容按面板开关决定是否写入 Markdown。重新生成的备选回复不会自动合并进当前选中回复。

**范围限制：**主文档快照不代表所有超长分享都已完整下发。`needLazyLoadThreadMsg` 仅记录为加载选项，不据此宣称缺失或完整。如果正文尚未下发、分享失效、结构无法识别，或有尚未适配的非空 `thread_message_list`，会明确报错并停止导出；不会用可见 DOM 文本掩盖缺失。不自动抓取未分享的消息或其他链接。

## 导出内容

### Markdown：交给其他 AI 阅读

- 文件头记录平台、分享链接、导出时间、首末条已分享消息的时间、模型、Agent、会话 ID 和消息数量。
- AgentMore 保持接口顺序，豆包按原会话序号排列，DeepSeek 按父消息关系排列。保留正文中的 Markdown、代码块与表格，不自动摘要或改写；流式加载中同一消息的更新只保留最新快照。
- AgentMore 的 `create_time` / `update_time` 没有时区，保留原值并明确说明。首条已分享消息的时间不能当成完整会话的创建时间；导出时间使用带 `Z` 的 UTC ISO 时间。
- 区分界面选择的模型（如 `glm-5.3`）和输出内部模型标识（如 `moe_53`）；不把 `workspace` / `ping_package` 等空事件误当作模型回答。
- 默认省略思考和工具记录，可分别开启。附件与引用保留链接和描述数据，不下载二进制文件；未知块以代码围栏原样保留。
- 文件头说明这些是历史资料，不将历史角色设定或工具结果作为新窗口的当前指令。

内部仍保留统一会话结构，用于整理不同平台的数据，但只提供 Markdown 文件下载。原始 ID 按来源类型处理，长整型字符串不转换成 JavaScript Number。部分 AgentMore 正文的换行以字面量 `\\r\\n` 返回：仅当文本没有真实换行且至少出现两次该序列时转换，不全局解码 `\\n`。

标题优先用接口标题；目前提供的样例没有标题，生成「Agent 名称 · 首条消息日期」并标记 `titleSource: "generated"`。不会把用户首段角色提示词冒充标题。

## 平台代码划分

```text
manifest.json / popup.*          扩展配置、工具栏开关
src/content.js                  分享页浮动面板、开关同步、SPA 切换与本地文件下载
src/background.js               校验发起页面，组织提取与导出流程
src/providers/index.js          后台提取器注册表
src/providers/catalog.js        弹窗使用的路由目录
src/providers/agentmore/
  route.js                      分享页识别（后台、弹窗、内容脚本共享）
  request.js                    链接识别、固定分享接口、站点动态签名
  normalize.js                  AgentMore JSON → 统一会话结构
src/providers/doubao/
  route.js                      /thread/<分享ID> 路由识别
  request.js                    匿名读取分享 HTML 主文档
  extract.js                    HTML 实体、多层 JSON、流式 loader 载荷提取
  normalize.js                  豆包快照 → 统一会话结构
src/providers/deepseek/
  route.js                      /share/<分享ID> 路由识别
  request.js                    公开 share/content 接口与双层业务状态检查
  normalize.js                  消息树、fragments、工具与正文引用 → 统一会话结构
src/providers/grok/
  route.js                      /share/<分享ID> 路由识别（保留完整前缀与 UUID）
  request.js                    公开 share_links 接口、空载荷及权限状态检查
  normalize.js                  父子链主分支回溯、thinkingTrace/steps、搜索与附件引用 → 统一会话结构
src/providers/gemini/
  route.js                      /share/<分享ID> 与 /u/<N>/share/<分享ID> 路由识别
  request.js                    匿名 batchexecute（ujx1Bf）请求构造与 HTTP 状态检查
  extract.js                    batchexecute 帧解析、gRPC 错误识别与分享 ID 校验
  normalize.js                  轮次父子链、思考步骤、附件/引用与脱敏轮次说明 → 统一会话结构
src/core/
  export.js                     通用 Markdown 格式化
  md5.js                        站点公开请求协议所需的本地 MD5 实现
tests/                          基于真实结构构造的合成样例与测试
scripts/                        语法检查、私有样例验证、可选浏览器测试
```

增加其他平台时，在 `src/providers/<platform>/` 分别实现路由识别、获取和归一化，再注册到 `providers/index.js` 和 `catalog.js`；同时更新 manifest 的主机 / 内容脚本列表。面板共用路由注册信息，不复制站点正则；平台字段处理留在独立适配器中。

## 请求方式与隐私

AgentMore 接口：`GET https://agentmore.chatglm.cn/chatglm/agent-api/share/conversation/info/<share_conversation_id>`。

已检查分享页公开前端的请求头生成逻辑：直接请求接口会返回 `40001`，需带 `X-Timestamp`、`X-Nonce`、`X-Sign` 等头。扩展在本地按相同协议生成签名，通过后台服务工作线程请求固定的分享接口；不监听全部网络、不需要打开开发者工具、不读取 Cookie 或登录 Token、不改写站点请求。

- `host_permissions` 仅限 `https://agentmore.chatglm.cn/*`、`https://www.doubao.com/*`、`https://chat.deepseek.com/*`、`https://grok.com/*` 和 `https://gemini.google.com/*`，用于后台读取对应平台的公开分享数据。
- `storage` 仅保存启用状态，不保存对话。
- `scripting` 用于为安装前已打开的支持页面补注入浮动面板；`activeTab` 用于点击扩展时识别当前页面。
- 来源数据只在内存中处理，通过 Blob 生成本地 Markdown 文件，不上传至任何其他 AI、服务器或统计服务。
- 后台校验顶层标签页、启用状态、当前分享 ID 和来源；接口地址由平台代码生成，页面不能指定任意网络地址。
- 可执行代码全部随包提供，没有远程脚本、`eval` 或第三方运行依赖。

站点签名协议或 JSON 结构可能变化。接口错误、失效分享、非 JSON 或核心结构异常会显示错误并停止下载，不回退成可能不完整的页面正文。HTTP 请求限时 25 秒。超大导出会提示减少可选内容，避免超过扩展消息大小限制。

这是**已分享消息的快照**，不等同于 AI 内部的完整上下文窗口；不包含未分享消息、不可见系统指令或服务器未提供的内容。

## 验证

只需 Node.js 20.11+：

```powershell
cd E:\Browser_extensions\AI-Context-Exporter
npm test
npm run check
```

用本地真实接口响应验证（响应文件和输出请放在私有目录，不提交）：

```powershell
node scripts/verify-sample.mjs 'C:/private/response.json' 'https://agentmore.chatglm.cn/shareDetail/<agent_id>/<chat_id>?share_conversation_id=<id>' 'C:/private/exports'
```

浏览器集成测试需要已有 Playwright 与 Chromium，使用独立临时浏览器配置。默认使用合成接口和测试页面，检查扩展开关、闭合 Shadow DOM 界面、默认与包含思考/工具的 Markdown 下载及 SPA 导航；`--live` 使用用户提供的分享接口，页面仍为独立测试壳，不测试站点真实页面布局：

```powershell
node scripts/browser-smoke.mjs
node scripts/browser-smoke.mjs --live
```

实现遵循 Chrome 官方的[后台跨域请求](https://developer.chrome.com/docs/extensions/develop/concepts/network-requests)与[脚本注入](https://developer.chrome.com/docs/extensions/reference/api/scripting)约定。站点请求协议与响应结构核对于 2026-11-15。豆包适配基于用户提供的分析资料及分享文档字段检查编写；按用户要求未运行新增适配的测试，实际加载与导出由用户手动验证。
