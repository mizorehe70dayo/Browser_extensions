chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {

    // 【分支 A】：处理纯图片，直接调用下载接口
    if (request.action === "downloadDirectly" && request.tasks) {
        request.tasks.forEach(task => {
            chrome.downloads.download({
                url: task.url,
                filename: task.filename,
                saveAs: false
            }, (downloadId) => {
                if (chrome.runtime.lastError) {
                    console.error(`[直接下载失败] ${task.filename}:`, chrome.runtime.lastError.message);
                } else {
                    console.log(`[直接下载成功] 加入队列 ID: ${downloadId}`);
                }
            });
        });
    }

    // 【分支 B】：处理视频，先请求 API 获取 mp4 链接后再下载
    else if (request.action === "fetchAndDownloadApi") {
        const { tweetId, username, tweetTime, likeTime } = request;
        const apiUrl = `https://api.vxtwitter.com/Twitter/status/${tweetId}`;

        fetch(apiUrl)
            .then(response => {
                if (!response.ok) throw new Error(`API 请求失败，状态码: ${response.status}`);
                return response.json();
            })
            .then(data => {
                if (!data || !data.media_extended || data.media_extended.length === 0) return;

                data.media_extended.forEach((media, index) => {
                    let url = media.url;
                    let ext = 'jpg';
                    let typeName = 'img';

                    if (media.type === 'video' || media.type === 'gif') {
                        ext = 'mp4';
                        typeName = 'video';
                    } else if (media.type === 'image') {
                        typeName = 'img';
                        if (url.includes('twimg.com')) {
                            if (url.includes('name=')) url = url.replace(/name=[^&]+/, 'name=orig');
                            else url += (url.includes('?') ? '&' : '?') + 'name=orig';
                        }
                        const extMatch = url.match(/\.([a-zA-Z0-9]+)(?:[?#&]|$)/);
                        if (extMatch) ext = extMatch[1];
                    }

                    const filename = `X/${username}_${tweetId}_${tweetTime}_${likeTime}_${typeName}_${index + 1}.${ext}`;

                    chrome.downloads.download({
                        url: url,
                        filename: filename,
                        saveAs: false
                    }, (downloadId) => {
                        if (chrome.runtime.lastError) {
                            console.error(`[API 解析下载失败] ${filename}:`, chrome.runtime.lastError.message);
                        } else {
                            console.log(`[API 解析下载成功] 加入队列 ID: ${downloadId}`);
                        }
                    });
                });
            })
            .catch(err => {
                console.error("API 解析视频时发生错误:", err);
            });
    }
});