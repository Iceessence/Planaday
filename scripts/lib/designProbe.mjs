// Prompt 2.4.1A5 (Checkpoints AF and AH): the design probe, and the perceptual fingerprint of a screenshot.
//
// designProbe runs inside the page (it is serialised with Function.prototype.toString, so it must not use anything from
// this module's scope). It measures the current module screen and reports findings for the runtime rules in
// src/core/registry/designRules.ts, plus the structure and metrics the visual references keep:
//   findings   { rule, detail, key } — `key` identifies the finding across runs (view, rule and the element) so the
//              discrepancy ledger can list known ones;
//   structure  the visible controls (role, name, landmark region, box on an 8 px grid), headings and landmarks;
//   metrics    counts (controls, above the fold), text length and whether the contract's primary action is visible;
//   candidates the controls that have no React handler, for the runner to confirm with DOMDebugger.getEventListeners
//              (a listener added with addEventListener is invisible to React props).
//
// The Node half (fingerprint, compareFingerprint, decodePng) turns a PNG screenshot into a grey-level block grid and
// compares two grids. It decodes PNG itself with zlib so the tool needs no image library.

import zlib from 'node:zlib';

/* eslint-disable no-restricted-syntax */
export function designProbe(options) {
  const opts = Object.assign({ coarse: false, isSettings: false, empty: false, primaryLabels: [], specialized: [], focusSample: 8, maxControls: 400 }, options || {});
  const findings = [];
  let checks = 0;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const main = document.querySelector('main#dp-main-content');
  const stage = document.querySelector('.dp-module-stage') || main;
  if (!main || !stage) return { findings: [{ rule: 'probe', detail: 'main#dp-main-content is missing', key: 'probe:no-main' }], checks: 0, structure: null, metrics: null, candidates: [] };

  const INTERACTIVE = [
    'button', 'a[href]', 'input:not([type="hidden"])', 'select', 'textarea', 'summary',
    '[role="button"]', '[role="link"]', '[role="menuitem"]', '[role="menuitemcheckbox"]', '[role="menuitemradio"]', '[role="tab"]',
    '[role="switch"]', '[role="checkbox"]', '[role="radio"]', '[role="option"]', '[role="slider"]', '[role="spinbutton"]', '[role="combobox"]',
  ].join(',');
  const NATIVE = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);
  const ROVING = '[role="toolbar"],[role="tablist"],[role="listbox"],[role="menu"],[role="menubar"],[role="grid"],[role="radiogroup"],[role="tree"],[role="treegrid"]';
  const REPEATED = 'li,[role="listitem"],tr,[role="row"],article,[role="article"],[role="gridcell"],[role="option"],.dp-card,[data-record-id]';
  const LANDMARK = 'header,nav,footer,aside,dialog,[role="dialog"],[role="toolbar"],[role="navigation"],[role="banner"],[role="contentinfo"],[role="complementary"],[role="tablist"],main';
  const SPECIALIZED = {
    chart: 'svg,canvas,[class*="chart"],[class*="heatmap"],[class*="graph"]',
    canvas: 'canvas,svg,[class*="canvas"],[class*="board"],[class*="slide"]',
    spreadsheet: 'table,[class*="grid"],[class*="sheet"],[class*="cell"]',
    code: 'pre,code,[class*="code"],[class*="editor"],[class*="output"]',
    artwork: 'img,canvas,svg,[class*="paper"],[class*="page"],[class*="planner"],[class*="book"],[class*="photo"]',
    media: 'img,[class*="artwork"],[class*="cover"],[class*="album"],[class*="now-playing"]',
    document: 'canvas,[class*="page"],[class*="pdf"],[class*="manuscript"]',
    time_face: '[class*="clock"],[class*="time"],[class*="digits"],[class*="countdown"]',
    game: 'svg,canvas,[class*="graph"],[class*="node"]',
  };
  const specializedSelector = opts.specialized.map(kind => SPECIALIZED[kind]).filter(Boolean).join(',');
  const inSpecialized = el => Boolean(specializedSelector) && Boolean(el.closest(specializedSelector)) && stage.contains(el);

  const cssPath = el => {
    const parts = [];
    for (let node = el; node && node !== document.body && parts.length < 4; node = node.parentElement) {
      let part = node.tagName.toLowerCase();
      const cls = [...node.classList].filter(c => !/^(is-|has-)/.test(c)).slice(0, 2).join('.');
      if (cls) part += `.${cls}`;
      parts.unshift(part);
    }
    return parts.join('>');
  };
  const visible = el => {
    if (!el.isConnected) return false;
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 1.5 || rect.height <= 1.5) return false; // includes the visually-hidden pattern (1 × 1 px, clipped)
    const style = getComputedStyle(el);
    if (style.clip === 'rect(0px, 0px, 0px, 0px)' || /inset\(50%\)/.test(style.clipPath)) return false;
    return true;
  };
  // The part of an element that can be seen: its box clipped by every scrolling or clipping ancestor and the viewport.
  // A row scrolled below the content area is clipped away, not "covered" by what lies beside the content area.
  // The WAI-ARIA combobox pattern takes the list button out of the tab order: its focusable combobox (the same
  // aria-controls) opens the same list from the keyboard. Any other tabindex="-1" control still counts.
  const comboboxButton = el => {
    const list = el.getAttribute('aria-controls');
    if (!list) return false;
    return [...document.querySelectorAll('[role="combobox"]')].some(box => box.getAttribute('aria-controls') === list && box !== el
      && box.getAttribute('tabindex') !== '-1' && !isDisabled(box) && visible(box));
  };
  // Text entry fields reserve padding for their own adornments (clear and list buttons); only the text area can be covered.
  const TEXT_ENTRY = el => el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'color', 'range', 'file'].includes(el.type));
  const contentBox = (el, r) => {
    if (!TEXT_ENTRY(el)) return r;
    const st = getComputedStyle(el);
    const px = v => parseFloat(v) || 0;
    const left = r.left + px(st.borderLeftWidth) + px(st.paddingLeft); const right = r.right - px(st.borderRightWidth) - px(st.paddingRight);
    const top = r.top + px(st.borderTopWidth) + px(st.paddingTop); const bottom = r.bottom - px(st.borderBottomWidth) - px(st.paddingBottom);
    return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  };
  const intersect = (a, b) => { const left = Math.max(a.left, b.left); const top = Math.max(a.top, b.top); const right = Math.min(a.right, b.right); const bottom = Math.min(a.bottom, b.bottom); return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }; };
  const clippedRect = el => {
    const r = el.getBoundingClientRect();
    let left = Math.max(r.left, 0); let top = Math.max(r.top, 0); let right = Math.min(r.right, vw); let bottom = Math.min(r.bottom, vh);
    for (let node = el.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.position === 'fixed') break;
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const c = node.getBoundingClientRect();
      if (style.overflowX !== 'visible') { left = Math.max(left, c.left); right = Math.min(right, c.right); }
      if (style.overflowY !== 'visible') { top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom); }
    }
    return { left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  };
  // The fixed or sticky layer an element belongs to (null: it scrolls with the page). Content scrolling under a fixed
  // bar, the mini player or a floating button is the interaction audit's subject (bottom-obstructed and
  // bottom-unreachable in scripts/interaction-audit.mjs), so overlap and covering are judged only within one layer.
  const layerOf = el => {
    for (let node = el; node && node !== document.body; node = node.parentElement) {
      const position = getComputedStyle(node).position;
      if (position === 'fixed' || position === 'sticky') return node;
    }
    return null;
  };
  const textOf = node => (node ? (node.textContent || '').replace(/\s+/g, ' ').trim() : '');
  const accessibleName = el => {
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy.split(/\s+/).map(id => textOf(document.getElementById(id))).join(' ').trim();
      if (text) return text;
    }
    const aria = (el.getAttribute('aria-label') || '').trim();
    if (aria) return aria;
    if (el.labels && el.labels.length) {
      const text = [...el.labels].map(textOf).join(' ').trim();
      if (text) return text;
    }
    if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type) && el.value) return el.value;
    if (el.tagName === 'IMG') return (el.getAttribute('alt') || '').trim();
    const own = textOf(el);
    if (own) return own;
    const img = el.querySelector('img[alt]');
    if (img && img.getAttribute('alt').trim()) return img.getAttribute('alt').trim();
    const svgTitle = el.querySelector('svg title');
    if (svgTitle && textOf(svgTitle)) return textOf(svgTitle);
    const title = (el.getAttribute('title') || '').trim();
    if (title) return title;
    if (['INPUT', 'TEXTAREA'].includes(el.tagName) && el.placeholder) return el.placeholder.trim();
    return '';
  };
  const roleOf = el => el.getAttribute('role') || ({ A: 'link', BUTTON: 'button', SELECT: 'combobox', TEXTAREA: 'textbox', SUMMARY: 'button' }[el.tagName])
    || (el.tagName === 'INPUT' ? ({ checkbox: 'checkbox', radio: 'radio', range: 'slider', button: 'button', submit: 'button', reset: 'button', search: 'searchbox' }[el.type] || 'textbox') : el.tagName.toLowerCase());
  const reactProps = el => {
    for (const key in el) if (key.startsWith('__reactProps$')) return el[key];
    return null;
  };
  const HANDLERS = ['onClick', 'onClickCapture', 'onPointerDown', 'onPointerUp', 'onMouseDown', 'onMouseUp', 'onTouchStart', 'onTouchEnd', 'onKeyDown', 'onKeyUp', 'onChange', 'onInput', 'onSubmit'];
  const hasReactHandler = el => { const props = reactProps(el); return Boolean(props) && HANDLERS.some(name => typeof props[name] === 'function'); };
  const isDisabled = el => el.disabled === true || el.getAttribute('aria-disabled') === 'true' || Boolean(el.closest('fieldset:disabled'));
  const grid = value => Math.round(value / 8) * 8;
  const regionOf = el => {
    const landmark = el.closest(LANDMARK);
    if (!landmark) return 'body';
    const role = landmark.getAttribute('role');
    return role || landmark.tagName.toLowerCase();
  };
  const add = (rule, el, detail) => {
    const key = `${rule}:${el ? cssPath(el) : ''}:${el ? accessibleName(el).slice(0, 40) : ''}`;
    findings.push({ rule, detail, key, selector: el ? cssPath(el) : '', element: el ? `${el.tagName.toLowerCase()} "${accessibleName(el).slice(0, 60)}" (${cssPath(el)})` : undefined });
  };

  // Freeze motion so measurements and screenshots do not catch a transition half-way.
  if (!document.getElementById('dp-design-probe-still')) {
    const still = document.createElement('style');
    still.id = 'dp-design-probe-still';
    still.textContent = '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}';
    document.head.appendChild(still);
  }

  const all = [...document.querySelectorAll(INTERACTIVE)].filter(el => !el.closest('[aria-hidden="true"],[inert]') && visible(el));
  const inStage = all.filter(el => stage.contains(el));
  const controls = all.slice(0, opts.maxControls);

  // control.unlabeled, control.not-focusable, control.touch-target, layout.offscreen
  for (const el of controls) {
    checks += 1;
    const name = accessibleName(el);
    if (!name) add('control.unlabeled', el, `${roleOf(el)} without an accessible name`);
    if (!isDisabled(el)) {
      const nonNative = !NATIVE.has(el.tagName) || (el.tagName === 'A' && !el.hasAttribute('href'));
      const tabindex = el.getAttribute('tabindex');
      const notFocusable = (nonNative && tabindex === null && !el.isContentEditable) || (tabindex === '-1' && !el.closest(ROVING) && !comboboxButton(el));
      if (notFocusable) add('control.not-focusable', el, `tabindex ${tabindex === null ? 'missing' : tabindex} on ${roleOf(el)}`);
    }
    const rect = el.getBoundingClientRect();
    let box = { width: rect.width, height: rect.height };
    const wrappingLabel = el.closest('label') || (el.labels && el.labels[0]);
    if (wrappingLabel && visible(wrappingLabel)) {
      const lr = wrappingLabel.getBoundingClientRect();
      box = { width: Math.max(box.width, lr.width), height: Math.max(box.height, lr.height) };
    }
    const inlineLink = el.tagName === 'A' && el.parentElement && /^(P|LI|SPAN|TD)$/.test(el.parentElement.tagName) && textOf(el.parentElement).length > textOf(el).length + 10;
    const minimum = opts.coarse ? 44 : 24;
    if (!inlineLink && !isDisabled(el) && (box.width < minimum - 0.5 || box.height < minimum - 0.5) && !(inSpecialized(el) && ['gridcell', 'cell'].includes(roleOf(el)))) {
      add('control.touch-target', el, `${Math.round(box.width)}×${Math.round(box.height)} px, below ${minimum} px`);
    }
    if (rect.right < 0 || rect.left > vw) {
      let scrolls = false;
      for (let node = el.parentElement; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (/(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1) { scrolls = true; break; }
      }
      if (!scrolls) add('layout.offscreen', el, `box ${Math.round(rect.left)}..${Math.round(rect.right)} px outside the ${vw} px viewport with nothing to scroll it into view`);
    }
  }

  // control.no-handler: candidates for the runner to confirm with DOMDebugger.getEventListeners.
  const candidates = [];
  window.__dpDesignCandidates = [];
  for (const el of inStage) {
    if (isDisabled(el)) continue;
    const role = roleOf(el);
    if (!['button', 'menuitem', 'tab', 'menuitemcheckbox', 'menuitemradio'].includes(role)) continue;
    if (el.tagName === 'SUMMARY' || (el.tagName === 'BUTTON' && el.type === 'submit' && el.form)) continue;
    if (el.tagName === 'INPUT' && ['submit', 'reset'].includes(el.type) && el.form) continue;
    let handled = false;
    let node = el;
    // A handler on the control or an ancestor (a row or list that delegates its clicks) counts; the application root,
    // where React listens for every event, does not.
    for (let depth = 0; node && node.id !== 'root' && node !== document.body && depth < 8; depth += 1, node = node.parentElement) {
      if (hasReactHandler(node) || typeof node.onclick === 'function') { handled = true; break; }
    }
    if (!handled) {
      window.__dpDesignCandidates.push(el);
      candidates.push({ index: window.__dpDesignCandidates.length - 1, selector: cssPath(el), element: `${el.tagName.toLowerCase()} "${accessibleName(el).slice(0, 60)}" (${cssPath(el)})`, key: `control.no-handler:${cssPath(el)}:${accessibleName(el).slice(0, 40)}` });
    }
  }

  // control.overlap and control.obscured (controls in the viewport only)
  const MIN_VISIBLE = 4; // px in each direction; less is a sliver at a scroll container's edge, judged by the interaction audit
  const clipped = controls.map(el => [el, clippedRect(el)]).filter(([, r]) => r.width >= MIN_VISIBLE && r.height >= MIN_VISIBLE);
  const inView = clipped.map(([el]) => el);
  const rects = clipped.map(([, r]) => r);
  const overlapRects = clipped.map(([el, r]) => intersect(r, contentBox(el, el.getBoundingClientRect())));
  const layers = inView.map(layerOf);
  for (let i = 0; i < inView.length; i += 1) {
    for (let j = i + 1; j < inView.length; j += 1) {
      const a = inView[i]; const b = inView[j];
      if (a.contains(b) || b.contains(a)) continue;
      if ((a.labels && [...a.labels].some(l => l.contains(b))) || (b.labels && [...b.labels].some(l => l.contains(a)))) continue;
      if (layers[i] !== layers[j]) continue;
      const ra = overlapRects[i]; const rb = overlapRects[j];
      const w = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
      const h = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
      if (w <= 0 || h <= 0) continue;
      const smaller = Math.min(rects[i].width * rects[i].height, rects[j].width * rects[j].height);
      checks += 1;
      if (smaller > 0 && (w * h) / smaller > 0.25) add('control.overlap', a, `overlaps ${b.tagName.toLowerCase()} "${accessibleName(b).slice(0, 40)}" by ${Math.round((w * h) / smaller * 100)} %`);
    }
  }
  for (let i = 0; i < inView.length; i += 1) {
    const el = inView[i]; const r = rects[i];
    const cx = Math.min(Math.max(r.left + r.width / 2, 0), vw - 1);
    const cy = Math.min(Math.max(r.top + r.height / 2, 0), vh - 1);
    checks += 1;
    const hit = document.elementFromPoint(cx, cy);
    if (!hit || hit === el || el.contains(hit)) continue;
    if (hit.contains(el)) continue; // the control lets pointer events through to its wrapper; not a covering element
    const label = el.labels && [...el.labels].find(l => l === hit || l.contains(hit));
    if (label) continue;
    if (el.tagName === 'INPUT' && hit.closest('label') && hit.closest('label').contains(el)) continue;
    if (layerOf(hit) !== layers[i]) continue;
    add('control.obscured', el, `covered at its centre by ${hit.tagName.toLowerCase()} (${cssPath(hit)})`);
  }

  // text.clipped and text.contrast
  const parseColor = value => {
    const m = /rgba?\(([^)]+)\)/.exec(value || '');
    if (!m) return null;
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  };
  const blend = (top, bottom) => ({ r: top.r * top.a + bottom.r * (1 - top.a), g: top.g * top.a + bottom.g * (1 - top.a), b: top.b * top.a + bottom.b * (1 - top.a), a: 1 });
  const background = el => {
    const layers = [];
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.backgroundImage && style.backgroundImage !== 'none') return null; // an image or gradient: unknown
      const color = parseColor(style.backgroundColor);
      if (color && color.a > 0) { layers.push(color); if (color.a >= 1) break; }
    }
    let result = { r: 255, g: 255, b: 255, a: 1 };
    const rootBg = parseColor(getComputedStyle(document.documentElement).backgroundColor);
    if (rootBg && rootBg.a >= 1) result = rootBg;
    for (let i = layers.length - 1; i >= 0; i -= 1) result = blend(layers[i], result);
    return result;
  };
  const luminance = c => { const ch = v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }; return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b); };
  const ratio = (a, b) => { const la = luminance(a); const lb = luminance(b); return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05); };
  const textElements = new Set();
  const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT, { acceptNode: node => (node.nodeValue && node.nodeValue.trim().length > 1 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  for (let node = walker.nextNode(); node && textElements.size < 1500; node = walker.nextNode()) if (node.parentElement) textElements.add(node.parentElement);
  for (const el of textElements) {
    if (!visible(el) || el.closest('[aria-hidden="true"],[inert],svg,canvas,script,style')) continue;
    const style = getComputedStyle(el);
    checks += 1;
    const clippedX = el.scrollWidth > el.clientWidth + 1 && style.overflowX !== 'visible' && (style.textOverflow === 'ellipsis' || style.textOverflow === 'clip');
    const clamp = style.webkitLineClamp && style.webkitLineClamp !== 'none';
    const clippedY = clamp && el.scrollHeight > el.clientHeight + 1;
    if (clippedX || clippedY) {
      const full = textOf(el);
      let described = false;
      for (let node = el, depth = 0; node && depth < 4; node = node.parentElement, depth += 1) {
        const title = node.getAttribute && (node.getAttribute('title') || '');
        const aria = node.getAttribute && (node.getAttribute('aria-label') || '');
        if ((title && title.length >= full.length - 1) || (aria && aria.length >= full.length - 1) || (node.getAttribute && node.getAttribute('aria-describedby'))) { described = true; break; }
      }
      if (!described) add('text.clipped', el, `"${full.slice(0, 60)}" is cut short without its full value`);
    }
    if (inSpecialized(el) || isDisabled(el) || el.closest('button:disabled,[aria-disabled="true"]')) continue;
    const fg = parseColor(style.color);
    const bg = background(el);
    if (!fg || !bg) continue;
    const opacity = (() => { let o = 1; for (let node = el; node; node = node.parentElement) o *= Number(getComputedStyle(node).opacity || 1); return o; })();
    const effective = blend({ ...fg, a: fg.a * opacity }, bg);
    const size = parseFloat(style.fontSize);
    const bold = Number(style.fontWeight) >= 700;
    const large = size >= 24 || (bold && size >= 18.66);
    const needed = large ? 3 : 4.5;
    const value = ratio(effective, bg);
    if (value + 0.01 < needed) add('text.contrast', el, `contrast ${value.toFixed(2)}:1 below ${needed}:1 for "${textOf(el).slice(0, 40)}"`);
  }

  // config.exposed
  if (!opts.isSettings) {
    for (const el of stage.querySelectorAll('[data-setting-id]')) {
      if (!visible(el)) continue;
      checks += 1;
      add('config.exposed', el, `setting ${el.getAttribute('data-setting-id')} is shown on the module screen`);
    }
  }

  // scroll.nested
  for (const el of stage.querySelectorAll('*')) {
    if (el === main) continue;
    const style = getComputedStyle(el);
    if (!/(auto|scroll)/.test(style.overflowY)) continue;
    if (el.scrollHeight <= el.clientHeight + 4 || el.clientHeight < 40 || !visible(el)) continue;
    if (el.matches('textarea,select,[role="listbox"],[role="dialog"],[role="menu"],[role="grid"],[role="log"],dialog') || inSpecialized(el)) continue;
    if (el.contains(main)) continue;
    checks += 1;
    add('scroll.nested', el, `scrolls ${el.scrollHeight - el.clientHeight} px inside the content scroll area`);
  }

  // action.duplicate
  const groups = new Map();
  for (const el of inStage) {
    if (el.closest(REPEATED)) continue;
    const name = accessibleName(el).toLowerCase();
    if (!name) continue;
    const landmark = el.closest(LANDMARK);
    const key = `${name}|${landmark ? cssPath(landmark) : 'body'}`;
    groups.set(key, [...(groups.get(key) || []), el]);
  }
  for (const [key, list] of groups) {
    checks += 1;
    if (list.length > 1) add('action.duplicate', list[1], `"${key.split('|')[0]}" appears ${list.length} times in the same region`);
  }

  // heading.structure
  const headings = [...main.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')].filter(visible)
    .map(el => ({ level: el.getAttribute('aria-level') ? Number(el.getAttribute('aria-level')) : Number(el.tagName.slice(1)) || 2, text: textOf(el).slice(0, 60), el }));
  checks += 1;
  if (!headings.length) add('heading.structure', stage, 'the screen has no heading');
  for (let i = 1; i < headings.length; i += 1) {
    if (headings[i].level > headings[i - 1].level + 1) { add('heading.structure', headings[i].el, `h${headings[i - 1].level} "${headings[i - 1].text}" is followed by h${headings[i].level}`); break; }
  }

  // disabled.unclear
  for (const el of inStage) {
    if (!isDisabled(el)) continue;
    checks += 1;
    let opacity = 1;
    for (let node = el; node; node = node.parentElement) opacity *= Number(getComputedStyle(node).opacity || 1);
    const style = getComputedStyle(el);
    if (opacity <= 0.75 || style.cursor === 'not-allowed') continue;
    const peer = el.className && typeof el.className === 'string'
      ? [...document.getElementsByClassName(el.className.split(/\s+/)[0])].find(other => other !== el && !isDisabled(other) && visible(other)) : null;
    if (peer) {
      const ps = getComputedStyle(peer);
      if (ps.color === style.color && ps.backgroundColor === style.backgroundColor) add('disabled.unclear', el, 'looks the same as an enabled control of its kind');
    }
  }

  // state.empty-unexplained (configurations with no records)
  const stageText = textOf(stage);
  if (opts.empty) {
    checks += 1;
    const explained = stageText.length >= 20 && (stage.querySelector('[role="status"],[class*="empty"],[class*="Empty"]') || inStage.some(el => !isDisabled(el)));
    if (!explained) add('state.empty-unexplained', stage, `with no records the screen shows ${stageText.length} characters and no status or action`);
  }

  // Structure, metrics and the primary action.
  const labels = opts.primaryLabels.map(label => label.toLowerCase());
  const primaryMatches = labels.length ? all.filter(el => { const name = accessibleName(el).toLowerCase(); return labels.some(label => name.startsWith(label)); }) : [];
  const primary = primaryMatches[0] || null;
  window.__dpDesignPrimary = primaryMatches;
  // Build versions, commit hashes and clock times differ between builds and runs; they are not design.
  const stable = text => text.replace(/\b\d+\.\d+\.\d+(?:-rc\.\d+)?\b/g, '#.#.#').replace(/\b[0-9a-f]{7,40}\b/g, '<sha>').replace(/\b\d{1,2}:\d{2}(?::\d{2})?(\s?[AP]M)?\b/gi, 'HH:MM');
  const structure = {
    controls: all.slice(0, opts.maxControls).map(el => {
      const r = el.getBoundingClientRect();
      return { role: roleOf(el), name: stable(accessibleName(el)).slice(0, 60), region: regionOf(el), stage: stage.contains(el), box: [grid(r.left), grid(r.top), grid(r.width), grid(r.height)] };
    }),
    headings: headings.map(h => [h.level, stable(h.text)]),
    landmarks: [...document.querySelectorAll(LANDMARK)].filter(visible).map(el => el.getAttribute('role') || el.tagName.toLowerCase()),
  };
  const metrics = {
    controls: all.length,
    stageControls: inStage.length,
    aboveFold: inStage.filter(el => el.getBoundingClientRect().top < vh).length,
    textChars: stageText.length,
    headings: headings.length,
    primaryVisible: Boolean(primary),
    primaryName: primary ? accessibleName(primary).slice(0, 60) : null,
    viewport: [vw, vh],
    scheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  };
  // focus.visible (last, after structure and metrics: focusing can change what a screen shows). A sample of stage
  // controls is focused after a keyboard event (the runner sends Tab first, so focus is keyboard focus) and its styles compared.
  const focusable = inStage.filter(el => !isDisabled(el) && (NATIVE.has(el.tagName) || el.hasAttribute('tabindex')) && el.getAttribute('tabindex') !== '-1');
  const sample = [];
  const step = Math.max(1, Math.floor(focusable.length / Math.max(1, opts.focusSample)));
  for (let i = 0; i < focusable.length && sample.length < opts.focusSample; i += step) sample.push(focusable[i]);
  const snapshot = el => { const s = getComputedStyle(el); return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor, s.textDecorationLine].join('|'); };
  const previous = document.activeElement;
  const scrolled = [document.scrollingElement, ...document.querySelectorAll('main, [class*="scroll"], .dp-module-stage')].filter(Boolean).map(node => [node, node.scrollTop, node.scrollLeft]);
  for (const el of sample) {
    checks += 1;
    const wrapper = el.parentElement;
    const before = snapshot(el) + (wrapper ? `#${snapshot(wrapper)}` : '');
    el.focus({ preventScroll: true });
    if (document.activeElement !== el) continue;
    const after = snapshot(el) + (wrapper ? `#${snapshot(wrapper)}` : '');
    if (before === after) add('focus.visible', el, 'keyboard focus changes neither its outline, shadow, border nor background');
    el.blur();
  }
  if (previous && previous.focus) previous.focus({ preventScroll: true });
  for (const [node, top, left] of scrolled) { node.scrollTop = top; node.scrollLeft = left; }

  return { findings, checks, structure, metrics, candidates };
}
/* eslint-enable no-restricted-syntax */

// ── Node side: PNG decoding and perceptual fingerprints ─────────────────────────────────────────────────────────────

/** Decodes an 8-bit, non-interlaced RGB or RGBA PNG (what Chrome's screenshots are) into { width, height, rgba }. */
export function decodePng(buffer) {
  const bytes = Buffer.from(buffer);
  if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG');
  let offset = 8; let width = 0; let height = 0; let colorType = 0; let bitDepth = 0; let interlace = 0;
  const data = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const chunk = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') { width = chunk.readUInt32BE(0); height = chunk.readUInt32BE(4); bitDepth = chunk[8]; colorType = chunk[9]; interlace = chunk[12]; }
    else if (type === 'IDAT') data.push(chunk);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (bitDepth !== 8 || ![2, 6].includes(colorType) || interlace !== 0) throw new Error(`Unsupported PNG (depth ${bitDepth}, colour type ${colorType}, interlace ${interlace})`);
  const channels = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const out = Buffer.alloc(width * height * 4);
  const previous = Buffer.alloc(stride);
  const line = Buffer.alloc(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const source = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x += 1) {
      const a = x >= channels ? line[x - channels] : 0;
      const b = previous[x];
      const c = x >= channels ? previous[x - channels] : 0;
      let value = source[x];
      if (filter === 1) value += a;
      else if (filter === 2) value += b;
      else if (filter === 3) value += Math.floor((a + b) / 2);
      else if (filter === 4) { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); value += pa <= pb && pa <= pc ? a : (pb <= pc ? b : c); }
      line[x] = value & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      out[(y * width + x) * 4] = line[x * channels];
      out[(y * width + x) * 4 + 1] = line[x * channels + 1];
      out[(y * width + x) * 4 + 2] = line[x * channels + 2];
      out[(y * width + x) * 4 + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    line.copy(previous);
  }
  return { width, height, rgba: out };
}

/** A grey-level block grid: `columns` blocks across, as many rows as keep the blocks square; each block 0–255. */
export function fingerprint(image, columns = 32) {
  const block = image.width / columns;
  const rows = Math.max(1, Math.round(image.height / block));
  const cells = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < columns; col += 1) {
      const x0 = Math.floor(col * block); const x1 = Math.min(image.width, Math.floor((col + 1) * block));
      const y0 = Math.floor(row * block); const y1 = Math.min(image.height, Math.floor((row + 1) * block));
      let sum = 0; let count = 0;
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const i = (y * image.width + x) * 4;
          sum += 0.299 * image.rgba[i] + 0.587 * image.rgba[i + 1] + 0.114 * image.rgba[i + 2];
          count += 1;
        }
      }
      cells[row * columns + col] = count ? Math.round(sum / count) : 0;
    }
  }
  return { columns, rows, cells: Buffer.from(cells).toString('hex') };
}

