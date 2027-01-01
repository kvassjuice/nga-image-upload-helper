// ==UserScript==
// @name         NGA 图片上传默认原图 / 压缩(pngquant) / 转webp 切换
// @namespace    https://bbs.nga.cn/
// @version      2.16.2
// @description  NGA 上传附件可选 pngquant / 原图 / 转webp；图片自动折叠，可视化/传统编辑器切换与加载修复，仅编辑页显示控制面板，支持勾选后仅批量删除所选附件（全选同步 + 二次确认 + 消息条提示）
// @author       -
// @match        *://nga.cn/*
// @match        *://*.nga.cn/*
// @match        *://nga.178.com/*
// @match        *://ngabbs.com/*
// @match        *://*.ngabbs.com/*
// @match        *://ngacn.cc/*
// @match        *://*.ngacn.cc/*
// @run-at       document-idle
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/kvassjuice/nga-image-upload-helper/main/nga-image-upload-helper.user.js
// @updateURL    https://raw.githubusercontent.com/kvassjuice/nga-image-upload-helper/main/nga-image-upload-helper.user.js
// @supportURL   https://github.com/kvassjuice/nga-image-upload-helper
// @license      MIT
// ==/UserScript==

// 分发页（GreasyFork / OpenUserJS）通过本仓库 main 分支的 push webhook 自动同步，更新时请同步修改 @version

