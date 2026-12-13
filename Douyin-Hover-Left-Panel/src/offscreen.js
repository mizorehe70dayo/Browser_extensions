'use strict';

async function isValidVideoBlob(blob, contentType) {
  if (!blob || blob.size < 16) return false;
  const headerBuf = await blob.slice(0, 12).arrayBuffer();
  const bytes = new Uint8Array(headerBuf);
  const isMp4 = bytes.length >= 8 && String.fromCharCode(...bytes.slice(4, 8)) === 'ftyp';
  const isWebm =
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3;
  if (isMp4 || isWebm) return true;
  return contentType.startsWith('video/') || contentType.includes('octet-stream');
}

async function fetchToBlobUrl(url, mediaType) {
  const response = await fetch(url, {
    credentials: 'include'
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('text/html') || contentType.includes('application/json')) {
    throw new Error(`Invalid content-type: ${contentType}`);
  }

  const rawBlob = await response.blob();
  if (!rawBlob || rawBlob.size === 0) {
    throw new Error('Empty response body');
  }

  if (mediaType === 'video') {
    const valid = await isValidVideoBlob(rawBlob, contentType);
    if (!valid) {
      throw new Error('Fetched payload is not a valid video binary');
    }
  }

  const mime =
    mediaType === 'video'
      ? contentType.startsWith('video/') ? contentType.split(';')[0] : 'video/mp4'
      : contentType.startsWith('image/') ? contentType.split(';')[0] : 'image/jpeg';

  const typedBlob = rawBlob.type === mime ? rawBlob : new Blob([rawBlob], { type: mime });
  const blobUrl = URL.createObjectURL(typedBlob);
  return {
    ok: true,
    blobUrl,
    size: typedBlob.size,
    mime
  };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.target !== 'dhlp-offscreen') return false;

  if (message.type === 'FETCH_TO_BLOB_URL') {
    (async () => {
      try {
        const result = await fetchToBlobUrl(message.url, message.mediaType);
        sendResponse(result);
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'offscreen_fetch_failed' });
      }
    })();
    return true;
  }

  if (message.type === 'REVOKE_BLOB_URL') {
    try {
      if (typeof message.blobUrl === 'string' && message.blobUrl.startsWith('blob:')) {
        URL.revokeObjectURL(message.blobUrl);
      }
    } catch {
      // ignore revoke errors
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
