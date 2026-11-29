// MAIN、隔离环境及后台共用的纯媒体解析器，不读取账号凭据。
(function (root) {
    'use strict';
    const MAX_MEDIA_TASKS = 64;

    function mediaUrl(value, video = false) {
        if (typeof value !== 'string') return null;
        try {
            const url = new URL(value);
            if (url.protocol !== 'https:' || url.username || url.password) return null;
            if (video) {
                if (url.hostname !== 'video.twimg.com' || !/\.mp4$/i.test(url.pathname)) return null;
                // HLS/DASH 的 MP4 分片并不是完整视频。
                if (/\/(?:seg|segment|chunk|init)(?:[/-]|\d)/i.test(url.pathname)
                    || ['range', 'bytestart', 'byteend'].some(key => url.searchParams.has(key))) return null;
            } else if (url.hostname !== 'pbs.twimg.com' || !url.pathname.startsWith('/media/')) return null;
            return url.href;
        } catch { return null; }
    }

    function imageTask(value, index) {
        const valid = mediaUrl(value);
        if (!valid) return null;
        const url = new URL(valid);
        url.searchParams.set('name', 'orig');
        const ext = url.searchParams.get('format') || url.pathname.match(/\.([a-z0-9]+)$/i)?.[1] || 'jpg';
        if (!/^(?:jpe?g|png|webp|avif)$/i.test(ext)) return null;
        return { url: url.href, ext: ext.toLowerCase(), mediaType: 'img', index };
    }

    function bestVideo(variants) {
        if (!Array.isArray(variants)) return null;
        return variants.map(variant => {
            const url = mediaUrl(variant?.url, true);
            const dimensions = url?.match(/\/(\d+)x(\d+)\//);
            return {
                url,
                bitrate: Number(variant?.bitrate) || 0,
                area: dimensions ? Number(dimensions[1]) * Number(dimensions[2]) : 0,
                contentType: variant?.content_type
            };
        }).filter(v => v.url && (!v.contentType || v.contentType === 'video/mp4'))
            .sort((a, b) => b.bitrate - a.bitrate || b.area - a.area)[0]?.url || null;
    }

    function describeTweet(value) {
        const legacy = value.legacy || value;
        const tweetId = value.rest_id || legacy.id_str;
        if (typeof tweetId !== 'string' || !/^\d+$/.test(tweetId)) return null;
        // extended_entities / media_entities2 是完整媒体列表；entities 常常只有首张缩略图。
        const fullList = value.media_entities2 ?? legacy.extended_entities?.media;
        const items = fullList ?? legacy.entities?.media;
        if (!Array.isArray(items)) return null;
        const tasks = [];
        let missingVideos = 0;
        items.forEach((item, i) => {
            let task = null;
            if (item?.type === 'photo') task = imageTask(item.media_url_https || item.media_url, i + 1);
            else if (item?.type === 'video' || item?.type === 'animated_gif') {
                const url = bestVideo(item.video_info?.variants);
                if (url) task = { url, ext: 'mp4', mediaType: item.type === 'animated_gif' ? 'gif' : 'video', index: i + 1 };
                else missingVideos++;
            }
            if (task) tasks.push(task);
        });
        const hasFullList = Array.isArray(fullList);
        return {
            tweetId, tasks, count: items.length,
            complete: hasFullList && tasks.length === items.length,
            missingVideos: hasFullList ? missingVideos : 0
        };
    }

    function preferTweet(previous, next) {
        if (!previous) return next;
        if (previous.complete !== next.complete) return next.complete ? next : previous;
        return next.tasks.length >= previous.tasks.length ? next : previous;
    }

    function collectTweets(data, maxNodes = 50000) {
        const tweets = new Map();
        const stack = [data];
        const seen = new WeakSet();
        let steps = 0;
        while (stack.length && steps++ < maxNodes) {
            const value = stack.pop();
            if (!value || typeof value !== 'object' || seen.has(value)) continue;
            seen.add(value);
            const tweet = describeTweet(value);
            if (tweet) tweets.set(tweet.tweetId, preferTweet(tweets.get(tweet.tweetId), tweet));
            // 不沿 React Fiber 返回父树，也不遍历 DOM 实例。
            for (const key of Object.keys(value)) {
                if (['return', 'alternate', 'stateNode', '_owner'].includes(key)) continue;
                const child = value[key];
                if (child && typeof child === 'object' && typeof child.nodeType !== 'number') stack.push(child);
            }
        }
        return [...tweets.values()];
    }

    function parsePayload(text) {
        try { return collectTweets(JSON.parse(text)); } catch { return []; }
    }

    function validateTasks(tasks) {
        if (!Array.isArray(tasks) || !tasks.length || tasks.length > MAX_MEDIA_TASKS) return null;
        const result = [];
        const seen = new Set();
        const indexes = new Set();
        for (const task of tasks) {
            if (!task || !Number.isInteger(task.index) || task.index < 1 || task.index > MAX_MEDIA_TASKS
                || indexes.has(task.index)) return null;
            const video = task.mediaType === 'video' || task.mediaType === 'gif';
            if (!video && task.mediaType !== 'img') return null;
            const clean = video
                ? (mediaUrl(task.url, true) && task.ext === 'mp4' ? { ...task, url: mediaUrl(task.url, true) } : null)
                : imageTask(task.url, task.index);
            if (!clean) return null;
            indexes.add(task.index);
            if (!seen.has(clean.url)) {
                seen.add(clean.url);
                result.push({ url: clean.url, ext: clean.ext, mediaType: clean.mediaType, index: clean.index });
            }
        }
        return result;
    }

    const api = { MAX_MEDIA_TASKS, mediaUrl, imageTask, bestVideo, describeTweet, preferTweet, collectTweets, parsePayload, validateTasks };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.XDownloaderMedia = api;
})(globalThis);
