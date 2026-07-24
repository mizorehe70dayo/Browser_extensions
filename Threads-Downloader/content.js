(function () {
    console.log('--- Threads 媒体下载助手已启用 (支持视频/封面过滤) ---');

    window.addEventListener('click', function (event) {
        let target = event.target;

        // 1. 定位点击的按钮
        let clickableElement = target.closest('svg') || target.closest('[role="button"]');
        if (!clickableElement) return;

        // 2. 识别“点赞”且过滤“取消点赞”
        let svgElement = clickableElement.tagName.toLowerCase() === 'svg' ? clickableElement : clickableElement.querySelector('svg');
        let ariaLabel = clickableElement.getAttribute('aria-label') || (svgElement && svgElement.getAttribute('aria-label')) || '';
        ariaLabel = ariaLabel.toLowerCase();

        if (!ariaLabel.includes('赞') && !ariaLabel.includes('喜欢') && !ariaLabel.includes('like')) return;
        if (ariaLabel.includes('取消') || ariaLabel.includes('unlike')) return;

        // 3. 定位推文容器
        let postContainer = clickableElement;
        let isPostContainer = false;
        while (postContainer && postContainer !== document.body) {
            let avatars = Array.from(postContainer.querySelectorAll('img')).filter(img => (img.getAttribute('alt') || '').includes('的头像'));
            if (avatars.length > 0) {
                isPostContainer = true;
                break;
            }
            postContainer = postContainer.parentElement;
        }
        if (!isPostContainer) return;

        // 工具函数：格式化时间为 yyyymmddhhmmss
        const formatDateTime = (date) => {
            const pad = (n) => n.toString().padStart(2, '0');
            return date.getFullYear().toString() + pad(date.getMonth() + 1) + pad(date.getDate()) +
                pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
        };

        // --- 元数据提取 ---
        let authorId = "UnknownAuthor";
        for (let link of postContainer.querySelectorAll('a')) {
            let text = link.innerText.trim();
            if (text && !link.querySelector('img')) {
                authorId = text;
                break;
            }
        }

        let postTimeStr = "00000000000000";
        const timeEl = postContainer.querySelector('time');
        if (timeEl && timeEl.getAttribute('datetime')) {
            postTimeStr = formatDateTime(new Date(timeEl.getAttribute('datetime')));
        }

        const opTimeStr = formatDateTime(new Date());
        const fileNamePrefix = `${authorId}_POST${postTimeStr}_LIKE${opTimeStr}`.replace(/[\\/:*?"<>|]/g, '');

        // --- ⬇️ 修改核心部分：媒体提取与封面过滤 ⬇️ ---

        const mediaToDownload = []; // 用于存放最终需要下载的媒体对象，格式为 {url: '...', type: 'video' | 'image'}
        const processedUrls = new Set(); // 用于去重和追踪已发送的链接

        // 1. 第一步：优先寻找所有的视频
        const videoElements = postContainer.querySelectorAll('video');

        // 用于映射：哪个视频元素对应哪个 URL
        const videoElementToUrlMap = new Map(); // Map<HTMLVideoElement, string>

        videoElements.forEach(video => {
            let src = video.getAttribute('src') || video.currentSrc;
            if (!src) {
                let source = video.querySelector('source');
                if (source) src = source.getAttribute('src');
            }
            if (src && src.startsWith('http')) {
                // 如果是轮播视频，这里可能会有多个视频URL，我们需要去重
                if (!processedUrls.has(src)) {
                    mediaToDownload.push({ url: src, type: 'video' });
                    processedUrls.add(src);
                }
                videoElementToUrlMap.set(video, src);
            }
        });

        // 2. 第二步：寻找所有的图片，并判断它们是否为封面图
        const collectedImagesMap = new Map(); // Map<HTMLImageElement, string> - 存放可能是封面或内容的图片

        // 先收集所有可能的图片链接，排除头像
        postContainer.querySelectorAll('img').forEach(img => {
            let altText = img.getAttribute('alt') || '';
            let src = img.src || '';
            if (!altText.includes('的头像') && src.startsWith('http')) {
                collectedImagesMap.set(img, src);
            }
        });

        // 3. 第三步：封面图过滤逻辑
        // 我们需要找出哪些图片是某个视频的封面。
        // 一个图片是封面，如果它和某个视频位于同一个层次结构的媒体容器内。
        // 我们可以通过检查图片的祖先节点来实现。

        const collectedVideoElements = Array.from(videoElementToUrlMap.keys());
        const coverImagesSet = new Set(); // Set<HTMLImageElement> - 存放识别出的封面图元素

        // 遍历所有收集到的图片
        collectedImagesMap.forEach((imageUrl, imgElement) => {
            // 向上遍历DOM树，直到推文容器，检查其祖先节点
            let ancestor = imgElement.parentNode;
            while (ancestor && ancestor !== postContainer) {
                // 检查当前祖先节点是否包含任何收集到的视频元素
                for (const video of collectedVideoElements) {
                    if (ancestor.contains(video)) {
                        // 如果祖先节点包含视频，那么这个图片就是这个视频的封面
                        coverImagesSet.add(imgElement);
                        console.log('ℹ️ 识别到封面图:', imageUrl, '，关联视频:', videoElementToUrlMap.get(video));
                        break; // 停止检查这个祖先节点，它已被标记为封面
                    }
                }
                if (coverImagesSet.has(imgElement)) break; // 停止向下检查祖先，如果已被识别为封面
                ancestor = ancestor.parentNode;
            }
        });

        // 4. 第四步：将非封面图添加到最终下载列表
        collectedImagesMap.forEach((imageUrl, imgElement) => {
            if (!coverImagesSet.has(imgElement)) {
                // 如果图片不是封面图，且其URL没有被处理过，则添加到下载列表
                if (!processedUrls.has(imageUrl)) {
                    mediaToDownload.push({ url: imageUrl, type: 'image' });
                    processedUrls.add(imageUrl);
                }
            }
        });

        // --- ⬆️ 修改核心部分结束 ⬆️ ---

        // 媒体发送逻辑
        if (mediaToDownload.length > 0) {
            console.log(`✅ 准备发送 ${mediaToDownload.length} 个媒体文件到后台下载...`);
            mediaToDownload.forEach((media, index) => {
                let extension = 'jpg'; // 默认后缀

                // 根据类型匹配后缀
                if (media.type === 'video') {
                    extension = 'mp4';
                } else {
                    // 尝试从图片 URL 中提取真实的后缀
                    try {
                        const match = media.url.match(/\.([^.?#]+)(\?|#|$)/);
                        if (match && ['jpg', 'jpeg', 'png', 'webp'].includes(match[1].toLowerCase())) {
                            extension = match[1];
                        }
                    } catch (e) { }
                }

                // 生成文件名：作者_POST发帖时间戳_LIKE点赞时间戳_序号.后缀
                const finalFilename = `${fileNamePrefix}_${index + 1}.${extension}`;

                // 将信息发送给 background.js 触发下载
                chrome.runtime.sendMessage({
                    action: "download",
                    url: media.url,
                    filename: finalFilename
                });
            });
        }
    }, true);
})();