(function () {
  'use strict';

  if (window.__ngaAutoUploadLoaded) return;
  window.__ngaAutoUploadLoaded = true;

  const MODE_KEY = 'nga-auto-upload-mode-v2';
  const FOLD_KEY = 'nga-auto-fold';
  const MODE_COMPRESS = 'compress';
  const MODE_ORIGINAL = 'original';
  const MODE_WEBP = 'webp';
  const MODES = [MODE_COMPRESS, MODE_ORIGINAL, MODE_WEBP];
  const MODE_LABEL = { compress: '压缩(pngquant)', original: '不压缩(原图)', webp: '转webp' };
  const MODE_COLOR = { compress: '#3a8ee6', original: '#2ecc71', webp: '#9b59b6' };
  const BADGE_ID = 'nga-auto-upload-badge';
  const PANEL_ID = 'nga-auto-upload-panel';
  const FOLD_BTN_ID = 'nga-auto-fold-btn';
  const DEL_BTN_ID = 'nga-auto-del-btn';
  const SELECT_ALL_WRAP_ID = 'nga-auto-select-all-wrap';
  const SELECT_ALL_BOX_ID = 'nga-auto-select-all-box';
  const SELECT_ALL_TEXT_ID = 'nga-auto-select-all-text';
  const DEL_CHECK_CLASS = 'nga-auto-del-check';
  const SCRIPT_VERSION = '2.16.2';
  const DEFAULT_DEL_BTN_TEXT = '批量删除所选';
  const DEFAULT_DEL_BTN_TITLE = '仅删除已勾选的附件；先在上方勾选或点「全选附件」';

  // NGA 附件行的压缩单选框：name=attachment_file<随机数>_auto_size
  // value: 0=不压缩(原图) 1=自动压缩 5=压缩(pngquant) 8=转webp
  const RADIO_NAME_RE = /^attachment_file\d+_auto_size$/;
  const RADIO_SELECTOR = 'input[type="radio"][name$="_auto_size"]';
  const VALUE_ORIGINAL = '0';
  const VALUE_AUTO = '1';
  const VALUE_PNGQUANT = '5';
  const VALUE_WEBP = '8';

  // 上传失败自动恢复：失败的行回到待上传队列，依次压缩图片尺寸 / 尝试不同压缩模式；标记属性让 enforceRows 不再改回偏好模式
  const UPLOAD_FALLBACK_ATTR = 'data-nga-auto-fallback';
  const UPLOAD_RETRY_MAX = 5;
  // 优先试 NGA 普通账号真实可用的模式（转webp 保持原尺寸/透明），最后才试原始不压缩
  const UPLOAD_RETRY_LADDER = [VALUE_WEBP, VALUE_AUTO, VALUE_PNGQUANT, VALUE_ORIGINAL];
  // GIF 动图没有 pngquant 选项，且站点「转webp」对帧动画不处理，重试只用原生「自动压缩 / 不压缩」
  const GIF_RETRY_LADDER = [VALUE_AUTO, VALUE_ORIGINAL];
  // NGA 服务端按 GIF 体积区别对待（社区实测）：≤1MB 正常循环播放；1-3MB 变成点击才动的伪 GIF；
  // 3MB 以上直接转成 mp4 视频；5MB 以上可能报文件过大。画质优先策略：分辨率永不缩小，
  // 转换结果 ≤2.8MB（视频阈值留余量）就原样上传；超过才抽帧，抽帧仍超阈值则保留全部帧数交由 NGA 转视频。
  const NGA_GIF_TARGET_BYTES = 2.8 * 1024 * 1024;
  const NGA_GIF_HARD_MAX_BYTES = 7.6 * 1024 * 1024;
  const AUTO_SIZE_LABEL = {
    [VALUE_ORIGINAL]: '不压缩(原图)',
    [VALUE_AUTO]: '自动压缩',
    [VALUE_PNGQUANT]: '压缩(pngquant)',
    [VALUE_WEBP]: '转webp',
  };
  // 服务端 gd-webp / 临时缓冲区报错来自 GD 内存分配失败：重试前用 canvas 转码/逐级缩小
  // 不透明图（含不带透明通道的 PNG）一律输出 JPEG 大幅减小体积；透明图保持 PNG，最后一级合成白底 JPEG
  const UPLOAD_COMPRESS_STAGES = [
    { maxDim: 2048, quality: 0.88 },
    { maxDim: 1600, quality: 0.82 },
    { maxDim: 1280, quality: 0.75 },
    { maxDim: 1024, quality: 0.68, flatten: true },
  ];
  const NGA_UPLOAD_ERROR_LABELS = {
    1: '附件上传关闭', 2: '附件上传版面错误', 3: '账号验证超时', 4: '文件上传错误',
    5: '无上传文件', 6: '文件类型错误', 7: '附件名过长', 8: '附件说明过长', 9: '附件过大',
    10: '无法创建临时文件', 13: '发帖数超过5方可上传附件', 100: '未知错误',
  };

  function readMode() {
    try {
      const v = localStorage.getItem(MODE_KEY);
      return MODES.indexOf(v) !== -1 ? v : MODE_COMPRESS;
    } catch (e) {
      return MODE_COMPRESS;
    }
  }

  function writeMode(mode) {
    try { localStorage.setItem(MODE_KEY, mode); } catch (e) { /* ignore */ }
  }

  function readFold() {
    try { return localStorage.getItem(FOLD_KEY) !== '0'; } catch (e) { return true; }
  }

  function writeFold(on) {
    try { localStorage.setItem(FOLD_KEY, on ? '1' : '0'); } catch (e) { /* ignore */ }
  }

  function log() {
    try {
      console.log.apply(console, ['%c[NGA上传选项]', 'color:#3a8ee6;font-weight:bold'].concat([].slice.call(arguments)));
    } catch (e) { /* ignore */ }
  }

  const TOAST_STACK_ID = 'nga-auto-toast-stack';
  const TOAST_COLORS = { success: '#2ecc71', error: '#e74c3c', warn: '#f39c12', info: '#3a8ee6' };

  // 非阻断式轻量消息条：自动消失，不打断操作
  function showToast(win, msg, type) {
    try {
      const doc = win.document;
      if (!doc || !doc.body) return;
      let stack = doc.getElementById(TOAST_STACK_ID);
      if (!stack) {
        stack = doc.createElement('div');
        stack.id = TOAST_STACK_ID;
        stack.style.cssText = 'position:fixed;left:50%;top:16px;transform:translateX(-50%);' +
          'z-index:2147483600;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none;';
        doc.body.appendChild(stack);
      }
      const color = TOAST_COLORS[type] || TOAST_COLORS.info;
      const item = doc.createElement('div');
      item.className = 'nga-auto-toast';
      item.setAttribute('role', 'status');
      item.textContent = String(msg == null ? '' : msg);
      item.style.cssText = [
        'padding:7px 14px', 'border-radius:6px', 'border-left:4px solid ' + color,
        'background:rgba(0,0,0,.82)', 'color:#fff',
        'font:13px/1.6 "Microsoft YaHei",sans-serif',
        'box-shadow:0 3px 12px rgba(0,0,0,.28)', 'max-width:min(80vw,560px)',
        'white-space:pre-wrap', 'transition:opacity .25s,transform .25s',
        'opacity:1', 'transform:translateY(0)', 'pointer-events:auto'
      ].join(';');
      stack.appendChild(item);
      while (stack.children.length > 4) {
        try { stack.removeChild(stack.firstChild); } catch (e) { break; }
      }
      setTimeout(function () {
        try {
          item.style.opacity = '0';
          item.style.transform = 'translateY(-6px)';
          setTimeout(function () {
            try { if (item.parentNode) item.parentNode.removeChild(item); } catch (e) { /* ignore */ }
          }, 300);
        } catch (e) { /* ignore */ }
      }, 3600);
    } catch (e) { /* ignore */ }
  }

  function clickRadio(input) {
    if (!input || input.checked) return;
    try { input.click(); } catch (e) { /* ignore */ }
    if (!input.checked) input.checked = true;
  }

  // 站点逻辑：选「不压缩 / 转webp / pngquant」时会把该附件的水印切到「无水印」
  function setNoWatermark(radio) {
    if (!radio) return;
    let p = radio.parentElement;
    for (let i = 0; p && i < 6; i++, p = p.parentElement) {
      let wm = null;
      try { wm = p.querySelector('select[name$="_watermark"]'); } catch (e) { wm = null; }
      if (wm) {
        if (wm.selectedIndex !== 5) {
          wm.selectedIndex = 5;
          try {
            const win = (wm.ownerDocument && wm.ownerDocument.defaultView) || window;
            wm.dispatchEvent(new win.Event('change', { bubbles: true }));
          } catch (e) { /* ignore */ }
        }
        return;
      }
    }
  }

  // 按单选框组（每张待上传图片一组）设置压缩方式
  function enforceRows(doc, mode) {
    let radios;
    try {
      radios = doc.querySelectorAll(RADIO_SELECTOR);
    } catch (e) {
      return;
    }
    if (!radios.length) return;

    // 已上传行（#uploadedattach）的单选按钮不参与待上传模式设置，
    // 否则与待上传行同名时会误判“已选中”，导致新图片提交时缺少 auto_size 参数
    let waitList = null;
    try { waitList = doc.getElementById('waituploadattach'); } catch (e) { waitList = null; }
    const groups = new Map();
    for (let i = 0; i < radios.length; i++) {
      const r = radios[i];
      if (waitList && !waitList.contains(r)) continue;
      const name = r.getAttribute('name') || '';
      if (!RADIO_NAME_RE.test(name)) continue;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(r);
    }

    groups.forEach(function (list, name) {
      // 上传失败自动重试的行已切到「自动压缩」，不要被 enforceRows 改回偏好模式
      try {
        for (let fi = 0; fi < list.length; fi++) {
          if (list[fi].closest && list[fi].closest('[' + UPLOAD_FALLBACK_ATTR + '], [data-nga-converted-gif], [data-nga-converted-png]')) return;
        }
      } catch (e) { /* ignore */ }
      if (mode === MODE_ORIGINAL) {
        let no = null;
        for (let i = 0; i < list.length; i++) {
          if (list[i].value === VALUE_ORIGINAL) { no = list[i]; break; }
        }
        if (no) {
          clickRadio(no);
          setNoWatermark(no);
        } else {
          // 普通账号站点已不提供「不压缩(auto_size=0)」，强行提交 0 会被服务端拒绝（透明 PNG 上传失败）。
          // 改为退到「转webp」/pngquant/自动压缩：转webp 保持原尺寸与透明通道，最接近原图效果。
          const preferOrig = [VALUE_WEBP, VALUE_PNGQUANT, VALUE_AUTO];
          let target = null;
          for (let p = 0; p < preferOrig.length && !target; p++) {
            for (let i = 0; i < list.length; i++) {
              if (list[i].value === preferOrig[p]) { target = list[i]; break; }
            }
          }
          if (target) {
            if (!target.checked) {
              clickRadio(target);
              log('普通账号无「不压缩」选项，已改用「' + (AUTO_SIZE_LABEL[target.value] || target.value) + '」保持原尺寸/透明');
            }
            for (let i = 0; i < list.length; i++) {
              if (list[i] !== target && list[i].checked) list[i].checked = false;
            }
            setNoWatermark(target);
          }
        }
      } else {
        const prefer = mode === MODE_WEBP ? [VALUE_WEBP, VALUE_AUTO] : [VALUE_PNGQUANT, VALUE_AUTO];
        let target = null;
        for (let p = 0; p < prefer.length && !target; p++) {
          for (let i = 0; i < list.length; i++) {
            if (list[i].value === prefer[p]) { target = list[i]; break; }
          }
        }
        if (target && !target.checked) {
          clickRadio(target);
          log('已为待上传附件选择「' + (mode === MODE_WEBP ? '转webp' : '压缩') + '」');
        }
        if (target) setNoWatermark(target);
      }
    });
  }

  // 上传/插入站内附件图片时的折叠处理
  const ATTACH_IMG_RE = /\[img\]([^\[\]]*?mon_\d{6}[^\[\]]*?)\[\/img\]/g;
  const FOLD_OPEN = '[collapse=图片]';
  const FOLD_CLOSE = '[/collapse]';

  function isAttachImgText(txt) {
    return typeof txt === 'string' && /\[img\][^\[\]]*mon_\d{6}[^\[\]]*\[\/img\]/.test(txt);
  }

  // 可视化编辑器无法按光标位置处理时，直接整体包一层
  function foldAttachImg(txt) {
    return txt.replace(ATTACH_IMG_RE, FOLD_OPEN + '[img]$1[/img]' + FOLD_CLOSE);
  }

  // 附件缩略图链接后缀：mon_xxx.jpg.thumb.jpg / .medium.jpg / .thumb_s.jpg / .thumb_ss.jpg
  // NGA 缩略图对透明 PNG / webp 经常生成失败，表现为发出来裂图或黑底；浏览器端若裂图则回退到完整大小链接
  const ATTACH_RESIZE_SUFFIX_RE = /\.(?:medium|thumb|thumb_s|thumb_ss)\.jpg(?=([?#]|$))/i;
  const ATTACH_IMG_TRIED = 'data-nga-auto-full-tried';
  const ATTACH_IMG_RETRY = 'data-nga-auto-retry';
  const ATTACH_IMG_RETRY_MAX = 3;
  const ATTACH_IMG_RETRY_DELAYS = [350, 900, 1800];
  const ATTACH_IMG_VIEW_MARGIN = 240;

  // NGA 帖内 BBCode 的附件图通常写作 ./mon_YYYYMM/DD/xxx.ext，页面渲染时为
  // https://img.nga.cn/attachments/mon_YYYYMM/DD/xxx.ext；这里两种形式都识别
  function isNgaAttachRef(src, win) {
    const s = String(src || '').trim();
    if (!s) return false;
    if (/^https?:\/\//i.test(s)) {
      if (/^https?:\/\/(?:[a-z0-9-]+\.)*(?:nga\.cn|nga\.178\.com|ngabbs\.com|ngacn\.cc|nga\.donews\.com)(?::\d+)?\/(?:attachments\/)?mon_\d{6}\//i.test(s)) return true;
      try {
        if (win && win.location) {
          const u = new win.URL(s, win.location.href);
          if (u.origin === win.location.origin && /^\/(?:attachments\/)?mon_\d{6}\//i.test(u.pathname)) return true;
        }
      } catch (e) { /* ignore */ }
      return false;
    }
    return /^(?:\.\/|\/)?(?:attachments\/)?mon_\d{6}\//i.test(s);
  }

  function isThumbAttachRef(src, win) {
    const s = String(src || '').trim();
    return isNgaAttachRef(s, win) && ATTACH_RESIZE_SUFFIX_RE.test(s);
  }

  // 将任意 NGA 附件引用（相对 ./mon_... / 绝对 https://img.../attachments/...）
  // 解析为绝对 URL，原样保留缩略图/中等尺寸后缀，不擅自升级为完整大小
  function resolveAttachUrl(win, ref) {
    const raw = String(ref || '').trim();
    if (!raw) return '';
    const cleaned = raw.replace(/([?&])_nga_retry=[^&#]*/i, '$1').replace(/[?&]$/, '');
    if (!isNgaAttachRef(cleaned, win)) return '';
    try {
      const winObj = win || window;
      if (/^https?:\/\//i.test(cleaned)) {
        const u = new winObj.URL(cleaned, winObj.location.href);
        if (u.protocol === 'http:' && winObj.location.protocol === 'https:') u.protocol = 'https:';
        return u.href;
      }
      let path = cleaned.replace(/^\.?\//, '');
      if (/^mon_\d{6}\//i.test(path)) path = 'attachments/' + path;
      if (!/^attachments\//i.test(path)) path = 'attachments/' + path.replace(/^\//, '');
      let host = 'img.nga.cn';
      try {
        if (winObj.__ATTACH_BASE_VIEW) {
          const h = String(winObj.__ATTACH_BASE_VIEW).replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
          if (h) host = h;
        }
      } catch (e) { /* ignore */ }
      const proto = (winObj.location && winObj.location.protocol === 'http:') ? 'http://' : 'https://';
      return proto + host + '/' + path;
    } catch (e) {
      return cleaned;
    }
  }

  // 仅在缩略图实际加载失败时，才去掉缩略图后缀解析为完整大小原图（用于错误回退）
  function resolveAttachFullUrl(win, ref) {
    const raw = String(ref || '').trim();
    if (!raw) return '';
    const full = raw.replace(ATTACH_RESIZE_SUFFIX_RE, '');
    return resolveAttachUrl(win, full);
  }

  // 判断图片是否在视口附近（用于救回卡在 about:blank 的 NGA 懒加载附件图）
  function attachImagePosition(win, img) {
    try {
      const r = img.getBoundingClientRect();
      if (!r || (r.width <= 0 && r.height <= 0)) return 'hidden';
      const vw = win.innerWidth || win.document.documentElement.clientWidth || 0;
      const vh = win.innerHeight || win.document.documentElement.clientHeight || 0;
      const m = ATTACH_IMG_VIEW_MARGIN;
      if (r.bottom >= -m && r.top <= vh + m && r.right >= -m && r.left <= vw + m) return 'visible';
      return 'offscreen';
    } catch (e) {
      return 'visible';
    }
  }

  // 按页面原本的链接直接加载，并清掉 NGA 的懒加载属性，避免被 NGA 回调再次覆盖回旧地址
  function forceLoadAttachImage(win, img, url) {
    try {
      img.removeAttribute('data-srclazy');
      img.removeAttribute('data-srcnolazy');
      img.setAttribute('data-nga-auto-lazy-rescued', '1');
      img.src = url;
      log('附件图片未自动加载，已直接加载：' + url.slice(0, 140));
    } catch (e) { /* ignore */ }
  }

  // 完整大小也失败时（如刚上传后 CDN 尚未同步/瞬时 404）：短暂退避后带防缓存参数重试几次
  function scheduleAttachImageRetry(win, img, full) {
    try {
      if (img.__ngaAttachRetryTimer) return false;
      const attempt = parseInt(img.getAttribute(ATTACH_IMG_RETRY) || '0', 10) || 0;
      if (attempt >= ATTACH_IMG_RETRY_MAX) return false;
      img.setAttribute(ATTACH_IMG_RETRY, String(attempt + 1));
      const delay = ATTACH_IMG_RETRY_DELAYS[attempt] || 1800;
      img.__ngaAttachRetryTimer = win.setTimeout(function () {
        img.__ngaAttachRetryTimer = 0;
        try {
          if (!img.isConnected) return;
          if (img.naturalWidth > 0) return;
          const base = resolveAttachFullUrl(win, img.getAttribute('data-srcorg') || '') ||
            resolveAttachFullUrl(win, img.getAttribute('src') || '') || full;
          if (!base) return;
          const clean = base.replace(/([?&])_nga_retry=[^&#]*/i, '$1').replace(/[?&]$/, '');
          const sep = clean.indexOf('?') === -1 ? '?' : '&';
          img.removeAttribute('data-srclazy');
          img.removeAttribute('data-srcnolazy');
          img.src = clean + sep + '_nga_retry=' + Date.now();
          log('附件图片加载失败，正在重试（第 ' + (attempt + 1) + '/' + ATTACH_IMG_RETRY_MAX + ' 次）');
        } catch (e) { /* ignore */ }
      }, delay);
      return true;
    } catch (e) {
      return false;
    }
  }

  // 附件图片加载失败统一入口：缩略图 -> 切完整大小；完整大小 -> 退避重试
  function handleAttachImageError(win, img) {
    if (!img || img.tagName !== 'IMG') return false;
    let raw = '';
    try { raw = img.getAttribute('src') || ''; } catch (e) { return false; }
    if (!raw || raw === 'about:blank' || !isNgaAttachRef(raw, win)) return false;
    const full = resolveAttachFullUrl(win, raw);
    if (!full) return false;
    if (isThumbAttachRef(raw, win) && img.getAttribute(ATTACH_IMG_TRIED) !== '1') {
      try {
        img.setAttribute(ATTACH_IMG_TRIED, '1');
        img.removeAttribute('data-srclazy');
        img.removeAttribute('data-srcnolazy');
        img.src = full;
        log('附件缩略图加载失败，已改用完整大小重试：' + full.slice(0, 140));
        return true;
      } catch (e) { /* ignore */ }
    }
    return scheduleAttachImageRetry(win, img, full);
  }

  function installAttachImageFallback(doc, win) {
    if (!doc || doc.__ngaAttachImgFallbackHooked) return;
    doc.__ngaAttachImgFallbackHooked = true;
    try {
      doc.addEventListener('error', function (e) {
        try {
          const t = e && e.target;
          if (t && t.tagName === 'IMG') handleAttachImageError(win, t);
        } catch (err) { /* ignore */ }
      }, true);
    } catch (e) { /* ignore */ }
  }

  // 读帖页面扫描：
  // 1) 不主动改写懒加载属性与缩略图链接：缩略图保持缩略图，完整大小保持完整大小；
  // 2) 可见区域（或长时间隐藏）的附件图若卡在 about:blank，按页面原本的地址加载，不依赖 NGA 的 IntersectionObserver 时机；
  // 3) 已加载失败（complete && naturalWidth===0）的图才走错误回退：缩略图失败 → 完整大小重试，完整大小失败 → 退避重试。
  function scanAttachImages(doc, win) {
    let imgs;
    try {
      imgs = doc.querySelectorAll('img[src*="/mon_"], img[data-srcorg*="mon_"], img[data-srclazy*="mon_"], img[data-srcnolazy*="mon_"]');
    } catch (e) { return; }
    const now = Date.now();
    for (let i = 0; i < imgs.length; i++) {
      const img = imgs[i];
      try {
        const raw = img.getAttribute('src') || '';
        const lazy = img.getAttribute('data-srclazy') || '';
        const nolazy = img.getAttribute('data-srcnolazy') || '';
        const org = img.getAttribute('data-srcorg') || '';
        if (raw === '' || raw === 'about:blank') {
          // 优先使用页面原本要显示的地址（保留 .thumb/.medium 等后缀），不因懒加载未触发就升级为完整大小
          const intended = resolveAttachUrl(win, org) || resolveAttachUrl(win, lazy) || resolveAttachUrl(win, nolazy);
          if (!intended) continue;
          const pos = attachImagePosition(win, img);
          if (pos === 'visible') {
            forceLoadAttachImage(win, img, intended);
          } else if (pos === 'hidden') {
            if (!img.__ngaAttachHiddenAt) img.__ngaAttachHiddenAt = now;
            if (now - img.__ngaAttachHiddenAt > 1500) forceLoadAttachImage(win, img, intended);
          }
          continue;
        }
        if (!isNgaAttachRef(raw, win)) continue;
        if (img.complete && img.naturalWidth === 0) handleAttachImageError(win, img);
      } catch (e) { /* ignore */ }
    }
  }

  // 可视化编辑器：站点自己的 onload 消息偶发丢失会导致 iframe 永久白屏。
  // 这里监听 iframe 是否有响应；若一直没响应就由脚本重新补发初始化消息（可重复发送）。
  const EDITOR_VAR_NAMES = ('__NOW __CACHE_PATH __IMG_BASE __IMGPATH __IMG_STYLE __COMMONRES_PATH __BBSURL ' +
    '__ATTACH_BASE __ATTACH_BASE_UPLOAD __ATTACH_BASE_UPLOAD_SEC __ATTACH_BASE_VIEW __ATTACH_BASE_VIEW_SEC ' +
    '__RES_BASE __RES_BASE_SEC __CURRENT_FID __CURRENT_F_BIT __JSBASE __CSSBASE __UICON_BASE').split(' ');

  function buildEditorVars(win) {
    let vv = '';
    for (let i = 0; i < EDITOR_VAR_NAMES.length; i++) {
      const name = EDITOR_VAR_NAMES[i];
      let val = '';
      try { val = win[name]; } catch (e) { val = ''; }
      vv += name + '=' + JSON.stringify(val == null ? '' : String(val)) + ';';
    }
    return vv;
  }

  function getEditorFrame(pf) {
    try { return (pf && pf.o_wysiwyg_editor) || null; } catch (e) { return null; }
  }

  function isEditorOpen(pf) {
    try { return !!(pf && pf.o_wysiwyg_editor_sw && pf.o_wysiwyg_editor_sw._open); } catch (e) { return false; }
  }

  // 判断一条 message 事件是否确实来自可视化编辑器 iframe：
  // 优先比较 WindowProxy；沙箱包装导致引用不相等时退回比较 iframe src 的 origin。
  function isEditorMessageSource(win, pf, e) {
    const f = getEditorFrame(pf);
    if (!f) return false;
    let sameSource = true;
    try {
      if (e.source && f.contentWindow && e.source !== f.contentWindow) sameSource = false;
    } catch (err) { sameSource = true; }
    if (sameSource) return true;
    try {
      const src = f.src || '';
      const srcOrigin = src ? new win.URL(src, win.location.href).origin : '';
      return !!(srcOrigin && e.origin === srcOrigin);
    } catch (err) { return false; }
  }

  // 编辑器 iframe 内部（img4.nga.cn / ubbeditor_v2）也会被 @match 命中。
  // 这里做两件只属于编辑器内部的事，避免把发帖页/读帖页的扫描逻辑带进 iframe：
  // 1) 防止站点每次 loadContentFromParentFrame 都重复 sceditor.create，产生多个编辑器实例；
  // 2) 修正 SCEditor [size=130%] 回写时被换算成 px 再四舍五入的问题（130% -> 140% -> 150%）。
  function isEditorShellDoc(win, doc) {
    try {
      if (!win || !doc) return false;
      if (win.top === win) return false;
      if (doc.getElementById('nbWysiwyg')) return true;
      if (win.sceditor && typeof win.sceditor.create === 'function') return true;
      const path = String((win.location && win.location.pathname) || '');
      if (/\/ubbeditor/i.test(path)) return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  function notifyParentEditorReady(win) {
    try {
      if (win.parent && win.parent !== win) {
        win.parent.postMessage('ngaAutoEditorReady null 1', '*');
      }
    } catch (e) { /* ignore */ }
  }

  // 保留 SCEditor 的 [size=...] 原值：内联 style.fontSize（如 130%）优先，
  // 只有没有显式写法时才按原来的 px 换算兜底。
  function patchEditorSizeFormat(win) {
    try {
      const sc = win.sceditor;
      const fmts = sc && sc.formats && sc.formats.bbcode;
      if (!fmts || typeof fmts.set !== 'function') return false;
      if (fmts.__ngaSizePatched) return true;
      fmts.__ngaSizePatched = true;
      fmts.set('size', {
        format: function (element, content) {
          let fontSize = '';
          try { fontSize = element && element.getAttribute ? (element.getAttribute('size') || '') : ''; } catch (e) { fontSize = ''; }
          let size = '100%';
          if (fontSize) {
            size = fontSize;
          } else {
            let inline = '';
            try { inline = element && element.style ? String(element.style.fontSize || '').trim() : ''; } catch (e) { inline = ''; }
            if (inline) {
              size = inline;
            } else {
              let computed = '';
              try { computed = win.getComputedStyle(element).fontSize || ''; } catch (e) { computed = ''; }
              if (computed && computed.indexOf('px') !== -1) {
                let px = parseInt(computed, 10);
                if (px > 20) px = 20;
                if (px < 13) px = 13;
                size = ((((px - 13) / ((19 - 13) / 5)) | 0) * 10 + 100) + '%';
              } else if (computed) {
                size = computed;
              }
            }
          }
          if (!size || size === '100%') return content;
          return '[size=' + size + ']' + content + '[/size]';
        }
      });
      return true;
    } catch (e) { return false; }
  }

  // 修正「切换编辑区域大小」(setheight) 的首次点击失效：
  // 站点原逻辑用 this.height() > 600（SCEditor 容器高度）决定发送 500 还是 800。
  // 当 iframe 初始高度仍是 50em（例如站点初始 height 消息在脚本就绪前丢失/被 origin 校验拒绝），
  // 或容器高度与 iframe 视口高度不一致时，会一直算出同一个目标高度，点按钮看起来没反应。
  // 编辑器内部脚本直接按 iframe 视口实际高度决定相反档位，并显式向父页面发送高度消息。
  function patchEditorSetHeight(win) {
    try {
      const sc = win.sceditor;
      if (!sc || !sc.command || typeof sc.command.set !== 'function') return false;

      function currentViewportHeight(inst) {
        let h = 0;
        try { h = win.innerHeight || 0; } catch (e) { h = 0; }
        if (!h) {
          try { h = (win.document && win.document.documentElement && win.document.documentElement.clientHeight) || 0; } catch (e) { h = 0; }
        }
        if (!h && inst && typeof inst.height === 'function') {
          try { h = inst.height() || 0; } catch (e) { h = 0; }
        }
        return h;
      }

      function toggleHeight(inst) {
        const cur = currentViewportHeight(inst);
        // 当前高度大于 600 则收缩到 500，否则展开到 800；始终与当前视口高度相反
        const target = cur > 600 ? 500 : 800;
        try {
          if (win.parent && win.parent !== win) {
            let origin = '*';
            try { if (win._ORIGIN) origin = win._ORIGIN; } catch (e) { /* ignore */ }
            win.parent.postMessage('wysiwygEditorReciveHeight null ' + target, origin);
          }
        } catch (e) { /* ignore */ }
      }

      // 已创建的编辑器实例会把 defaultCmds 深拷贝到 inst.commands，
      // 只改全局 command.set 不会影响已建成工具栏；必须同时原位改实例的 commands.setheight。
      function patchInstance(inst) {
        try {
          if (!inst) return false;
          let cmds = inst.commands;
          if (!cmds) return false;
          let cmd = cmds.setheight;
          if (!cmd) {
            cmd = cmds.setheight = {};
          }
          if (cmd.__ngaSetHeightPatched) return true;
          cmd.exec = function () { toggleHeight(inst); };
          cmd.txtExec = function () { toggleHeight(inst); };
          cmd.__ngaSetHeightPatched = true;
          try { inst.__ngaSetHeightPatched = true; } catch (e) { /* ignore */ }
          return true;
        } catch (e) { return false; }
      }

      if (!sc.__ngaSetHeightPatched) {
        sc.__ngaSetHeightPatched = true;
        // 兼容之后新建的实例（构造时会拷贝 defaultCmds）
        sc.command.set('setheight', {
          exec: function () { toggleHeight(this); },
          txtExec: function () { toggleHeight(this); }
        });
      }

      // 兼容 patch 应用前已经创建好的实例（真实页面 document-idle 注入时通常如此）
      try {
        const ta = win.document && win.document.getElementById('nbWysiwyg');
        let inst = ta && ta._sceditor;
        if (!inst && ta && typeof sc.instance === 'function') {
          try { inst = sc.instance(ta); } catch (e) { inst = null; }
        }
        if (inst) patchInstance(inst);
      } catch (e) { /* ignore */ }
      return true;
    } catch (e) { return false; }
  }

  function installEditorShellFixes(win) {
    try {
      const doc = win.document;
      if (!doc) return;
      if (win.__ngaEditorShellPingHooked) {
        try {
          const sc = win.sceditor;
          if (sc && typeof sc.create === 'function') {
            if (!win.__ngaEditorShellPatched) {
              patchEditorSizeFormat(win);
              patchEditorSetHeight(win);
              win.__ngaEditorShellPatched = true;
            }
            const ta = doc.getElementById('nbWysiwyg');
            if (ta && ta._sceditor) notifyParentEditorReady(win);
          }
        } catch (e) { /* ignore */ }
        return;
      }
      win.__ngaEditorShellPingHooked = true;

      // 回应父页面看门狗的 ping：区分“脚本在但编辑器尚未初始化”和“已就绪”
      try {
        win.addEventListener('message', function (e) {
          try {
            const d = typeof e.data === 'string' ? e.data : '';
            if (d.indexOf('ngaAutoEditorPing') !== 0) return;
            let ready = false;
            try {
              const ta = doc.getElementById('nbWysiwyg');
              ready = !!(ta && ta._sceditor);
            } catch (err) { ready = false; }
            if (win.parent && win.parent !== win) {
              win.parent.postMessage('ngaAutoEditorReady null ' + (ready ? '1' : '0'), '*');
            }
          } catch (err) { /* ignore */ }
        });
      } catch (e) { /* ignore */ }

      let tries = 0;
      const install = function () {
        try {
          const sc = win.sceditor;
          if (!sc || typeof sc.create !== 'function') return false;
          if (!sc.__ngaCreateGuarded) {
            sc.__ngaCreateGuarded = true;
            const origCreate = sc.create;
            sc.create = function (textarea, options) {
              let existing = null;
              try { existing = textarea && textarea._sceditor; } catch (e) { existing = null; }
              if (!existing) {
                origCreate.apply(this, arguments);
                try { existing = textarea && textarea._sceditor; } catch (e) { existing = null; }
              }
              // 无论新建还是复用已有实例，都通知父页面编辑器可用；
              // 重复的 loadContentFromParentFrame 只复用实例，不再生成第二个工具栏/编辑区。
              if (existing) {
                try { patchEditorSetHeight(win); } catch (e) { /* ignore */ }
                notifyParentEditorReady(win);
              }
              return undefined;
            };
          }
          patchEditorSizeFormat(win);
          patchEditorSetHeight(win);
          try {
            const ta = doc.getElementById('nbWysiwyg');
            if (ta && ta._sceditor) notifyParentEditorReady(win);
          } catch (e) { /* ignore */ }
          win.__ngaEditorShellPatched = true;
          return true;
        } catch (e) { return false; }
      };
      if (install()) return;
      const iv = win.setInterval(function () {
        tries++;
        if (install() || tries > 40) {
          try { win.clearInterval(iv); } catch (e) { /* ignore */ }
        }
      }, 150);
    } catch (e) { /* ignore */ }
  }

  // 按「内联 !important」写入 iframe 高度：
  // 站点回调只写普通内联样式，一旦页面/其它扩展存在 iframe { height: ... !important }，
  // 普通内联样式会被样式表覆盖，iframe 视觉高度不变；内部 SCEditor 读到的仍是旧高度，
  // 于是每次都算出 500，表现为「切换编辑区域大小」点了没反应。
  // 内联 !important 在层叠里高于样式表 !important，可以稳定压过页面样式。
  function applyEditorFrameHeight(f, h) {
    if (!f) return;
    const px = h + 'px';
    let token = 0;
    try {
      token = (f.__ngaHeightToken || 0) + 1;
      f.__ngaHeightToken = token;
    } catch (e) { token = 0; }
    try {
      if (f.style && typeof f.style.setProperty === 'function') {
        f.style.setProperty('height', px, 'important');
      } else {
        f.style.height = px;
      }
    } catch (e) {
      try { f.style.height = px; } catch (e2) { /* ignore */ }
    }
    // 站点回调可能在本监听之后用 style.height = ... 覆盖（会清掉 important 标记）；
    // 延后一拍再写一次，确保最终生效；若页面用 max-height 夹住高度，一并解除。
    try {
      win.setTimeout(function () {
        try {
          if (!f.style) return;
          if (token && f.__ngaHeightToken !== token) return;
          if (f.style.getPropertyValue('height') !== px || f.style.getPropertyPriority('height') !== 'important') {
            f.style.setProperty('height', px, 'important');
          }
          const rect = f.getBoundingClientRect ? f.getBoundingClientRect() : null;
          const rendered = rect ? rect.height : 0;
          if (rendered > 0 && Math.abs(rendered - h) > 2) {
            f.style.setProperty('max-height', 'none', 'important');
            f.style.setProperty('min-height', '0px', 'important');
          }
        } catch (err) { /* ignore */ }
      }, 0);
    } catch (e) { /* ignore */ }
  }

  // 兜底处理可视化编辑器的「切换编辑区域大小」(setheight)：
  // 站点父页面在 wysiwygEditorReciveHeight 回调里会校验 iframe origin 是否等于 __IMG_BASE，
  // 两者不一致（如编辑器 iframe 换了域名/协议）时高度消息会被直接丢弃，按钮看起来就失效了。
  function markEditorOpened(win) {
    try {
      win.__ngaWysiwygOpenedAt = Date.now();
      if (win.__ngaHeightState) {
        win.__ngaHeightState.base = 0;
        win.__ngaHeightState.inited = false;
      }
    } catch (e) { /* ignore */ }
  }

  function installEditorHeightFallback(win) {
    if (win.__ngaEditorHeightHooked) return;
    win.__ngaEditorHeightHooked = true;
    if (!win.__ngaHeightState) win.__ngaHeightState = { base: 0, inited: false, lastMsgAt: 0 };
    try {
      win.addEventListener('message', function (e) {
        try {
          const data = typeof e.data === 'string' ? e.data : '';
          // 兼容站点拼写 Recive 以及未来可能的 Receive 变体
          if (!/^wysiwygEditor(?:Recive|Receive)Height\b/.test(data.trim())) return;
          let pf;
          try { pf = win.postfunc; } catch (err) { return; }
          const f = getEditorFrame(pf);
          if (!f) return;
          // 有些脚本管理器沙箱会包装 WindowProxy，引用可能不相等；
          // 此时退回校验消息来源 origin 是否与编辑器 iframe 的 src 同源
          if (!isEditorMessageSource(win, pf, e)) return;
          const parts = data.trim().split(/\s+/);
          const h = parseInt(parts[parts.length - 1], 10) || 0;
          if (h <= 0 || h > 5000) return;

          const st = win.__ngaHeightState || (win.__ngaHeightState = { base: 0, inited: false, lastMsgAt: 0 });
          const now = Date.now();
          const justOpened = now - (win.__ngaWysiwygOpenedAt || 0) < 2500;
          // 打开/重新打开编辑器时，编辑器会先发一次默认 500 的初始化高度；
          // 把这个消息当作初始值记录，不要误判成“点击后高度没变”。
          // 连续极短时间内重复的初始化 500/800 也不触发翻转。
          const duplicateInit = justOpened && h === 500 && st.inited && st.base === 500 && st.lastMsgAt && now - st.lastMsgAt < 600;
          if ((justOpened && h === 500 && !st.inited) || duplicateInit) {
            applyEditorFrameHeight(f, 500);
            st.base = 500;
            st.inited = true;
            st.lastMsgAt = now;
            return;
          }
          // 首次监听时未捕获到初始化消息，按当前 iframe 实际渲染高度初始化基准
          if (!st.base) {
            try {
              const r = f.getBoundingClientRect ? f.getBoundingClientRect() : null;
              if (r && r.height > 0) st.base = Math.round(r.height);
            } catch (err) { /* ignore */ }
          }
          let target = h;
          // 站点原命令按容器高度判断目标；当容器高度与 iframe 视口不一致时，
          // 首次点击可能发出与当前高度相同的目标（视觉无变化）。
          // 这里若发现目标与上一次实际高度相同，直接切到相反的档位，保证第一次点击也生效。
          if (st.base && Math.abs(st.base - h) <= 8) {
            target = h > 600 ? 500 : 800;
            log('编辑区域高度未变化，已自动切换为 ' + target + 'px');
          }
          applyEditorFrameHeight(f, target);
          st.base = target;
          st.inited = true;
          st.lastMsgAt = now;
        } catch (err) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }
  }

  function sendEditorBootstrap(win, pf) {
    const f = getEditorFrame(pf);
    if (!f || !f.contentWindow) return false;
    let content = '';
    try { content = (pf.o_content && typeof pf.o_content.value === 'string') ? pf.o_content.value : ''; } catch (e) { content = ''; }
    try {
      if (!content && pf.o_focus_content && typeof pf.o_focus_content.value === 'string') content = pf.o_focus_content.value;
    } catch (e) { /* ignore */ }
    let smiles = {};
    try { if (win.ubbcode && win.ubbcode.smiles) smiles = win.ubbcode.smiles; } catch (e) { smiles = {}; }
    try {
      f.contentWindow.postMessage('setVarFromParentFrame null ' + buildEditorVars(win), '*');
      f.contentWindow.postMessage('setSmilesFromParentFrame null ' + JSON.stringify(smiles), '*');
      f.contentWindow.postMessage('loadContentFromParentFrame null ' + content, '*');
      return true;
    } catch (e) { return false; }
  }

  function hookWysiwygToggle(win) {
    let pf;
    try { pf = win.postfunc; } catch (e) { return; }
    const sw = pf && pf.o_wysiwyg_editor_sw;
    if (!sw || sw.__ngaWysiwygHooked) return;
    sw.__ngaWysiwygHooked = true;

    const st = { alive: false, timer: 0, attempts: 0, startedAt: 0, pingAt: 0, gotPong: false };

    function stop() {
      if (st.timer) {
        try { clearTimeout(st.timer); } catch (e) { /* ignore */ }
        st.timer = 0;
      }
    }

    function schedule(fn, ms) {
      stop();
      st.timer = setTimeout(fn, ms);
    }

    function markAlive() {
      if (st.alive) return;
      st.alive = true;
      stop();
      log('可视化编辑器已就绪');
    }

    // 编辑器就绪信号：
    // - 编辑器内部脚本在 sceditor.create 时回传 ngaAutoEditorReady；
    // - 站点/编辑器自身回传 wysiwygEditor* 消息。
    // 不再主动发送 returnContentToParent 探测，避免编辑器尚未初始化时在 iframe 内抛错，
    // 或在正文加载完成前把空/旧内容写回父页面文本框。
    try {
      win.addEventListener('message', function (e) {
        try {
          if (!isEditorOpen(pf)) return;
          const data = typeof e.data === 'string' ? e.data : '';
          if (data.indexOf('wysiwygEditor') !== 0 && data.indexOf('ngaAutoEditorReady') !== 0) return;
          if (!isEditorMessageSource(win, pf, e)) return;
          if (data.indexOf('ngaAutoEditorReady') === 0) {
            st.gotPong = true;
            if (/\s0\s*$/.test(data)) {
              // 编辑器内部脚本在，但站点初始化消息还没到：由父页面补发一次初始化
              if (st.attempts < 3) {
                st.attempts++;
                sendEditorBootstrap(win, pf);
                log('可视化编辑器未初始化，已补发正文（第 ' + st.attempts + ' 次）');
              }
            } else {
              markAlive();
            }
            return;
          }
          if (data.indexOf('wysiwygEditor') === 0) markAlive();
        } catch (err) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }

    function ping() {
      const f = getEditorFrame(pf);
      if (!f || !f.contentWindow) return;
      try { f.contentWindow.postMessage('ngaAutoEditorPing null', '*'); } catch (e) { /* ignore */ }
    }

    function step() {
      st.timer = 0;
      try {
        if (!isEditorOpen(pf)) { stop(); return; }
        if (st.alive) { stop(); return; }
        const f = getEditorFrame(pf);
        if (!f) {
          if (Date.now() - st.startedAt < 8000) schedule(step, 300); else stop();
          return;
        }
        let src = '';
        try { src = f.src || ''; } catch (e) { src = ''; }
        if (!src || src === 'about:blank') {
          if (Date.now() - st.startedAt < 10000) schedule(step, 300); else stop();
          return;
        }
        const now = Date.now();
        if (!st.gotPong || now - st.pingAt > 700) {
          st.pingAt = now;
          ping();
        }
        // 编辑器内部脚本不在（如被注入策略限制）时，只在 iframe 加载后等待 4 秒；
        // 在的情形由 ping/pong 与 ready 消息快速结束。
        if (now - st.startedAt > 6000) {
          stop();
          log('可视化编辑器未响应，请手动点击“切换可视化编辑器”重试');
          return;
        }
        schedule(step, 300);
      } catch (err) { stop(); }
    }

    function startCheck(delay) {
      try { attachLoad(getEditorFrame(pf)); } catch (e) { /* ignore */ }
      st.alive = false;
      st.attempts = 0;
      st.startedAt = Date.now();
      st.pingAt = 0;
      st.gotPong = false;
      schedule(step, delay == null ? 250 : delay);
    }

    // iframe 加载完成后确认一次：若站点 onload 没发出初始化消息（白屏），由脚本补发
    function attachLoad(ed) {
      if (!ed || ed.__ngaWysiwygLoadHooked) return;
      ed.__ngaWysiwygLoadHooked = true;
      ed.addEventListener('load', function () {
        try {
          if (isEditorOpen(pf)) {
            markEditorOpened(win);
            startCheck(350);
          }
        } catch (e) { /* ignore */ }
      });
    }
    try { attachLoad(getEditorFrame(pf)); } catch (e) { /* ignore */ }

    // 捕获阶段监听点击，确保拿到切换前的状态
    sw.addEventListener('click', function () {
      try {
        if (!sw._open) {
          markEditorOpened(win);
          // 即将打开：等站点处理器把 _open 置 1、src 设好后开始检查
          setTimeout(function () {
            try {
              if (isEditorOpen(pf)) startCheck(250);
            } catch (e) { /* ignore */ }
          }, 0);
        } else {
          stop();
          st.alive = false;
        }
      } catch (e) { /* ignore */ }
    }, true);

    // 页面可能已经自动切到可视化编辑器（脚本挂载前就触发了点击），补一次检查
    try {
      if (isEditorOpen(pf)) {
        markEditorOpened(win);
        startCheck(350);
      }
    } catch (e) { /* ignore */ }
  }

  const CONFIRM_BYPASS_ATTR = 'data-nga-bypass-confirm';
  // 删除附件成功后站点会 alert('操作成功 图片缓存将在数分钟内删除')，这里一并静默
  const DELETE_OK_ALERT_RE = /图片缓存.*删除|操作成功\s*图片缓存/;
  const DELETE_RELATED_ALERT_RE = /删除|附件|操作成功|图片缓存/;
  // 服务端图片处理报错（如动图 WebP 触发 GD 的 gd-webp cannot allocate temporary buffer）：
  // 站点上传回调会 alert 这类报错并阻塞页面，脚本自己的恢复流程会给出更准确的提示或自动重试，这里直接吞掉
  const SERVER_IMG_ALERT_RE = /gd-webp|cannot allocate temporary buffer|服务器错误[，,]?\s*请报告管理员/;

  function isDialogBypassActive(win) {
    try {
      const v = win.document.documentElement.getAttribute(CONFIRM_BYPASS_ATTR);
      if (!v) return false;
      if (v === '1') return true;
      return Number(v) > Date.now();
    } catch (e) { return false; }
  }

  // 在页面上下文里包一层 window.confirm / window.alert：
  // 批删期间 confirm 直接放行；删除相关 alert 改为非阻断式消息条
  function installDialogBypass(win) {
    if (win.__ngaDialogBypassInstalled) return;
    win.__ngaDialogBypassInstalled = true;
    try {
      win.__ngaAutoToastBridge = function (msg, type) { showToast(win, msg, type); };
    } catch (e) { /* ignore */ }
    try {
      const doc = win.document;
      const s = doc.createElement('script');
      s.textContent = '(function(){ if (window.__ngaDialogBypassPage) return; window.__ngaDialogBypassPage = 1;' +
        ' var ATTR = "' + CONFIRM_BYPASS_ATTR + '";' +
        ' var OK_RE = ' + DELETE_OK_ALERT_RE.toString() + ';' +
        ' var DEL_RE = ' + DELETE_RELATED_ALERT_RE.toString() + ';' +
        ' var SVR_RE = ' + SERVER_IMG_ALERT_RE.toString() + ';' +
        ' var active = function(){ try { var v = document.documentElement && document.documentElement.getAttribute(ATTR);' +
        '  return !!(v && (v === "1" || Number(v) > Date.now())); } catch (e) { return false; } };' +
        ' var oc = window.confirm;' +
        ' window.confirm = function(msg){ if (active()) return true; return oc ? oc.call(window, msg) : true; };' +
        ' var oa = window.alert;' +
        ' window.alert = function(msg){ try { var s = String(msg);' +
        '  if (SVR_RE.test(s)) { return; }' +
        '  if (OK_RE.test(s) || (active() && DEL_RE.test(s))) {' +
        '   try { if (typeof window.__ngaAutoToastBridge === "function") window.__ngaAutoToastBridge(s, OK_RE.test(s) ? "success" : "error"); } catch (e2) {}' +
        '   return;' +
        '  } } catch (e) {} return oa ? oa.call(window, msg) : undefined; };' +
        ' })();';
      (doc.head || doc.documentElement).appendChild(s);
      if (s.parentNode) s.parentNode.removeChild(s);
    } catch (e) { /* CSP 等异常时退回直接改 confirm/alert */ }
    try {
      if (!win.__ngaDialogBypassDirect) {
        win.__ngaDialogBypassDirect = true;
        const origConfirm = win.confirm;
        const origAlert = win.alert;
        win.confirm = function () {
          if (isDialogBypassActive(win)) return true;
          return origConfirm ? origConfirm.apply(win, arguments) : true;
        };
        win.alert = function (msg) {
          try {
            const s = String(msg);
            if (SERVER_IMG_ALERT_RE.test(s)) {
              log('已拦截站点原生报错弹窗：' + s);
              return undefined;
            }
            if (DELETE_OK_ALERT_RE.test(s)) {
              showToast(win, s, 'success');
              return undefined;
            }
            if (isDialogBypassActive(win) && DELETE_RELATED_ALERT_RE.test(s)) {
              showToast(win, s, 'error');
              return undefined;
            }
          } catch (e) { /* ignore */ }
          return origAlert ? origAlert.apply(win, arguments) : undefined;
        };
      }
    } catch (e) { /* ignore */ }
  }

  // 发帖/回复/编辑防重复提交：
  // 可视化编辑器提交、Ctrl+Enter、按钮急点等路径可能在短时间内对 /post.php 投递两次相同请求，
  // 第二次会被站点防刷拦截并提示「你所在的网络于 XX 秒后方可发言」。这里在请求层去重：
  // 同一份发帖内容在短时间内重复提交时不再向站点发第二次请求。
  const POST_DEDUPE_PENDING_MS = 8000;
  const POST_DEDUPE_OK_MS = 10000;
  const POST_SUBMIT_TIMEOUT_MS = 15000;
  const POST_GUARD_FLAG = 'DUPLICATE_BLOCKED';

  function getPostRequestInfo(req) {
    try {
      const u = req && req.u;
      if (!u) return null;
      let url = '';
      let data = null;
      if (typeof u === 'string') {
        url = u;
        data = req.a && typeof req.a === 'object' ? req.a : null;
      } else if (typeof u === 'object' && typeof u.u === 'string') {
        url = u.u;
        data = (u.a && typeof u.a === 'object') ? u.a : (req.a && typeof req.a === 'object' ? req.a : null);
      }
      if (!url || !/\/post\.php(?:[?#]|$)/i.test(url)) return null;
      if (!data || typeof data !== 'object' || data.action == null) return null;
      return { url: url, data: data };
    } catch (e) {
      return null;
    }
  }

  function postSubmitKey(data) {
    const keys = ['action', 'fid', 'tid', 'pid', 'stid', 'post_subject', 'post_content',
      'attachments', 'attachments_check', 'newvote', 'newvote_type', 'other_data'];
    let s = '';
    for (let i = 0; i < keys.length; i++) {
      let v = data[keys[i]];
      if (v === undefined || v === null) v = '';
      s += String(v) + '\u0001';
    }
    return s;
  }

  function isPostSuccessResponse(d) {
    try {
      return !!(d && d.data && d.data.__MESSAGE && !d.data.__MESSAGE[0]);
    } catch (e) {
      return false;
    }
  }

  function installPostSubmitGuard(win) {
    if (!win || win.__ngaPostGuardInstalled) return;
    let nuke;
    try { nuke = win.__NUKE; } catch (e) { nuke = null; }
    if (!nuke || typeof nuke.doRequest !== 'function') return;
    win.__ngaPostGuardInstalled = true;
    const origDoRequest = nuke.doRequest;
    nuke.doRequest = function (req) {
      let info = null;
      try { info = getPostRequestInfo(req); } catch (e) { info = null; }
      if (!info || !req || typeof req.f !== 'function') {
        return origDoRequest.apply(this, arguments);
      }
      const isModify = String(info.data.action || '') === 'modify';
      // 编辑已有帖子（action=modify）完全交给站点原逻辑：不包裹回调、不挂看门狗、不做去重。
      // NGA 主楼编辑（尤其带图片）常会进入平台审核，响应可能很慢；任何客户端改写都可能
      // 吞掉迟到的真实成功回调，让页面停在旧状态或被误判失败。
      if (isModify) {
        return origDoRequest.apply(this, arguments);
      }
      try {
        const now = Date.now();
        const key = postSubmitKey(info.data);
        const prev = win.__ngaLastPostSubmit;
        // 编辑已有帖子（action=modify）不做去重拦截，但仍挂超时看门狗；
        // 新帖/回复在短时间内重复提交时才去重。
        if (!isModify && prev && prev.key === key) {
          const age = now - (prev.at || 0);
          const stillPending = prev.status === 'pending' && age <= POST_DEDUPE_PENDING_MS;
          const alreadyOk = prev.status === 'ok' && age <= POST_DEDUPE_OK_MS;
          if (stillPending || alreadyOk) {
            const msg = alreadyOk ? '已忽略重复提交，帖子此前已发送成功' : '提交仍在进行中，请稍候再试';
            log('拦截重复的发帖请求（' + (alreadyOk ? '上次已提交成功' : '上次仍在提交中') + '）');
            try { showToast(win, msg, 'info'); } catch (e) { /* ignore */ }
            try {
              req.f.call(win, { data: { __MESSAGE: [POST_GUARD_FLAG, msg] } });
            } catch (e) { /* ignore */ }
            return undefined;
          }
        }
        const state = { key: key, at: now, status: 'pending' };
        if (!isModify) win.__ngaLastPostSubmit = state;
        state.expireTimer = win.setTimeout(function () {
          try { if (state.status === 'pending') state.status = 'err'; } catch (e) { /* ignore */ }
        }, POST_DEDUPE_PENDING_MS + 500);
        const origF = req.f;
        let finished = false;
        req.f = function (d) {
          if (finished) return true;
          finished = true;
          try {
            if (state.expireTimer) win.clearTimeout(state.expireTimer);
            if (state.watchdogTimer) win.clearTimeout(state.watchdogTimer);
            state.at = Date.now();
            state.status = isPostSuccessResponse(d) ? 'ok' : 'err';
          } catch (e) { /* ignore */ }
          return origF.apply(this, arguments);
        };
        // 提交长时间无响应时只解锁按钮并提示，不伪造回调、不吞掉迟到的真实响应：
        // 否则服务器稍后返回成功时，真实回调会因 finished=true 被丢弃，界面与站点状态不一致。
        state.watchdogTimer = win.setTimeout(function () {
          if (finished) return;
          try { if (req.b) { req.b.disabled = false; req.b.__submiting = false; } } catch (e) { /* ignore */ }
          try { showToast(win, '提交等待较久，已解锁按钮；如服务器稍后返回仍会正常处理。带图片时请确认附件已全部上传', 'warn'); } catch (e) { /* ignore */ }
        }, POST_SUBMIT_TIMEOUT_MS);
      } catch (e) { /* ignore */ }
      return origDoRequest.apply(this, arguments);
    };
  }

  const DEL_QUEUE_KEY = 'nga-attach-del-queue-v1';
  const DEL_QUEUE_TTL_MS = 24 * 60 * 60 * 1000;
  const DEL_TIMEOUT_MS = 10000;
  const DEL_MAX_TRIES = 3;
  const DEL_MAX_TOTAL_ATTEMPTS = 8;
  const DEL_GONE_RE = /附件[^，。；]*不存在|不存在[^，。；]*附件|附件[^，。；]*(?:已删|已被删)|已被删除|已删除过|无效的附件|没有找到[^，。；]*附件/;

  function deleteTaskKey(task) {
    const d = (task && task.data) || {};
    return String(d.tid) + ':' + String(d.pid) + ':' + String(d.aid);
  }

  function sanitizeDeleteTask(task) {
    const data = {};
    const src = task.data || {};
    for (const k in src) {
      if (Object.prototype.hasOwnProperty.call(src, k)) data[k] = src[k];
    }
    return { url: String(task.url || ''), data: data, ts: task.ts || Date.now(), attempts: task.attempts || 0 };
  }

  function readDeleteQueue(win) {
    try {
      const raw = win.localStorage.getItem(DEL_QUEUE_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      const now = Date.now();
      const out = [];
      for (let i = 0; i < arr.length; i++) {
        const t = arr[i];
        if (!t || !t.url || !t.data || t.data.__lib !== 'del_attach') continue;
        if (now - (t.ts || 0) > DEL_QUEUE_TTL_MS) continue;
        out.push(sanitizeDeleteTask(t));
      }
      return out;
    } catch (e) { return []; }
  }

  function writeDeleteQueue(win, list) {
    try {
      if (!list || !list.length) win.localStorage.removeItem(DEL_QUEUE_KEY);
      else win.localStorage.setItem(DEL_QUEUE_KEY, JSON.stringify(list.map(sanitizeDeleteTask)));
    } catch (e) { /* ignore */ }
  }

  function enqueueDeleteTasks(win, tasks) {
    const list = readDeleteQueue(win);
    const seen = {};
    for (let i = 0; i < list.length; i++) seen[deleteTaskKey(list[i])] = true;
    let changed = false;
    for (let i = 0; i < tasks.length; i++) {
      const key = deleteTaskKey(tasks[i]);
      if (seen[key]) continue;
      seen[key] = true;
      list.push(sanitizeDeleteTask(tasks[i]));
      changed = true;
    }
    if (changed) writeDeleteQueue(win, list);
  }

  function markDeleteTaskAttempt(win, task) {
    const list = readDeleteQueue(win);
    const key = deleteTaskKey(task);
    for (let i = 0; i < list.length; i++) {
      if (deleteTaskKey(list[i]) === key) {
        list[i].attempts = task.attempts || 0;
        writeDeleteQueue(win, list);
        return;
      }
    }
  }

  function removeDeleteTask(win, task) {
    const key = deleteTaskKey(task);
    const list = readDeleteQueue(win);
    const next = list.filter(function (t) { return deleteTaskKey(t) !== key; });
    if (next.length !== list.length) writeDeleteQueue(win, next);
  }

  function decodeResponseText(win, buf) {
    let text = '';
    try { text = new win.TextDecoder('utf-8').decode(buf); } catch (e) { text = ''; }
    if (!text || text.indexOf('\uFFFD') !== -1) {
      try {
        const t2 = new win.TextDecoder('gb18030').decode(buf);
        if (t2) text = t2;
      } catch (e2) { /* ignore */ }
    }
    return text;
  }

  function nukeValueText(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) {
      const arr = [];
      for (let i = 0; i < v.length; i++) {
        const t = nukeValueText(v[i]);
        if (t) arr.push(t);
      }
      return arr.join('；');
    }
    if (typeof v === 'object') {
      const arr = [];
      for (const k in v) {
        if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
        const t = nukeValueText(v[k]);
        if (t) arr.push(t);
      }
      return arr.join('；');
    }
    return '';
  }

  function parseDeleteResult(status, text) {
    if (status < 200 || status >= 300) {
      return { ok: false, retryable: status === 408 || status === 429 || status >= 500, message: 'HTTP ' + status };
    }
    let raw = String(text || '').trim();
    if (!raw) return { ok: false, retryable: true, message: '空响应' };
    // 站点返回的是 HTML 包裹的 JS 赋值：
    // <html>...<script>window.script_muti_get_var_store={"data":...} 然后以 script 结束标签收尾
    // 先取赋值右侧、script 结束标签之前的部分，再解析；也兼容纯 JSON / 纯 JS 对象响应
    let s = raw;
    const marker = 'script_muti_get_var_store';
    const mi = s.indexOf(marker);
    if (mi !== -1) {
      s = s.slice(mi + marker.length);
      const eq = s.indexOf('=');
      if (eq !== -1) s = s.slice(eq + 1);
      const end = s.indexOf('<' + '/script>');
      if (end !== -1) s = s.slice(0, end);
    }
    s = s.trim().replace(/;\s*$/, '').trim();
    let obj = null;
    try { obj = JSON.parse(s); } catch (e) { obj = null; }
    if (!obj) {
      try { obj = (new Function('return (' + s + ')'))(); } catch (e2) { obj = null; }
    }
    if (!obj || typeof obj !== 'object') {
      return { ok: false, retryable: false, message: '响应格式异常（可能登录已失效）' };
    }
    if (obj.error) {
      const msg = nukeValueText(obj.error);
      if (DEL_GONE_RE.test(msg)) return { ok: true, gone: true, message: msg };
      return { ok: false, retryable: false, message: msg || '服务器拒绝删除' };
    }
    if (obj.data !== undefined && obj.data !== null) {
      return { ok: true, message: nukeValueText(obj.data) };
    }
    return { ok: false, retryable: false, message: '响应缺少结果字段' };
  }

  function sendDeleteTask(win, task) {
    if (typeof win.fetch !== 'function') {
      return Promise.resolve({ ok: false, retryable: false, message: '浏览器不支持 fetch' });
    }
    const body = new win.URLSearchParams();
    for (const k in task.data) {
      if (Object.prototype.hasOwnProperty.call(task.data, k)) body.append(k, String(task.data[k]));
    }
    let ctrl = null;
    try { ctrl = new win.AbortController(); } catch (e) { ctrl = null; }
    const timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { /* ignore */ } }, DEL_TIMEOUT_MS) : 0;
    let p;
    try {
      p = win.fetch(task.url, {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: body.toString(),
        signal: ctrl ? ctrl.signal : undefined
      });
    } catch (e) {
      if (timer) clearTimeout(timer);
      return Promise.resolve({ ok: false, retryable: true, message: '请求创建失败' });
    }
    return p.then(function (resp) {
      return resp.arrayBuffer().then(function (buf) {
        return parseDeleteResult(resp.status, decodeResponseText(win, buf));
      }, function () {
        return { ok: false, retryable: true, message: '读取响应失败' };
      });
    }, function (err) {
      const timeout = err && (err.name === 'AbortError' || /abort/i.test(String(err)));
      return { ok: false, retryable: true, message: timeout ? '请求超时' : '网络错误' };
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      return res;
    });
  }

  function waitMs(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function runDeleteTask(win, task, opts) {
    opts = opts || {};
    const track = opts.trackStorage !== false;
    const maxTries = opts.maxTries || DEL_MAX_TRIES;
    let tries = 0;
    function next() {
      tries++;
      task.attempts = (task.attempts || 0) + 1;
      if (track) markDeleteTaskAttempt(win, task);
      return sendDeleteTask(win, task).then(function (res) {
        if (res.ok) {
          if (track) removeDeleteTask(win, task);
          return { ok: true, task: task, message: res.message || '' };
        }
        const canRetry = res.retryable &&
          tries < maxTries &&
          (task.attempts || 0) < DEL_MAX_TOTAL_ATTEMPTS &&
          (Date.now() - (task.ts || Date.now())) < DEL_QUEUE_TTL_MS;
        if (canRetry) {
          return waitMs(tries === 1 ? 500 : 1500).then(next);
        }
        if (track) removeDeleteTask(win, task);
        return { ok: false, task: task, message: res.message || '删除失败' };
      });
    }
    return next();
  }

  function findAttachRow(btn) {
    let el = btn;
    let list = null;
    try { list = btn && btn.closest ? btn.closest('#uploadedattach') : null; } catch (e) { list = null; }
    try {
      while (el && el.nodeType === 1) {
        if (el.classList && el.classList.contains('row2c1')) return el;
        if (list && el.parentNode === list) return el;
        el = el.parentNode;
      }
    } catch (e) { /* ignore */ }
    return null;
  }

  function restoreDetachedRow(info) {
    if (!info || !info.row || !info.parent) return;
    if (info.row.parentNode) return;
    let ref = info.next;
    while (ref && ref.parentNode !== info.parent) ref = ref.nextSibling;
    try { info.parent.insertBefore(info.row, ref || null); } catch (e) {
      try { info.parent.appendChild(info.row); } catch (e2) { /* ignore */ }
    }
  }

  function markRowPending(row) {
    if (!row) return;
    try {
      row.setAttribute('data-nga-deleting', '1');
      row.style.opacity = '0.45';
      row.style.outline = '';
      const b = row.querySelector('button.deleteAttach');
      if (b) {
        b.disabled = true;
        b.style.cursor = 'wait';
        if (/^删除失败/.test(b.title || '')) b.title = '点击删除该附件';
      }
      const cb = row.__ngaDelCheck;
      if (cb) cb.disabled = true;
    } catch (e) { /* ignore */ }
  }

  function clearRowPending(row) {
    if (!row) return;
    try {
      row.removeAttribute('data-nga-deleting');
      row.style.opacity = '';
      const b = row.querySelector('button.deleteAttach');
      if (b) {
        b.disabled = false;
        b.style.cursor = '';
      }
    } catch (e) { /* ignore */ }
  }

  function clearRowFailure(row) {
    if (!row) return;
    try {
      row.style.outline = '';
      const b = row.querySelector('button.deleteAttach');
      if (b && /^删除失败/.test(b.title || '')) b.title = '点击删除该附件';
    } catch (e) { /* ignore */ }
  }

  // ---------- 附件勾选（只批量删除勾选项） ----------

  function getDeletableRows(doc) {
    const rows = [];
    let wrap;
    try { wrap = doc.getElementById('uploadedattach'); } catch (e) { return rows; }
    if (!wrap) return rows;
    let buttons;
    try { buttons = wrap.querySelectorAll('button.deleteAttach'); } catch (e) { return rows; }
    for (let i = 0; i < buttons.length; i++) {
      const row = findAttachRow(buttons[i]);
      if (row && rows.indexOf(row) === -1) rows.push(row);
    }
    return rows;
  }

  function rowDelIdentity(row) {
    let img = '';
    let txt = '';
    try {
      const im = row.querySelector('img');
      img = im ? (im.getAttribute('src') || '') : '';
    } catch (e) { /* ignore */ }
    try { txt = (row.textContent || '').replace(/\s+/g, ' ').slice(0, 120); } catch (e2) { /* ignore */ }
    return img + '|' + txt;
  }

  function ensureRowCheckbox(win, doc, row) {
    const identity = rowDelIdentity(row);
    let cb = row.__ngaDelCheck;
    if (!cb || cb.nodeType !== 1 || cb.parentNode !== row) {
      try {
        cb = doc.createElement('input');
        cb.type = 'checkbox';
        cb.className = DEL_CHECK_CLASS;
        cb.setAttribute('data-nga-auto-upload', 'del-check');
        cb.setAttribute('aria-label', '选择该附件');
        cb.title = '勾选后点击右下角「批量删除所选」仅删除选中的附件';
        cb.style.cssText = 'position:absolute;left:3px;top:3px;width:16px;height:16px;margin:0;z-index:2;cursor:pointer;accent-color:#3a8ee6;';
        row.appendChild(cb);
        row.__ngaDelCheck = cb;
        row.__ngaDelIdentity = identity;
        if (!row.style.position) row.style.position = 'relative';
        cb.addEventListener('click', function (e) {
          try { e.stopPropagation(); } catch (err) { /* ignore */ }
        });
        cb.addEventListener('change', function () {
          try {
            if (win.__ngaBatchDeleteRunning) {
              cb.checked = !!row.__ngaDelWasChecked;
              return;
            }
            if (cb.checked) clearRowFailure(row);
            updateSelectionUI(win, doc);
          } catch (err) { /* ignore */ }
        });
        cb.addEventListener('click', function () {
          try { row.__ngaDelWasChecked = cb.checked; } catch (err) { /* ignore */ }
        });
        row.__ngaDelWasChecked = cb.checked;
      } catch (e) {
        return null;
      }
    } else if (row.__ngaDelIdentity !== identity) {
      // 站点复用附件行（例如上传排队行转正式附件）：重置勾选，避免误删新附件
      row.__ngaDelIdentity = identity;
      cb.checked = false;
      row.__ngaDelWasChecked = false;
    }
    return cb;
  }

  function syncAttachmentSelection(win, doc) {
    let rows = [];
    try { rows = getDeletableRows(doc); } catch (e) { rows = []; }
    const rowSet = new Set(rows);
    let existing = [];
    try { existing = doc.querySelectorAll('input.' + DEL_CHECK_CLASS); } catch (e) { existing = []; }
    for (let i = 0; i < existing.length; i++) {
      const cb = existing[i];
      const row = cb.parentNode;
      if (!row || !rowSet.has(row)) {
        try { if (row && row.__ngaDelCheck === cb) row.__ngaDelCheck = null; } catch (e) { /* ignore */ }
        try { if (cb.parentNode) cb.parentNode.removeChild(cb); } catch (e2) { /* ignore */ }
      }
    }
    for (let i = 0; i < rows.length; i++) ensureRowCheckbox(win, doc, rows[i]);
    updateSelectionUI(win, doc, rows);
  }

  function updateSelectionUI(win, doc, rowsArg) {
    let rows = rowsArg;
    if (!rows) {
      try { rows = getDeletableRows(doc); } catch (e) { rows = []; }
    }
    const running = !!win.__ngaBatchDeleteRunning;
    let total = 0;
    let selected = 0;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const cb = row.__ngaDelCheck;
      if (!cb) continue;
      const pending = row.getAttribute('data-nga-deleting') === '1';
      const disabled = running || pending;
      if (cb.disabled !== disabled) cb.disabled = disabled;
      if (pending) continue;
      total++;
      if (cb.checked) selected++;
    }
    const wrap = doc.getElementById(SELECT_ALL_WRAP_ID);
    const box = doc.getElementById(SELECT_ALL_BOX_ID);
    const txt = doc.getElementById(SELECT_ALL_TEXT_ID);
    const delBtn = doc.getElementById(DEL_BTN_ID);
    if (wrap) {
      const disp = total > 0 ? '' : 'none';
      if (wrap.style.display !== disp) wrap.style.display = disp;
    }
    if (box) {
      const disabled = running || total === 0;
      if (box.disabled !== disabled) box.disabled = disabled;
      const all = total > 0 && selected === total;
      const some = selected > 0 && selected < total;
      if (box.checked !== all) box.checked = all;
      if (box.indeterminate !== some) box.indeterminate = some;
    }
    if (txt) {
      const t = total > 0 ? ('全选附件 已选 ' + selected + '/' + total) : '全选附件';
      if (txt.textContent !== t) txt.textContent = t;
    }
    if (delBtn && !running) {
      const t = selected > 0 ? ('批量删除所选（' + selected + '）') : DEFAULT_DEL_BTN_TEXT;
      if (delBtn.textContent !== t) delBtn.textContent = t;
      if (delBtn.title !== DEFAULT_DEL_BTN_TITLE) delBtn.title = DEFAULT_DEL_BTN_TITLE;
    }
  }

  function toggleSelectAll(win, checked) {
    const doc = win.document;
    if (win.__ngaBatchDeleteRunning) {
      updateSelectionUI(win, doc);
      return;
    }
    const rows = getDeletableRows(doc);
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (row.getAttribute('data-nga-deleting') === '1') continue;
      const cb = row.__ngaDelCheck;
      if (!cb) continue;
      if (cb.checked !== !!checked) cb.checked = !!checked;
      if (checked) clearRowFailure(row);
    }
    updateSelectionUI(win, doc, rows);
  }

  // 批量删除已上传附件：拦截站点的删除请求改为并行 fetch(keepalive)，不再走站点串行队列
  function batchDeleteAttach(win) {
    const doc = win.document;
    if (win.__ngaBatchDeleteRunning) {
      log('附件正在删除中，请稍候');
      showToast(win, '附件正在删除中，请稍候', 'info');
      return;
    }

    // 先同步勾选框，保证新出现的附件行也有可勾选状态
    syncAttachmentSelection(win, doc);
    let rows = [];
    try { rows = getDeletableRows(doc); } catch (e) { rows = []; }
    if (!rows.length) {
      log('没有可批量删除的附件（只有已发布主题的附件支持删除）');
      showToast(win, '没有可批量删除的附件（只有已发布主题的附件支持删除）', 'warn');
      return;
    }

    const items = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.getAttribute('data-nga-deleting') === '1') continue;
      const cb = row.__ngaDelCheck;
      if (!cb || !cb.checked) continue;
      const btn = row.querySelector('button.deleteAttach');
      if (!btn || btn.disabled) continue;
      items.push({ btn: btn, row: row, parent: row.parentNode, next: row.nextSibling, checkbox: cb });
    }
    if (!items.length) {
      log('未勾选任何附件，取消批量删除');
      showToast(win, '请先勾选要删除的附件（可点「全选附件」）', 'warn');
      return;
    }

    const nuke = win.__NUKE;
    if (!nuke || typeof nuke.doPost !== 'function') {
      log('未找到站点删除接口，无法批量删除');
      showToast(win, '未找到站点删除接口，无法批量删除', 'error');
      return;
    }

    // 删除前二次确认：可取消，未确认不发送任何删除请求
    let confirmed = false;
    try {
      confirmed = win.confirm('确定要删除已勾选的 ' + items.length + ' 个附件吗？\n未勾选的附件会保留，删除后无法恢复。');
    } catch (e) { confirmed = false; }
    if (!confirmed) {
      log('已取消批量删除');
      showToast(win, '已取消删除附件', 'info');
      return;
    }

    win.__ngaBatchDeleteRunning = true;
    installDialogBypass(win);
    const root = doc.documentElement;
    const origDoPost = nuke.doPost;
    let capture = null;
    const tasks = [];
    try {
      nuke.doPost = function (req) {
        try {
          let rawUrl = null;
          let rawData = null;
          if (req) {
            if (typeof req.u === 'string' && req.a && typeof req.a === 'object') {
              rawUrl = req.u;
              rawData = req.a;
            } else if (req.u && typeof req.u === 'object' && req.u.a && typeof req.u.a === 'object') {
              rawUrl = req.u.u;
              rawData = req.u.a;
            }
          }
          if (rawData && rawData.__lib === 'del_attach' && rawData.__act === 'del_attach') {
            let url = '';
            try { url = new win.URL(String(rawUrl || ''), win.location.href).href; } catch (e) { url = String(rawUrl || ''); }
            const data = {};
            for (const k in rawData) {
              if (Object.prototype.hasOwnProperty.call(rawData, k)) data[k] = rawData[k];
            }
            const task = { url: url, data: data, ts: Date.now(), attempts: 0 };
            task.rowInfo = capture;
            tasks.push(task);
            return undefined;
          }
        } catch (e) { /* ignore */ }
        return origDoPost.apply(this, arguments);
      };
      try { root.setAttribute(CONFIRM_BYPASS_ATTR, String(Date.now() + 10000)); } catch (e) { /* ignore */ }
      for (let i = 0; i < items.length; i++) {
        capture = items[i];
        try { items[i].btn.click(); } catch (e) { /* ignore */ }
      }
      capture = null;
    } finally {
      capture = null;
      try { nuke.doPost = origDoPost; } catch (e) { /* ignore */ }
      try { root.removeAttribute(CONFIRM_BYPASS_ATTR); } catch (e) { /* ignore */ }
    }
    if (!tasks.length) {
      win.__ngaBatchDeleteRunning = false;
      syncAttachmentSelection(win, doc);
      log('未能获取删除请求参数，批量删除已取消');
      showToast(win, '删除失败：未能获取删除请求参数', 'error');
      return;
    }

    // 站点处理器点击时会立即移除行；这里把行恢复并标记为“删除中”，等服务器确认后再真正移除
    for (let i = items.length - 1; i >= 0; i--) {
      restoreDetachedRow(items[i]);
    }
    for (let i = 0; i < items.length; i++) {
      let owned = false;
      for (let j = 0; j < tasks.length; j++) {
        if (tasks[j].rowInfo === items[i]) { owned = true; break; }
      }
      if (!owned) clearRowPending(items[i].row);
    }
    for (let i = 0; i < tasks.length; i++) {
      markRowPending(tasks[i].rowInfo && tasks[i].rowInfo.row);
    }
    // 删除期间锁定所有勾选框/全选，并同步已选数量显示
    syncAttachmentSelection(win, doc);

    // 先落盘再发请求：页面关闭后下次打开 NGA 会自动续传剩余任务
    enqueueDeleteTasks(win, tasks);

    const delBtn = doc.getElementById(DEL_BTN_ID);
    let remaining = tasks.length;
    let okCount = 0;
    let failCount = 0;
    let lastErr = '';
    const refresh = function () {
      if (delBtn) {
        const t = '删除所选中 ' + (tasks.length - remaining) + '/' + tasks.length;
        if (delBtn.textContent !== t) delBtn.textContent = t;
      }
    };
    refresh();
    log('开始并行删除已勾选的 ' + tasks.length + ' 个附件（keepalive，关闭页面不阻塞）');

    Promise.all(tasks.map(function (task) {
      return runDeleteTask(win, task, { trackStorage: true }).then(function (res) {
        const info = task.rowInfo;
        remaining--;
        if (res.ok) {
          okCount++;
          if (info && info.row && info.row.parentNode) {
            try { info.row.parentNode.removeChild(info.row); } catch (e) { /* ignore */ }
          }
        } else {
          failCount++;
          lastErr = res.message || lastErr;
          if (info && info.row) {
            restoreDetachedRow(info);
            clearRowPending(info.row);
            try {
              info.row.style.outline = '1px solid #e74c3c';
              const b = info.row.querySelector('button.deleteAttach');
              if (b) {
                b.title = '删除失败：' + (res.message || '未知错误') + '（可再次点击重试）';
                b.disabled = false;
              }
            } catch (e) { /* ignore */ }
          }
        }
        refresh();
      });
    })).then(function () {
      win.__ngaBatchDeleteRunning = false;
      // 同步勾选状态：成功的行已移除，失败的行保留并保持勾选以便重试，未勾选行保持原状
      syncAttachmentSelection(win, doc);
      let summary;
      let toastType;
      if (failCount === 0) {
        summary = '已成功删除所选的 ' + okCount + ' 个附件';
        toastType = 'success';
      } else if (okCount === 0) {
        summary = '删除失败：所选的 ' + failCount + ' 个附件未删除' + (lastErr ? '（' + lastErr + '）' : '');
        toastType = 'error';
      } else {
        summary = '删除完成：成功 ' + okCount + ' 个，失败 ' + failCount + ' 个' + (lastErr ? '（' + lastErr + '）' : '') + '；未勾选的附件已保留';
        toastType = 'error';
      }
      showToast(win, summary, toastType);
      log('批量删除完成：成功 ' + okCount + ' 个' + (failCount ? '，失败 ' + failCount + ' 个（' + lastErr + '）' : ''));
    });
  }

  // 续传上次关闭页面时未完成的删除任务
  function resumePendingDeletes(win) {
    if (win.__ngaBatchDeleteRunning || win.__ngaResumeDeleting) return;
    const list = readDeleteQueue(win);
    if (!list.length) return;
    win.__ngaResumeDeleting = true;
    log('发现上次未完成的附件删除任务 ' + list.length + ' 个，正在后台续传');
    let okCount = 0;
    let failCount = 0;
    let lastErr = '';
    Promise.all(list.map(function (task) {
      return runDeleteTask(win, task, { trackStorage: true, maxTries: DEL_MAX_TRIES }).then(function (res) {
        if (res.ok) {
          okCount++;
          log('续传删除附件成功（aid=' + task.data.aid + '）');
        } else {
          failCount++;
          lastErr = res.message || lastErr;
          log('续传删除附件失败（aid=' + task.data.aid + '）：' + res.message);
        }
      });
    })).then(function () {
      win.__ngaResumeDeleting = false;
      let summary = failCount === 0
        ? ('已续传删除 ' + okCount + ' 个附件')
        : ('续传删除完成：成功 ' + okCount + ' 个，失败 ' + failCount + ' 个' + (lastErr ? '（' + lastErr + '）' : ''));
      try {
        if (okCount > 0 && getDeletableRows(win.document).length > 0) {
          summary += '（当前页面附件列表刷新后更新）';
        }
      } catch (e) { /* ignore */ }
      showToast(win, summary, failCount ? 'error' : 'success');
      log('上次未完成的附件删除任务已处理完毕');
    });
  }

  function scheduleResumeDeletes(win) {
    try { if (win.top !== win) return; } catch (e) { return; }
    if (win.__ngaResumeScheduled) return;
    win.__ngaResumeScheduled = true;
    setTimeout(function () {
      try { resumePendingDeletes(win); } catch (e) { /* ignore */ }
    }, 1200);
  }

  function fireChange(el) {
    try {
      const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
      el.dispatchEvent(new win.Event('change', { bubbles: true }));
    } catch (e) { /* ignore */ }
  }

  function setCaret(el, pos) {
    try { el.setSelectionRange(pos, pos); } catch (e) { /* ignore */ }
  }

  // 图片插入 textarea 后：若紧邻上方已有折叠块就并入（批量只折叠一次），否则新建一块
  function foldInsertedImg(o, start, txt) {
    const val = o.value;
    if (val.slice(start, start + txt.length) !== txt) return false;

    const before = val.slice(0, start);
    const blockRe = /\[collapse=图片\]((?:[ \t\r\n]|\[img\][^\[\]]*\[\/img\])*)\[\/collapse\][ \t\r\n]*$/;
    const m = blockRe.exec(before);

    if (m) {
      const trailingLen = m[0].length - FOLD_OPEN.length - m[1].length - FOLD_CLOSE.length;
      const closeIdx = start - trailingLen - FOLD_CLOSE.length;
      const endPos = start + txt.length - FOLD_CLOSE.length;
      const withoutClose = val.slice(0, closeIdx) + val.slice(closeIdx + FOLD_CLOSE.length);
      o.value = withoutClose.slice(0, endPos) + FOLD_CLOSE + withoutClose.slice(endPos);
      setCaret(o, endPos + FOLD_CLOSE.length);
      fireChange(o);
      return true;
    }

    o.value = val.slice(0, start) + FOLD_OPEN + txt + FOLD_CLOSE + val.slice(start + txt.length);
    setCaret(o, start + FOLD_OPEN.length + txt.length + FOLD_CLOSE.length);
    fireChange(o);
    return true;
  }

  // 直接写站点默认压缩方式：compress -> pq，webp -> webp，original -> webp（普通账号没有 auto_size=0）
  function applyDefaultScale(win) {
    try {
      if (win.postfunc) {
        const mode = readMode();
        win.postfunc.defScale = mode === MODE_COMPRESS ? 'pq' : 'webp';
      }
    } catch (e) { /* ignore */ }
  }

  // ---------- 上传结果校验与失败自动恢复 ----------
  // NGA 上传附件走 postfunc.attachUpload：XHR 返回后 eval(responseText) 并读取全局 window.script_muti_get_var_store，
  // 成功才调用 postfunc.add1Attach 把待上传行移入「已上传的附件」。
  // 当服务器处理图片出错时（例如 PHP GD 报错 “gd-webp cannot allocate temporary buffer”）：
  //   1) 响应里只有报错提示，全局变量仍是上一次上传的旧数据 → NGA 会拿旧附件数据调 add1Attach，
  //      页面出现「已上传的附件」记录但实际是错的/无法显示；
  //   2) 或者 eval 抛错/直接 return，待上传行留在表单里、上传按钮一直禁用。
  // 这里在上传前清空该全局（去掉旧数据），并用 XHR loadend + 待上传行状态做失败判定：
  // 失败时把行放回待上传队列、切到更稳妥的「自动压缩」自动重试（最多 UPLOAD_RETRY_MAX 次）。

  function extractUploadServerError(raw, status) {
    try {
      const rawText = String(raw || '');
      const plain = rawText.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ')
        .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
      if (plain) {
        const codeM = /["']?error_code["']?\s*[:=]\s*(\d+)/i.exec(plain);
        const code = codeM ? Number(codeM[1]) : 0;
        if (code > 0) {
          const label = NGA_UPLOAD_ERROR_LABELS[code];
          return 'NGA 上传错误 ' + code + (label ? '：' + label : '');
        }
        const cleanMsg = function (v) {
          let msg = String(v || '').trim();
          if (!msg || msg === '0' || msg === 'null' || msg === 'undefined') return '';
          return msg.slice(0, 160);
        };
        // error: "..." / error: '...' / msg/message 字段
        let mM = /["']?error["']?\s*[:=]\s*"((?:\\.|[^"\\]){1,200})"/i.exec(plain);
        if (mM) {
          let msg = mM[1];
          try { msg = JSON.parse('"' + msg.replace(/"/g, '\\"') + '"'); } catch (e) { /* ignore */ }
          msg = cleanMsg(msg);
          if (msg) return msg;
        }
        mM = /["']?error["']?\s*[:=]\s*'((?:\\.|[^'\\]){1,200})'/i.exec(plain);
        if (mM) {
          const msg = cleanMsg(mM[1].replace(/\\'/g, "'"));
          if (msg) return msg;
        }
        mM = /["']?error["']?\s*[:=]\s*\{[^{}]{0,80}?["']?\d+["']?\s*:\s*["']([^"']{1,160})["']/i.exec(plain);
        if (mM) { const msg = cleanMsg(mM[1]); if (msg) return msg; }
        mM = /["']?(?:msg|message)["']?\s*[:=]\s*["']([^"']{1,160})["']/i.exec(plain);
        if (mM) { const msg = cleanMsg(mM[1]); if (msg) return msg; }
        // PHP / 网关原始报错（Fatal error、内存、超时等）
        const phpM = /(?:Fatal error|Parse error|Uncaught [A-Za-z0-9_\\]+|Warning:[^\n]{0,80}|Allowed memory size[^\n]{0,100}|Maximum execution time[^\n]{0,80}|gd-webp[^，。;；\n]{0,90}|cannot allocate[^，。;；\n]{0,90})/i.exec(plain);
        if (phpM) return phpM[0].slice(0, 150);
        const phrase = /(?:无法创建临时文件[^，。;；\n]{0,60}|附件过大[^，。;；\n]{0,60}|上传失败[^，。;；\n]{0,60}|服务器错误[^，。;；\n]{0,60}|服务器繁忙[^，。;；\n]{0,60}|请求过于频繁[^，。;；\n]{0,60}|重复上传[^，。;；\n]{0,60}|请稍后[^，。;；\n]{0,40})/i.exec(plain);
        if (phrase) return phrase[0].slice(0, 140);
        if (status >= 400) return ('HTTP ' + status + ' ' + plain).slice(0, 140);
        if (plain.length <= 300 && /(?:错误|失败|无法|异常|过大|超限|禁止|关闭|超时|非法|无权|权限|频繁|重复|稍后)/.test(plain)) return plain.slice(0, 140);
        // 无法识别为错误时保留原始响应摘要，便于判断是成功数据还是未知报错
        return '';
      }
      if (status >= 400) return 'HTTP ' + status;
      if (status === 0) return '网络错误或无响应';
    } catch (e) { /* ignore */ }
    return '';
  }
  // 记录上传 XHR 是否仍在进行，并抓取服务端报错摘要（如 gd-webp 内存不足、error_code）用于失败提示
  function captureUploadErrorResponse(win, xhr) {
    try {
      const status = xhr.status || 0;
      const raw = String(xhr.responseText || '');
      const snippet = extractUploadServerError(raw, status);
      if (snippet) {
        win.__ngaUploadLastError = snippet;
      } else if (raw) {
        // 记录脱敏后的原始响应片段，失败提示里可看出服务器到底返回了什么
        const plain = raw.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        if (plain) win.__ngaUploadRaw = plain.slice(0, 140);
      } else if (status >= 400 || status === 0) {
        win.__ngaUploadLastError = status === 0 ? '网络错误或无响应' : ('HTTP ' + status + ' 空响应');
      }
    } catch (e) { /* ignore */ }
  }
  function installUploadXhrTracker(win) {
    try {
      if (win.__ngaUploadXhrTracked) return;
      const OX = win.XMLHttpRequest;
      if (typeof OX !== 'function') return;
      win.__ngaUploadXhrTracked = true;
      win.__ngaUploadXhrActive = false;
      win.__ngaUploadXhrEndAt = 0;
      win.__ngaUploadLastError = '';
      win.__ngaUploadRaw = '';
      function TrackedXHR() {
        const xhr = new OX();
        let isUpload = false;
        try {
          const origOpen = xhr.open;
          const origSend = xhr.send;
          xhr.open = function (method, url) {
            try { isUpload = /attach\.php|__lib=attach|action=.*attach/i.test(String(url || '')); } catch (e) { isUpload = false; }
            return origOpen.apply(xhr, arguments);
          };
          xhr.send = function () {
            try {
              if (isUpload) {
                win.__ngaUploadXhrActive = true;
                win.__ngaUploadXhrEndAt = 0;
                win.__ngaUploadLastError = '';
                win.__ngaUploadRaw = '';
              }
            } catch (e) { /* ignore */ }
            return origSend.apply(xhr, arguments);
          };
          xhr.addEventListener('readystatechange', function () {
            try { if (isUpload && xhr.readyState === 4) captureUploadErrorResponse(win, xhr); } catch (e) { /* ignore */ }
          });
          xhr.addEventListener('load', function () {
            try { if (isUpload) captureUploadErrorResponse(win, xhr); } catch (e) { /* ignore */ }
          });
          xhr.addEventListener('loadend', function () {
            try {
              if (isUpload) {
                captureUploadErrorResponse(win, xhr);
                win.__ngaUploadXhrActive = false;
                win.__ngaUploadXhrEndAt = Date.now();
              }
            } catch (e) { /* ignore */ }
          });
        } catch (e) { /* ignore */ }
        return xhr;
      }
      TrackedXHR.prototype = OX.prototype;
      ['UNSENT', 'OPENED', 'HEADERS_RECEIVED', 'LOADING', 'DONE'].forEach(function (k) {
        try { TrackedXHR[k] = OX[k]; } catch (e) { /* ignore */ }
      });
      win.XMLHttpRequest = TrackedXHR;
    } catch (e) { /* ignore */ }
  }

  function pickUploadRow(pf) {
    try {
      const form = pf.o_attachForm;
      const row = form && form.firstChild;
      if (row && row.nodeType === 1 && pf.o_waitAttachList && row.parentNode === form) return row;
    } catch (e) { /* ignore */ }
    return null;
  }

  // 失败重试时把该行的 auto_size 单选组改名成独立名字，避免与已上传行的 attachment_file1_auto_size 同组互相影响
  function renameRowRadios(row) {
    try {
      const name = 'attachment_file' + (900000 + Math.floor(Math.random() * 90000)) + '_auto_size';
      const radios = row.querySelectorAll('input[type="radio"][name$="_auto_size"]');
      for (let i = 0; i < radios.length; i++) radios[i].name = name;
    } catch (e) { /* ignore */ }
  }

  function currentRowAutoSize(row) {
    try {
      const radios = row.querySelectorAll('input[type="radio"][name$="_auto_size"]');
      for (let i = 0; i < radios.length; i++) if (radios[i].checked) return radios[i].value;
    } catch (e) { /* ignore */ }
    return null;
  }

  function rowHasAutoSizeValue(row, value) {
    try {
      const radios = row.querySelectorAll('input[type="radio"][name$="_auto_size"]');
      for (let i = 0; i < radios.length; i++) if (radios[i].value === value) return true;
    } catch (e) { /* ignore */ }
    return false;
  }

  function setRowAutoSize(row, value) {
    try {
      const radios = row.querySelectorAll('input[type="radio"][name$="_auto_size"]');
      let target = null;
      for (let i = 0; i < radios.length; i++) {
        if (radios[i].value === value) { target = radios[i]; break; }
      }
      if (!target) return false;
      for (let i = 0; i < radios.length; i++) radios[i].checked = radios[i] === target;
      try {
        const win = (row.ownerDocument && row.ownerDocument.defaultView) || window;
        target.dispatchEvent(new win.Event('change', { bubbles: true }));
      } catch (e) { /* ignore */ }
      return true;
    } catch (e) { return false; }
  }

  // 把 dataURL 转成 Blob/File，走站点普通 multipart 附件通道（attachment_file1），
  // 不再使用 attachment_base64_file1（实测该通道对 PNG/透明图兼容性差，易被服务端拒绝）
  function dataUrlToFile(win, dataUrl, name, mime) {
    try {
      const comma = dataUrl.indexOf(',');
      if (comma < 0) return null;
      const bin = win.atob(dataUrl.slice(comma + 1));
      const len = bin.length;
      const U8 = win.Uint8Array || Uint8Array;
      const bytes = new U8(len);
      for (let i = 0; i < len; i += 1) bytes[i] = bin.charCodeAt(i);
      const BlobCtor = win.Blob || Blob;
      const FileCtor = win.File || File;
      if (typeof FileCtor === 'function') {
        try { return new FileCtor([bytes], name, { type: mime, lastModified: Date.now() }); } catch (e) { /* ignore */ }
      }
      const blob = new BlobCtor([bytes], { type: mime });
      try { blob.name = name; } catch (e) { /* ignore */ }
      return blob;
    } catch (e) { return null; }
  }

  // 把待上传图片用 canvas 重新编码并逐级缩小：按实际像素判断是否含透明，
  // 不透明的 PNG 也转成 JPEG（体积小一个数量级，避开服务端 PNG 转码内存错误）；
  // 生成新的 File 对象写回 row.__file（无需 __dataUrl），走普通文件上传通道。
  function compressRowImage(win, row, step, callback) {
    let finished = false;
    function done(ok, info) {
      if (finished) return;
      finished = true;
      callback(!!ok, info || null);
    }
    try {
      const file = row && row.__file;
      if (!file) return done(false);
      const type = String(file.type || '');
      if (!/^image\//i.test(type) || /gif|svg/i.test(type)) return done(false);
      const doc = row.ownerDocument || win.document;
      const readDataUrl = function (next) {
        if (file.__dataUrl) { next(String(file.__dataUrl)); return; }
        const FR = win.FileReader || window.FileReader;
        if (!FR) { next(''); return; }
        try {
          const reader = new FR();
          reader.onload = function () { try { next(String(reader.result || '')); } catch (e) { next(''); } };
          reader.onerror = function () { next(''); };
          reader.readAsDataURL(file);
        } catch (e) { next(''); }
      };
      readDataUrl(function (src) {
        if (!src || !/^data:image\//i.test(src)) return done(false);
        const Img = win.Image || window.Image;
        if (!Img) return done(false);
        const im = new Img();
        im.onload = function () {
          try {
            const w = im.naturalWidth || im.width || 0;
            const h = im.naturalHeight || im.height || 0;
            if (!w || !h) return done(false);
            const scale = Math.min(1, step.maxDim / Math.max(w, h));
            const tw = Math.max(1, Math.round(w * scale));
            const th = Math.max(1, Math.round(h * scale));
            const canvas = doc.createElement('canvas');
            canvas.width = tw;
            canvas.height = th;
            const ctx = canvas.getContext('2d');
            if (!ctx) return done(false);
            ctx.imageSmoothingEnabled = true;
            try { ctx.imageSmoothingQuality = 'high'; } catch (e) { /* ignore */ }
            let hasAlpha = false;
            if (/png|webp/i.test(type)) {
              ctx.drawImage(im, 0, 0, tw, th);
              try {
                const pixels = ctx.getImageData(0, 0, tw, th).data;
                for (let i = 3; i < pixels.length; i += 4) {
                  if (pixels[i] < 255) { hasAlpha = true; break; }
                }
              } catch (e) { hasAlpha = true; }
            }
            const outMime = (hasAlpha && !step.flatten) ? 'image/png' : 'image/jpeg';
            if (outMime === 'image/jpeg') {
              ctx.clearRect(0, 0, tw, th);
              if (hasAlpha) {
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, tw, th);
              }
              ctx.drawImage(im, 0, 0, tw, th);
            }
            const dataUrl = outMime === 'image/png'
              ? canvas.toDataURL('image/png')
              : canvas.toDataURL('image/jpeg', step.quality);
            try { canvas.width = 1; canvas.height = 1; } catch (e) { /* ignore */ }
            const prefix = 'data:' + outMime + ';base64,';
            if (!dataUrl || dataUrl.indexOf(prefix) !== 0) return done(false);
            const base = String(file.name || 'image').replace(/\.[a-zA-Z0-9]+$/, '') || 'image';
            const ext = outMime === 'image/png' ? '.png' : '.jpg';
            const size = Math.floor(Math.max(0, dataUrl.length - prefix.length) * 3 / 4);
            const outFile = dataUrlToFile(win, dataUrl, base + ext, outMime);
            if (outFile) {
              row.__file = outFile;
            } else {
              // 极端环境（无 File 构造器）退回站点 base64 通道
              row.__file = { name: base, type: outMime, size: size, __dataUrl: dataUrl };
            }
            done(true, {
              mime: outMime,
              width: tw,
              height: th,
              size: size,
              resized: tw !== w || th !== h,
              flattened: hasAlpha && outMime === 'image/jpeg',
              viaFile: !!outFile,
            });
          } catch (e) { done(false); }
        };
        im.onerror = function () { done(false); };
        try { im.src = src; } catch (e) { done(false); }
      });
    } catch (e) { done(false); }
  }

  // GIF 动图不能用 canvas 重编码（会把帧动画压成静态首帧），只能按原文件走站点原生模式重试
  function isGifRow(row) {
    try {
      const f = row && row.__file;
      const t = String((f && f.type) || '').toLowerCase();
      const n = String((f && f.name) || '').toLowerCase();
      return t === 'image/gif' || /\.gif($|[?#])/.test(n);
    } catch (e) { return false; }
  }

  // ---------- 动图 WebP 自动转 GIF ----------
  // NGA 服务端 PHP GD 解不了动图 WebP（imagecreatefromwebp 直接 fatal: "gd-webp cannot allocate temporary buffer"），
  // 所以选图后就在浏览器里用 WebCodecs ImageDecoder 解帧、自带调色板+LZW 编码成标准 GIF 再交给站点 GIF 通道上传。
  // 体积策略（不缩分辨率）：NGA 会把 3MB 以上的 GIF 自动转成 mp4 视频（1-3MB 变点击播放的伪 GIF）。
  // 转换永远按原始分辨率编码；结果超过 targetBytes（默认 2.8MB，视频阈值留余量）才隔帧抽取
  // （合并被跳过帧的时长，动画时长不变）；抽帧到上限仍超标则保留全部帧数原样上传，交由 NGA 转视频。
  const NGAGifConv = (function () {

    function parseWebpMeta(buf) {
      try {
        var b = new Uint8Array(buf);
        if (b.length < 30) return null;
        if (!(b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46)) return null; // RIFF
        if (!(b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50)) return null; // WEBP
        var animated = false, hasAlpha = false, w = 0, h = 0, loop = 0;
        var durations = [];
        var i = 12;
        while (i + 8 <= b.length) {
          var id = String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);
          var size = (b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24)) >>> 0;
          var d = i + 8;
          if (id === 'VP8X' && d + 10 <= b.length) {
            var flags = b[d];
            hasAlpha = !!(flags & 0x10);
            animated = !!(flags & 0x02);
            w = 1 + (b[d + 4] | (b[d + 5] << 8) | (b[d + 6] << 16));
            h = 1 + (b[d + 7] | (b[d + 8] << 8) | (b[d + 9] << 16));
          } else if (id === 'ANIM' && d + 6 <= b.length) {
            loop = b[d + 4] | (b[d + 5] << 8);
          } else if (id === 'ANMF' && d + 15 <= b.length) {
            durations.push(b[d + 12] | (b[d + 13] << 8) | (b[d + 14] << 16));
          }
          i = d + size + (size & 1);
        }
        if (!w || !h) return null;
        return { animated: animated, hasAlpha: hasAlpha, width: w, height: h, loop: loop, durations: durations };
      } catch (e) { return null; }
    }

    // ---------- byte writer ----------
    function ByteWriter(cap) {
      this.buf = new Uint8Array(cap || (1 << 20));
      this.len = 0;
    }
    ByteWriter.prototype.ensure = function (n) {
      if (this.len + n <= this.buf.length) return;
      var cap = this.buf.length;
      while (cap < this.len + n) cap *= 2;
      var nb = new Uint8Array(cap);
      nb.set(this.buf.subarray(0, this.len));
      this.buf = nb;
    };
    ByteWriter.prototype.byte = function (v) {
      this.ensure(1);
      this.buf[this.len++] = v & 255;
    };
    ByteWriter.prototype.bytes = function (arr) {
      this.ensure(arr.length);
      this.buf.set(arr, this.len);
      this.len += arr.length;
    };
    ByteWriter.prototype.str = function (s) {
      this.ensure(s.length);
      for (var i = 0; i < s.length; i++) this.buf[this.len++] = s.charCodeAt(i) & 255;
    };
    ByteWriter.prototype.u16 = function (v) {
      this.ensure(2);
      this.buf[this.len++] = v & 255;
      this.buf[this.len++] = (v >> 8) & 255;
    };
    ByteWriter.prototype.result = function () {
      return this.buf.subarray(0, this.len);
    };

    // ---------- LZW ----------
    var LZW_KEYS = new Int32Array(8192);
    var LZW_VALS = new Int32Array(8192);

    function LzwBlockWriter(w) {
      this.w = w;
      this.block = new Uint8Array(255);
      this.blockLen = 0;
      this.cur = 0;
      this.curBits = 0;
    }
    LzwBlockWriter.prototype.pushByte = function (b) {
      if (this.blockLen === 255) {
        this.w.byte(255);
        this.w.bytes(this.block);
        this.blockLen = 0;
      }
      this.block[this.blockLen++] = b;
    };
    LzwBlockWriter.prototype.code = function (code, size) {
      this.cur |= (code << this.curBits);
      this.curBits += size;
      while (this.curBits >= 8) {
        this.pushByte(this.cur & 255);
        this.cur >>>= 8;
        this.curBits -= 8;
      }
    };
    LzwBlockWriter.prototype.flush = function () {
      if (this.curBits > 0) {
        this.pushByte(this.cur & 255);
        this.cur = 0;
        this.curBits = 0;
      }
      if (this.blockLen > 0) {
        this.w.byte(this.blockLen);
        this.w.bytes(this.block.subarray(0, this.blockLen));
        this.blockLen = 0;
      }
      this.w.byte(0);
    };

    function lzwEncode(indices, minCodeSize, w) {
      var clear = 1 << minCodeSize;
      var eoi = clear + 1;
      var codeSize = minCodeSize + 1;
      var next = eoi + 1;
      var keys = LZW_KEYS;
      var vals = LZW_VALS;
      keys.fill(-1);
      var bw = new LzwBlockWriter(w);
      bw.code(clear, codeSize);
      var prefix = indices[0];
      for (var i = 1; i < indices.length; i++) {
        var c = indices[i];
        var key = (prefix << 8) | c;
        var h = ((key * 2654435761) >>> 19) & 8191;
        var found = -1;
        while (keys[h] !== -1) {
          if (keys[h] === key) { found = vals[h]; break; }
          h = (h + 1) & 8191;
        }
        if (found !== -1) { prefix = found; continue; }
        bw.code(prefix, codeSize);
        // 码表宽度要在“发出当前码之后、加入新码之前”升级（与解码端同步），提前升级会差一个码
        if (codeSize < 12 && next === (1 << codeSize)) codeSize++;
        if (next < 4096) {
          keys[h] = key;
          vals[h] = next++;
        } else {
          bw.code(clear, codeSize);
          keys.fill(-1);
          codeSize = minCodeSize + 1;
          next = eoi + 1;
        }
        prefix = c;
      }
      bw.code(prefix, codeSize);
      bw.code(eoi, codeSize);
      bw.flush();
    }

    // ---------- median-cut quantizer ----------
    var Q_hist = new Int32Array(32768);
    var Q_rs = new Int32Array(32768);
    var Q_gs = new Int32Array(32768);
    var Q_bs = new Int32Array(32768);
    var Q_order = new Int32Array(32768);
    var Q_ur = new Float64Array(32768);
    var Q_ug = new Float64Array(32768);
    var Q_ub = new Float64Array(32768);
    var Q_un = new Float64Array(32768);

    // rgbList: array-like of packed 0xRRGGBB; returns palette (Uint8Array 768, 256 colors padded)
    function buildPalette(rgbList, maxColors) {
      var hist = Q_hist, rs = Q_rs, gs = Q_gs, bs = Q_bs;
      hist.fill(0); rs.fill(0); gs.fill(0); bs.fill(0);
      var i, c, r, g, b, bin, n = rgbList.length;
      for (i = 0; i < n; i++) {
        c = rgbList[i];
        r = (c >> 16) & 255; g = (c >> 8) & 255; b = c & 255;
        bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
        hist[bin]++;
        rs[bin] += r; gs[bin] += g; bs[bin] += b;
      }
      var ur = Q_ur, ug = Q_ug, ub = Q_ub, un = Q_un, order = Q_order;
      var m = 0;
      for (bin = 0; bin < 32768; bin++) {
        var cnt = hist[bin];
        if (!cnt) continue;
        ur[m] = rs[bin] / cnt; ug[m] = gs[bin] / cnt; ub[m] = bs[bin] / cnt; un[m] = cnt;
        order[m] = m;
        m++;
      }
      var pal = new Uint8Array(768);
      if (m === 0) return { pal: pal, count: 0 };
      var boxes = [{ s: 0, e: m, rmin: 0, rmax: 0, gmin: 0, gmax: 0, bmin: 0, bmax: 0, total: 0 }];
      function stats(box) {
        var rmin = 255, rmax = 0, gmin = 255, gmax = 0, bmin = 255, bmax = 0, tot = 0;
        for (var k = box.s; k < box.e; k++) {
          var idx = order[k];
          var rr = ur[idx], gg = ug[idx], bb = ub[idx];
          if (rr < rmin) rmin = rr; if (rr > rmax) rmax = rr;
          if (gg < gmin) gmin = gg; if (gg > gmax) gmax = gg;
          if (bb < bmin) bmin = bb; if (bb > bmax) bmax = bb;
          tot += un[idx];
        }
        box.rmin = rmin; box.rmax = rmax; box.gmin = gmin; box.gmax = gmax; box.bmin = bmin; box.bmax = bmax; box.total = tot;
        return box;
      }
      stats(boxes[0]);
      while (boxes.length < maxColors) {
        var best = -1, bestScore = 0;
        for (i = 0; i < boxes.length; i++) {
          var bx = boxes[i];
          if (bx.e - bx.s < 2) continue;
          var dr = bx.rmax - bx.rmin, dg = bx.gmax - bx.gmin, db = bx.bmax - bx.bmin;
          var range = Math.max(dr, dg, db);
          if (range <= 0) continue;
          var score = range * Math.sqrt(bx.total + 1);
          if (score > bestScore) { bestScore = score; best = i; }
        }
        if (best < 0) break;
        var box = boxes[best];
        var dR = box.rmax - box.rmin, dG = box.gmax - box.gmin, dB = box.bmax - box.bmin;
        var chan = (dR >= dG && dR >= dB) ? ur : (dG >= dB ? ug : ub);
        // sort subrange by chosen channel
        var sub = [];
        for (i = box.s; i < box.e; i++) sub.push(order[i]);
        sub.sort(function (a, b2) { return chan[a] - chan[b2]; });
        for (i = 0; i < sub.length; i++) order[box.s + i] = sub[i];
        // split by cumulative count
        var half = box.total / 2, acc = 0, split = box.s + 1;
        for (i = box.s; i < box.e - 1; i++) {
          acc += un[order[i]];
          if (acc >= half) { split = i + 1; break; }
          split = i + 2;
        }
        if (split <= box.s) split = box.s + 1;
        if (split >= box.e) split = box.e - 1;
        var b1 = { s: box.s, e: split }, b2 = { s: split, e: box.e };
        stats(b1); stats(b2);
        boxes[best] = b1;
        boxes.push(b2);
      }
      for (i = 0; i < boxes.length; i++) {
        var bb2 = boxes[i];
        var sr = 0, sg = 0, sb = 0, sn = 0;
        for (var k = bb2.s; k < bb2.e; k++) {
          var id2 = order[k], wgt = un[id2];
          sr += ur[id2] * wgt; sg += ug[id2] * wgt; sb += ub[id2] * wgt; sn += wgt;
        }
        if (!sn) sn = 1;
        pal[i * 3] = Math.max(0, Math.min(255, Math.round(sr / sn)));
        pal[i * 3 + 1] = Math.max(0, Math.min(255, Math.round(sg / sn)));
        pal[i * 3 + 2] = Math.max(0, Math.min(255, Math.round(sb / sn)));
      }
      return { pal: pal, count: boxes.length };
    }

    // nearest-palette lookup with 15-bit LUT cache
    var LUT = new Uint8Array(32768);
    function mapColor(lut, pal, palCount, r, g, b) {
      var bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      var v = lut[bin];
      if (v !== 255) return v;
      var cr = (r & 0xF8) | 4, cg = (g & 0xF8) | 4, cb = (b & 0xF8) | 4;
      var best = 0, bestD = 0x7fffffff;
      for (var i = 0; i < palCount; i++) {
        var dr = pal[i * 3] - cr, dg = pal[i * 3 + 1] - cg, db = pal[i * 3 + 2] - cb;
        var d = dr * dr + dg * dg + db * db;
        if (d < bestD) { bestD = d; best = i; if (d === 0) break; }
      }
      lut[bin] = best;
      return best;
    }

    // ---------- GIF frame writing ----------
    function writeFrame(w, x, y, fw, fh, indices, pal, delayCs, disposal, transparent) {
      w.byte(0x21); w.byte(0xF9); w.byte(0x04);
      w.byte(((disposal & 7) << 2) | (transparent ? 1 : 0));
      w.u16(delayCs);
      w.byte(transparent ? 255 : 0);
      w.byte(0);
      w.byte(0x2C);
      w.u16(x); w.u16(y); w.u16(fw); w.u16(fh);
      w.byte(0x80 | 7); // local color table, 256 entries
      w.bytes(pal);
      w.byte(8);
      lzwEncode(indices, 8, w);
    }

    // ---------- main ----------
    async function encodePass(buf, meta, scale, opts) {
      var dec = new opts.ImageDecoder({ data: buf, type: 'image/webp' });
      await dec.tracks.ready;
      var track = dec.tracks.selectedTrack;
      var n = track.frameCount;
      if (!n || n < 2) throw new Error('NOT_ANIMATED');
      if (n > opts.maxFrames) throw new Error('TOO_MANY_FRAMES');

      var step = Math.max(1, opts.frameStep | 0);
      var kept = Math.ceil(n / step);
      if (kept < 2) throw new Error('NOT_ANIMATED');

      var W = Math.max(1, Math.round(meta.width * scale));
      var H = Math.max(1, Math.round(meta.height * scale));
      if (W * H > opts.maxPixels) throw new Error('TOO_LARGE');

      var canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = H;
      var ctx = canvas.getContext('2d', { willReadFrequently: true });

      var w = new ByteWriter(1 << 20);
      w.str('GIF89a');
      w.u16(W); w.u16(H);
      w.byte(0x70); // no global color table
      w.byte(0); w.byte(0);
      // NETSCAPE loop
      w.byte(0x21); w.byte(0xFF); w.byte(0x0B);
      w.str('NETSCAPE2.0');
      w.byte(0x03); w.byte(0x01); w.u16(meta.loop || 0); w.byte(0);

      var shown = null;       // 上一次真正写进画面的源颜色（用于差分，避免误差累积漂移）
      var alphaMode = false;
      var rgbList = new Uint32Array(W * H);
      var idxBuf = new Uint8Array(W * H);
      var totalMs = 0;

      for (var fi = 0; fi < n; fi += step) {
        var res = await dec.decode({ frameIndex: fi });
        var frame = res.image;
        ctx.clearRect(0, 0, W, H);
        ctx.drawImage(frame, 0, 0, W, H);
        var durUs = frame.duration || 0;
        frame.close();
        // 隔帧抽取时把被跳过帧的时长合并进来，保证整段动画时长不变
        var ms = 0;
        for (var si = fi, last = Math.min(fi + step, n); si < last; si++) {
          ms += meta.durations[si] || Math.round(durUs / 1000) || 100;
        }
        totalMs += ms;
        var cs = Math.max(2, Math.round(ms / 10));
        if (cs > 65535) cs = 65535;

        var imgData = ctx.getImageData(0, 0, W, H);
        var rgba = new Uint32Array(imgData.data.buffer);
        var data = imgData.data;

        // alpha detection (any pixel alpha < 128)
        if (!alphaMode) {
          for (var p = 0; p < rgba.length; p++) {
            if ((rgba[p] >>> 24) < 128) { alphaMode = true; break; }
          }
        }

        if (alphaMode) {
          // full frame, transparent where alpha<128, disposal 2
          var cnt = 0;
          for (p = 0; p < rgba.length; p++) {
            if ((rgba[p] >>> 24) < 128) continue;
            var v = rgba[p];
            rgbList[cnt++] = ((v & 255) << 16) | (v & 0xFF00) | ((v >>> 16) & 255); // ABGR -> RGB
          }
          var q = buildPalette(rgbList.subarray(0, cnt), 255);
          LUT.fill(255);
          var palCount = q.count;
          var k = 0;
          for (p = 0; p < rgba.length; p++) {
            var px = rgba[p];
            if ((px >>> 24) < 128) { idxBuf[p] = 255; continue; }
            var rr = px & 255, gg = (px >> 8) & 255, bb = (px >> 16) & 255;
            var bin = ((rr >> 3) << 10) | ((gg >> 3) << 5) | (bb >> 3);
            var lv = LUT[bin];
            if (lv === 255) lv = mapColor(LUT, q.pal, palCount, rr, gg, bb);
            idxBuf[p] = lv;
          }
          writeFrame(w, 0, 0, W, H, idxBuf, q.pal, cs, 2, true);
        } else if (fi === 0) {
          var cnt0 = 0;
          for (p = 0; p < rgba.length; p++) {
            var v0 = rgba[p];
            rgbList[cnt0++] = ((v0 & 255) << 16) | (v0 & 0xFF00) | ((v0 >>> 16) & 255);
          }
          var q0 = buildPalette(rgbList.subarray(0, cnt0), 255);
          LUT.fill(255);
          for (p = 0; p < rgba.length; p++) {
            var p0 = rgba[p];
            var r0 = p0 & 255, g0 = (p0 >> 8) & 255, b0 = (p0 >> 16) & 255;
            var bin0 = ((r0 >> 3) << 10) | ((g0 >> 3) << 5) | (b0 >> 3);
            var lv0 = LUT[bin0];
            if (lv0 === 255) lv0 = mapColor(LUT, q0.pal, q0.count, r0, g0, b0);
            idxBuf[p] = lv0;
          }
          writeFrame(w, 0, 0, W, H, idxBuf, q0.pal, cs, 1, false);
          shown = new Uint32Array(rgba);
        } else {
          // delta frame: 只写变化的像素（带阈值，忽略 VP8 压缩噪声），未变像素用透明占位
          var thr = opts.diffThreshold == null ? 8 : opts.diffThreshold;
          var minX = W, minY = H, maxX = -1, maxY = -1;
          var sh = shown;
          for (var y = 0; y < H; y++) {
            var rowOff = y * W;
            for (var x = 0; x < W; x++) {
              var idx = rowOff + x;
              var a = rgba[idx], b = sh[idx];
              if (a === b) continue;
              var dr = (a & 255) - (b & 255); if (dr < 0) dr = -dr;
              var dg = ((a >> 8) & 255) - ((b >> 8) & 255); if (dg < 0) dg = -dg;
              var db = ((a >> 16) & 255) - ((b >> 16) & 255); if (db < 0) db = -db;
              if (dr + dg + db <= thr) continue;
              if (x < minX) minX = x; if (x > maxX) maxX = x;
              if (y < minY) minY = y; if (y > maxY) maxY = y;
            }
          }
          if (maxX < 0) {
            // identical frame: 1x1 transparent frame to carry the delay
            var zero = new Uint8Array(768);
            var one = new Uint8Array([255]);
            writeFrame(w, 0, 0, 1, 1, one, zero, cs, 1, true);
          } else {
            var bw = maxX - minX + 1, bh = maxY - minY + 1;
            var cnt2 = 0;
            for (y = minY; y <= maxY; y++) {
              rowOff = y * W;
              for (x = minX; x <= maxX; x++) {
                idx = rowOff + x;
                var a2 = rgba[idx], b2 = sh[idx];
                if (a2 === b2) continue;
                var dr2 = (a2 & 255) - (b2 & 255); if (dr2 < 0) dr2 = -dr2;
                var dg2 = ((a2 >> 8) & 255) - ((b2 >> 8) & 255); if (dg2 < 0) dg2 = -dg2;
                var db2 = ((a2 >> 16) & 255) - ((b2 >> 16) & 255); if (db2 < 0) db2 = -db2;
                if (dr2 + dg2 + db2 <= thr) continue;
                rgbList[cnt2++] = ((a2 & 255) << 16) | (a2 & 0xFF00) | ((a2 >>> 16) & 255);
              }
            }
            var q2 = buildPalette(rgbList.subarray(0, cnt2), 255);
            LUT.fill(255);
            var out = new Uint8Array(bw * bh);
            out.fill(255);
            for (y = minY; y <= maxY; y++) {
              rowOff = y * W;
              for (x = minX; x <= maxX; x++) {
                idx = rowOff + x;
                var a3 = rgba[idx], b3 = sh[idx];
                if (a3 === b3) continue;
                var dr3 = (a3 & 255) - (b3 & 255); if (dr3 < 0) dr3 = -dr3;
                var dg3 = ((a3 >> 8) & 255) - ((b3 >> 8) & 255); if (dg3 < 0) dg3 = -dg3;
                var db3 = ((a3 >> 16) & 255) - ((b3 >> 16) & 255); if (db3 < 0) db3 = -db3;
                if (dr3 + dg3 + db3 <= thr) continue;
                var r3 = a3 & 255, g3 = (a3 >> 8) & 255, bl3 = (a3 >> 16) & 255;
                var bin3 = ((r3 >> 3) << 10) | ((g3 >> 3) << 5) | (bl3 >> 3);
                var lv3 = LUT[bin3];
                if (lv3 === 255) lv3 = mapColor(LUT, q2.pal, q2.count, r3, g3, bl3);
                out[(y - minY) * bw + (x - minX)] = lv3;
                sh[idx] = a3;
              }
            }
            writeFrame(w, minX, minY, bw, bh, out, q2.pal, cs, 1, true);
          }
        }
      }
      w.byte(0x3B); // trailer
      try { dec.close(); } catch (e) { /* ignore */ }
      return { bytes: w.result(), width: W, height: H, frames: n, kept: kept, step: step, durationMs: totalMs, scale: scale };
    }

    async function convertAnimatedWebpToGif(buf, opts) {
      opts = opts || {};
      // 画质优先：分辨率永不缩小；只有体积超过 targetBytes（NGA 视频阈值留余量）才逐级抽帧；
      // 抽帧到上限仍超标则保留「原始分辨率 + 全部帧数」的转换结果交由 NGA 转视频。
      var targetBytes = opts.targetBytes || (2.8 * 1024 * 1024);
      var maxBytes = opts.maxBytes || (7.6 * 1024 * 1024);
      var meta = parseWebpMeta(buf);
      if (!meta || !meta.animated) throw new Error('NOT_ANIMATED_WEBP');
      var ID = opts.ImageDecoder || (typeof ImageDecoder === 'function' ? ImageDecoder : null);
      if (!ID) throw new Error('NO_IMAGEDECODER');
      var o = {
        maxFrames: opts.maxFrames || 400,
        maxPixels: opts.maxPixels || (16 * 1024 * 1024),
        diffThreshold: opts.diffThreshold,
        ImageDecoder: ID,
        frameStep: 1
      };
      var scale = 1;
      var full = null, smallest = null;
      var maxStep = Math.max(1, opts.maxFrameStep || 4);
      for (var step = 1; step <= maxStep; step++) {
        o.frameStep = step;
        var r;
        try {
          r = await encodePass(buf, meta, scale, o);
        } catch (e) {
          // 像素总数超出编码上限（TOO_LARGE，>16MP）：极端大图才缩尺寸，属技术兜底
          if (e && e.message === 'TOO_LARGE' && scale > 0.15) {
            scale *= 0.6;
            step--;
            continue;
          }
          throw e;
        }
        if (step === 1) full = r;
        if (!smallest || r.bytes.length < smallest.bytes.length) smallest = r;
        if (r.bytes.length <= targetBytes) { r.fit = 'target'; return r; }
      }
      if (full && full.bytes.length <= maxBytes) { full.fit = 'over'; return full; }
      if (smallest) { smallest.fit = 'limit'; return smallest; }
      throw new Error('CONVERT_FAILED');
    }
    return { parseWebpMeta: parseWebpMeta, convertAnimatedWebpToGif: convertAnimatedWebpToGif };
  })();

  // ---------- 静态 WebP 自动转 PNG ----------
  // NGA 服务端 GD 同样解不了静态 WebP：普通/压缩模式直接 gd-webp fatal，恢复阶梯最后落到「自动压缩」
  // 时会被站点转成 JPG（透明通道丢失、背景变白）。所以选图后就在浏览器里用 createImageBitmap + canvas
  // 把静态 WebP 重编码成 PNG（无损、保留透明），再交给站点正常管线（pngquant / 原图 / 转webp 均可）。
  const NGAWebpPngConv = (function () {
    function convertStaticWebpToPng(buf) {
      return new Promise(function (resolve, reject) {
        if (typeof createImageBitmap !== 'function') { reject(new Error('NO_CREATEIMAGEBITMAP')); return; }
        var blob = new Blob([buf], { type: 'image/webp' });
        createImageBitmap(blob).then(function (bm) {
          try {
            var canvas = document.createElement('canvas');
            canvas.width = bm.width; canvas.height = bm.height;
            var ctx = canvas.getContext('2d');
            ctx.drawImage(bm, 0, 0);
            canvas.toBlob(function (out) {
              try {
                if (!out) { reject(new Error('CANVAS_TOBLOB_NULL')); return; }
                if (out.type !== 'image/png') { reject(new Error('NOT_PNG:' + out.type)); return; }
                if (out.arrayBuffer) {
                  out.arrayBuffer().then(function (ab) { resolve({ bytes: new Uint8Array(ab), width: bm.width, height: bm.height }); }, function (e) { reject(e); });
                } else { reject(new Error('NO_BLOB_ARRAYBUFFER')); }
              } catch (e2) { reject(e2); }
            }, 'image/png');
          } catch (e3) { reject(e3); }
        }, function (e) { reject(new Error('DECODE_FAILED:' + ((e && e.message) || e))); });
      });
    }
    return { convertStaticWebpToPng: convertStaticWebpToPng };
  })();

  // 读文件头识别 WebP（RIFF/WEBP + VP8X）：动画标记走 GIF 转换，静态图走 PNG 转换；扩展名是 .gif 还是 .webp 都算
  function probeRowWebp(row, win) {
    try {
      if (!row) return null;
      if (row.__ngaWebpProbe) return row.__ngaWebpProbe;
      if (row.getAttribute('data-nga-webp-probe') !== null) return null;
      row.setAttribute('data-nga-webp-probe', '');
      const f = row.__file;
      if (!f || typeof f.slice !== 'function') { row.__ngaWebpProbeSettled = true; return null; }
      const p = f.slice(0, 30).arrayBuffer().then(function (buf) {
        try {
          const meta = NGAGifConv.parseWebpMeta(buf);
          if (meta && meta.animated) {
            row.setAttribute('data-nga-anim-webp', '1');
            startRowGifConvert(row, win);
          } else if (meta) {
            row.setAttribute('data-nga-static-webp', '1');
            row.setAttribute('data-nga-webp-alpha', meta.hasAlpha ? '1' : '0');
            startRowPngConvert(row, win);
          }
        } catch (e) { /* ignore */ }
        row.__ngaWebpProbeSettled = true;
      }).catch(function () { row.__ngaWebpProbeSettled = true; });
      row.__ngaWebpProbe = p;
      return p;
    } catch (e) { return null; }
  }

  // 选图后待上传行一出现就开始探测/转换，不必等点「上传附件」
  function scanAnimWebpRows(doc, win) {
    let list = null;
    try { list = doc.getElementById('waituploadattach'); } catch (e) { list = null; }
    if (!list) return;
    const rows = list.children;
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || !row.__file) continue;
      if (row.getAttribute('data-nga-webp-probe') !== null) continue;
      probeRowWebp(row, win);
    }
  }

  // 多张动图排队串行转换，避免同时开多个解码器/画布
  let gifConvertChain = Promise.resolve();

  function startRowGifConvert(row, win) {
    if (row.__ngaGifConvert) return row.__ngaGifConvert;
    const srcFile = row.__file;
    const p = gifConvertChain.then(function () {
      return convertRowToGif(row, win, srcFile);
    }).then(function (ok) {
      row.__ngaGifConvertDone = true;
      return ok;
    }, function () {
      row.__ngaGifConvertDone = true;
      return false;
    });
    gifConvertChain = p.then(function () {}, function () {});
    row.__ngaGifConvert = p;
    return p;
  }

  async function convertRowToGif(row, win, srcFile) {
    try {
      if (!srcFile || typeof srcFile.arrayBuffer !== 'function') throw new Error('NO_FILE_DATA');
      const ID = (win && win.ImageDecoder) ||
        (typeof unsafeWindow !== 'undefined' && unsafeWindow && unsafeWindow.ImageDecoder) ||
        (typeof ImageDecoder !== 'undefined' ? ImageDecoder : null);
      if (!ID) throw new Error('NO_IMAGEDECODER');
      const buf = await srcFile.arrayBuffer();
      const r = await NGAGifConv.convertAnimatedWebpToGif(buf, { targetBytes: NGA_GIF_TARGET_BYTES, maxBytes: NGA_GIF_HARD_MAX_BYTES, ImageDecoder: ID });
      const base = String(srcFile.name || 'image').replace(/\.[^./\\]+$/, '');
      const outFile = new File([r.bytes], base + '.gif', { type: 'image/gif', lastModified: Date.now() });
      row.__file = outFile;
      row.setAttribute('data-nga-converted-gif', '1');
      try { setRowAutoSize(row, VALUE_AUTO); } catch (e) { /* ignore */ }
      const mb = (r.bytes.length / 1048576).toFixed(1);
      const spec = [];
      if (r.scale < 0.995) spec.push('缩放 ' + Math.round(r.scale * 100) + '%');
      if (r.step > 1) spec.push('隔 ' + r.step + ' 帧取 1 帧（时长不变）');
      const specText = spec.length ? '，' + spec.join('、') : '';
      let sizeNote;
      if (r.fit === 'target') sizeNote = r.step === 1
        ? '，帧数与分辨率完整保留，NGA 保持 GIF 不转视频'
        : '，分辨率未缩放、抽帧后低于视频阈值，NGA 保持 GIF 不转视频';
      else if (r.fit === 'over') sizeNote = '，已保留原始分辨率与全部帧数；体积超过视频阈值，NGA 会把它转成视频播放';
      else sizeNote = '，已尽量抽帧仍超出体积上限，NGA 会把它转成视频或可能上传失败';
      showToast(win, '检测到 WebP 动图（NGA 服务器不支持），已自动转成 GIF 再上传：' + r.width + '×' + r.height + '，' + r.kept + '/' + r.frames + ' 帧' + specText + '，' + mb + ' MB' + sizeNote, 'info');
      log('WebP 动图已转 GIF：' + base + '.gif ' + r.width + 'x' + r.height + ' 帧' + r.kept + '/' + r.frames + ' 缩放' + r.scale.toFixed(2) + ' 步长' + r.step + ' ' + r.bytes.length + 'B fit=' + r.fit);
      return true;
    } catch (e) {
      try { row.setAttribute('data-nga-gif-convert-failed', String((e && e.message) || e)); } catch (e2) { /* ignore */ }
      return false;
    }
  }

  // 静态 WebP 转 PNG：与 GIF 转换同样的排队/等待语义（转换完成前不真正提交）
  function startRowPngConvert(row, win) {
    if (row.__ngaWebpPngConvert) return row.__ngaWebpPngConvert;
    const srcFile = row.__file;
    const p = Promise.resolve().then(function () {
      return convertRowToPng(row, win, srcFile);
    }).then(function (ok) {
      row.__ngaWebpPngConvertDone = true;
      return ok;
    }, function () {
      row.__ngaWebpPngConvertDone = true;
      return false;
    });
    row.__ngaWebpPngConvert = p;
    return p;
  }

  async function convertRowToPng(row, win, srcFile) {
    try {
      if (!srcFile || typeof srcFile.arrayBuffer !== 'function') throw new Error('NO_FILE_DATA');
      const buf = await srcFile.arrayBuffer();
      const r = await NGAWebpPngConv.convertStaticWebpToPng(buf);
      const base = String(srcFile.name || 'image').replace(/\.[^./\\]+$/, '');
      const outFile = new File([r.bytes], base + '.png', { type: 'image/png', lastModified: Date.now() });
      row.__file = outFile;
      row.setAttribute('data-nga-converted-png', '1');
      const hasAlpha = row.getAttribute('data-nga-webp-alpha') === '1';
      // 带透明通道的图不能让站点「自动压缩」转成 JPG（透明丢失、背景变白），切到 pngquant；不透明图尊重用户偏好
      if (hasAlpha) { try { setRowAutoSize(row, VALUE_PNGQUANT); } catch (e) { /* ignore */ } }
      showToast(win, '检测到 WebP 静图（NGA 服务器解不了 WebP 源文件），已自动转成 PNG 再上传：' + r.width + '×' + r.height + (hasAlpha ? '，透明通道已保留' : ''), 'info');
      log('WebP 静图已转 PNG：' + base + '.png ' + r.width + 'x' + r.height + ' ' + r.bytes.length + 'B alpha=' + (hasAlpha ? 1 : 0));
      return true;
    } catch (e) {
      try { row.setAttribute('data-nga-webp-png-failed', String((e && e.message) || e)); } catch (e2) { /* ignore */ }
      return false;
    }
  }

  function showStaticWebpFailure(win, row, reasonText) {
    const err = String(row.getAttribute('data-nga-webp-png-failed') || '');
    let why;
    if (err === 'NO_CREATEIMAGEBITMAP') why = '当前浏览器不支持自动转换（需要支持 createImageBitmap 的 Chrome / Edge / Firefox）';
    else why = '自动转换失败' + (err ? '（' + err + '）' : '');
    showToast(win, '这是 WebP 静图，NGA 服务器解不了 WebP 源文件' + reasonText + '；' + why + '。请手动转成 PNG 或 JPG 再上传。', 'error');
    log('WebP 静图上传失败：' + why);
  }

  function showAnimWebpFailure(win, row, reasonText) {
    const err = String(row.getAttribute('data-nga-gif-convert-failed') || '');
    let why;
    if (err === 'NO_IMAGEDECODER') why = '当前浏览器不支持自动转换（需要 Chrome / Edge 94 及以上）';
    else if (err === 'TOO_MANY_FRAMES' || err === 'TOO_LARGE') why = '帧数或尺寸太大，自动转换开销过高';
    else why = '自动转换失败' + (err ? '（' + err + '）' : '');
    showToast(win, '这是 WebP 动图，NGA 服务器解不了' + reasonText + '；' + why + '。请手动转成 GIF 再上传。', 'error');
    log('WebP 动图上传失败：' + why);
  }

  function showFinalUploadFailure(win, row, retries, reasonText) {
    const compressed = parseInt(row.getAttribute('data-nga-upload-compress') || '0', 10) || 0;
    const gif = isGifRow(row);
    const reasonPart = reasonText || '（可能是 NGA 服务器处理出错，如 gd-webp / 服务器错误）';
    let tail;
    if (retries > 0) {
      tail = compressed > 0
        ? '已自动压缩并重试 ' + retries + ' 次仍失败'
        : '已自动重试 ' + retries + ' 次仍失败';
    } else {
      tail = '未能自动压缩或切换上传模式';
    }
    const advice = gif
      ? 'GIF 动图不能自动压缩（会丢失帧动画）。NGA 对 GIF 按体积处理：1MB 内循环播放，3MB 以上转成 mp4 视频，5MB 以上可能传不上去；请把 GIF 压到 1MB 内（降帧数/缩尺寸）后重试。'
      : '可改用「转webp」、把图片压到 1MB 以内或缩到 1280px 以内后重试。';
    showToast(win, '这张' + (gif ? '动图' : '图片') + '上传失败' + reasonPart + '；' + tail + '，已放回待上传列表。' + advice, 'error');
    log('上传失败，' + tail + reasonPart + '：' + String(row.textContent || '').replace(/\s+/g, ' ').slice(0, 40));
  }

  // 上传失败：把待上传行放回待上传队列；优先用 canvas 缩小图片（解决 gd-webp 缓冲区/内存错误），
  // 同时依次尝试不同 auto_size 压缩模式；仍失败则保留在队列里并提示服务端报错摘要。
  function recoverFailedUpload(win, pf, row) {
    try {
      if (!row || !row.isConnected) return false;
      if (!pf || !pf.o_attachForm || row.parentNode !== pf.o_attachForm) return false;
      // 文件头探测还没回来（极少见）：等结果再决定，避免把动图 WebP 当普通文件白重试 5 次
      if (row.getAttribute('data-nga-anim-webp') === null && row.__ngaWebpProbe && !row.__ngaWebpProbeSettled) {
        row.__ngaWebpProbe.then(function () {
          try { recoverFailedUpload(win, pf, row); } catch (e) { /* ignore */ }
        });
        return true;
      }
      const retries = parseInt(row.getAttribute('data-nga-upload-retry') || '0', 10) || 0;
      const rawNote = String(win.__ngaUploadRaw || '').trim();
      const reason = String(win.__ngaUploadLastError || (rawNote ? ('服务器未返回有效附件数据（原始响应：' + rawNote + '）') : '服务器未返回有效附件数据（空响应/非预期页面）')).trim();
      const reasonText = reason ? '（服务端：' + reason + '）' : '';
      if (retries >= UPLOAD_RETRY_MAX) {
        showFinalUploadFailure(win, row, retries, reasonText);
        return false;
      }

      try { pf.o_attachForm.innerHTML = ''; } catch (e) { /* ignore */ }
      renameRowRadios(row);
      try {
        if (pf.o_waitAttachList.firstChild) pf.o_waitAttachList.insertBefore(row, pf.o_waitAttachList.firstChild);
        else pf.o_waitAttachList.appendChild(row);
      } catch (e) {
        try { pf.o_waitAttachList.appendChild(row); } catch (e2) { return false; }
      }
      try { if (pf.o_attachBtn) pf.o_attachBtn.disabled = null; } catch (e) { /* ignore */ }

      const gifRow = isGifRow(row);
      probeRowWebp(row, win);
      if (row.getAttribute('data-nga-anim-webp') === '1' && row.getAttribute('data-nga-converted-gif') !== '1') {
        // 动图 WebP：NGA 服务器解不了。等浏览器把它转成 GIF 后再重试（选图时已开始转，没开始就现在开始）
        const conv = startRowGifConvert(row, win);
        if (conv) {
          conv.then(function (ok) {
            try {
              if (!row.isConnected) return;
              if (ok) {
                row.setAttribute('data-nga-upload-retry', String(retries + 1));
                showToast(win, '检测到 WebP 动图（NGA 服务器不支持），已自动转成 GIF 并重试', 'warn');
                win.setTimeout(function () { try { pf.attachUpload(); } catch (e) { /* ignore */ } }, 300);
              } else {
                showAnimWebpFailure(win, row, reasonText);
              }
            } catch (e) { /* ignore */ }
          });
          return true;
        }
      }
      if (row.getAttribute('data-nga-static-webp') === '1' && row.getAttribute('data-nga-converted-png') !== '1') {
        // 静态 WebP：NGA 服务器同样解不了。等浏览器把它转成 PNG 后再重试（选图时已开始转，没开始就现在开始）
        const conv = startRowPngConvert(row, win);
        if (conv) {
          conv.then(function (ok) {
            try {
              if (!row.isConnected) return;
              if (ok) {
                row.setAttribute('data-nga-upload-retry', String(retries + 1));
                showToast(win, '检测到 WebP 静图（NGA 服务器不支持），已自动转成 PNG 并重试', 'warn');
                win.setTimeout(function () { try { pf.attachUpload(); } catch (e) { /* ignore */ } }, 300);
              } else {
                showStaticWebpFailure(win, row, reasonText);
              }
            } catch (e) { /* ignore */ }
          });
          return true;
        }
      }
      const tried = new Set(String(row.getAttribute('data-nga-upload-tried') || '').split(',').filter(Boolean));
      if (!tried.size) {
        const cur = currentRowAutoSize(row);
        if (cur) tried.add(cur);
      }
      let nextMode = null;
      const ladder = gifRow ? GIF_RETRY_LADDER : UPLOAD_RETRY_LADDER;
      for (let i = 0; i < ladder.length; i += 1) {
        const candidate = ladder[i];
        if (!tried.has(candidate) && rowHasAutoSizeValue(row, candidate)) { nextMode = candidate; break; }
      }

      // 第 1 次重试不改图片，只换站点原生上传模式（原文件 multipart）；
      // 后续重试才用 canvas 逐级重编码成 File，优先绕开 GD 内存错误；
      // GIF 动图不能用 canvas 重编码（会丢帧变静态图），始终按原文件重试
      const stage = parseInt(row.getAttribute('data-nga-upload-compress') || '0', 10) || 0;
      const wantCompress = retries >= 1 && !gifRow;
      const step = wantCompress && stage < UPLOAD_COMPRESS_STAGES.length ? UPLOAD_COMPRESS_STAGES[stage] : null;

      const finishRetry = function (compressed, info) {
        try {
          let modeNote = '';
          if (nextMode !== null) {
            tried.add(nextMode);
            row.setAttribute('data-nga-upload-tried', Array.from(tried).join(','));
            setRowAutoSize(row, nextMode);
            try { row.setAttribute(UPLOAD_FALLBACK_ATTR, nextMode); } catch (e) { /* ignore */ }
            modeNote = '改用「' + (AUTO_SIZE_LABEL[nextMode] || nextMode) + '」';
          } else if (compressed || gifRow) {
            // 动图没有可用的 canvas 压缩阶段：没有别的原生模式可切时按当前模式原样重试
            const cur = currentRowAutoSize(row) || VALUE_AUTO;
            try { row.setAttribute(UPLOAD_FALLBACK_ATTR, cur); } catch (e) { /* ignore */ }
          } else {
            showFinalUploadFailure(win, row, retries, reasonText);
            return;
          }
          row.setAttribute('data-nga-upload-retry', String(retries + 1));
          let msg = '检测到上传失败' + reasonText + '，';
          const curMode = currentRowAutoSize(row) || VALUE_AUTO;
          if (compressed && step) {
            const fmt = info && info.mime === 'image/png' ? 'PNG' : 'JPEG';
            let desc = '';
            if (info && info.width) {
              const kb = info.size ? '，约 ' + Math.max(1, Math.round(info.size / 1024)) + ' KB' : '';
              desc = '（' + info.width + '×' + info.height + kb + (info.flattened ? '，透明底已合成白底' : '') + '）';
            }
            if (info && info.resized) {
              msg += '已把图片缩到 ' + step.maxDim + 'px 以内并转为 ' + fmt + desc + '，';
            } else {
              msg += '已把图片转为 ' + fmt + desc + '，';
            }
            msg += modeNote ? modeNote + '自动重试' : '按「' + (AUTO_SIZE_LABEL[curMode] || curMode) + '」模式自动重试';
          } else {
            msg += '已' + modeNote + '自动重试';
          }
          msg += '（第 ' + (retries + 1) + ' 次）';
          showToast(win, msg, 'warn');
          log('上传失败重试：' + msg);
          win.setTimeout(function () {
            try { pf.attachUpload(); } catch (e) { /* ignore */ }
          }, 450);
        } catch (e) {
          showFinalUploadFailure(win, row, retries + 1, reasonText);
        }
      };

      if (step) {
        compressRowImage(win, row, step, function (ok, info) {
          try {
            if (ok) row.setAttribute('data-nga-upload-compress', String(stage + 1));
            finishRetry(!!ok, info);
          } catch (e) {
            showFinalUploadFailure(win, row, retries + 1, reasonText);
          }
        });
        return true;
      }
      finishRetry(false, null);
      return true;
    } catch (e) { return false; }
  }

  // 监听一次上传：XHR 结束 / 超时后，若待上传行仍卡在表单里（没被 add1Attach 移入已上传列表），判定失败并恢复
  function startUploadWatch(win, pf, row) {
    if (!row) return;
    probeRowWebp(row, win);
    const startedAt = Date.now();
    let sawActive = false;
    function schedule() { win.setTimeout(tick, 250); }
    function tick() {
      try {
        if (!row.isConnected) return;
        if (row.parentNode === pf.o_attachList) return; // 已成功进入「已上传的附件」
        if (row.parentNode !== pf.o_attachForm) return; // 已被其他流程移走
        if (win.__ngaUploadXhrActive) { sawActive = true; schedule(); return; }
        // 本次上传的 XHR 已结束（上传可能很快，轮询没撞上 active 状态，用结束时间戳判断）
        const xhrEnded = sawActive || (win.__ngaUploadXhrEndAt && win.__ngaUploadXhrEndAt >= startedAt);
        if (xhrEnded) {
          if (Date.now() - (win.__ngaUploadXhrEndAt || 0) > 400) recoverFailedUpload(win, pf, row);
          else schedule();
          return;
        }
        // 没观察到上传 XHR（例如单文件 iframe 提交，或上传尚未开始）：给更宽裕的等待时间
        if (Date.now() - startedAt > 5000) {
          if (!win.__ngaUploadLastError) win.__ngaUploadLastError = '未检测到上传响应（可能网络超时或请求被拦截）';
          recoverFailedUpload(win, pf, row);
        }
        else schedule();
      } catch (e) { /* ignore */ }
    }
    schedule();
  }

  // 上传结果防御：add1Attach 收到非法 url（旧数据重放/响应缺字段）时不当成成功，直接按失败恢复。
  // 注意：站点 add1Attach 还挂载了 .sub / .getDispThumb 静态方法（内部会用 this.add1Attach.sub / getDispThumb），
  // 包装函数必须把它们一并复制过来，否则服务端已成功却在 add1Attach 内抛 TypeError，被误判为上传失败。
  function installUploadResultGuard(win, pf) {
    if (pf.__ngaAdd1AttachGuarded) return;
    pf.__ngaAdd1AttachGuarded = true;
    const origAdd = pf.add1Attach;
    if (typeof origAdd !== 'function') return;
    const wrapped = function (opt, time, attach, checkSum, url, isimg, thumb) {
      try {
        const fresh = arguments.length <= 7; // 上传回调只传 7 个参数；载入已有附件 / 备份恢复会带 tid、pid、aid
        const validUrl = typeof url === 'string' && url.trim().length > 0 && url.length <= 300 && !/[\s<>"']/.test(url);
        if (fresh && !validUrl) {
          if (!win.__ngaUploadLastError) win.__ngaUploadLastError = '服务端返回的附件地址无效（' + String(url || '空') + '）';
          if (recoverFailedUpload(win, pf, pickUploadRow(pf))) return undefined;
        }
      } catch (e) { /* ignore */ }
      try {
        return origAdd.apply(this, arguments);
      } catch (err) {
        try { win.__ngaUploadLastError = 'add1Attach 处理失败：' + ((err && err.message) ? err.message : String(err)); } catch (e) { /* ignore */ }
        try { if (recoverFailedUpload(win, pf, pickUploadRow(pf))) return undefined; } catch (e) { /* ignore */ }
        throw err;
      }
    };
    try {
      Object.keys(origAdd).forEach(function (k) {
        try { wrapped[k] = origAdd[k]; } catch (e) { /* ignore */ }
      });
      if (typeof origAdd.sub === 'function') wrapped.sub = origAdd.sub;
      if (typeof origAdd.getDispThumb === 'function') wrapped.getDispThumb = origAdd.getDispThumb;
    } catch (e) { /* ignore */ }
    pf.add1Attach = wrapped;
  }

  // 钩住站点的上传函数，保证无论手动点「上传附件」还是自动上传，提交前都按偏好设置
  function hookPostfunc(win) {
    let pf;
    try { pf = win.postfunc; } catch (e) { return; }
    if (!pf || pf.__ngaAutoUploadHooked) return;
    pf.__ngaAutoUploadHooked = true;

    try { installUploadXhrTracker(win); } catch (e) { /* ignore */ }
    try { installUploadResultGuard(win, pf); } catch (e) { /* ignore */ }

    ['attachUpload', 'attachUploadSingle'].forEach(function (fnName) {
      const orig = pf[fnName];
      if (typeof orig !== 'function') return;
      pf[fnName] = function () {
        try { enforceRows(win.document, readMode()); } catch (e) { /* ignore */ }
        const pendingRow = fnName === 'attachUpload' && pf.o_waitAttachList ? pf.o_waitAttachList.firstChild : null;
        if (pendingRow) { try { probeRowWebp(pendingRow, win); } catch (e) { /* ignore */ } }
        // 文件头探测还没出结果（站点自动上传/手速很快时会撞上）：等几毫秒出结果再继续，
        // 确认是动图 WebP 就转入下面的「等转换完成」分支，避免先发一次注定失败的请求
        if (pendingRow && pendingRow.__ngaWebpProbe && !pendingRow.__ngaWebpProbeSettled) {
          if (!pendingRow.__ngaGifProbeWaitQueued) {
            pendingRow.__ngaGifProbeWaitQueued = true;
            const selfP = this;
            const argsP = arguments;
            pendingRow.__ngaWebpProbe.then(function () {
              pendingRow.__ngaGifProbeWaitQueued = false;
              try { pf[fnName].apply(selfP, argsP); } catch (e) { /* ignore */ }
            });
          }
          return;
        }
        // 动图 WebP 还在转 GIF：等转换结束再真正提交，避免先发一次注定失败的请求
        if (pendingRow && pendingRow.__ngaGifConvert && !pendingRow.__ngaGifConvertDone) {
          if (!pendingRow.__ngaGifWaitQueued) {
            pendingRow.__ngaGifWaitQueued = true;
            showToast(win, '正在把 WebP 动图转成 GIF，完成后自动上传…', 'info');
            const self = this;
            const args = arguments;
            pendingRow.__ngaGifConvert.then(function () {
              pendingRow.__ngaGifWaitQueued = false;
              try { pf[fnName].apply(self, args); } catch (e) { /* ignore */ }
            });
          }
          return;
        }
        // 静态 WebP 还在转 PNG：同样等转换结束再真正提交
        if (pendingRow && pendingRow.__ngaWebpPngConvert && !pendingRow.__ngaWebpPngConvertDone) {
          if (!pendingRow.__ngaPngWaitQueued) {
            pendingRow.__ngaPngWaitQueued = true;
            showToast(win, '正在把 WebP 静图转成 PNG，完成后自动上传…', 'info');
            const selfP = this;
            const argsP = arguments;
            pendingRow.__ngaWebpPngConvert.then(function () {
              pendingRow.__ngaPngWaitQueued = false;
              try { pf[fnName].apply(selfP, argsP); } catch (e) { /* ignore */ }
            });
          }
          return;
        }
        // 清空上一次上传留下的全局响应数据：服务器处理失败（只返回报错、不写新数据）时，
        // NGA 的 onload 不会拿到旧附件数据，避免把上一张图当成本次上传成功（假“已上传”）。
        if (fnName === 'attachUpload') {
          try { win.script_muti_get_var_store = undefined; } catch (e) { /* ignore */ }
        }
        const r = orig.apply(this, arguments);
        if (pendingRow) { try { startUploadWatch(win, pf, pendingRow); } catch (e) { /* ignore */ } }
        return r;
      };
    });

    // 拦截插入编辑器的文本：仅按开关折叠，不改写站点插入的图片链接（缩略图保持缩略图、完整大小保持完整大小）
    if (typeof pf.addText === 'function' && !pf.__ngaAddTextHooked) {
      pf.__ngaAddTextHooked = true;
      const origAddText = pf.addText;
      pf.addText = function (txt) {
        // 可视化编辑器打开时，站点只把内容发给 iframe，不写 textarea；此处不能再改 textarea，否则内容会错位
        const wysiwygOpen = !!(this.o_wysiwyg_editor_sw && this.o_wysiwyg_editor_sw._open);
        if (wysiwygOpen) return origAddText.apply(this, arguments);

        const fold = readFold();
        const img = isAttachImgText(txt);

        let o = null;
        try { o = this.o_focus_content || this.o_content; } catch (e) { o = null; }
        const canPos = !!(o && typeof o.setSelectionRange === 'function');

        if (fold && img && !canPos) {
          return origAddText.call(this, foldAttachImg(txt));
        }

        let start = 0;
        if (fold && img && canPos) {
          try { start = o.selectionStart; } catch (e) { start = 0; }
        }

        const r = origAddText.apply(this, arguments);

        if (fold && img && canPos) {
          try { foldInsertedImg(o, start, txt); } catch (e) { /* ignore */ }
        }
        return r;
      };
    }

    applyDefaultScale(win);
  }

  // 只有发帖/回复/编辑页（post.php）才显示右下角控制面板；
  // 读帖页、列表页以及前进/后退到非编辑页时必须隐藏，避免其它页面上的 file 控件误触发。
  function isPostEditPage(win, doc) {
    try {
      if (!win || !doc) return false;
      let path = '';
      try { path = String((win.location && win.location.pathname) || ''); } catch (e) { path = ''; }
      if (!/\/post\.php(?:\/|$)/i.test(path)) return false;
      return !!doc.querySelector('textarea[name="post_content"]') ||
        !!doc.getElementById('waituploadattach') ||
        !!doc.getElementById('uploadedattach') ||
        !!doc.querySelector('input[type="file"][name^="attachment_file"]');
    } catch (e) { return false; }
  }

  function setPanelVisible(win, doc, visible) {
    try {
      if (!doc || (win && win.top !== win)) return false;
      const panel = doc.getElementById(PANEL_ID);
      if (!panel) return false;
      const disp = visible ? 'flex' : 'none';
      if (panel.style.display !== disp) panel.style.display = disp;
      return true;
    } catch (e) { return false; }
  }

  function hasUploader(doc) {
    try {
      return !!doc.getElementById('waituploadattach') ||
        !!doc.getElementById('uploadedattach') ||
        !!doc.querySelector('input[type="file"][name^="attachment_file"]') ||
        !!doc.querySelector('input[type="file"]');
    } catch (e) {
      return false;
    }
  }

  // 齿轮里的「压缩/格式」下拉框（含 ---- / 默认自动压缩 / 默认转webp）
  function findGearSelect(doc) {
    let selects;
    try { selects = doc.querySelectorAll('select'); } catch (e) { return null; }
    for (let i = 0; i < selects.length; i++) {
      let vals = [];
      try {
        vals = Array.prototype.map.call(selects[i].options, function (o) { return o.value; });
      } catch (e) { vals = []; }
      if (vals.indexOf('auto') !== -1 && vals.indexOf('webp') !== -1) return selects[i];
    }
    return null;
  }

  // 给齿轮下拉框补上「默认压缩(pngquant)」并设为默认，配合站点 defScale 机制生效
  function ensureGearOption(doc, mode) {
    const sel = findGearSelect(doc);
    if (!sel) return;
    if (sel.__ngaGearMode === mode) return;
    sel.__ngaGearMode = mode;

    let pq = null;
    for (let i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value === 'pq') { pq = sel.options[i]; break; }
    }
    if (!pq) {
      pq = doc.createElement('option');
      pq.value = 'pq';
      pq.textContent = '默认压缩(pngquant)';
      sel.appendChild(pq);
    }
    const target = mode === MODE_COMPRESS ? 'pq' : 'webp';
    if (sel.value !== target) {
      sel.value = target;
      try {
        const win = doc.defaultView || window;
        sel.dispatchEvent(new win.Event('change', { bubbles: true }));
      } catch (e) { /* ignore */ }
    }
  }

  // ---------- 右下角模式角标 ----------

  function ensureBadge(win, doc) {
    try { if (win.top !== win) return; } catch (e) { return; }
    const existingPanel = doc.getElementById(PANEL_ID);
    if (existingPanel) {
      if (existingPanel.style.display !== 'flex') existingPanel.style.display = 'flex';
      updateBadge(win);
      return;
    }

    const panel = doc.createElement('div');
    panel.id = PANEL_ID;
    panel.style.cssText = [
      'position:fixed', 'right:12px', 'bottom:12px', 'z-index:2147483000',
      'display:flex', 'flex-direction:column', 'align-items:flex-end', 'gap:4px'
    ].join(';');

    const badge = doc.createElement('div');
    badge.id = BADGE_ID;
    badge.style.cssText = [
      'padding:6px 10px', 'border-radius:6px', 'cursor:pointer',
      'font:12px/1.6 "Microsoft YaHei",sans-serif',
      'background:rgba(0,0,0,.72)', 'color:#fff', 'user-select:none',
      'box-shadow:0 2px 8px rgba(0,0,0,.3)', 'opacity:.85'
    ].join(';');
    badge.title = '点击切换：压缩(pngquant) / 不压缩(原图) / 转webp';
    badge.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      toggleMode(win);
    }, true);

    const foldBtn = doc.createElement('div');
    foldBtn.id = FOLD_BTN_ID;
    foldBtn.style.cssText = [
      'padding:5px 10px', 'border-radius:6px', 'cursor:pointer',
      'font:12px/1.6 "Microsoft YaHei",sans-serif',
      'background:rgba(0,0,0,.72)', 'color:#fff', 'user-select:none',
      'box-shadow:0 2px 8px rgba(0,0,0,.3)', 'opacity:.85'
    ].join(';');
    foldBtn.title = '点击切换：插入图片时是否用 [collapse] 折叠（批量上传只折叠成一块）';
    foldBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      toggleFold(win);
    }, true);

    // 全选/取消全选：仅控制勾选，不会在未确认时触发删除
    const selWrap = doc.createElement('label');
    selWrap.id = SELECT_ALL_WRAP_ID;
    selWrap.style.cssText = [
      'padding:5px 10px', 'border-radius:6px', 'cursor:pointer',
      'font:12px/1.6 "Microsoft YaHei",sans-serif',
      'background:rgba(0,0,0,.72)', 'color:#fff', 'user-select:none',
      'box-shadow:0 2px 8px rgba(0,0,0,.3)', 'opacity:.85',
      'border-left:3px solid #f39c12', 'white-space:nowrap', 'display:none'
    ].join(';');
    selWrap.title = '全选/取消全选可删除的附件（只切换勾选，不会直接删除）';
    const selBox = doc.createElement('input');
    selBox.type = 'checkbox';
    selBox.id = SELECT_ALL_BOX_ID;
    selBox.setAttribute('aria-label', '全选可删除的附件');
    selBox.style.cssText = 'margin:0 4px 0 0;vertical-align:middle;cursor:pointer;accent-color:#3a8ee6;';
    const selText = doc.createElement('span');
    selText.id = SELECT_ALL_TEXT_ID;
    selText.textContent = '全选附件';
    selWrap.appendChild(selBox);
    selWrap.appendChild(selText);
    selBox.addEventListener('change', function (e) {
      try { e.stopPropagation(); } catch (err) { /* ignore */ }
      try { toggleSelectAll(win, selBox.checked); } catch (err) { /* ignore */ }
    });
    selWrap.addEventListener('click', function (e) {
      try { e.stopPropagation(); } catch (err) { /* ignore */ }
    });

    const delBtn = doc.createElement('div');
    delBtn.id = DEL_BTN_ID;
    delBtn.style.cssText = [
      'padding:5px 10px', 'border-radius:6px', 'cursor:pointer',
      'font:12px/1.6 "Microsoft YaHei",sans-serif',
      'background:rgba(0,0,0,.72)', 'color:#fff', 'user-select:none',
      'box-shadow:0 2px 8px rgba(0,0,0,.3)', 'opacity:.85',
      'border-left:3px solid #e74c3c', 'white-space:nowrap'
    ].join(';');
    delBtn.textContent = DEFAULT_DEL_BTN_TEXT;
    delBtn.title = DEFAULT_DEL_BTN_TITLE;
    delBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      batchDeleteAttach(win);
    }, true);

    panel.appendChild(badge);
    panel.appendChild(foldBtn);
    panel.appendChild(selWrap);
    panel.appendChild(delBtn);
    doc.body.appendChild(panel);
    updateBadge(win);
  }

  function updateBadge(win) {
    try {
      if (win.top !== win) return;
      const el = win.document.getElementById(BADGE_ID);
      if (el) {
        const mode = readMode();
        const text = '上传图片：' + MODE_LABEL[mode] + ' v' + SCRIPT_VERSION;
        if (el.textContent !== text) el.textContent = text;
        const border = '3px solid ' + MODE_COLOR[mode];
        if (el.style.borderLeft !== border) el.style.borderLeft = border;
      }
      const fb = win.document.getElementById(FOLD_BTN_ID);
      if (fb) {
        const on = readFold();
        const foldText = '图片折叠：' + (on ? '开' : '关');
        if (fb.textContent !== foldText) fb.textContent = foldText;
        const border = on ? '3px solid #f39c12' : '3px solid #7f8c8d';
        if (fb.style.borderLeft !== border) fb.style.borderLeft = border;
      }
    } catch (e) { /* ignore */ }
  }

  function toggleFold(win) {
    const next = !readFold();
    writeFold(next);
    updateBadge(win);
    log('图片折叠已' + (next ? '开启' : '关闭'));
  }

  function toggleMode(win) {
    const cur = readMode();
    const next = MODES[(MODES.indexOf(cur) + 1) % MODES.length];
    writeMode(next);
    updateBadge(win);
    applyDefaultScale(win);
    safeScan(win.document, win);
    log('已切换为' + MODE_LABEL[next]);
  }

  // ---------- 扫描与监听 ----------

  function scan(doc, win) {
    if (!doc || !doc.body) return;
    try { hookPostfunc(win); } catch (e) { /* ignore */ }
    try { hookWysiwygToggle(win); } catch (e) { /* ignore */ }
    try { if (!win.__ngaEditorHeightHooked) installEditorHeightFallback(win); } catch (e) { /* ignore */ }
    try { if (!win.__ngaDialogBypassInstalled) installDialogBypass(win); } catch (e) { /* ignore */ }
    try { installPostSubmitGuard(win); } catch (e) { /* ignore */ }
    try { installAttachImageFallback(doc, win); } catch (e) { /* ignore */ }
    try { scanAttachImages(doc, win); } catch (e) { /* ignore */ }

    if (!isPostEditPage(win, doc) || !hasUploader(doc)) {
      setPanelVisible(win, doc, false);
      return;
    }

    ensureBadge(win, doc);
    setPanelVisible(win, doc, true);
    syncAttachmentSelection(win, doc);
    ensureGearOption(doc, readMode());
    try { scanAnimWebpRows(doc, win); } catch (e) { /* ignore */ }
    enforceRows(doc, readMode());
  }

  function safeScan(doc, win) {
    try { scan(doc, win); } catch (e) { /* 任何异常都不影响页面 */ }
  }

  function observe(win) {
    let doc;
    try { doc = win.document; } catch (e) { return; }
    if (!doc || !doc.documentElement || doc.__ngaAutoUploadHooked) return;
    // 可视化编辑器 iframe 内只安装编辑器自身修复，不运行发帖页/读帖页的扫描与 UI
    if (isEditorShellDoc(win, doc)) {
      installEditorShellFixes(win);
      return;
    }
    doc.__ngaAutoUploadHooked = true;

    let timer = 0;
    function schedule() {
      if (timer) return;
      timer = setTimeout(function () {
        timer = 0;
        safeScan(doc, win);
        hookFrames();
      }, 150);
    }

    function hookFrames() {
      let frames;
      try { frames = doc.querySelectorAll('iframe'); } catch (e) { return; }
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i];
        if (f.__ngaAutoUploadFrame) continue;
        f.__ngaAutoUploadFrame = true;
        f.addEventListener('load', function () {
          try { if (f.contentWindow) observe(f.contentWindow); } catch (e) { /* ignore */ }
        });
        try { if (f.contentWindow) observe(f.contentWindow); } catch (e) { /* ignore */ }
      }
    }

    safeScan(doc, win);
    hookFrames();
    scheduleResumeDeletes(win);

    try {
      const MO = win.MutationObserver;
      new MO(schedule).observe(doc.documentElement, { childList: true, subtree: true });
    } catch (e) { /* ignore */ }
    try {
      win.addEventListener('scroll', schedule, { passive: true });
      win.addEventListener('resize', schedule, { passive: true });
    } catch (e) {
      try { win.addEventListener('scroll', schedule, false); } catch (e2) { /* ignore */ }
    }
    // 前进/后退、站内历史记录切换或 bfcache 恢复时重新判断是否为编辑页，及时显示/隐藏面板
    try { win.addEventListener('popstate', schedule); } catch (e) { /* ignore */ }
    try { win.addEventListener('hashchange', schedule); } catch (e) { /* ignore */ }
    try {
      win.addEventListener('pageshow', function () {
        try { safeScan(doc, win); } catch (e) { /* ignore */ }
        schedule();
      });
    } catch (e) { /* ignore */ }
    try {
      const hist = win.history;
      if (hist && typeof hist.pushState === 'function' && !hist.__ngaAutoHistHooked) {
        hist.__ngaAutoHistHooked = true;
        ['pushState', 'replaceState'].forEach(function (fnName) {
          const orig = hist[fnName];
          if (typeof orig !== 'function') return;
          hist[fnName] = function () {
            const ret = orig.apply(this, arguments);
            try { schedule(); } catch (e) { /* ignore */ }
            return ret;
          };
        });
      }
    } catch (e) { /* ignore */ }

    // 兜底轮询：站点上传控件较晚初始化
    let ticks = 0;
    const iv = setInterval(function () {
      if (++ticks > 90) { clearInterval(iv); return; }
      safeScan(doc, win);
      hookFrames();
    }, 1000);
  }

  observe(window);
})();
