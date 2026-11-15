// ==UserScript==
// @name         HSex 视频收藏与存档管理器
// @namespace    https://github.com/mizorehe70dayo/Browser_extensions
// @version      1.0.5
// @description  为 hsex.tv 提供视频收藏、本地在线查看、收藏管理以及导入/导出存档功能
// @author       Antigravity
// @match        *://hsex.tv/*
// @match        *://*.hsex.tv/*
// @match        *://*hsex*/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// @run-at       document-end
// ==/UserScript==

(function () {
    'use strict';

    const STORAGE_KEY = 'hsex_favorite_videos';
    let isCurrentlyOnFavPage = false;
    let isRendering = false;

    // 注入页面级全局样式（悬浮播放按钮 & 播放模态框）
    function injectCustomStyles() {
        if (document.getElementById('hsex-fav-custom-styles')) return;
        const style = document.createElement('style');
        style.id = 'hsex-fav-custom-styles';
        style.textContent = `
            .fav-card-item .thumbnail {
                position: relative;
                transition: transform 0.2s ease, box-shadow 0.2s ease;
            }
            .fav-card-item .thumbnail:hover {
                box-shadow: 0 4px 12px rgba(0,0,0,0.15);
            }
            .fav-image-wrapper {
                position: relative;
                display: block;
                overflow: hidden;
            }
            .fav-play-btn-overlay {
                position: absolute;
                top: 50%;
                left: 50%;
                transform: translate(-50%, -50%) scale(0.85);
                width: 48px;
                height: 48px;
                background: rgba(0, 0, 0, 0.7);
                border: 2px solid #fff;
                border-radius: 50%;
                display: flex;
                align-items: center;
                justify-content: center;
                opacity: 0;
                transition: all 0.25s ease;
                z-index: 10;
                cursor: pointer;
            }
            .fav-play-btn-overlay svg {
                width: 22px;
                height: 22px;
                fill: #fff;
                margin-left: 3px;
            }
            .fav-image-wrapper:hover .fav-play-btn-overlay {
                opacity: 1;
                transform: translate(-50%, -50%) scale(1);
            }
            .fav-play-btn-overlay:hover {
                background: #f39c12;
                border-color: #f39c12;
                transform: translate(-50%, -50%) scale(1.1) !important;
            }
            /* 播放模态框样式 */
            #hsex-player-modal {
                position: fixed;
                top: 0;
                left: 0;
                width: 100vw;
                height: 100vh;
                background: rgba(0, 0, 0, 0.85);
                z-index: 1000000;
                display: flex;
                flex-direction: column;
                align-items: center;
                justify-content: center;
                opacity: 0;
                pointer-events: none;
                transition: opacity 0.3s ease;
            }
            #hsex-player-modal.active {
                opacity: 1;
                pointer-events: auto;
            }
            #hsex-player-dialog {
                width: 90%;
                max-width: 960px;
                background: #111;
                border-radius: 8px;
                overflow: hidden;
                box-shadow: 0 10px 30px rgba(0,0,0,0.5);
                position: relative;
            }
            #hsex-player-header {
                display: flex;
                justify-content: space-between;
                align-items: center;
                padding: 12px 18px;
                background: #1e1e1e;
                color: #fff;
            }
            #hsex-player-title {
                font-size: 15px;
                font-weight: bold;
                white-space: nowrap;
                overflow: hidden;
                text-overflow: ellipsis;
                margin: 0;
                padding-right: 15px;
            }
            #hsex-player-close {
                font-size: 24px;
                line-height: 1;
                color: #aaa;
                cursor: pointer;
                border: none;
                background: none;
                padding: 0;
            }
            #hsex-player-close:hover {
                color: #fff;
            }
            #hsex-player-video {
                width: 100%;
                max-height: 75vh;
                display: block;
                background: #000;
            }
        `;
        document.head.appendChild(style);
    }

    // ==================== 数据存储相关 ====================
    function getFavorites() {
        let data = [];
        try {
            if (typeof GM_getValue === 'function') {
                data = GM_getValue(STORAGE_KEY, []);
            } else {
                data = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
            }
        } catch (e) {
            console.error('[HSex-Favorites] 读取收藏失败:', e);
            data = [];
        }
        if (!Array.isArray(data)) data = [];
        return data;
    }

    function saveFavorites(list) {
        try {
            if (typeof GM_setValue === 'function') {
                GM_setValue(STORAGE_KEY, list);
            }
            localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
        } catch (e) {
            console.error('[HSex-Favorites] 保存收藏失败:', e);
        }
    }

    function isFavorited(videoId) {
        if (!videoId) return false;
        const list = getFavorites();
        return list.some(item => String(item.id) === String(videoId));
    }

    function addFavorite(videoData) {
        const list = getFavorites();
        const existingIndex = list.findIndex(item => String(item.id) === String(videoData.id));
        if (existingIndex >= 0) {
            list[existingIndex] = { ...list[existingIndex], ...videoData };
        } else {
            list.unshift(videoData);
        }
        saveFavorites(list);
    }

    function removeFavorite(videoId) {
        let list = getFavorites();
        list = list.filter(item => String(item.id) !== String(videoId));
        saveFavorites(list);
    }

    // ==================== 寻找导航栏 UL 元素 ====================
    function findNavbarUl() {
        return document.querySelector("#bs-example-navbar-collapse-1 > ul")
            || document.querySelector("#bs-example-navbar-collapse-1 .navbar-nav")
            || document.querySelector(".navbar-collapse ul.navbar-nav")
            || document.querySelector("ul.nav.navbar-nav")
            || document.querySelector(".navbar-nav");
    }

    // ==================== 顶部导航栏注入 ====================
    function injectNavButton() {
        const navUl = findNavbarUl();
        if (!navUl) return false;

        const existingLi = document.querySelector('#hsex-fav-nav-item');
        if (existingLi && existingLi.querySelector('a')) {
            return true;
        }

        let li = existingLi;
        if (!li) {
            li = document.createElement('li');
            li.id = 'hsex-fav-nav-item';
            if (navUl.firstChild) {
                navUl.insertBefore(li, navUl.firstChild);
            } else {
                navUl.appendChild(li);
            }
        }

        const a = document.createElement('a');
        a.href = '#/favorites';
        a.innerHTML = '<span style="color:#f39c12; margin-right:4px;">★</span>我的收藏';
        a.style.cursor = 'pointer';
        a.style.fontWeight = 'bold';

        a.addEventListener('click', (e) => {
            e.preventDefault();
            if (window.location.hash !== '#/favorites') {
                window.location.hash = '#/favorites';
            } else {
                renderFavoritesPage();
            }
        });

        li.innerHTML = '';
        li.appendChild(a);

        if (window.location.hash === '#/favorites') {
            updateNavActiveState(true);
        }

        return true;
    }

    function updateNavActiveState(isFav) {
        const navUl = findNavbarUl();
        if (!navUl) return;

        const favLi = document.querySelector('#hsex-fav-nav-item');
        if (isFav) {
            navUl.querySelectorAll('li').forEach(el => {
                if (el !== favLi) el.classList.remove('active');
            });
            if (favLi) favLi.classList.add('active');
        } else {
            if (favLi) favLi.classList.remove('active');
        }
    }

    // ==================== 视频详情页逻辑 ====================
    function getVideoIdFromUrl(url = window.location.href) {
        const match = url.match(/video-(\d+)\.htm/i);
        return match ? match[1] : '';
    }

    function extractVideoInfo() {
        const id = getVideoIdFromUrl();
        
        // 标题
        const titleEl = document.querySelector("#container > div > div.col-md-8 > div.row > div > div.panel.panel-default > div.panel-heading > h3")
                     || document.querySelector(".panel-heading > h3")
                     || document.querySelector("h3.panel-title")
                     || document.querySelector("h1, h2, h3");
        const title = titleEl ? titleEl.textContent.trim() : (document.title || '未知视频');

        // 时长
        let duration = '';
        const bodyDivs = document.querySelectorAll("#container > div > div.col-md-8 > div.row > div > div.panel.panel-default > div.panel-body > div, .panel-body > div");
        for (const div of bodyDivs) {
            if (div.textContent.includes('时长')) {
                duration = div.textContent.replace(/时长[：:]/, "").trim();
                break;
            }
        }
        if (!duration) {
            const secondDiv = document.querySelector("#container > div > div.col-md-8 > div.row > div > div.panel.panel-default > div.panel-body > div:nth-child(2)");
            if (secondDiv) {
                duration = secondDiv.textContent.replace(/时长[：:]/, "").trim();
            }
        }

        // 视频源播放地址
        const videoSourceEl = document.querySelector("#video-source");
        const videoEl = document.querySelector("video");
        const sourceUrl = (videoSourceEl && videoSourceEl.src) || (videoEl && videoEl.src) || '';

        // 封面图
        const posterImgEl = document.querySelector("#video-play > div.vjs-poster > picture > img")
                         || document.querySelector(".vjs-poster img")
                         || document.querySelector("video");
        let posterUrl = '';
        if (posterImgEl) {
            posterUrl = posterImgEl.src || posterImgEl.getAttribute('poster') || '';
        }

        return {
            id: id || Date.now().toString(),
            title: title,
            duration: duration,
            sourceUrl: sourceUrl,
            posterUrl: posterUrl,
            pageUrl: window.location.href.split('#')[0],
            favTime: new Date().toLocaleString()
        };
    }

    function injectDetailCollectButton() {
        const videoId = getVideoIdFromUrl();
        if (!videoId) return;

        const panelBody = document.querySelector("#container > div > div.col-md-8 > div.row > div > div.panel.panel-default > div.panel-body")
                       || document.querySelector(".panel-body");
        if (!panelBody) return;

        if (document.querySelector('#hsex-fav-btn-container')) return;

        const btnContainer = document.createElement('div');
        btnContainer.id = 'hsex-fav-btn-container';
        btnContainer.className = 'col-md-3 col-xs-6';
        btnContainer.style.marginTop = '10px';

        const btn = document.createElement('button');
        btn.id = 'hsex-fav-btn';
        btn.type = 'button';
        btn.className = 'btn btn-sm';
        btn.style.width = '100%';
        btn.style.transition = 'all 0.3s ease';

        function updateButtonState() {
            const favorited = isFavorited(videoId);
            if (favorited) {
                btn.className = 'btn btn-warning btn-sm';
                btn.innerHTML = '<span class="glyphicon glyphicon-star"></span> 已收藏 (点击取消)';
            } else {
                btn.className = 'btn btn-default btn-sm';
                btn.innerHTML = '<span class="glyphicon glyphicon-star-empty"></span> 收藏视频';
            }
        }

        btn.addEventListener('click', () => {
            const favorited = isFavorited(videoId);
            if (favorited) {
                removeFavorite(videoId);
                showToast('已取消收藏', 'info');
            } else {
                const info = extractVideoInfo();
                addFavorite(info);
                showToast('收藏成功！', 'success');
            }
            updateButtonState();
        });

        btnContainer.appendChild(document.createElement('br'));
        btnContainer.appendChild(btn);
        panelBody.appendChild(btnContainer);

        updateButtonState();
    }

    // ==================== 简易提示组件 (Toast) ====================
    function showToast(message, type = 'success') {
        let toast = document.getElementById('hsex-toast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'hsex-toast';
            toast.style.position = 'fixed';
            toast.style.top = '70px';
            toast.style.right = '20px';
            toast.style.zIndex = '999999';
            toast.style.padding = '12px 24px';
            toast.style.borderRadius = '4px';
            toast.style.color = '#fff';
            toast.style.fontSize = '14px';
            toast.style.fontWeight = 'bold';
            toast.style.boxShadow = '0 4px 12px rgba(0,0,0,0.3)';
            toast.style.transition = 'all 0.3s ease';
            document.body.appendChild(toast);
        }

        if (type === 'success') {
            toast.style.backgroundColor = '#27ae60';
        } else if (type === 'error') {
            toast.style.backgroundColor = '#e74c3c';
        } else {
            toast.style.backgroundColor = '#2980b9';
        }

        toast.textContent = message;
        toast.style.opacity = '1';
        toast.style.display = 'block';

        if (toast.timer) clearTimeout(toast.timer);
        toast.timer = setTimeout(() => {
            toast.style.opacity = '0';
            setTimeout(() => { toast.style.display = 'none'; }, 300);
        }, 2200);
    }

    // ==================== 弹窗播放器组件 ====================
    function openPlayerModal(title, sourceUrl, pageUrl) {
        if (!sourceUrl) {
            showToast('未找到该视频的播放源直链，正在跳转至详情页...', 'info');
            setTimeout(() => {
                window.open(pageUrl, '_blank');
            }, 800);
            return;
        }

        let modal = document.getElementById('hsex-player-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'hsex-player-modal';
            modal.innerHTML = `
                <div id="hsex-player-dialog">
                    <div id="hsex-player-header">
                        <h4 id="hsex-player-title"></h4>
                        <button id="hsex-player-close" title="关闭播放">&times;</button>
                    </div>
                    <video id="hsex-player-video" controls autoplay playsinline></video>
                </div>
            `;
            document.body.appendChild(modal);

            const closeBtn = modal.querySelector('#hsex-player-close');
            closeBtn.addEventListener('click', closePlayerModal);

            // 点击背景遮罩关闭
            modal.addEventListener('click', (e) => {
                if (e.target === modal) {
                    closePlayerModal();
                }
            });

            // ESC 键关闭
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && modal.classList.contains('active')) {
                    closePlayerModal();
                }
            });
        }

        const titleEl = modal.querySelector('#hsex-player-title');
        const videoEl = modal.querySelector('#hsex-player-video');

        titleEl.textContent = title || '视频播放';
        videoEl.src = sourceUrl;
        videoEl.load();
        modal.classList.add('active');

        videoEl.play().catch(e => {
            console.log('自动播放被浏览器拦截，请手动点击播放:', e);
        });
    }

    function closePlayerModal() {
        const modal = document.getElementById('hsex-player-modal');
        if (modal) {
            modal.classList.remove('active');
            const videoEl = modal.querySelector('#hsex-player-video');
            if (videoEl) {
                videoEl.pause();
                videoEl.src = '';
            }
        }
    }

    // ==================== 收藏夹界面渲染 ====================
    function renderFavoritesPage() {
        if (isRendering) return;
        isRendering = true;
        isCurrentlyOnFavPage = true;

        try {
            injectCustomStyles();
            updateNavActiveState(true);
            document.title = '我的收藏 - HSex';

            let favContainer = document.getElementById('hsex-fav-main-view');
            if (!favContainer) {
                favContainer = document.createElement('div');
                favContainer.id = 'hsex-fav-main-view';
                favContainer.className = 'container';
                favContainer.style.minHeight = '600px';
                favContainer.style.marginTop = '20px';
                
                const navbar = document.querySelector('header') || document.querySelector('nav') || document.querySelector('.navbar');
                if (navbar && navbar.nextSibling) {
                    navbar.parentNode.insertBefore(favContainer, navbar.nextSibling);
                } else {
                    document.body.appendChild(favContainer);
                }
            }

            const siteContainers = document.querySelectorAll('#container, .container:not(#hsex-fav-main-view), footer');
            siteContainers.forEach(el => {
                if (el !== favContainer && !el.contains(findNavbarUl())) {
                    el.style.display = 'none';
                }
            });
            favContainer.style.display = 'block';

            const favorites = getFavorites();

            favContainer.innerHTML = `
            <div class="row">
                <div class="col-md-12">
                    <!-- 顶部操作栏 -->
                    <div class="panel panel-default" style="border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); margin-bottom: 20px;">
                        <div class="panel-heading" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding: 12px 15px;">
                            <h3 class="panel-title" style="font-size:18px; font-weight:bold; margin: 0;">
                                <span style="color:#f39c12; margin-right:6px;">★</span>我的收藏夹 
                                <span class="badge" style="background-color:#f39c12;" id="fav-count-badge">${favorites.length}</span>
                            </h3>
                            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
                                <input type="text" id="fav-search-input" class="form-control input-sm" placeholder="搜索已收藏视频..." style="width:180px; display:inline-block;">
                                <button id="fav-btn-export" class="btn btn-primary btn-sm"><span class="glyphicon glyphicon-download-alt"></span> 导出存档</button>
                                <label class="btn btn-success btn-sm" style="margin-bottom:0; cursor:pointer;">
                                    <span class="glyphicon glyphicon-upload"></span> 导入存档
                                    <input type="file" id="fav-file-import" accept=".json" style="display:none;">
                                </label>
                                <button id="fav-btn-clear" class="btn btn-danger btn-sm"><span class="glyphicon glyphicon-trash"></span> 清空收藏</button>
                            </div>
                        </div>
                    </div>

                    <!-- 视频列表区域 (原网站网格样式 + Hover播放) -->
                    <div id="fav-video-grid" class="row">
                        ${renderVideoCards(favorites)}
                    </div>
                </div>
            </div>
            `;

            bindFavoritePageEvents();
        } catch (e) {
            console.error('[HSex-Favorites] 渲染收藏夹失败:', e);
        } finally {
            isRendering = false;
        }
    }

    function restoreNormalPage() {
        isCurrentlyOnFavPage = false;
        updateNavActiveState(false);
        closePlayerModal();
        const favContainer = document.getElementById('hsex-fav-main-view');
        if (favContainer) {
            favContainer.style.display = 'none';
        }
        const siteContainers = document.querySelectorAll('#container, .container:not(#hsex-fav-main-view), footer');
        siteContainers.forEach(el => {
            el.style.display = '';
        });
    }

    function renderVideoCards(list) {
        if (!list || list.length === 0) {
            return `
            <div class="col-md-12 text-center" style="padding: 60px 0; color: #999;">
                <span class="glyphicon glyphicon-folder-open" style="font-size: 48px; margin-bottom: 15px; display: block;"></span>
                <h4>暂无收藏视频</h4>
                <p>在浏览视频详情页时，点击“收藏视频”按钮即可添加到此列表中。</p>
            </div>
            `;
        }

        return list.map(item => {
            const pageUrl = item.pageUrl || `video-${item.id}.htm`;
            const poster = item.posterUrl || 'https://hsex.tv/images/nopic.jpg';
            const durationText = item.duration || '';
            const favTimeText = item.favTime ? item.favTime.split(' ')[0] : '';
            const sourceUrl = item.sourceUrl || '';

            return `
            <div class="col-xs-6 col-md-3 fav-card-item" data-id="${item.id}" data-title="${escapeHtml(item.title)}" style="margin-bottom: 20px;">
                <div class="thumbnail">
                    <div class="fav-image-wrapper">
                        <a target="_blank" href="${pageUrl}">
                            <div class="image" style="background-image: url('${poster}');" title="${escapeHtml(item.title)}">
                                <div class="marker-overlays">
                                    ${durationText ? `<var class="duration">${durationText}</var>` : ''}
                                </div>
                            </div>
                        </a>
                        <!-- Hover 触发的播放按钮 -->
                        <div class="fav-play-btn-overlay" data-title="${escapeHtml(item.title)}" data-source="${sourceUrl}" data-page="${pageUrl}" title="直接在线播放">
                            <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
                        </div>
                    </div>
                    <div class="caption title">
                        <h5><a target="_blank" href="${pageUrl}" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</a></h5>
                    </div>
                    <div class="info" style="display: flex; justify-content: space-between; align-items: center; padding: 4px 10px 8px 10px;">
                        <span style="font-size: 11px; color: #888;">${favTimeText ? '收藏于 ' + favTimeText : ''}</span>
                        <button class="btn btn-danger btn-xs fav-btn-del" data-id="${item.id}" style="padding: 1px 6px; font-size: 11px;" title="取消收藏">删除</button>
                    </div>
                </div>
            </div>
            `;
        }).join('');
    }

    function escapeHtml(text) {
        if (!text) return '';
        return String(text)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    function bindFavoritePageEvents() {
        const searchInput = document.getElementById('fav-search-input');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                const keyword = e.target.value.trim().toLowerCase();
                const list = getFavorites();
                const filtered = list.filter(item => (item.title || '').toLowerCase().includes(keyword));
                const grid = document.getElementById('fav-video-grid');
                if (grid) {
                    grid.innerHTML = renderVideoCards(filtered);
                    bindCardEvents();
                }
            });
        }

        const exportBtn = document.getElementById('fav-btn-export');
        if (exportBtn) {
            exportBtn.addEventListener('click', () => {
                const list = getFavorites();
                if (list.length === 0) {
                    showToast('当前没有可导出的收藏数据', 'info');
                    return;
                }
                const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(list, null, 2));
                const downloadAnchor = document.createElement('a');
                const now = new Date();
                const dateStr = now.toISOString().slice(0, 10).replace(/-/g, '');
                downloadAnchor.setAttribute("href", dataStr);
                downloadAnchor.setAttribute("download", `hsex_favorites_${dateStr}.json`);
                document.body.appendChild(downloadAnchor);
                downloadAnchor.click();
                downloadAnchor.remove();
                showToast(`已成功导出 ${list.length} 条收藏存档！`, 'success');
            });
        }

        const importInput = document.getElementById('fav-file-import');
        if (importInput) {
            importInput.addEventListener('change', (e) => {
                const file = e.target.files[0];
                if (!file) return;

                const reader = new FileReader();
                reader.onload = (event) => {
                    try {
                        const importedData = JSON.parse(event.target.result);
                        if (!Array.isArray(importedData)) {
                            throw new Error('导入文件格式不正确，需为 JSON 数组');
                        }

                        const currentList = getFavorites();
                        let addedCount = 0;
                        let updatedCount = 0;

                        importedData.forEach(importedItem => {
                            if (!importedItem) return;
                            const key = importedItem.id || importedItem.sourceUrl || importedItem.pageUrl;
                            if (!key) return;

                            const index = currentList.findIndex(item => 
                                (item.id && String(item.id) === String(importedItem.id)) ||
                                (item.sourceUrl && importedItem.sourceUrl && item.sourceUrl === importedItem.sourceUrl) ||
                                (item.pageUrl && importedItem.pageUrl && item.pageUrl === importedItem.pageUrl)
                            );

                            if (index >= 0) {
                                currentList[index] = { ...currentList[index], ...importedItem };
                                updatedCount++;
                            } else {
                                currentList.push(importedItem);
                                addedCount++;
                            }
                        });

                        saveFavorites(currentList);
                        showToast(`导入完成：新增 ${addedCount} 条，更新 ${updatedCount} 条`, 'success');
                        renderFavoritesPage();
                    } catch (err) {
                        console.error(err);
                        showToast('导入失败，请检查文件是否为有效的 JSON 存档！', 'error');
                    }
                };
                reader.readAsText(file);
                importInput.value = '';
            });
        }

        const clearBtn = document.getElementById('fav-btn-clear');
        if (clearBtn) {
            clearBtn.addEventListener('click', () => {
                const list = getFavorites();
                if (list.length === 0) return;
                if (confirm(`确定要清空全部 ${list.length} 个收藏视频吗？此操作无法撤销！`)) {
                    saveFavorites([]);
                    showToast('已清空收藏夹', 'info');
                    renderFavoritesPage();
                }
            });
        }

        bindCardEvents();
    }

    function bindCardEvents() {
        // 绑定删除按钮
        document.querySelectorAll('.fav-btn-del').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const id = e.currentTarget.getAttribute('data-id');
                if (id) {
                    removeFavorite(id);
                    showToast('已从收藏夹移除', 'info');
                    renderFavoritesPage();
                }
            });
        });

        // 绑定封面播放按钮
        document.querySelectorAll('.fav-play-btn-overlay').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                const title = btn.getAttribute('data-title');
                const source = btn.getAttribute('data-source');
                const page = btn.getAttribute('data-page');
                openPlayerModal(title, source, page);
            });
        });
    }

    // ==================== 页面路由与初始化 ====================
    function handleRoute() {
        if (window.location.hash === '#/favorites') {
            renderFavoritesPage();
        } else if (isCurrentlyOnFavPage) {
            restoreNormalPage();
        }
    }

    function tryInject() {
        injectNavButton();

        if (window.location.href.includes('video-')) {
            injectDetailCollectButton();
        }

        handleRoute();
    }

    window.addEventListener('hashchange', () => {
        handleRoute();
    });

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', tryInject);
    } else {
        tryInject();
    }

    window.addEventListener('load', tryInject);

    const observer = new MutationObserver(() => {
        if (isRendering) return;
        injectNavButton();
        if (window.location.href.includes('video-') && !document.querySelector('#hsex-fav-btn-container')) {
            injectDetailCollectButton();
        }
    });

    if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true });
    } else {
        document.addEventListener('DOMContentLoaded', () => {
            observer.observe(document.body, { childList: true, subtree: true });
        });
    }

})();
