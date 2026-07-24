document.addEventListener('click', function (event) {
    const likeBtn = event.target.closest('[data-testid="like"]');
    if (!likeBtn) return;

    const article = likeBtn.closest('article');
    if (!article) return;

    // 1. 提取用户名
    let username = "unknown";
    const userLinks = article.querySelectorAll('a[role="link"]');
    for (let link of userLinks) {
        if (link.textContent && link.textContent.includes('@')) {
            username = link.textContent.replace('@', '').trim();
            break;
        }
    }

    // 2. 提取推文时间与推文ID
    let tweetTime = "unknown_time";
    let tweetId = "unknown_id";
    const timeElement = article.querySelector('time');

    if (timeElement) {
        tweetTime = timeElement.getAttribute('datetime').replace(/[:.]/g, '-');
        const timeLink = timeElement.closest('a');
        if (timeLink && timeLink.href) {
            const match = timeLink.href.match(/\/status\/(\d+)/);
            if (match) {
                tweetId = match[1];
            }
        }
    }

    if (tweetId === "unknown_id") return;

    const likeTime = new Date().toISOString().replace(/[:.]/g, '-');

    // 3. 核心优化：判断媒体类型
    const videos = article.querySelectorAll('video');
    const images = article.querySelectorAll('img[src*="twimg.com/media"]');

    if (videos.length > 0) {
        // 【情况 A】包含视频或 GIF，交由后台请求 API 解析 mp4 直链
        console.log(`[点赞检测] 该推文含视频/GIF，交由 API 解析...`);
        chrome.runtime.sendMessage({
            action: "fetchAndDownloadApi",
            username: username,
            tweetId: tweetId,
            tweetTime: tweetTime,
            likeTime: likeTime
        });

    } else if (images.length > 0) {
        // 【情况 B】只有纯图片，直接在本地抓取直链，节省 API 资源
        console.log(`[点赞检测] 纯图片推文，直接提取高清链接下载...`);
        const downloadTasks = [];

        images.forEach((img, index) => {
            let highResUrl = img.src;
            // 替换为原图质量
            if (highResUrl.includes('name=')) {
                highResUrl = highResUrl.replace(/name=[^&]+/, 'name=orig');
            } else {
                highResUrl += (highResUrl.includes('?') ? '&' : '?') + 'name=orig';
            }

            // 提取后缀名
            let ext = 'jpg';
            const formatMatch = highResUrl.match(/format=([a-zA-Z0-9]+)/);
            if (formatMatch) {
                ext = formatMatch[1];
            } else {
                const extMatch = highResUrl.match(/\.([a-zA-Z0-9]+)(?:[?#]|$)/);
                if (extMatch) ext = extMatch[1];
            }

            downloadTasks.push({ url: highResUrl, ext: ext, index: index + 1 });
        });

        // 将下载任务与推文元数据一起发送给后台进行自定义路径渲染
        chrome.runtime.sendMessage({
            action: "downloadImages",
            username: username,
            tweetId: tweetId,
            tweetTime: tweetTime,
            likeTime: likeTime,
            tasks: downloadTasks
        });

    } else {
        console.log(`[点赞检测] 纯文本推文，无媒体文件。`);
    }

}, true);