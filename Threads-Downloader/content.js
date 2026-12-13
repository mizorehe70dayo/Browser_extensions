(function () {
    'use strict';
    const parser = globalThis.ThreadsDownloaderMedia;
    const inFlight = new Set();
    console.log('[Threads Downloader] 媒体下载助手已启用 v1.3');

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
            const finish = (responded, post) => {
                clearTimeout(timeout);
                window.removeEventListener('message', onMessage);
                resolve({ responded, post });
            };
            const onMessage = event => {
                if (event.source !== window || event.origin !== location.origin || event.data?.source !== 'threads-downloader-page'
                    || event.data.type !== 'resolved-media' || event.data.requestId !== requestId) return;
                const post = event.data.post;
                finish(true, post?.code === code ? post : null);
            };
            const timeout = setTimeout(() => finish(false, null), 2000);
            window.addEventListener('message', onMessage);
            window.postMessage({ source: 'threads-downloader-content', type: 'resolve-media', requestId, code }, location.origin);
        });
    }

    async function resolvePost(code) {
        let post = embeddedPost(code);
        if (post?.complete) return post;
        let bridgeResponded = false;
        // 给刚返回的 GraphQL 响应少量解析时间，不触发播放或新的点赞请求。
        for (let attempt = 0; attempt < 3; attempt++) {
            const reply = await requestPagePost(code);
            if (reply.responded) bridgeResponded = true;
            if (reply.post?.complete) return reply.post;
            post = reply.post || post;
            if (attempt < 2) await new Promise(resolve => setTimeout(resolve, 400));
        }
        if (post?.unresolvedVideos) throw new Error('未取得完整视频链接，已停止下载，未将封面保存为视频。');
        if (!bridgeResponded) throw new Error('页面媒体监听未响应，请刷新 Threads 页面后重试。');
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

    const LIKE_PATTERN = /赞|讚|喜欢|喜歡|喜爱|喜愛|心动|心動|いいね|좋아요|\blike\b/;
    const EXCLUDE_LIKE_PATTERN = /取消|收回|不再|移除|撤销|撤銷|unlike|已赞|已讚|已喜欢|已喜歡|已心动|已心動|取り消|취소|查看|显示|顯示|列表|明细|明細|\bview\b|\bshow\b|\blikes\b/;

    function isPostWrapper(element) {
        return Boolean(element && (element.querySelector('time') || element.querySelector('a[href*="/post/"]')));
    }

    function extractLabel(element) {
        if (!element) return '';
        const parts = [];
        const add = value => {
            const text = typeof value === 'string' ? value.trim() : '';
            if (text) parts.push(text);
        };
        const collectFrom = node => {
            add(node.getAttribute?.('aria-label'));
            add(node.getAttribute?.('title'));
            const labelledBy = node.getAttribute?.('aria-labelledby');
            if (labelledBy) {
                for (const id of labelledBy.split(/\s+/)) {
                    const ref = id && document.getElementById(id);
                    if (ref) add(ref.textContent);
                }
            }
            if (node.tagName?.toLowerCase() === 'svg') {
                for (const titleEl of node.querySelectorAll('title')) add(titleEl.textContent);
            }
        };
        collectFrom(element);
        for (const child of element.querySelectorAll('svg, [aria-label], [title], [aria-labelledby]')) {
            collectFrom(child);
        }
        return parts.join(' ').toLowerCase();
    }

    function findLikeButton(event) {
        const rawTarget = event.target;
        const target = rawTarget instanceof Element ? rawTarget : rawTarget?.parentElement;
        if (!target) return null;
        const candidates = [
            target.closest('svg'),
            target.closest('button, [role="button"]'),
            target.closest('[aria-label], [title]')
        ].filter((el, index, list) => el && list.indexOf(el) === index && !isPostWrapper(el));

        for (const candidate of candidates) {
            const label = extractLabel(candidate);
            if (!label) continue;
            if (EXCLUDE_LIKE_PATTERN.test(label) || candidate.getAttribute('aria-pressed') === 'true') return null;
            if (LIKE_PATTERN.test(label)) {
                const wrapper = candidate.closest('button, [role="button"]');
                if (wrapper && !isPostWrapper(wrapper)) {
                    if (wrapper.getAttribute('aria-pressed') === 'true') return null;
                    if (EXCLUDE_LIKE_PATTERN.test(extractLabel(wrapper))) return null;
                    return wrapper;
                }
                return candidate;
            }
        }
        return null;
    }

    function resolvePostTarget(button) {
        let container = button;
        while (container && container !== document.body) {
            if (container.querySelector('time') && container.querySelector('a[href*="/post/"]')) break;
            container = container.parentElement;
        }
        const hasContainer = Boolean(container && container !== document.body);
        const time = hasContainer ? container.querySelector('time') : document.querySelector('time');
        const timeLink = time?.closest('a[href*="/post/"]');
        const pathMatch = location.pathname.match(/\/@([^/]+)\/post\/([\w-]+)/);
        const match = timeLink?.getAttribute('href')?.match(/\/@([^/]+)\/post\/([\w-]+)/)
            || pathMatch
            || (hasContainer ? container.querySelector('a[href*="/post/"]')?.getAttribute('href')?.match(/\/@([^/]+)\/post\/([\w-]+)/) : null);
        if (!match) return { hasContainer, target: null };
        return {
            hasContainer,
            target: { author: match[1], code: match[2], postTime: time?.getAttribute('datetime') || '' }
        };
    }

    window.addEventListener('click', event => {
        const button = findLikeButton(event);
        if (!button) return;

        const { hasContainer, target } = resolvePostTarget(button);
        if (!target) {
            reportError(hasContainer ? '无法确定当前帖子的链接。' : '未找到当前帖子的容器。');
            return;
        }
        console.log('[Threads Downloader] 识别到点赞，准备提取帖子:', target.code);
        void downloadPost(target.code, target.author, target.postTime, new Date());
    }, true);
})();
