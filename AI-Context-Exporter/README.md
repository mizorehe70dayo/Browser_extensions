# AI Context Exporter · 对话记忆导出

Manifest V3 浏览器扩展，将 AI 分享页中的对话快照直接导出为 **Markdown（.md）**，交给其他 AI / 新对话窗口继续读取。当前支持 **智谱 AgentMore 的单聊 Agent 分享页**和 **豆包 `/thread/<分享ID>` 分享页**，界面采用 shadcn 风格并跟随系统切换深浅主题。

## 安装与使用

1. 在 Chrome 打开 `chrome://extensions`，或在 Edge 打开 `edge://extensions`。
2. 开启「开发者模式」，点击「加载已解压的扩展程序」，选择 **`E:\Browser_extensions\AI-Context-Exporter`**（包含 `manifest.json` 的这一层）。无需 npm 安装或构建。
3. 在 AgentMore 或豆包会话中选择需要迁移的消息，生成分享链接并打开。
4. 点击浏览器扩展图标，开启「启用分享页导出」。页面右下角会出现「导出对话」。已打开的页面一般无需刷新；扩展更新后如无法连接，刷新一次。
5. 点击右下角按钮，按需开启思考内容、工具记录，再点击「导出并下载」。默认直接保存 `.md` 文件到浏览器下载位置，无需选择格式。

开关默认关闭，启用状态保留并应用于所有受支持页面；关闭后移除浮动界面。AgentMore 需要完整的 `/shareDetail/<agent_id>/<chat_id>?share_conversation_id=<24位ID>` 链接，其会话页面本身、群聊分享、通用聊天分享和缺少 `share_conversation_id` 的短链接暂不支持。豆包使用 `https://www.doubao.com/thread/<分享ID>` 链接。

扩展当前版本为 **0.2.1**。更新后请在扩展管理页重新加载，并刷新分享页；从旧版首次升级豆包支持时，需允许新增的 `www.doubao.com` 站点访问权限。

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
- AgentMore 保持接口顺序，豆包按原会话序号排列。保留正文中的 Markdown、代码块与表格，不自动摘要或改写；流式加载中同一消息的更新只保留最新快照。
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

- `host_permissions` 仅限 `https://agentmore.chatglm.cn/*` 和 `https://www.doubao.com/*`，分别用于后台读取 AgentMore 分享接口和豆包分享文档。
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
