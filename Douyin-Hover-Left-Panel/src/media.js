(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DouyinMedia = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;
  const INVALID_FILENAME_CHARS_RE = /[<>:"/\\|?*\u0000-\u001f]/g;
  const VALID_EXT_RE = /(\.[a-z0-9]{1,6})$/i;

  const TEMPLATE_FIELDS = Object.freeze([
    { token: '{author}', label: '作者' },
    { token: '{title}', label: '标题' },
    { token: '{aweme_id}', label: '作品ID' },
    { token: '{date}', label: '下载日期' },
    { token: '{time}', label: '下载时间' },
    { token: '{pub_date}', label: '发布日期' },
    { token: '{type}', label: '类型' },
    { token: '{quality}', label: '画质' },
    { token: '{index}', label: '图文序号' }
  ]);

  function sliceUnicode(str, maxLen) {
    if (!maxLen || str.length <= maxLen) return str;
    return Array.from(str).slice(0, maxLen).join('');
  }

  function formatDateObject(dateObj) {
    const d = dateObj instanceof Date && !Number.isNaN(dateObj.getTime()) ? dateObj : new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const year = d.getFullYear();
    const month = pad(d.getMonth() + 1);
    const day = pad(d.getDate());
    const hour = pad(d.getHours());
    const min = pad(d.getMinutes());
    const sec = pad(d.getSeconds());
    return {
      date: `${year}-${month}-${day}`,
      time: `${hour}${min}${sec}`
    };
  }

  function formatCreateTime(createTimeSec, fallbackDate) {
    const num = Number(createTimeSec);
    if (Number.isFinite(num) && num > 1000000000) {
      const ms = num > 1e12 ? num : num * 1000;
      return formatDateObject(new Date(ms)).date;
    }
    return formatDateObject(fallbackDate).date;
  }

  function sanitizePathSegment(rawSegment, maxLen = 80, guardReserved = true) {
    let seg = String(rawSegment || '')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(INVALID_FILENAME_CHARS_RE, '_')
      .replace(/\s+/g, ' ')
      .replace(/_+/g, '_')
      .trim()
      .replace(/^[.\s]+|[.\s]+$/g, '');

    if (!seg || seg === '.' || seg === '..') {
      return '';
    }

    seg = sliceUnicode(seg, maxLen).replace(/[.\s]+$/g, '');
    if (!seg) return '';

    if (guardReserved && WINDOWS_RESERVED_RE.test(seg)) {
      seg = `_${seg}`;
    }
    return seg;
  }

  function isValidHttpUrl(url) {
    if (typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (!/^https?:\/\//i.test(trimmed)) return false;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function normalizeMediaUrl(url) {
    if (!isValidHttpUrl(url)) return '';
    return url.trim().replace(/^http:\/\//i, 'https://');
  }

  function dedupeUrls(list) {
    const out = [];
    const seen = new Set();
    if (!Array.isArray(list)) return out;
    for (const raw of list) {
      const url = normalizeMediaUrl(raw);
      if (!url || seen.has(url)) continue;
      seen.add(url);
      out.push(url);
    }
    return out;
  }

  function isWatermarkUrl(url) {
    return /\/playwm\b|[?&]watermark=1\b/i.test(String(url || ''));
  }

  const INVISIBLE_FORMAT_RE = /[\u200b-\u200f\u202a-\u202e\ufeff]/g;

  function cleanAuthorName(raw) {
    return String(raw || '')
      .replace(INVISIBLE_FORMAT_RE, '')
      .trim()
      .replace(/^[@＠]+/, '')
      .trim();
  }

  function isPlayRedirectUrl(url) {
    return /douyin\.com\/aweme\/v\d+\/play\b/i.test(String(url || ''));
  }

  function sortVideoUrlList(urls) {
    const clean = dedupeUrls(urls);
    const noWm = clean.filter((u) => !isWatermarkUrl(u));
    const wm = clean.filter((u) => isWatermarkUrl(u));
    const upgraded = wm
      .map((u) => u.replace(/\/playwm\b/i, '/play'))
      .filter((u) => !noWm.includes(u));
    const ordered = [...noWm, ...upgraded, ...wm];
    // Prefer direct CDN URLs over douyin.com/aweme/v1/play/ redirect endpoints
    const directCdn = ordered.filter((u) => !isPlayRedirectUrl(u));
    const playRedirects = ordered.filter((u) => isPlayRedirectUrl(u));
    return [...directCdn, ...playRedirects];
  }

  function detectImageExtension(url) {
    if (typeof url !== 'string') return '.jpg';
    try {
      const pathname = new URL(url).pathname.toLowerCase();
      if (pathname.endsWith('.png')) return '.png';
      if (pathname.endsWith('.webp')) return '.webp';
      if (pathname.endsWith('.jpeg') || pathname.endsWith('.jpg')) return '.jpg';
      if (pathname.endsWith('.gif')) return '.gif';
      if (pathname.endsWith('.heic')) return '.heic';
    } catch {
      // ignore URL parse error
    }
    if (/\.png(?:\?|$)/i.test(url)) return '.png';
    if (/\.webp(?:\?|$)/i.test(url)) return '.webp';
    if (/\.jpe?g(?:\?|$)/i.test(url)) return '.jpg';
    return '.jpg';
  }

  function sortImageUrlList(urls) {
    const clean = dedupeUrls(urls);
    const score = (url) => {
      const ext = detectImageExtension(url);
      let s = 0;
      if (ext === '.jpg' || ext === '.png') s += 40;
      else if (ext === '.webp') s += 20;
      else if (ext === '.heic') s -= 30;
      if (/tplv-dy-aweme-images.*:q\d+/i.test(url) || /noop/i.test(url)) s += 10;
      if (/shrink|resize|thumb|c_100|100x100/i.test(url)) s -= 25;
      return s;
    };
    return [...clean].sort((a, b) => score(b) - score(a));
  }

  function formatQualityLabel(width, height, gearName) {
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    const shortSide = Math.min(w, h);
    const longSide = Math.max(w, h);

    if (shortSide >= 2160 || longSide >= 3840) return '4K';
    if (shortSide >= 1440 || longSide >= 2560) return '2K';
    if (shortSide >= 1080 || longSide >= 1920) return '1080p';
    if (shortSide >= 720 || longSide >= 1280) return '720p';
    if (shortSide >= 540) return '540p';
    if (shortSide > 0) return `${shortSide}p`;

    const gearMatch = String(gearName || '').match(/(\d{3,4})p?/i);
    if (gearMatch) return `${gearMatch[1]}p`;
    return '高清';
  }

  function isH265Stream(item) {
    if (!item || typeof item !== 'object') return false;
    if (item.is_h265 === 1 || item.is_h265 === true || item.is_bytevc1 === 1 || item.is_bytevc1 === true) {
      return true;
    }
    const label = `${item.gear_name || ''} ${item.video_extra || ''} ${item.codec_type || ''}`;
    return /h265|hevc|bytevc1/i.test(label);
  }

  function extractVideoStreams(videoObj) {
    if (!videoObj || typeof videoObj !== 'object') return [];
    const streams = [];

    if (Array.isArray(videoObj.bit_rate)) {
      for (const br of videoObj.bit_rate) {
        if (!br || typeof br !== 'object') continue;
        const addr = br.play_addr || br.play_addr_h264 || br.play_addr_265;
        const urls = sortVideoUrlList(addr?.url_list);
        if (urls.length === 0) continue;

        const width = Number(addr?.width || br.width || videoObj.width) || 0;
        const height = Number(addr?.height || br.height || videoObj.height) || 0;
        const bitRate = Number(br.bit_rate) || 0;
        const dataSize = Number(addr?.data_size || br.data_size) || 0;
        const fps = Number(br.FPS || br.fps) || 0;
        const codec = isH265Stream(br) ? 'h265' : 'h264';
        const gearName = String(br.gear_name || '');

        streams.push({
          urls,
          width,
          height,
          bitRate,
          dataSize,
          fps,
          codec,
          gearName,
          qualityLabel: formatQualityLabel(width, height, gearName)
        });
      }
    }

    const fallbackAddrs = [
      { addr: videoObj.play_addr_h264, codec: 'h264', tag: 'play_addr_h264' },
      { addr: videoObj.play_addr, codec: 'h264', tag: 'play_addr' },
      { addr: videoObj.download_addr, codec: 'h264', tag: 'download_addr' },
      { addr: videoObj.play_addr_265, codec: 'h265', tag: 'play_addr_265' }
    ];

    for (const entry of fallbackAddrs) {
      const urls = sortVideoUrlList(entry.addr?.url_list);
      if (urls.length === 0) continue;
      const width = Number(entry.addr?.width || videoObj.width) || 0;
      const height = Number(entry.addr?.height || videoObj.height) || 0;
      const dataSize = Number(entry.addr?.data_size) || 0;
      streams.push({
        urls,
        width,
        height,
        bitRate: 0,
        dataSize,
        fps: 0,
        codec: entry.codec,
        gearName: entry.tag,
        qualityLabel: formatQualityLabel(width, height, '')
      });
    }

    return streams;
  }

  function extractImages(rawImages) {
    if (!Array.isArray(rawImages) || rawImages.length === 0) return [];
    const result = [];
    rawImages.forEach((img, idx) => {
      if (!img || typeof img !== 'object') return;
      const combined = [
        ...(Array.isArray(img.download_url_list) ? img.download_url_list : []),
        ...(Array.isArray(img.url_list) ? img.url_list : [])
      ];
      const urls = sortImageUrlList(combined);
      if (urls.length === 0) return;

      const liveVideoUrls = img.video
        ? sortVideoUrlList(
            img.video.play_addr_h264?.url_list ||
              img.video.play_addr?.url_list ||
              []
          )
        : [];

      result.push({
        index: idx + 1,
        urls,
        width: Number(img.width) || 0,
        height: Number(img.height) || 0,
        ext: detectImageExtension(urls[0]),
        liveVideoUrls
      });
    });
    return result;
  }

  function normalizeAweme(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const rawId = raw.aweme_id || raw.awemeId;
    if (rawId === undefined || rawId === null) return null;
    const awemeId = String(rawId).trim();
    if (!/^\d{6,}$/.test(awemeId)) return null;

    const images = extractImages(raw.images);
    const videoStreams = extractVideoStreams(raw.video);
    if (images.length === 0 && videoStreams.length === 0) {
      return null;
    }

    const isGallery = images.length > 0 && (raw.aweme_type === 68 || raw.aweme_type === 2 || videoStreams.length === 0 || images.length >= 1);
    const author = cleanAuthorName(
      raw.author?.nickname || raw.author?.unique_id || raw.authorInfo?.nickname || ''
    );
    const title = String(raw.desc || raw.item_title || raw.caption || '').trim();
    const createTime = Number(raw.create_time || raw.createTime) || 0;

    return {
      awemeId,
      type: isGallery ? 'gallery' : 'video',
      author,
      title,
      createTime,
      userDigged: raw.user_digged === 1 || raw.user_digged === true,
      videoStreams,
      images
    };
  }

  function collectAwemes(rootObj) {
    const byId = new Map();
    const visited = new Set();
    const stack = [rootObj];
    let steps = 0;
    const MAX_STEPS = 40000;

    while (stack.length > 0 && steps < MAX_STEPS) {
      const current = stack.pop();
      steps += 1;
      if (!current || typeof current !== 'object') continue;
      if (visited.has(current)) continue;
      visited.add(current);

      if (Array.isArray(current)) {
        for (let i = current.length - 1; i >= 0; i -= 1) {
          const item = current[i];
          if (item && typeof item === 'object') stack.push(item);
        }
        continue;
      }

      if (
        (current.aweme_id || current.awemeId) &&
        (current.video || current.images)
      ) {
        const parsed = normalizeAweme(current);
        if (parsed) {
          const existing = byId.get(parsed.awemeId);
          if (!existing || scoreAwemeRichness(parsed) >= scoreAwemeRichness(existing)) {
            byId.set(parsed.awemeId, parsed);
          }
        }
      }

      const keys = Object.keys(current);
      for (let i = keys.length - 1; i >= 0; i -= 1) {
        const val = current[keys[i]];
        if (val && typeof val === 'object') {
          stack.push(val);
        }
      }
    }

    return Array.from(byId.values());
  }

  function scoreAwemeRichness(aweme) {
    if (!aweme) return 0;
    let score = 0;
    score += (aweme.images?.length || 0) * 10;
    score += (aweme.videoStreams?.length || 0) * 5;
    if (aweme.videoStreams?.some((s) => s.bitRate > 0)) score += 30;
    if (aweme.author) score += 5;
    if (aweme.title) score += 5;
    return score;
  }

  function parsePayload(text) {
    if (typeof text !== 'string' || !text.trim()) return [];
    const trimmed = text.trim();
    if (!/aweme_id|awemeId/.test(trimmed)) return [];

    const candidates = [trimmed];
    if (trimmed.startsWith('%7B') || trimmed.startsWith('%5B')) {
      try {
        candidates.push(decodeURIComponent(trimmed));
      } catch {
        // ignore decode error
      }
    }

    for (const candidate of candidates) {
      try {
        const parsed = JSON.parse(candidate);
        const list = collectAwemes(parsed);
        if (list.length > 0) return list;
      } catch {
        // try next candidate
      }
    }
    return [];
  }

  function compareStreamsDesc(a, b) {
    const areaA = (Number(a.width) || 0) * (Number(a.height) || 0);
    const areaB = (Number(b.width) || 0) * (Number(b.height) || 0);
    if (areaA !== areaB) return areaB - areaA;
    const brA = Number(a.bitRate) || 0;
    const brB = Number(b.bitRate) || 0;
    if (brA !== brB) return brB - brA;
    const szA = Number(a.dataSize) || 0;
    const szB = Number(b.dataSize) || 0;
    if (szA !== szB) return szB - szA;
    return (Number(b.fps) || 0) - (Number(a.fps) || 0);
  }

  function selectBestVideoPlan(aweme, options) {
    const preferH264 = options?.preferH264 !== false;
    const streams = Array.isArray(aweme?.videoStreams) ? aweme.videoStreams : [];
    if (streams.length === 0) return null;

    const sortedAll = [...streams].sort(compareStreamsDesc);
    const bestOverall = sortedAll[0];
    const h264Streams = sortedAll.filter((s) => s.codec !== 'h265');

    let orderedStreams = sortedAll;
    if (preferH264 && h264Streams.length > 0) {
      const bestH264 = h264Streams[0];
      const maxArea = (bestOverall.width || 0) * (bestOverall.height || 0);
      const h264Area = (bestH264.width || 0) * (bestH264.height || 0);
      // Prefer H.264 when it matches max resolution (or >= 90% of max pixel area)
      if (maxArea === 0 || h264Area >= maxArea * 0.9) {
        const remaining = sortedAll.filter((s) => !h264Streams.includes(s));
        orderedStreams = [...h264Streams, ...remaining];
      }
    }

    const best = orderedStreams[0];
    const candidateUrls = [];
    const seen = new Set();
    for (const stream of orderedStreams) {
      for (const u of stream.urls || []) {
        if (!seen.has(u)) {
          seen.add(u);
          candidateUrls.push(u);
        }
      }
    }

    if (candidateUrls.length === 0) return null;

    return {
      bestStream: best,
      qualityLabel: best.qualityLabel || formatQualityLabel(best.width, best.height, best.gearName),
      codec: best.codec || 'h264',
      candidateUrls
    };
  }

  function renderTemplateTokens(template, context) {
    const ctx = context && typeof context === 'object' ? context : {};
    const { date, time } = formatDateObject(ctx.now);
    const pubDate = formatCreateTime(ctx.createTime, ctx.now);
    const author = sanitizePathSegment(cleanAuthorName(ctx.author), 40, false) || '未知作者';
    const title = sanitizePathSegment(ctx.title, 64, false) || '无标题';
    const awemeId = sanitizePathSegment(ctx.awemeId, 32, false) || '0';
    const typeLabel = ctx.type === 'gallery' ? '图文' : '视频';
    const quality =
      sanitizePathSegment(ctx.quality || (ctx.type === 'gallery' ? '原图' : '高清'), 20, false) || '高清';
    const indexStr = String(Number(ctx.index) || 1).padStart(2, '0');

    return String(template || '').replace(
      /\{(author|title|aweme_id|date|time|pub_date|type|quality|index)\}/gi,
      (_match, key) => {
        switch (key.toLowerCase()) {
          case 'author':
            return author;
          case 'title':
            return title;
          case 'aweme_id':
            return awemeId;
          case 'date':
            return date;
          case 'time':
            return time;
          case 'pub_date':
            return pubDate;
          case 'type':
            return typeLabel;
          case 'quality':
            return quality;
          case 'index':
            return indexStr;
          default:
            return '';
        }
      }
    );
  }

  function sanitizeSubdirPath(rawSubdir, context) {
    if (typeof rawSubdir !== 'string' || !rawSubdir.trim()) return '';
    const expanded = renderTemplateTokens(rawSubdir, context);
    return expanded
      .replace(/\\/g, '/')
      .split('/')
      .map((seg) => sanitizePathSegment(seg, 60))
      .filter(Boolean)
      .join('/');
  }

  function sanitizeFileComponent(rendered, fallback, defaultExt) {
    const clean = String(rendered || '').trim();
    const extMatch = clean.match(VALID_EXT_RE);
    const ext = extMatch ? extMatch[1].toLowerCase() : defaultExt;
    const rawStem = extMatch ? clean.slice(0, clean.length - extMatch[1].length) : clean;
    const safeStem = sanitizePathSegment(rawStem, 100) || fallback;
    return `${safeStem}${ext}`;
  }

  function buildVideoDownloadPath(options) {
    const opts = options || {};
    const ctx = { ...(opts.context || {}), type: 'video' };
    const rootDir = sanitizeSubdirPath(opts.subdir || '', ctx);
    const tpl =
      typeof opts.videoFilenameTemplate === 'string' && opts.videoFilenameTemplate.trim()
        ? opts.videoFilenameTemplate.trim()
        : '{author}_{title}_{aweme_id}';

    // Support user putting sub-segments inside video template (e.g. "{author}/{title}")
    const expanded = renderTemplateTokens(tpl, ctx).replace(/\\/g, '/');
    const parts = expanded.split('/').filter(Boolean);
    const filePart = parts.pop() || 'douyin_video';
    const extraDirs = parts.map((p) => sanitizePathSegment(p, 60)).filter(Boolean);
    const filename = sanitizeFileComponent(filePart, `douyin_${ctx.awemeId || 'video'}`, '.mp4');

    return [...(rootDir ? [rootDir] : []), ...extraDirs, filename].join('/');
  }

  function buildGalleryImagePath(options) {
    const opts = options || {};
    const ctx = {
      ...(opts.context || {}),
      type: 'gallery',
      index: Number(opts.index) || 1
    };
    const rootDir = sanitizeSubdirPath(opts.subdir || '', ctx);

    const folderTpl =
      typeof opts.galleryFolderTemplate === 'string' && opts.galleryFolderTemplate.trim()
        ? opts.galleryFolderTemplate.trim()
        : '{author}_{title}_{aweme_id}';
    const galleryDir = sanitizeSubdirPath(folderTpl, ctx) || `gallery_${ctx.awemeId || '0'}`;

    const imgTpl =
      typeof opts.galleryImageTemplate === 'string' && opts.galleryImageTemplate.trim()
        ? opts.galleryImageTemplate.trim()
        : '{index}';
    const renderedImg = renderTemplateTokens(imgTpl, ctx);
    const defaultExt = opts.ext && /^\.[a-z0-9]{1,6}$/i.test(opts.ext) ? opts.ext.toLowerCase() : '.jpg';
    const fallbackStem = String(ctx.index).padStart(2, '0');
    const filename = sanitizeFileComponent(renderedImg, fallbackStem, defaultExt);

    return [...(rootDir ? [rootDir] : []), galleryDir, filename].join('/');
  }

  return {
    TEMPLATE_FIELDS,
    sanitizePathSegment,
    isValidHttpUrl,
    detectImageExtension,
    formatQualityLabel,
    normalizeAweme,
    collectAwemes,
    parsePayload,
    selectBestVideoPlan,
    renderTemplateTokens,
    sanitizeSubdirPath,
    buildVideoDownloadPath,
    buildGalleryImagePath
  };
});
