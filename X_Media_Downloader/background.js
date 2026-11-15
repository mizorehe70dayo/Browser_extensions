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

    // 【分支 A】：处理纯图片，使用用户自定义设置下载
    if (request.action === "downloadImages" && request.tasks) {
        chrome.storage.local.get(["folder", "filenamePattern"], (settings) => {
            request.tasks.forEach(task => {
                const metadata = {
                    username: request.username,
                    tweetId: request.tweetId,
                    tweetTime: request.tweetTime,
                    likeTime: request.likeTime,
                    mediaType: "img",
                    index: task.index,
                    ext: task.ext
                };
                
                const filename = formatDownloadPath(settings, metadata);

                chrome.downloads.download({
                    url: task.url,
                    filename: filename,
                    saveAs: false
                }, (downloadId) => {
                    if (chrome.runtime.lastError) {
                        console.error(`[直接下载失败] ${filename}:`, chrome.runtime.lastError.message);
                    } else {
                        console.log(`[直接下载成功] 加入队列 ID: ${downloadId}`);
                    }
                });
            });
        });
    }

    // 【分支 B】：处理视频，先请求 API 获取 mp4 链接后，结合自定义配置下载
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

                chrome.storage.local.get(["folder", "filenamePattern"], (settings) => {
                    data.media_extended.forEach((media, index) => {
                        let url = media.url;
                        let ext = 'jpg';
                        let typeName = 'img';

                        if (media.type === 'video' || media.type === 'gif') {
                            ext = 'mp4';
                            typeName = media.type; // 'video' 或 'gif'
                        } else if (media.type === 'image') {
                            typeName = 'img';
                            if (url.includes('twimg.com')) {
                                if (url.includes('name=')) url = url.replace(/name=[^&]+/, 'name=orig');
                                else url += (url.includes('?') ? '&' : '?') + 'name=orig';
                            }
                            const extMatch = url.match(/\.([a-zA-Z0-9]+)(?:[?#&]|$)/);
                            if (extMatch) ext = extMatch[1];
                        }

                        const metadata = {
                            username: username,
                            tweetId: tweetId,
                            tweetTime: tweetTime,
                            likeTime: likeTime,
                            mediaType: typeName,
                            index: index + 1,
                            ext: ext
                        };

                        const filename = formatDownloadPath(settings, metadata);

                        chrome.downloads.download({
                            url: url,
                            filename: filename,
                            saveAs: false
                        }, (downloadId) => {
                            if (chrome.runtime.lastError) {
                                // 备用日志
                                console.error(`[API 解析下载失败] ${filename}:`, chrome.runtime.lastError.message);
                            } else {
                                console.log(`[API 解析下载成功] 加入队列 ID: ${downloadId}`);
                            }
                        });
                    });
                });
            })
            .catch(err => {
                console.error("API 解析视频时发生错误:", err);
            });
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