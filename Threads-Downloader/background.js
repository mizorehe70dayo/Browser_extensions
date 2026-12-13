importScripts('media.js');

async function verifyVideo(url) {
    const response = await fetch(url, {
        headers: { Range: 'bytes=0-63' },
        signal: AbortSignal.timeout(15000)
    });
    if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`视频链接请求失败 (HTTP ${response.status})`);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('视频响应没有文件内容');
    const prefix = [];
    try {
        while (prefix.length < 12) {
            const { done, value } = await reader.read();
            if (done) break;
            prefix.push(...value.subarray(0, 12 - prefix.length));
        }
    } finally {
        await reader.cancel();
    }
    // 检查真实文件头，不能把封面图片或登录 HTML 改后缀保存成 MP4。
    if (String.fromCharCode(...prefix.slice(4, 8)) !== 'ftyp') throw new Error('视频链接未返回 MP4 文件，已取消下载');
}

// 监听来自网页 (content.js) 的消息
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "download") {
        console.log("后台收到下载请求:", request.filename);

        (async () => {
            try {
                const url = ThreadsDownloaderMedia.mediaUrl(request.url, request.mediaType === 'video');
                if (!url) throw new Error('无效的媒体链接');
                if (request.mediaType === 'video') await verifyVideo(url);
                // 校验完成后重新请求整个文件，不将上面的 Range 响应保存为视频。
                const downloadId = await chrome.downloads.download({
                    url,
                    filename: "Threads/" + request.filename,
                    saveAs: false
                });
                sendResponse({ ok: true, downloadId });
            } catch (err) {
                console.error("下载出错:", err);
                sendResponse({ ok: false, error: err.message });
            }
        })();
        return true;
    }
});

// 下载 API 返回任务编号不代表文件已经保存成功，记录后续中断原因。
chrome.downloads.onChanged.addListener(delta => {
    if (delta.error) console.error('[Threads Downloader] 下载中断:', delta.id, delta.error.current);
});
