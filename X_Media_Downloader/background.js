importScripts('media.js');

// Default config fallbacks
const DEFAULT_FOLDER = "X";
const DEFAULT_PATTERN = "{username}_{tweetId}_{tweetTime}_{likeTime}_{mediaType}_{index}";

// Paths formatting & sanitization function
function sanitizePathSegment(str) {
    if (!str) return "";
    return str.replace(/[\\:*?"<>|]/g, "_");
}

function formatDownloadPath(settings, metadata) {
    const { username, tweetId, tweetTime, likeTime, mediaType, index, ext } = metadata;
    
    // Default values if settings are not loaded yet
    const folderPattern = settings && settings.folder !== undefined ? settings.folder : DEFAULT_FOLDER;
    const filePattern = settings && settings.filenamePattern !== undefined ? settings.filenamePattern : DEFAULT_PATTERN;
    
    // Clean metadata values to prevent path injections
    const cleanUsername = sanitizePathSegment(username);
    const cleanTweetId = sanitizePathSegment(tweetId);
    const cleanTweetTime = sanitizePathSegment(tweetTime);
    const cleanLikeTime = sanitizePathSegment(likeTime);
    const cleanMediaType = sanitizePathSegment(mediaType);
    const cleanIndex = sanitizePathSegment(String(index));
    
    const replacements = {
        "{username}": cleanUsername,
        "{tweetId}": cleanTweetId,
        "{tweetTime}": cleanTweetTime,
        "{likeTime}": cleanLikeTime,
        "{mediaType}": cleanMediaType,
        "{index}": cleanIndex
    };
    
    let folder = folderPattern;
    let filename = filePattern;
    
    // Replace placeholders
    for (const [key, value] of Object.entries(replacements)) {
        folder = folder.replaceAll(key, value);
        filename = filename.replaceAll(key, value);
    }
    
    // Sanitize folder path
    folder = folder.replace(/\\/g, "/");
    folder = folder.split("/")
        .map(segment => segment.trim().replace(/[?:*""<>|]/g, "_"))
        .filter(segment => segment.length > 0)
        .join("/");
        
    // Sanitize filename (strictly no slashes)
    filename = filename.replace(/[\\/:*?"<>|]/g, "_").trim();
    
    // Fallback if empty
    if (!filename) {
        filename = `${cleanUsername}_${cleanTweetId}_${cleanIndex}`;
    }
    
    if (folder) {
        return `${folder}/${filename}.${ext}`;
    } else {
        return `${filename}.${ext}`;
    }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {

    // 所有媒体都直接交给 Chrome 下载，不经过第三方解析服务。
    if (request.action === 'downloadMedia') {
        const tasks = XDownloaderMedia.validateTasks(request.tasks);
        if (!sender.tab || !/^https:\/\/(?:[\w-]+\.)*(?:x|twitter)\.com\//.test(sender.url || '')
            || typeof request.tweetId !== 'string' || !/^\d+$/.test(request.tweetId) || !tasks) {
            sendResponse({ ok: false, error: '下载请求或媒体地址无效。' });
            return;
        }
        chrome.storage.local.get(['folder', 'filenamePattern'], settings => {
            if (chrome.runtime.lastError) {
                sendResponse({ ok: false, error: chrome.runtime.lastError.message });
                return;
            }
            Promise.all(tasks.map(task => new Promise(resolve => {
                const filename = formatDownloadPath(settings, {
                    username: String(request.username || 'unknown'), tweetId: request.tweetId,
                    tweetTime: String(request.tweetTime || 'unknown_time'), likeTime: String(request.likeTime || ''),
                    mediaType: task.mediaType, index: task.index, ext: task.ext
                });
                chrome.downloads.download({ url: task.url, filename, saveAs: false }, downloadId => {
                    const error = chrome.runtime.lastError?.message;
                    if (error) console.error(`[XMD] 下载加入队列失败: ${filename}`, error);
                    resolve(error ? { error } : { downloadId });
                });
            }))).then(results => {
                const errors = results.filter(result => result.error);
                sendResponse({
                    ok: errors.length === 0,
                    queued: results.length - errors.length,
                    error: errors.length ? `${errors.length} 个媒体下载失败：${errors[0].error}` : undefined
                });
            }).catch(error => sendResponse({ ok: false, error: error.message }));
        });
        return true;
    } else if (request.action === 'open_preview_popup') {
        const bounds = request.bounds || {};
        const left = bounds.left || 100;
        const top = bounds.top || 100;
        const width = bounds.width || 680;
        const height = bounds.height || 750;

        if (previewWindowId) {
            chrome.windows.get(previewWindowId, (win) => {
                if (!chrome.runtime.lastError && win) {
                    if (previewTabId) {
                        chrome.tabs.update(previewTabId, { url: request.url });
                    }
                    chrome.windows.update(previewWindowId, {
                        left: Math.round(left),
                        top: Math.round(top),
                        width: Math.round(width),
                        height: Math.round(height)
                    });
                    return;
                }
                createNewPreviewWindow(request.url, left, top, width, height);
            });
        } else {
            createNewPreviewWindow(request.url, left, top, width, height);
        }
    } else if (request.action === 'close_preview_popup') {
        if (previewWindowId) {
            chrome.windows.get(previewWindowId, (win) => {
                // 如果用户当前正在该子窗口内部操作(具有焦点)，则不强制关闭
                if (!chrome.runtime.lastError && win && !win.focused) {
                    chrome.windows.remove(previewWindowId, () => {
                        previewWindowId = null;
                        previewTabId = null;
                    });
                }
            });
        }
    }
});

// ==========================================================
// 独立子窗口 (Popup) 生命周期管理
// ==========================================================
let previewWindowId = null;
let previewTabId = null;

function createNewPreviewWindow(url, left, top, width, height) {
    chrome.windows.create({
        url: url,
        type: 'popup',
        left: Math.round(left),
        top: Math.round(top),
        width: Math.round(width),
        height: Math.round(height),
        focused: true
    }, (win) => {
        if (chrome.runtime.lastError || !win) {
            console.error('[XMD] 创建预览小窗口失败:', chrome.runtime.lastError);
            return;
        }
        previewWindowId = win.id;
        previewTabId = win.tabs && win.tabs[0] ? win.tabs[0].id : null;
    });
}

chrome.windows.onRemoved.addListener((windowId) => {
    if (windowId === previewWindowId) {
        previewWindowId = null;
        previewTabId = null;
    }
});