/**
 * X (Twitter) 媒体一键下载器 & 浮动媒体卡片预览
 */

(function () {
    // ==========================================================
    // 0. 独立预览小窗口 (Popup Window) 模式检测与处理
    // ==========================================================
    if (window.location.hash.includes('xmd_preview')) {
        document.documentElement.classList.add('xmd-is-preview-popup');
        document.addEventListener('DOMContentLoaded', () => {
            if (document.documentElement) document.documentElement.classList.add('xmd-is-preview-popup');
            if (document.body) document.body.classList.add('xmd-is-preview-popup');
        });
        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                window.close();
            }
        });
        // 预览窗口原生运行 X 前端，无需挂载点赞或悬浮监听，直接返回
        return;
    }

    console.log('[X Media Downloader] 主页面助手已启用 (点赞下载 & 浮动卡片媒体预览)');

    // ==========================================================
    // 1. 点赞下载推文媒体核心逻辑 (保留原功能)
    // ==========================================================
    document.addEventListener('click', async function (event) {
        const likeBtn = event.target.closest('[data-testid="like"]');
        if (!likeBtn) return;

        const article = likeBtn.closest('article');
        if (!article) return;

        // 提取发推人用户名
        let username = "unknown";
        const userLinks = article.querySelectorAll('a[role="link"]');
        for (let link of userLinks) {
            if (link.textContent && link.textContent.includes('@')) {
                username = link.textContent.replace('@', '').trim();
                break;
            }
        }

        // 提取推文时间与推文ID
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
        const metadata = { username, tweetId, tweetTime, likeTime };

        try {
            const { tasks, missingVideos } = await XDownloaderClient.prepareDownload(article, tweetId);
            if (missingVideos) {
                showDownloadNotice(`已获取 ${tasks.length} 张原图，${missingVideos} 个视频缺少 MP4 直链。`,
                    () => queueDownloads(metadata, tasks));
            } else if (tasks.length) {
                await queueDownloads(metadata, tasks);
            }
        } catch (error) {
            reportDownloadError(error);
        }
    }, true);

    async function queueDownloads(metadata, tasks) {
        const result = await chrome.runtime.sendMessage({ action: 'downloadMedia', ...metadata, tasks });
        if (!result?.ok) throw new Error(result?.error || '无法启动下载，请重新加载扩展和页面后重试。');
        console.log(`[XMD] ${result.queued} 个媒体已加入直连下载队列`);
    }

    function reportDownloadError(error) {
        console.error('[XMD] 媒体下载失败:', error);
        showDownloadNotice(`媒体下载失败：${error.message}`);
    }

    let downloadNoticeTimer;
    function showDownloadNotice(message, savePhotos) {
        let toast = document.getElementById('xmd-download-notice');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'xmd-download-notice';
            document.body.appendChild(toast);
        }
        const text = document.createElement('div');
        text.setAttribute('role', 'alert');
        text.textContent = message;
        toast.replaceChildren(text);
        toast.classList.toggle('xmd-download-choice', Boolean(savePhotos));
        clearTimeout(downloadNoticeTimer);
        if (!savePhotos) {
            downloadNoticeTimer = setTimeout(() => toast.remove(), 8000);
            return;
        }

        const saveButton = document.createElement('button');
        saveButton.type = 'button';
        saveButton.textContent = '仅保存图片';
        saveButton.addEventListener('click', async event => {
            if (!event.isTrusted) return;
            toast.remove();
            try {
                await savePhotos();
            } catch (error) {
                reportDownloadError(error);
            }
        });
        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.textContent = '关闭';
        closeButton.addEventListener('click', () => toast.remove());
        toast.append(saveButton, closeButton);
    }

    // ==========================================================
    // 2. 鼠标停留区域浮动媒体卡片预览核心逻辑
    // ==========================================================
    let hoverConfig = {
        enabled: true,
        delay: 250,
        hideNativeHoverCard: true
    };

    chrome.storage.local.get(["hoverPreviewEnabled", "hoverPreviewDelay", "hideNativeHoverCard"], (res) => {
        if (res.hoverPreviewEnabled !== undefined) hoverConfig.enabled = res.hoverPreviewEnabled;
        if (res.hoverPreviewDelay !== undefined) hoverConfig.delay = Number(res.hoverPreviewDelay);
        if (res.hideNativeHoverCard !== undefined) hoverConfig.hideNativeHoverCard = res.hideNativeHoverCard;
        applyHoverCardPolicy();
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local') {
            if (changes.hoverPreviewEnabled) hoverConfig.enabled = changes.hoverPreviewEnabled.newValue;
            if (changes.hoverPreviewDelay) hoverConfig.delay = Number(changes.hoverPreviewDelay.newValue);
            if (changes.hideNativeHoverCard) {
                hoverConfig.hideNativeHoverCard = changes.hideNativeHoverCard.newValue;
                applyHoverCardPolicy();
            }
        }
    });

    function applyHoverCardPolicy() {
        if (hoverConfig.enabled && hoverConfig.hideNativeHoverCard) {
            document.documentElement.classList.add('xmd-suppress-hovercard');
        } else {
            document.documentElement.classList.remove('xmd-suppress-hovercard');
        }
    }

    let hoverTimer = null;
    let leaveTimer = null;
    let currentPreviewUser = null;
    let activeTriggerElement = null;
    let hoverCardEl = null;

    const SYSTEM_ROUTES = new Set([
        'home', 'explore', 'notifications', 'messages', 'i', 'search',
        'settings', 'bookmarks', 'lists', 'communities', 'compose', 'logout',
        'login', 'tos', 'privacy', 'rules'
    ]);

    // 严格限制：仅在推文发推人头像区域悬停时触发
    function extractUsernameAndTarget(target) {
        if (!target) return null;

        // 仅匹配用户头像容器：[data-testid="Tweet-User-Avatar"] 或包含用户头像 profile_images 的链接
        const avatarContainer = target.closest('[data-testid="Tweet-User-Avatar"]');
        let container = avatarContainer;

        if (!container) {
            // 兼容性判断：必须是头像元素（图片含 profile_images，或含有头像标识）
            const link = target.closest('a[role="link"]');
            if (link && link.closest('article')) {
                const img = link.querySelector('img');
                if (img && (img.src.includes('profile_images') || (img.alt && img.alt.includes('头像')))) {
                    container = link;
                }
            }
        }

        if (!container) return null;

        // 优先从头像本身的链接提取
        const link = container.matches('a[role="link"]') ? container : container.querySelector('a[role="link"]');
        if (link) {
            const href = link.getAttribute('href') || '';
            const clean = href.replace(/^\//, '').split('/')[0].split('?')[0];
            if (clean && !SYSTEM_ROUTES.has(clean.toLowerCase())) {
                return { username: clean, element: container };
            }
        }

        // 降级：从同推文的 User-Name 中提取对应用户名
        const article = container.closest('article');
        if (article) {
            const userLinks = article.querySelectorAll('[data-testid="User-Name"] a[role="link"]');
            for (let l of userLinks) {
                const href = l.getAttribute('href') || '';
                const clean = href.replace(/^\//, '').split('/')[0].split('?')[0];
                if (clean && !SYSTEM_ROUTES.has(clean.toLowerCase())) {
                    return { username: clean, element: container };
                }
            }
        }

        return null;
    }

    // ==========================================================
    // 独立子窗口 (Popup) 触发与生命周期交互
    // ==========================================================
    function showPreviewPopup(triggerEl, username) {
        currentPreviewUser = username;
        activeTriggerElement = triggerEl;

        const screenLeft = window.screenLeft ?? window.screenX ?? 0;
        const screenTop = window.screenTop ?? window.screenY ?? 0;
        const rect = triggerEl.getBoundingClientRect();
        const width = 680;
        const height = 750;
        const margin = 12;

        let left = Math.round(screenLeft + rect.right + 12);
        if (left + width > (screen.availWidth || 1920) - margin) {
            left = Math.max(margin, Math.round(screenLeft + rect.left - width - 12));
        }
        let top = Math.round(screenTop + rect.top - 20);
        if (top + height > (screen.availHeight || 1080) - margin) {
            top = Math.max(margin, (screen.availHeight || 1080) - height - margin);
        }
        if (top < margin) top = margin;

        const targetUrl = `https://${window.location.host}/${username}/media?filter=photo#xmd_preview`;

        chrome.runtime.sendMessage({
            action: 'open_preview_popup',
            url: targetUrl,
            username: username,
            bounds: { left, top, width, height }
        });
    }

    function scheduleHidePopup() {
        cancelHideTimer();
        leaveTimer = setTimeout(() => {
            chrome.runtime.sendMessage({ action: 'close_preview_popup' });
            currentPreviewUser = null;
            activeTriggerElement = null;
        }, 1500); // 1.5 秒移出缓冲：若用户进入子窗口浏览，子窗口保留；若离开头像并未操作子窗口，则自动关闭
    }

    function cancelHideTimer() {
        if (leaveTimer) {
            clearTimeout(leaveTimer);
            leaveTimer = null;
        }
    }

    // 鼠标悬停进入发推人头像监听
    document.addEventListener('mouseover', function (event) {
        if (!hoverConfig.enabled) return;

        const info = extractUsernameAndTarget(event.target);
        if (!info) return;

        cancelHideTimer();

        if (currentPreviewUser === info.username) {
            return;
        }

        if (hoverTimer) {
            clearTimeout(hoverTimer);
        }

        hoverTimer = setTimeout(() => {
            showPreviewPopup(info.element, info.username);
        }, hoverConfig.delay);
    }, true);

    // 鼠标移开发推人头像监听
    document.addEventListener('mouseout', function (event) {
        const info = extractUsernameAndTarget(event.target);
        if (!info) return;

        const related = event.relatedTarget;
        if (related && info.element.contains(related)) {
            return;
        }

        if (hoverTimer) {
            clearTimeout(hoverTimer);
            hoverTimer = null;
        }

        scheduleHidePopup();
    }, true);

    // ==========================================================
    // 3. 推文图片鼠标悬停放大 & 原图预览 (Hover Zoom) 核心逻辑
    // ==========================================================
    let imageZoomConfig = {
        enabled: true,
        delay: 150,
        areaRatio: 50
    };

    chrome.storage.local.get(["imageHoverZoomEnabled", "imageHoverZoomDelay", "imageHoverZoomAreaRatio"], (res) => {
        if (res.imageHoverZoomEnabled !== undefined) imageZoomConfig.enabled = res.imageHoverZoomEnabled;
        if (res.imageHoverZoomDelay !== undefined) imageZoomConfig.delay = Number(res.imageHoverZoomDelay);
        if (res.imageHoverZoomAreaRatio !== undefined) imageZoomConfig.areaRatio = Number(res.imageHoverZoomAreaRatio);
    });

    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'local') {
            if (changes.imageHoverZoomEnabled !== undefined) {
                imageZoomConfig.enabled = changes.imageHoverZoomEnabled.newValue;
                if (!imageZoomConfig.enabled) {
                    hideImageZoom();
                }
            }
            if (changes.imageHoverZoomDelay !== undefined) {
                imageZoomConfig.delay = Number(changes.imageHoverZoomDelay.newValue);
            }
            if (changes.imageHoverZoomAreaRatio !== undefined) {
                imageZoomConfig.areaRatio = Number(changes.imageHoverZoomAreaRatio.newValue);
            }
        }
    });

    let zoomOverlayEl = null;
    let zoomImgEl = null;
    let zoomBadgeEl = null;
    let zoomHoverTimer = null;
    let activeZoomTarget = null;
    let activeZoomImg = null;
    let pendingZoomTarget = null;
    let zoomLoadToken = 0;
    let currentZoomNaturalW = 600;
    let currentZoomNaturalH = 600;

    function ensureZoomOverlay() {
        if (zoomOverlayEl && document.body.contains(zoomOverlayEl)) return;
        zoomOverlayEl = document.createElement('div');
        zoomOverlayEl.className = 'xmd-zoom-overlay';

        const wrapper = document.createElement('div');
        wrapper.className = 'xmd-zoom-img-wrapper';

        zoomImgEl = document.createElement('img');
        zoomImgEl.className = 'xmd-zoom-img';

        zoomBadgeEl = document.createElement('div');
        zoomBadgeEl.className = 'xmd-zoom-badge';

        wrapper.appendChild(zoomImgEl);
        wrapper.appendChild(zoomBadgeEl);
        zoomOverlayEl.appendChild(wrapper);

        document.body.appendChild(zoomOverlayEl);
    }

    // 智能提取推文图片元素 (排除头像、表情包、图标、视频控制组件等)
    function extractTweetImageTarget(target) {
        if (!target) return null;

        // 避免在浮层自身上或发推人头像上误触发
        if (target.closest && (target.closest('.xmd-zoom-overlay') || target.closest('[data-testid="Tweet-User-Avatar"]'))) {
            return null;
        }

        // 优先检查推特专用的推文照片容器
        const photoContainer = target.closest('[data-testid="tweetPhoto"]');
        if (photoContainer) {
            const img = photoContainer.querySelector('img[src*="twimg.com/media"]');
            if (img && !img.src.includes('profile_images')) {
                return { img, container: photoContainer };
            }
        }

        // 检查推特照片详情链接 a[href*="/photo/"]
        const photoLink = target.closest('a[href*="/photo/"]');
        if (photoLink) {
            const img = photoLink.querySelector('img[src*="twimg.com/media"]');
            if (img && !img.src.includes('profile_images')) {
                return { img, container: photoLink };
            }
        }

        // 备用匹配：如果鼠标直接落在推文媒体图片本身上
        if (target.matches && target.matches('img[src*="twimg.com/media"]')) {
            if (!target.src.includes('profile_images') && !target.src.includes('twemoji')) {
                return { img: target, container: target };
            }
        }

        return null;
    }

    // 核心算法：以图片中心为点，检测鼠标坐标是否落在向外扩散指定比例的有效区域内
    function isInsideZoomTriggerArea(clientX, clientY, targetImg, container) {
        if (!targetImg && !container) return false;

        const el = (targetImg && targetImg.getBoundingClientRect().width > 0) ? targetImg : container;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;

        // 获取用户配置的中心向外扩散比例 (10% ~ 100%，默认 50%)
        const ratio = Math.max(10, Math.min(100, Number(imageZoomConfig.areaRatio) || 50)) / 100;

        // 若设置为 100%，整张图片每一个像素点（包括边缘）均可触发
        if (ratio >= 0.999) {
            return clientX >= rect.left && clientX <= rect.right &&
                   clientY >= rect.top && clientY <= rect.bottom;
        }

        // 以图片中心为基准，向四周扩散相应比例
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const maxDx = (rect.width / 2) * ratio;
        const maxDy = (rect.height / 2) * ratio;

        const dx = Math.abs(clientX - cx);
        const dy = Math.abs(clientY - cy);

        return dx <= maxDx && dy <= maxDy;
    }

    // 将推文缩略图 URL 转换为最高清原图 (name=orig)
    function getOriginalMediaUrl(url) {
        if (!url) return '';
        try {
            if (url.includes('twimg.com/media')) {
                if (url.includes('name=')) {
                    return url.replace(/name=[^&]+/, 'name=orig');
                }
                if (url.includes('?')) {
                    return url + '&name=orig';
                }
                if (/:(thumb|small|medium|large|orig)$/.test(url)) {
                    return url.replace(/:(thumb|small|medium|large|orig)$/, ':orig');
                }
                return url + '?name=orig';
            }
        } catch (e) {
            console.error('[XMD Zoom] URL解析异常:', e);
        }
        return url;
    }

    // 核心算法：根据原图真实分辨率与长宽比，精确计算尺寸与位置，确保尺寸与原图一致且绝对不越界
    function applyZoomLayout(rawWidth, rawHeight, sourceElement) {
        if (!zoomOverlayEl || !sourceElement) return;

        const rect = sourceElement.getBoundingClientRect();
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        // 四周安全边距，确保无论如何都保留 12px 留白，绝不越出屏幕边缘
        const safeMargin = 12;

        const naturalW = rawWidth || 600;
        const naturalH = rawHeight || 600;

        // 分析视口左右可用空间
        const spaceRight = vw - rect.right - safeMargin * 2;
        const spaceLeft = rect.left - safeMargin * 2;
        const maxAvailH = vh - safeMargin * 2;

        let targetSide = 'right';
        let maxAvailW = spaceRight;

        // 智能决策展示侧（优先在空间充裕的一侧）
        if (spaceRight >= 350 || spaceRight >= spaceLeft) {
            targetSide = 'right';
            maxAvailW = Math.max(260, spaceRight);
        } else if (spaceLeft >= 350) {
            targetSide = 'left';
            maxAvailW = Math.max(260, spaceLeft);
        } else {
            targetSide = 'center';
            maxAvailW = vw - safeMargin * 2;
        }

        // 计算显示尺寸：
        // 若原图小于可用空间，则按原图尺寸 1:1 真实展示；
        // 若原图超大，则按原图真实纵横比等比例缩小容纳，确保 100% 完整展现整张原图，绝不裁剪！
        let displayW = naturalW;
        let displayH = naturalH;

        if (displayW > maxAvailW || displayH > maxAvailH) {
            const scaleW = maxAvailW / naturalW;
            const scaleH = maxAvailH / naturalH;
            const scale = Math.min(scaleW, scaleH);
            displayW = Math.round(naturalW * scale);
            displayH = Math.round(naturalH * scale);
        }

        displayW = Math.max(80, displayW);
        displayH = Math.max(80, displayH);

        // 精确计算坐标，数学级严格防越界
        let finalLeft = safeMargin;
        let finalTop = safeMargin;

        if (targetSide === 'right') {
            let idealLeft = rect.right + 12;
            if (idealLeft + displayW > vw - safeMargin) {
                idealLeft = vw - safeMargin - displayW;
            }
            finalLeft = Math.max(safeMargin, idealLeft);
        } else if (targetSide === 'left') {
            let idealLeft = rect.left - 12 - displayW;
            if (idealLeft < safeMargin) {
                idealLeft = safeMargin;
            }
            finalLeft = Math.min(vw - safeMargin - displayW, Math.max(safeMargin, idealLeft));
        } else {
            finalLeft = Math.max(safeMargin, Math.round((vw - displayW) / 2));
        }

        // 垂直对齐：与原图垂直居中对齐，并限制在安全视口内
        const targetCenterY = rect.top + rect.height / 2;
        const idealTop = targetCenterY - displayH / 2;
        const minTop = safeMargin;
        const maxTop = vh - safeMargin - displayH;

        if (maxTop >= minTop) {
            finalTop = Math.max(minTop, Math.min(maxTop, idealTop));
        } else {
            finalTop = minTop;
        }

        // 直接设置精确宽高和位置
        zoomOverlayEl.style.width = `${Math.round(displayW)}px`;
        zoomOverlayEl.style.height = `${Math.round(displayH)}px`;
        zoomOverlayEl.style.left = `${Math.round(finalLeft)}px`;
        zoomOverlayEl.style.top = `${Math.round(finalTop)}px`;
        zoomOverlayEl.style.right = 'auto';
        zoomOverlayEl.style.bottom = 'auto';
        zoomOverlayEl.style.transform = 'none';
    }

    function showImageZoom(targetImg, container) {
        if (!imageZoomConfig.enabled) return;

        ensureZoomOverlay();
        activeZoomTarget = container;
        activeZoomImg = targetImg;
        pendingZoomTarget = null;

        const thumbSrc = targetImg.currentSrc || targetImg.src;
        const origSrc = getOriginalMediaUrl(thumbSrc);
        const currentToken = ++zoomLoadToken;

        // 阶段 1：先获取已加载的当前缩略图尺寸占位
        const initW = targetImg.naturalWidth || targetImg.width || 400;
        const initH = targetImg.naturalHeight || targetImg.height || 400;
        currentZoomNaturalW = initW;
        currentZoomNaturalH = initH;

        applyZoomLayout(initW, initH, targetImg);

        zoomImgEl.src = thumbSrc;
        zoomImgEl.classList.add('xmd-loading-thumb');
        zoomBadgeEl.className = 'xmd-zoom-badge';
        zoomBadgeEl.innerHTML = '<span class="xmd-zoom-spinner"></span> 渲染原图中...';
        zoomOverlayEl.classList.add('xmd-visible');

        // 阶段 2：后台预载最高清原图 (orig)，下载完毕后按真实原图尺寸重塑布局
        if (origSrc && origSrc !== thumbSrc) {
            const preloader = new Image();
            preloader.src = origSrc;
            preloader.onload = () => {
                if (currentToken !== zoomLoadToken) return;
                const realW = preloader.naturalWidth;
                const realH = preloader.naturalHeight;
                currentZoomNaturalW = realW;
                currentZoomNaturalH = realH;

                // 核心：依照真实原图尺寸重新计算布局，彻底消除裁剪与越界！
                applyZoomLayout(realW, realH, targetImg);

                zoomImgEl.src = origSrc;
                zoomImgEl.classList.remove('xmd-loading-thumb');
                zoomBadgeEl.className = 'xmd-zoom-badge xmd-orig-loaded';
                zoomBadgeEl.textContent = `原图 ${realW}×${realH}`;
            };
            preloader.onerror = () => {
                if (currentToken !== zoomLoadToken) return;
                zoomImgEl.classList.remove('xmd-loading-thumb');
                zoomBadgeEl.className = 'xmd-zoom-badge';
                zoomBadgeEl.textContent = `展示图 (${initW}×${initH})`;
            };
        } else {
            zoomImgEl.classList.remove('xmd-loading-thumb');
            zoomBadgeEl.className = 'xmd-zoom-badge xmd-orig-loaded';
            zoomBadgeEl.textContent = `原图 ${initW}×${initH}`;
        }
    }

    function hideImageZoom() {
        if (zoomHoverTimer) {
            clearTimeout(zoomHoverTimer);
            zoomHoverTimer = null;
        }
        pendingZoomTarget = null;
        zoomLoadToken++;
        activeZoomTarget = null;
        activeZoomImg = null;
        if (zoomOverlayEl) {
            zoomOverlayEl.classList.remove('xmd-visible');
        }
    }

    // 鼠标悬停进入推文图片监听
    document.addEventListener('mouseover', function (event) {
        if (!imageZoomConfig.enabled) return;

        const info = extractTweetImageTarget(event.target);
        if (!info) return;

        // 如果已经在展示该图片，保持现状
        if (activeZoomTarget === info.container) {
            return;
        }

        // 如果切换到了其他图片，清理先前的等待
        if (pendingZoomTarget && pendingZoomTarget !== info.container) {
            if (zoomHoverTimer) clearTimeout(zoomHoverTimer);
            zoomHoverTimer = null;
            pendingZoomTarget = null;
        }

        // 检测当前鼠标进入点是否在以图片中心向外扩散的有效触发区域内
        const inArea = isInsideZoomTriggerArea(event.clientX, event.clientY, info.img, info.container);
        if (!inArea) {
            return;
        }

        if (pendingZoomTarget === info.container && zoomHoverTimer) {
            return;
        }

        if (zoomHoverTimer) {
            clearTimeout(zoomHoverTimer);
        }

        pendingZoomTarget = info.container;
        zoomHoverTimer = setTimeout(() => {
            zoomHoverTimer = null;
            pendingZoomTarget = null;
            showImageZoom(info.img, info.container);
        }, imageZoomConfig.delay);
    }, true);

    // 鼠标在推文图片移动监听（检测从边缘滑动到中心扩散区，或滑出中心扩散区）
    document.addEventListener('mousemove', function (event) {
        if (!imageZoomConfig.enabled) return;

        const info = extractTweetImageTarget(event.target);

        // 如果鼠标当前不在推文图片内
        if (!info) {
            if (pendingZoomTarget) {
                if (zoomHoverTimer) clearTimeout(zoomHoverTimer);
                zoomHoverTimer = null;
                pendingZoomTarget = null;
            }
            if (activeZoomTarget) {
                hideImageZoom();
            }
            return;
        }

        // 如果切换到了另一张图片，先清理上一张图的激活/等待状态
        if (activeZoomTarget && activeZoomTarget !== info.container) {
            hideImageZoom();
        }
        if (pendingZoomTarget && pendingZoomTarget !== info.container) {
            if (zoomHoverTimer) clearTimeout(zoomHoverTimer);
            zoomHoverTimer = null;
            pendingZoomTarget = null;
        }

        // 检测鼠标坐标是否在当前图片中心向外扩散的有效触发区域内
        const inArea = isInsideZoomTriggerArea(event.clientX, event.clientY, info.img, info.container);

        if (inArea) {
            // 当前图片已在放大展示中，无需重新触发
            if (activeZoomTarget === info.container) {
                return;
            }
            // 正在等待延时触发中，保持计时
            if (pendingZoomTarget === info.container && zoomHoverTimer) {
                return;
            }
            // 刚滑入中心有效区域，开启延时触发
            if (zoomHoverTimer) clearTimeout(zoomHoverTimer);
            pendingZoomTarget = info.container;
            zoomHoverTimer = setTimeout(() => {
                zoomHoverTimer = null;
                pendingZoomTarget = null;
                showImageZoom(info.img, info.container);
            }, imageZoomConfig.delay);
        } else {
            // 鼠标滑到了中心有效触发区域之外（如边缘区域）
            if (pendingZoomTarget === info.container) {
                if (zoomHoverTimer) clearTimeout(zoomHoverTimer);
                zoomHoverTimer = null;
                pendingZoomTarget = null;
            }
            if (activeZoomTarget === info.container) {
                hideImageZoom();
            }
        }
    }, { capture: true, passive: true });

    // 鼠标移出推文图片监听
    document.addEventListener('mouseout', function (event) {
        if (!activeZoomTarget && !pendingZoomTarget) return;

        const info = extractTweetImageTarget(event.target);
        if (!info) return;

        const related = event.relatedTarget;
        if (related && info.container.contains(related)) {
            return;
        }

        hideImageZoom();
    }, true);

    // 页面滚动监听：动态跟随或超出可视区域时隐藏
    window.addEventListener('scroll', function () {
        if (zoomHoverTimer) {
            clearTimeout(zoomHoverTimer);
            zoomHoverTimer = null;
            pendingZoomTarget = null;
        }
        if (activeZoomTarget && activeZoomImg && zoomOverlayEl && zoomOverlayEl.classList.contains('xmd-visible')) {
            const rect = activeZoomTarget.getBoundingClientRect();
            if (rect.bottom < 0 || rect.top > window.innerHeight) {
                hideImageZoom();
            } else {
                applyZoomLayout(currentZoomNaturalW, currentZoomNaturalH, activeZoomImg);
            }
        }
    }, { passive: true });

    // 按 ESC 键快速关闭预览
    window.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
            hideImageZoom();
        }
    });

})();
