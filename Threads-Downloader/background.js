// 监听来自网页 (content.js) 的消息
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "download") {
        console.log("后台收到下载请求:", request.filename);

        // 调用浏览器底层下载 API
        chrome.downloads.download({
            url: request.url,
            // 魔法在这里：通过在文件名前加上 "Threads/"，
            // 浏览器会自动在默认的 Downloads 目录下创建这个文件夹
            filename: "Threads/" + request.filename,
            saveAs: false // 设置为 false 以实现静默下载，不弹窗询问
        }).catch(err => {
            console.error("下载出错:", err);
        });
    }
});