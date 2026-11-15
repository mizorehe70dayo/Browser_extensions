// Default Settings
const DEFAULT_FOLDER = "X";
const DEFAULT_PATTERN = "{username}_{tweetId}_{tweetTime}_{likeTime}_{mediaType}_{index}";
const DEFAULT_ZOOM_AREA_RATIO = 50;

// Sample metadata for live preview
const PREVIEW_METADATA = {
    username: "elonmusk",
    tweetId: "18160123456789",
    tweetTime: "2026-07-24T09-00-00Z",
    likeTime: "2026-07-24T17-08-13",
    mediaType: "img",
    index: 1,
    ext: "jpg"
};

// Track the last focused input element
let lastFocusedInput = null;

document.addEventListener("DOMContentLoaded", () => {
    const folderInput = document.getElementById("folder");
    const patternInput = document.getElementById("filenamePattern");
    const imageHoverZoomEnabledInput = document.getElementById("imageHoverZoomEnabled");
    const imageHoverZoomDelayInput = document.getElementById("imageHoverZoomDelay");
    const imageHoverZoomAreaRatioInput = document.getElementById("imageHoverZoomAreaRatio");
    const imageHoverZoomAreaRatioVal = document.getElementById("imageHoverZoomAreaRatioVal");
    const zoomAreaVisualInner = document.getElementById("zoomAreaVisualInner");
    const zoomAreaVisualLabelInner = document.getElementById("zoomAreaVisualLabelInner");
    const hoverEnabledInput = document.getElementById("hoverPreviewEnabled");
    const hoverDelayInput = document.getElementById("hoverPreviewDelay");
    const previewPath = document.getElementById("previewPath");
    const saveBtn = document.getElementById("saveBtn");
    const resetBtn = document.getElementById("resetBtn");
    const toast = document.getElementById("toast");

    function updateAreaRatioUI(val) {
        const num = Math.max(10, Math.min(100, Number(val) || DEFAULT_ZOOM_AREA_RATIO));
        if (imageHoverZoomAreaRatioVal) {
            imageHoverZoomAreaRatioVal.textContent = `${num}%`;
        }
        if (zoomAreaVisualInner) {
            zoomAreaVisualInner.style.width = `${num}%`;
            zoomAreaVisualInner.style.height = `${num}%`;
        }
        if (zoomAreaVisualLabelInner) {
            zoomAreaVisualLabelInner.textContent = num >= 100 ? "全图 100%" : `中心 ${num}%`;
        }
    }

    // Keep track of which input is focused
    folderInput.addEventListener("focus", () => lastFocusedInput = folderInput);
    patternInput.addEventListener("focus", () => lastFocusedInput = patternInput);

    // Initialize inputs by loading settings
    chrome.storage.local.get([
        "folder", 
        "filenamePattern", 
        "imageHoverZoomEnabled",
        "imageHoverZoomDelay",
        "imageHoverZoomAreaRatio",
        "hoverPreviewEnabled", 
        "hoverPreviewDelay"
    ], (result) => {
        folderInput.value = result.folder !== undefined ? result.folder : DEFAULT_FOLDER;
        patternInput.value = result.filenamePattern !== undefined ? result.filenamePattern : DEFAULT_PATTERN;
        imageHoverZoomEnabledInput.checked = result.imageHoverZoomEnabled !== undefined ? result.imageHoverZoomEnabled : true;
        imageHoverZoomDelayInput.value = result.imageHoverZoomDelay !== undefined ? result.imageHoverZoomDelay : 150;
        
        const areaRatio = result.imageHoverZoomAreaRatio !== undefined ? Number(result.imageHoverZoomAreaRatio) : DEFAULT_ZOOM_AREA_RATIO;
        imageHoverZoomAreaRatioInput.value = areaRatio;
        updateAreaRatioUI(areaRatio);

        hoverEnabledInput.checked = result.hoverPreviewEnabled !== undefined ? result.hoverPreviewEnabled : true;
        hoverDelayInput.value = result.hoverPreviewDelay !== undefined ? result.hoverPreviewDelay : 250;
        updatePreview();
    });

    // Update preview when input changes
    folderInput.addEventListener("input", updatePreview);
    patternInput.addEventListener("input", updatePreview);

    // Update area ratio slider UI on input
    imageHoverZoomAreaRatioInput.addEventListener("input", (e) => {
        updateAreaRatioUI(e.target.value);
    });

    // Click placeholders to insert into inputs
    const badges = document.querySelectorAll(".badge-btn");
    badges.forEach(badge => {
        badge.addEventListener("click", () => {
            const tag = badge.getAttribute("data-tag");
            // If no input has focus, default to filename pattern input
            const targetInput = lastFocusedInput || patternInput;
            
            insertAtCursor(targetInput, tag);
            updatePreview();
            targetInput.focus();
        });
    });

    // Save Settings
    saveBtn.addEventListener("click", () => {
        const folder = folderInput.value.trim();
        const pattern = patternInput.value.trim();
        const imageHoverZoomEnabled = imageHoverZoomEnabledInput.checked;
        const imageHoverZoomDelay = Number(imageHoverZoomDelayInput.value) || 150;
        const imageHoverZoomAreaRatio = Number(imageHoverZoomAreaRatioInput.value) || DEFAULT_ZOOM_AREA_RATIO;
        const hoverEnabled = hoverEnabledInput.checked;
        const hoverDelay = Number(hoverDelayInput.value) || 250;

        chrome.storage.local.set({
            folder: folder,
            filenamePattern: pattern,
            imageHoverZoomEnabled: imageHoverZoomEnabled,
            imageHoverZoomDelay: imageHoverZoomDelay,
            imageHoverZoomAreaRatio: imageHoverZoomAreaRatio,
            hoverPreviewEnabled: hoverEnabled,
            hoverPreviewDelay: hoverDelay
        }, () => {
            showToast("设置已成功保存！");
        });
    });

    // Reset to defaults
    resetBtn.addEventListener("click", () => {
        folderInput.value = DEFAULT_FOLDER;
        patternInput.value = DEFAULT_PATTERN;
        imageHoverZoomEnabledInput.checked = true;
        imageHoverZoomDelayInput.value = 150;
        imageHoverZoomAreaRatioInput.value = DEFAULT_ZOOM_AREA_RATIO;
        updateAreaRatioUI(DEFAULT_ZOOM_AREA_RATIO);
        hoverEnabledInput.checked = true;
        hoverDelayInput.value = 250;
        updatePreview();
        
        chrome.storage.local.set({
            folder: DEFAULT_FOLDER,
            filenamePattern: DEFAULT_PATTERN,
            imageHoverZoomEnabled: true,
            imageHoverZoomDelay: 150,
            imageHoverZoomAreaRatio: DEFAULT_ZOOM_AREA_RATIO,
            hoverPreviewEnabled: true,
            hoverPreviewDelay: 250
        }, () => {
            showToast("已重置为默认设置");
        });
    });

    // Function to update the live preview
    function updatePreview() {
        const folderVal = folderInput.value;
        const patternVal = patternInput.value;
        const formatted = formatDownloadPath(folderVal, patternVal, PREVIEW_METADATA);
        previewPath.textContent = formatted;
    }

    // Helper to insert text at the cursor position
    function insertAtCursor(myField, myValue) {
        // IE support (historical, but safe)
        if (document.selection) {
            myField.focus();
            const sel = document.selection.createRange();
            sel.text = myValue;
        }
        // MOZILLA and others
        else if (myField.selectionStart || myField.selectionStart === 0) {
            const startPos = myField.selectionStart;
            const endPos = myField.selectionEnd;
            myField.value = myField.value.substring(0, startPos)
                + myValue
                + myField.value.substring(endPos, myField.value.length);
            
            // Move cursor to after the inserted text
            myField.selectionStart = startPos + myValue.length;
            myField.selectionEnd = startPos + myValue.length;
        } else {
            myField.value += myValue;
        }
    }

    // Show a temporary success message
    function showToast(message) {
        toast.textContent = message;
        toast.classList.add("show");
        setTimeout(() => {
            toast.classList.remove("show");
        }, 2000);
    }
});

// Paths formatting & sanitization function
function sanitizePathSegment(str) {
    return str.replace(/[\\:*?"<>|]/g, "_");
}

function formatDownloadPath(folderPattern, filePattern, metadata) {
    const { username, tweetId, tweetTime, likeTime, mediaType, index, ext } = metadata;
    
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

