(function () {
    'use strict';
    const parser = globalThis.XDownloaderMedia;
    const pending = new Map();

    window.addEventListener('message', event => {
        const data = event.data;
        if (event.source !== window || event.origin !== location.origin || data?.source !== 'xmd-page'
            || data.type !== 'resolved-media') return;
        const entry = pending.get(data.requestId);
        if (!entry || data.tweetId !== entry.tweetId) return;
        const tweet = data.tweet;
        if (tweet && tweet.tweetId !== entry.tweetId) return;
        clearTimeout(entry.timer);
        pending.delete(data.requestId);
        entry.resolve(tweet);
    });

    function resolveMedia(tweetId) {
        return new Promise(resolve => {
            const requestId = crypto.randomUUID();
            const timer = setTimeout(() => {
                pending.delete(requestId);
                resolve(null);
            }, 2000);
            pending.set(requestId, { tweetId, resolve, timer });
            window.postMessage({ source: 'xmd-content', type: 'resolve-media', requestId, tweetId }, location.origin);
        });
    }

    function belongsToTweet(element, article, tweetId) {
        for (let node = element; node && node !== article; node = node.parentElement) {
            if (node.getAttribute?.('data-testid') === 'quoteTweet') return false;
            const linkedId = node.getAttribute?.('href')?.match(/\/status\/(\d+)/)?.[1];
            if (linkedId && linkedId !== tweetId) return false;
            if (node.getAttribute?.('role') === 'link') {
                const quotedId = node.querySelector?.('a[href*="/status/"]')?.href?.match(/\/status\/(\d+)/)?.[1];
                if (quotedId && quotedId !== tweetId) return false;
            }
        }
        return true;
    }

    function domTasks(article, tweetId) {
        const tasks = [];
        // blob / m3u8 无法直接保存为 MP4；必须获取到结构化媒体列表。
        const videos = article.querySelectorAll('video, [data-testid="videoPlayer"], [data-testid="videoComponent"]');
        if (Array.from(videos).some(video => belongsToTweet(video, article, tweetId))) return null;
        for (const img of article.querySelectorAll('img[src*="twimg.com/media"]')) {
            // 引用推文中的媒体属于另一条推文，不作为当前帖子的附件下载。
            if (!belongsToTweet(img, article, tweetId)) continue;
            const task = parser.imageTask(img.src, tasks.length + 1);
            if (task && !tasks.some(t => t.url === task.url)) tasks.push(task);
        }
        return tasks;
    }

    function checkedTasks(rawTasks, count, complete = true) {
        const invalidMedia = '推文媒体数据不完整，请刷新页面后重试。';
        if (!Array.isArray(rawTasks) || !Number.isSafeInteger(count) || count < rawTasks.length
            || (complete && rawTasks.length !== count)) throw new Error(invalidMedia);
        if (count > parser.MAX_MEDIA_TASKS) {
            throw new Error(`这条推文有 ${count} 个媒体，扩展单次最多支持 ${parser.MAX_MEDIA_TASKS} 个。`);
        }
        const tasks = rawTasks.length ? parser.validateTasks(rawTasks) : [];
        if (!tasks || rawTasks.some(task => task.index > count)) throw new Error(invalidMedia);
        return tasks;
    }

    globalThis.XDownloaderClient = {
        async prepareDownload(article, tweetId) {
            const tweet = await resolveMedia(tweetId);
            if (!tweet) {
                const tasks = domTasks(article, tweetId);
                if (tasks === null) throw new Error('尚未捕获该视频的 MP4 直链，请刷新页面，展开媒体后取消点赞并重试。');
                return { tasks: checkedTasks(tasks, tasks.length) };
            }

            const tasks = checkedTasks(tweet.tasks, tweet.count, tweet.complete === true);
            if (tweet.complete === true) return { tasks };

            const missing = tweet.count - tweet.tasks.length;
            if (missing <= 0 || missing !== tweet.missingVideos) {
                throw new Error('未获取到完整媒体直链，请刷新页面，展开媒体后取消点赞并重试。');
            }
            const photos = tasks.filter(task => task.mediaType === 'img');
            if (!photos.length) {
                throw new Error(`${missing} 个视频缺少 MP4 直链，请刷新页面，展开媒体后取消点赞并重试。`);
            }
            return { tasks: photos, missingVideos: missing };
        }
    };
})();
