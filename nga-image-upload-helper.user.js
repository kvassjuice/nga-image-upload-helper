// ==UserScript==
// @name         NGA 图片上传默认原图 / 压缩(pngquant) / 转webp 切换
// @namespace    https://bbs.nga.cn/
// @version      2.9.0
// @description  NGA 上传附件可选 pngquant / 原图 / 转webp；图片自动折叠，可视化编辑器加载看门狗，支持无弹窗批量删除附件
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

  // NGA 附件行的压缩单选框：name=attachment_file<随机数>_auto_size
  // value: 0=不压缩(原图) 1=自动压缩 5=压缩(pngquant) 8=转webp
  const RADIO_NAME_RE = /^attachment_file\d+_auto_size$/;
  const RADIO_SELECTOR = 'input[type="radio"][name$="_auto_size"]';
  const VALUE_ORIGINAL = '0';
  const VALUE_AUTO = '1';
  const VALUE_PNGQUANT = '5';
  const VALUE_WEBP = '8';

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

    const groups = new Map();
    for (let i = 0; i < radios.length; i++) {
      const r = radios[i];
      const name = r.getAttribute('name') || '';
      if (!RADIO_NAME_RE.test(name)) continue;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(r);
    }

    groups.forEach(function (list, name) {
      if (mode === MODE_ORIGINAL) {
        let no = null;
        for (let i = 0; i < list.length; i++) {
          if (list[i].value === VALUE_ORIGINAL) { no = list[i]; break; }
        }
        if (no) {
          clickRadio(no);
          setNoWatermark(no);
        } else {
          // 普通账号没有「不压缩」单选项：补一个隐藏项，上传时随表单提交 auto_size=0
          let injected = null;
          for (let i = 0; i < list.length; i++) {
            if (list[i].hasAttribute('data-nga-auto-upload')) { injected = list[i]; break; }
          }
          if (!injected) {
            injected = doc.createElement('input');
            injected.type = 'radio';
            injected.name = name;
            injected.value = VALUE_ORIGINAL;
            injected.style.display = 'none';
            injected.setAttribute('data-nga-auto-upload', 'no');
            list[0].parentNode.appendChild(injected);
            log('已为待上传附件写入「不压缩(auto_size=0)」');
          }
          if (!injected.checked) {
            injected.checked = true;
            // 触发 change，保持与站点控件行为一致
            try {
              const win = doc.defaultView || window;
              injected.dispatchEvent(new win.Event('change', { bubbles: true }));
            } catch (e) { /* ignore */ }
          }
          for (let i = 0; i < list.length; i++) {
            if (list[i] !== injected && list[i].checked) list[i].checked = false;
          }
          setNoWatermark(injected);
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

  function sendEditorBootstrap(win, pf) {
    let f;
    try { f = pf && pf.o_wysiwyg_editor; } catch (e) { f = null; }
    if (!f || !f.contentWindow) return false;
    let content = '';
    try { content = (pf.o_content && typeof pf.o_content.value === 'string') ? pf.o_content.value : ''; } catch (e) { content = ''; }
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

    const state = { alive: false, tries: 0, timer: 0, lastSend: 0 };

    // 只要收到同源 iframe 发来的任何消息，就认为可视化编辑器已正常启动
    try {
      win.addEventListener('message', function (e) {
        try {
          const f = pf.o_wysiwyg_editor;
          if (f && e.source === f.contentWindow) {
            state.alive = true;
          }
        } catch (err) { /* ignore */ }
      });
    } catch (e) { /* ignore */ }

    function stopWatch() {
      if (state.timer) {
        try { clearInterval(state.timer); } catch (e) { /* ignore */ }
        state.timer = 0;
      }
    }

    function startWatch() {
      stopWatch();
      state.alive = false;
      state.tries = 0;
      state.lastSend = 0;
      const start = Date.now();
      state.timer = setInterval(function () {
        try {
          if (!sw._open) { stopWatch(); return; }
          if (state.alive) { stopWatch(); return; }
          const f = pf.o_wysiwyg_editor;
          if (!f || !f.src || f.src === 'about:blank') return;
          const now = Date.now();
          // 先给站点自身 onload 留 1.2 秒；之后每 1.5 秒补发一次，最多 5 次
          if (now - start < 1200) return;
          if (state.lastSend && now - state.lastSend < 1500) return;
          if (state.tries >= 5) {
            stopWatch();
            log('可视化编辑器加载失败，已切回传统编辑器');
            try { if (sw._open) sw.click(); } catch (e) { /* ignore */ }
            return;
          }
          state.tries++;
          state.lastSend = now;
          sendEditorBootstrap(win, pf);
          log('可视化编辑器未响应，已重新发送正文（第 ' + state.tries + ' 次）');
        } catch (err) { stopWatch(); }
      }, 300);
    }

    // iframe 加载完成后兜底检查一次：若站点 onload 没发出内容（白屏），立即补发
    try {
      const ed = pf.o_wysiwyg_editor;
      if (ed && !ed.__ngaWysiwygLoadHooked) {
        ed.__ngaWysiwygLoadHooked = true;
        ed.addEventListener('load', function () {
          setTimeout(function () {
            try {
              if (sw._open && !state.alive && ed.src && ed.src !== 'about:blank') {
                state.tries++;
                state.lastSend = Date.now();
                sendEditorBootstrap(win, pf);
                log('可视化编辑器加载后未响应，已补发正文');
              }
            } catch (e) { /* ignore */ }
          }, 500);
        });
      }
    } catch (e) { /* ignore */ }

    // 捕获阶段监听点击，确保拿到切换前的状态
    sw.addEventListener('click', function () {
      try {
        if (!sw._open) {
          // 即将打开：稍后站点处理器把 _open 置 1、src 设好后开始看门狗
          setTimeout(function () {
            try { if (sw._open) startWatch(); } catch (e) { /* ignore */ }
          }, 0);
        } else {
          stopWatch();
          state.alive = false;
        }
      } catch (e) { /* ignore */ }
    }, true);
  }

  const CONFIRM_BYPASS_ATTR = 'data-nga-bypass-confirm';

  // 在页面上下文里包一层 window.confirm：批删期间直接放行，平时保持原行为
  function installConfirmBypass(win) {
    if (win.__ngaConfirmBypassInstalled) return;
    win.__ngaConfirmBypassInstalled = true;
    try {
      const doc = win.document;
      const s = doc.createElement('script');
      s.textContent = '(function(){ if (window.__ngaConfirmBypassPage) return; window.__ngaConfirmBypassPage = 1;' +
        ' var orig = window.confirm;' +
        ' window.confirm = function(msg){' +
        '  try { if (document.documentElement && document.documentElement.getAttribute("' + CONFIRM_BYPASS_ATTR + '") === "1") return true; } catch (e) {}' +
        '  return orig ? orig.call(window, msg) : true;' +
        ' }; })();';
      (doc.head || doc.documentElement).appendChild(s);
      if (s.parentNode) s.parentNode.removeChild(s);
    } catch (e) { /* CSP 等异常时退回直接改 confirm */ }
    try {
      if (!win.__ngaConfirmBypassDirect) {
        win.__ngaConfirmBypassDirect = true;
        const orig = win.confirm;
        win.confirm = function () {
          try { if (win.document.documentElement.getAttribute(CONFIRM_BYPASS_ATTR) === '1') return true; } catch (e) { /* ignore */ }
          return orig ? orig.apply(win, arguments) : true;
        };
      }
    } catch (e) { /* ignore */ }
  }

  // 批量删除已上传附件：不弹任何提示，静默点击站点自带的「删除附件」按钮
  function batchDeleteAttach(win) {
    const doc = win.document;
    let btns = [];
    try {
      btns = [].slice.call(doc.querySelectorAll('#uploadedattach button.deleteAttach'));
    } catch (e) { btns = []; }
    if (!btns.length) {
      log('没有可批量删除的附件（只有已发布主题的附件支持删除）');
      return;
    }
    installConfirmBypass(win);
    const root = doc.documentElement;
    try { root.setAttribute(CONFIRM_BYPASS_ATTR, '1'); } catch (e) { /* ignore */ }
    try {
      btns.forEach(function (b) {
        try { b.click(); } catch (e) { /* ignore */ }
      });
    } finally {
      try { root.removeAttribute(CONFIRM_BYPASS_ATTR); } catch (e) { /* ignore */ }
    }
    log('已批量删除 ' + btns.length + ' 个附件');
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

  // 直接写站点默认压缩方式：compress -> pq，webp -> webp，original -> 不设默认（由 enforceRows 写入 auto_size=0）
  function applyDefaultScale(win) {
    try {
      if (win.postfunc) {
        const mode = readMode();
        win.postfunc.defScale = mode === MODE_COMPRESS ? 'pq' : (mode === MODE_WEBP ? 'webp' : '');
      }
    } catch (e) { /* ignore */ }
  }

  // 钩住站点的上传函数，保证无论手动点「上传附件」还是自动上传，提交前都按偏好设置
  function hookPostfunc(win) {
    let pf;
    try { pf = win.postfunc; } catch (e) { return; }
    if (!pf || pf.__ngaAutoUploadHooked) return;
    pf.__ngaAutoUploadHooked = true;

    ['attachUpload', 'attachUploadSingle'].forEach(function (fnName) {
      const orig = pf[fnName];
      if (typeof orig !== 'function') return;
      pf[fnName] = function () {
        try { enforceRows(win.document, readMode()); } catch (e) { /* ignore */ }
        return orig.apply(this, arguments);
      };
    });

    // 拦截插入编辑器的文本：站内附件图片按开关折叠，连续插入合并为同一块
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

  function hasUploader(doc) {
    try {
      return !!doc.getElementById('waituploadattach') ||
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
    const target = mode === MODE_COMPRESS ? 'pq' : (mode === MODE_WEBP ? 'webp' : '');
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
    if (doc.getElementById(PANEL_ID)) {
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

    const delBtn = doc.createElement('div');
    delBtn.id = DEL_BTN_ID;
    delBtn.style.cssText = [
      'padding:5px 10px', 'border-radius:6px', 'cursor:pointer',
      'font:12px/1.6 "Microsoft YaHei",sans-serif',
      'background:rgba(0,0,0,.72)', 'color:#fff', 'user-select:none',
      'box-shadow:0 2px 8px rgba(0,0,0,.3)', 'opacity:.85',
      'border-left:3px solid #e74c3c'
    ].join(';');
    delBtn.textContent = '批量删除附件';
    delBtn.title = '一键静默删除当前已上传的全部附件';
    delBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      batchDeleteAttach(win);
    }, true);

    panel.appendChild(badge);
    panel.appendChild(foldBtn);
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
        el.textContent = '上传图片：' + MODE_LABEL[mode] + ' v2.9.0';
        el.style.borderLeft = '3px solid ' + MODE_COLOR[mode];
      }
      const fb = win.document.getElementById(FOLD_BTN_ID);
      if (fb) {
        const on = readFold();
        fb.textContent = '图片折叠：' + (on ? '开' : '关');
        fb.style.borderLeft = on ? '3px solid #f39c12' : '3px solid #7f8c8d';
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
    hookPostfunc(win);
    hookWysiwygToggle(win);

    if (!hasUploader(doc)) return;

    ensureBadge(win, doc);
    ensureGearOption(doc, readMode());
    enforceRows(doc, readMode());
  }

  function safeScan(doc, win) {
    try { scan(doc, win); } catch (e) { /* 任何异常都不影响页面 */ }
  }

  function observe(win) {
    let doc;
    try { doc = win.document; } catch (e) { return; }
    if (!doc || !doc.documentElement || doc.__ngaAutoUploadHooked) return;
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

    try {
      const MO = win.MutationObserver;
      new MO(schedule).observe(doc.documentElement, { childList: true, subtree: true });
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