/**
 * Compares two fingerprints. Returns the mean absolute block difference, the share of blocks that changed by more than
 * `blockThreshold` grey levels, and whether that stays within the tolerance.
 */
export function compareFingerprint(reference, candidate, tolerance) {
  if (!reference || !candidate || reference.columns !== candidate.columns || reference.rows !== candidate.rows) {
    return { comparable: false, within: false, meanDifference: null, changedShare: null };
  }
  const a = Buffer.from(reference.cells, 'hex'); const b = Buffer.from(candidate.cells, 'hex');
  let total = 0; let changed = 0;
  for (let i = 0; i < a.length; i += 1) { const d = Math.abs(a[i] - b[i]); total += d; if (d > tolerance.blockThreshold) changed += 1; }
  const meanDifference = total / a.length;
  const changedShare = changed / a.length;
  return { comparable: true, meanDifference, changedShare, within: meanDifference <= tolerance.maxMeanDifference && changedShare <= tolerance.maxChangedShare };
}

/**
 * Compares the structure of a view with its reference. Controls are matched by role and name (a multiset), so a moved
 * control is a box change, and a control that appears or disappears is a set change. Returns what differs.
 */
export function compareStructure(reference, candidate, tolerance) {
  const key = control => `${control.role}|${control.name}|${control.region}`;
  const count = list => list.reduce((map, control) => map.set(key(control), (map.get(key(control)) || 0) + 1), new Map());
  const was = count(reference.controls); const is = count(candidate.controls);
  const missing = []; const added = [];
  for (const [k, n] of was) if ((is.get(k) || 0) < n) missing.push(`${k} ×${n - (is.get(k) || 0)}`);
  for (const [k, n] of is) if ((was.get(k) || 0) < n) added.push(`${k} ×${n - (was.get(k) || 0)}`);
  const headingsChanged = JSON.stringify(reference.headings) !== JSON.stringify(candidate.headings);
  const landmarksChanged = JSON.stringify([...reference.landmarks].sort()) !== JSON.stringify([...candidate.landmarks].sort());
  const within = missing.length <= tolerance.maxMissingControls && added.length <= tolerance.maxAddedControls && !headingsChanged && !landmarksChanged;
  return { within, missing, added, headingsChanged, landmarksChanged };
}
