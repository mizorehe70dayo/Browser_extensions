# Threads 媒体下载助手

在 Threads 网页点击点赞后，将该帖图片和视频下载到 Chrome 默认下载目录中的 `Threads` 文件夹。

## 安装与更新

1. 在 `chrome://extensions/` 开启开发者模式，加载此目录；已安装时点击扩展的“重新加载”。
2. 刷新已打开的 Threads 页面。更新后必须刷新，以便在页面加载前安装媒体数据监听。
3. 给一条尚未点赞的媒体帖子点赞，检查下载目录。扩展不会追溯下载历史点赞。

## 视频提取

`media.js` 解析网站自己的 JSON 数据，按帖子 `code` 精确匹配，读取 `video_versions` 中分辨率最高的完整 MP4；混合轮播逐项解析 `carousel_media`。视频的 `image_versions2` 是封面，不作为图片下载。

`page-media.js` 在页面加载开始时监听同站点 GraphQL/API 响应，为滚动加载和站内导航保留最多 200 条媒体记录；同时支持初始 HTML 的 JSON 数据。不会把回复或引用帖中的媒体混入原帖。

后台先用小范围请求检查 MP4 文件头，再由 Chrome 下载完整文件。如果只取得封面、DASH 清单、分片、过期链接或不完整轮播，扩展会报错，不会用封面代替视频。视频是否播放、`<video>` 是否已经创建以及播放地址是否为 `blob:` 不影响已取得帖子数据的提取。

当前不负责合并仅提供分离音视频轨的 DASH 流。帖子数据缺失时请刷新页面重试。请求被网站拒绝时，页面会提示创建任务失败；任务创建后的中断原因可在扩展后台控制台和 Chrome 下载记录中查看。

## 验证

在仓库根目录使用 Node.js 内置测试运行器：

```powershell
node --test Threads-Downloader/tests/*.test.js
```

覆盖视频封面隔离、清晰度选择、混合轮播、精确帖子匹配、加载接口缓存、MP4 文件头验证和错误响应。

参考实现思路：

- [Scrapfly：Threads 内嵌 JSON、video_versions 与 carousel_media](https://scrapfly.io/blog/posts/how-to-scrape-threads)
- [yt-dlp：Instagram 媒体数据与视频版本解析](https://github.com/yt-dlp/yt-dlp/blob/master/yt_dlp/extractor/instagram.py)

本扩展直接读取当前网站的数据，不使用第三方下载服务。
