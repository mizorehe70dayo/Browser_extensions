(function () {
    'use strict';
    const parser = globalThis.ThreadsDownloaderMedia;
    const inFlight = new Set();
    console.log('[Threads Downloader] 媒体下载助手已启用 v1.2');

    function formatDateTime(date) {
        if (Number.isNaN(date.getTime())) return '00000000000000';
        const pad = value => String(value).padStart(2, '0');
        return String(date.getFullYear()) + pad(date.getMonth() + 1) + pad(date.getDate())
            + pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
    }

    function reportError(message) {
        console.error('[Threads Downloader]', message);
        const notice = document.createElement('div');
        notice.setAttribute('role', 'status');
        notice.textContent = `Threads 下载失败：${message}`;
        notice.style.cssText = 'position:fixed;bottom:24px;left:24px;max-width:420px;padding:12px 16px;background:#222;color:white;border-radius:8px;z-index:2147483647;font:14px/1.5 sans-serif;';
        document.body.appendChild(notice);
        setTimeout(() => notice.remove(), 8000);
    }

    function embeddedPost(code) {
        let result = null;
        for (const script of document.querySelectorAll('script[type="application/json"]')) {
            if (!/video_versions|image_versions2|carousel_media/.test(script.textContent)) continue;
            const post = parser.parsePayload(script.textContent).find(post => post.code === code);
            if (post && (!result || (!result.complete && post.complete) || (result.complete === post.complete && post.media.length > result.media.length))) result = post;
        }
        return result;
    }

    function requestPagePost(code) {
        return new Promise(resolve => {
            const requestId = crypto.randomUUID();
            const finish = post => {
                clearTimeout(timeout);
                window.removeEventListener('message', onMessage);
                resolve(post);
            };
            const onMessage = event => {
                if (event.source !== window || event.origin !== location.origin || event.data?.source !== 'threads-downloader-page'
                    || event.data.type !== 'resolved-media' || event.data.requestId !== requestId) return;
                const post = event.data.post;
                finish(post?.code === code ? post : null);
            };
            const timeout = setTimeout(() => finish(null), 2000);
            window.addEventListener('message', onMessage);
            window.postMessage({ source: 'threads-downloader-content', type: 'resolve-media', requestId, code }, location.origin);
        });
    }

    async function resolvePost(code) {
        let post = embeddedPost(code);
        if (post?.complete) return post;
        // 给刚返回的 GraphQL 响应少量解析时间，不触发播放或新的点赞请求。
        for (let attempt = 0; attempt < 3; attempt++) {
            const cached = await requestPagePost(code);
            if (cached?.complete) return cached;
            post = cached || post;
            if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 400));
        }
        if (post?.unresolvedVideos) throw new Error('未取得完整视频链接，已停止下载，未将封面保存为视频。');
        throw new Error('未取得完整帖子媒体数据，请刷新 Threads 页面后重试。');
    }

    async function downloadPost(code, author, postTime, likeTime) {
        if (inFlight.has(code)) return;
        inFlight.add(code);
        try {
            const post = await resolvePost(code);
            if (!Array.isArray(post.media) || !post.media.length) {
                console.log('[Threads Downloader] 此帖子没有可下载的图片或视频。');
                return;
            }
            const authorId = String(post.username || author || 'UnknownAuthor').replace(/[\\/:*?"<>|\x00-\x1f]/g, '').slice(0, 80);
            const time = post.takenAt ? new Date(post.takenAt * 1000) : new Date(postTime);
            const prefix = `${authorId}_POST${formatDateTime(time)}_LIKE${formatDateTime(likeTime)}`;
            const results = await Promise.allSettled(post.media.map(async (media, index) => {
                const url = parser.mediaUrl(media.url, media.type === 'video');
                if (!url || !['video', 'image'].includes(media.type)) throw new Error('媒体链接无效');
                const extension = media.type === 'video' ? 'mp4' : new URL(url).pathname.match(/\.(jpg|jpeg|png|webp|gif)$/i)?.[1]?.toLowerCase() || 'jpg';
                const filename = `${prefix}_${index + 1}.${extension}`;
                const response = await chrome.runtime.sendMessage({ action: 'download', url, filename, mediaType: media.type });
                if (!response?.ok) throw new Error(response?.error || '后台未返回下载结果');
                console.log('[Threads Downloader] 已创建下载任务:', response.downloadId, filename);
            }));
            const failures = results.filter(result => result.status === 'rejected');
            if (failures.length) throw new Error(`${failures.length} 个媒体下载失败：${failures[0].reason.message}`);
        } catch (error) {
            reportError(error.message);
        } finally {
            inFlight.delete(code);
        }
    }

    window.addEventListener('click', event => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const button = target.closest('button, [role="button"]') || target.closest('svg');
        if (!button) return;
        const svg = button.tagName.toLowerCase() === 'svg' ? button : button.querySelector('svg');
        const label = [button.getAttribute('aria-label'), button.getAttribute('title'), svg?.getAttribute('aria-label'),
            svg?.getAttribute('title'), svg?.querySelector('title')?.textContent].filter(Boolean).join(' ').toLowerCase();
        if (!/赞|讚|喜欢|喜歡|\blike\b/.test(label) || /取消|收回|unlike/.test(label) || button.getAttribute('aria-pressed') === 'true') return;

        let container = button;
        while (container && container !== document.body) {
            if (container.querySelector('time') && container.querySelector('a[href*="/post/"]')) break;
            container = container.parentElement;
        }
        if (!container || container === document.body) {
            reportError('未找到当前帖子的容器。');
            return;
        }
        const time = container?.querySelector('time');
        const link = time?.closest('a[href*="/post/"]') || container?.querySelector('a[href*="/post/"]');
        const match = link?.getAttribute('href')?.match(/\/@([^/]+)\/post\/([\w-]+)/);
        if (!match) {
            reportError('无法确定当前帖子的链接。');
            return;
        }
        void downloadPost(match[2], match[1], time?.getAttribute('datetime'), new Date());
    }, true);
})();
