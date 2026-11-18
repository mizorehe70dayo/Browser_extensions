// 两个脚本环境共享相同的纯数据解析逻辑；不读取账号凭据。
(function (root) {
    'use strict';

    function mediaUrl(value, video = false) {
        try {
            const url = new URL(value);
            if (url.protocol !== 'https:') return null;
            if (!/(^|\.)(cdninstagram\.com|fbcdn\.net|instagram\.com)$/.test(url.hostname)) return null;
            // 只下载完整 MP4，不把 blob、DASH 清单或分片当作视频文件。
            if (video && (!/\.mp4$/i.test(url.pathname) || ['bytestart', 'byteend', 'range'].some(key => url.searchParams.has(key)))) return null;
            return url.href;
        } catch {
            return null;
        }
    }

    function bestCandidate(candidates, video) {
        return (Array.isArray(candidates) ? candidates : [])
            .map(candidate => ({ url: mediaUrl(candidate?.url, video), score: (Number(candidate?.width) || 0) * (Number(candidate?.height) || 0) }))
            .filter(candidate => candidate.url)
            .sort((a, b) => b.score - a.score)[0]?.url || null;
    }

    function describePost(post) {
        const items = Array.isArray(post.carousel_media) && post.carousel_media.length ? post.carousel_media : [post];
        const media = [];
        let unresolvedVideos = 0;
        let unresolvedImages = 0;
        const seen = new Set();
        items.forEach((item, index) => {
            const isVideo = Number(item.media_type) === 2 || item.video_versions?.length > 0
                || !!item.video_url || !!item.video_dash_manifest;
            const isImage = Number(item.media_type) === 1 || item.image_versions2?.candidates?.length > 0;
            const type = isVideo ? 'video' : 'image';
            const url = isVideo
                ? bestCandidate(item.video_versions, true) || mediaUrl(item.video_url, true)
                : bestCandidate(item.image_versions2?.candidates, false);
            if (url && !seen.has(url)) {
                seen.add(url);
                media.push({ url, type, index: index + 1 });
            } else if (!url && isVideo) {
                unresolvedVideos++;
            } else if (!url && isImage) {
                unresolvedImages++;
            }
        });
        const missingCarousel = Number(post.media_type) === 8 && !post.carousel_media?.length;
        const incompleteCarousel = Number(post.carousel_media_count) > (post.carousel_media?.length || 0);
        return {
            code: post.code,
            username: post.user?.username || '',
            takenAt: Number(post.taken_at) || 0,
            media,
            unresolvedVideos,
            complete: !unresolvedVideos && !unresolvedImages && !missingCarousel && !incompleteCarousel
        };
    }

    function collectPosts(data) {
        const posts = new Map();
        const stack = [data];
        const visited = new WeakSet();
        while (stack.length) {
            const value = stack.pop();
            if (!value || typeof value !== 'object' || visited.has(value)) continue;
            visited.add(value);
            if (typeof value.code === 'string' && /^[\w-]+$/.test(value.code)
                && ('media_type' in value || 'video_versions' in value || 'carousel_media' in value)) {
                const post = describePost(value);
                const previous = posts.get(post.code);
                if (!previous || (!previous.complete && post.complete) || (previous.complete === post.complete && post.media.length > previous.media.length)) posts.set(post.code, post);
            }
            for (const nested of Object.values(value)) {
                if (nested && typeof nested === 'object') stack.push(nested);
            }
        }
        return [...posts.values()];
    }

    function parsePayload(text) {
        if (typeof text !== 'string') return [];
        const clean = text.replace(/^\s*for\s*\(;;\);\s*/, '');
        try {
            return collectPosts(JSON.parse(clean));
        } catch {
            // GraphQL 增量响应可以是一行一个 JSON 对象。
            return clean.split('\n').flatMap(line => {
                try { return collectPosts(JSON.parse(line)); } catch { return []; }
            });
        }
    }

    const api = { mediaUrl, describePost, collectPosts, parsePayload };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    else root.ThreadsDownloaderMedia = api;
})(globalThis);
