# X 媒体一键下载器

点赞推文后，将原图、视频和动图直接保存到浏览器下载目录。文件夹和文件名规则仍在扩展弹窗中设置。

## 视频直连下载（1.6）

扩展在页面开始加载时监听 X 自身的 `fetch` 和 `XMLHttpRequest` 响应，按推文 ID 缓存媒体数据。点赞时从缓存中选择最高码率的完整 MP4 地址，再交给 `chrome.downloads.download` 下载。这里复用的是网页已经收到的数据，不新增第三方解析请求，也不额外请求 X 的接口。

- 兼容旧格式 `legacy.extended_entities.media` 和新格式 `media_entities2`。
- 单帖支持最多 64 个附件，包括多视频及图片与视频混合。重复媒体地址只下载一次，文件沿用原附件编号。
- X 动图以 MP4 保存，文件名中的 `{mediaType}` 为 `gif`；普通视频为 `video`，图片为 `img`。
- 图片使用 `name=orig`，继续使用原有文件夹与文件名模板。
- 缓存缺失时读取页面已有 JSON 和目标推文的 React 数据；纯图片还可从页面元素提取。
- 不把 `blob:`、HLS（HTTP Live Streaming）清单或媒体分片保存为 MP4。若只有这些数据，会显示失败原因。直播及仅提供 HLS 的视频暂不支持合并下载。

移除了原先的 `vxtwitter` 解析分支和域名权限。优化减少的是下载开始前的解析等待；文件传输速度仍由网络和 X 媒体服务器决定。

## 更新与使用

1. 在浏览器扩展管理页重新加载本扩展。
2. 刷新已经打开的 X 页面，让新的页面监听脚本生效。
3. 点赞含媒体的推文；浏览器下载列表会显示保存进度。
4. 若提示部分视频缺少 MP4 直链，可点「仅保存图片」。要重试视频下载，可刷新页面并展开媒体，取消点赞后再点赞。

扩展使用清单中的 `MAIN` 脚本环境，要求 Chromium 111 或更高版本。下载加入队列后的网络中断可在浏览器下载列表中查看及重试。

## 开发前调研

以下源码已用于核对实现思路；当前实现为本仓库编写，未引入外部依赖或直接复制第三方源码。

| 项目及源码 | 核对到的思路 |
| --- | --- |
| [Media Harvest：响应监听](https://github.com/EltonChou/TwitterMediaHarvest/blob/main/src/injections/injectFetch.ts) | 在页面环境捕获原生请求的响应；克隆响应，不消耗网站的响应正文 |
| [Media Harvest：媒体解析](https://github.com/EltonChou/TwitterMediaHarvest/blob/main/src/libs/XApi/parsers/tweetMedia.ts) | 从 `video_info.variants` 筛选 MP4，选择最高码率版本 |
| [Media Harvest：新版推文结构](https://github.com/EltonChou/TwitterMediaHarvest/blob/main/src/libs/XApi/parsers/v2/tweet.ts) | 新格式的媒体字段为 `media_entities2` |
| [X-video-downloader：页面脚本](https://github.com/viperrcrypto/X-video-downloader/blob/main/inject.js) | 监听页面请求，按推文 ID 归集媒体与视频清晰度 |
| [yt-dlp：Twitter 提取器](https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/twitter.py) | MP4 直链与 HLS 需要不同下载处理；多视频需逐项解析 |

## 验证

在仓库根目录执行，使用 Node.js 内置测试工具，无需安装依赖：

```powershell
node --test X_Media_Downloader/tests/*.test.js
```

测试覆盖媒体选择、新旧数据结构、多视频及引用隔离、响应监听与竞态、页面消息匹配、纯图片降级、自定义命名、下载队列和错误回传。测试使用模拟页面及 Chrome 接口，真实账号页面的兼容性与实际下载速度需要在浏览器中验证。
