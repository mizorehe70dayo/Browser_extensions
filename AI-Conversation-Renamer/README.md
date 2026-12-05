# AI 对话重命名

## 安装和使用

1. 在 Chrome 打开 `chrome://extensions`，开启「开发者模式」，选择「加载已解压的扩展程序」，选中本目录。
2. 点击扩展图标，填写 OpenAI 兼容的 Chat Completions **完整请求地址**和可选 API Key。点击模型名旁的「获取模型」，按 Chrome 提示授权该域名，再从列表选中默认模型。选择后会保存配置。也可以手动填写模型名，再点击「保存配置」。HTTPS 网关和使用 HTTP 的 `localhost`、`127.0.0.1` 都可以配置。
3. 刷新 Perplexity，点击会话的原生「重命名」。标题输入框右侧的图标悬浮时显示「AI 生成」。点击后会填入建议标题，可继续编辑，再点击原生「保存」。

获取模型时，扩展会向同一服务的 `/models` 接口查询模型。若 Chrome 在授权时关闭了弹窗，授权后重新打开即可看到查询结果。

点击「AI 生成」后，扩展从首问开始读取文本，首条回答有可用文本时一并加入，合计最多 4,000 字符。这段文本会发送给所配置的 API。API Key 保存在当前 Chrome 的扩展本地存储中。

## 新增站点

仿照 `src/perplexity.js` 实现站点适配器，在 `manifest.json` 中声明内容脚本，确保适配器先于 `src/content.js` 加载，然后在 `src/content.js` 的 `adapters` 中注册适配器。

| 接口 | 职责 |
| --- | --- |
| `getThreadId()` | 返回当前会话标识，其他页面返回空值。 |
| `findRenameTarget(event)` | 根据原生菜单操作识别目标会话。返回 `undefined` 表示该操作与重命名无关，返回 `null` 表示无法确定目标。 |
| `findRenameInput(dialog)` | 在原生对话框内定位标题输入框。 |
| `readOpeningMessages(threadId)` | 从首问开始返回按时间排列的 `{ role, text }`，只需读取生成标题所需的开头部分。 |
| `fillTitle(input, title)` | 将生成结果填入原生输入框并通知页面更新，保存由用户确认。 |

OpenAI 请求和密钥访问集中在后台。Perplexity 的重命名窗口或对话结构变化时，更新站点适配器即可。

运行 `npm test` 检查配置和 OpenAI 请求。
