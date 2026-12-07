// Prompt 2.4.1A1 (OWNER-FIX-08, OWNER-FIX-11): interaction probes that run inside the page.
//
// The 5.1.7 responsive matrix rendered every view at rest and measured horizontal overflow, so it could not see what
// the owner saw on the phone: a header that stays put while content scrolls under it, a toolbar inside the page that
// paints over that header, a strip above a sticky header that shows the scrolling content, or a floating button that
// sits on the last row. These probes scroll the real view and check geometry with hit testing (what is actually on top
// at a point), not with element boxes alone.
//
// `probeView` is serialized with Function.prototype.toString and evaluated in the page, so it must stay
// self-contained: no imports, no closures over module scope.

/* eslint-disable no-undef */
export async function probeView(options = {}) {
  const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const findings = [];
  const root = document.documentElement;
  const main = document.querySelector('main#dp-main-content');
  if (!main) return { findings: [{ kind: 'no-main', detail: 'main#dp-main-content is missing' }], checks: 0 };
  // The probed region: the module content (main) by default, or a shell surface outside it such as the Game Menu hub.
  const container = options.container ? document.querySelector(options.container) : main;
  if (!container) return { findings: [{ kind: 'no-container', detail: `${options.container} is missing` }], checks: 0 };
  // The scroll model is measured, not taken from the application, so the probe judges any build the same way (the
  // 5.1.7 negative control has no declared model). A build that declares one must agree with what is measured.
  const mainStyle = getComputedStyle(main);
  const scrollModel = /(auto|scroll|overlay)/.test(mainStyle.overflowY) && main.scrollHeight > main.clientHeight + 1 ? 'content' : 'document';
  const declaredModel = root.dataset.shellScroll;
  if (declaredModel && main.scrollHeight > main.clientHeight + 1 && declaredModel !== scrollModel) {
    findings.push({ kind: 'scroll-model-mismatch', detail: `the shell declares the ${declaredModel} scroll model but ${scrollModel} scrolls` });
  }
  const contentScrolls = scrollModel === 'content' && container === main;
  const scroller = contentScrolls ? main : document.scrollingElement;
  const shellTop = contentScrolls ? main.getBoundingClientRect().top : (() => {
    const bar = document.querySelector('.dp-topbar');
    if (!bar) return 0;
    const style = getComputedStyle(bar);
    return style.position === 'sticky' || style.position === 'fixed' ? bar.getBoundingClientRect().bottom : 0;
  })();
  const describe = (element) => {
    if (!element) return 'nothing';
    const cls = typeof element.className === 'string' ? element.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    return `${element.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`;
  };
  const nearestScroller = (element) => {
    for (let node = element.parentElement; node; node = node.parentElement) {
      if (node === document.body || node === document.documentElement) return document.scrollingElement;
      const style = getComputedStyle(node);
      if (/(auto|scroll|overlay|hidden)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) return node;
      if (node === main && scrollModel === 'content') return main;
    }
    return document.scrollingElement;
  };
  const visible = (element) => {
    // Content of a closed <details> keeps layout boxes in Chromium but is not rendered.
    const closed = element.closest('details:not([open])');
    if (closed && !element.closest('summary')) return false;
    const box = element.getBoundingClientRect();
    // Screen-reader-only text (1 px, clipped) is not painted content.
    if (box.width <= 1 || box.height <= 1) return false;
    const style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
  };
  // Sticky elements that stick to the module scroll context (not to a nested scroller of their own).
  const moduleSticky = () => Array.from(container.querySelectorAll('*')).filter((element) => {
    const style = getComputedStyle(element);
    if (style.position !== 'sticky' || style.top === 'auto') return false;
    if (!visible(element)) return false;
    return nearestScroller(element) === scroller;
  });

  let checks = 0;
  const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  const positions = [0, 24, 96, Math.round(maxScroll / 2), Math.max(0, maxScroll - 40), maxScroll]
    .filter((value, index, list) => value <= maxScroll && list.indexOf(value) === index);
  for (const position of positions) {
    // A header is pinned at this position when scrolling a little further does not move it.
    const nudge = Math.min(12, maxScroll - position);
    scroller.scrollTop = position + nudge;
    await settle(options.settleMs ?? 120);
    const nudgedTops = new Map(moduleSticky().map((header) => [header, header.getBoundingClientRect().top]));
    scroller.scrollTop = position;
    await settle(options.settleMs ?? 120);
    // A collapsible header (Phone toolbars, the All-in-One jump bar) sticks at a negative offset so only its pinned row
    // stays on screen; the rows above its collapse line are meant to tuck under the scroll edge or an outer pinned bar.
    const collapseOf = (element) => Number.parseFloat(element.style.getPropertyValue('--dp-pk-collapse')) || 0;
    const stuckHeaders = moduleSticky().map((header) => ({ header, box: header.getBoundingClientRect() }))
      .filter(({ header, box }) => nudge > 0 && nudgedTops.has(header) && Math.abs(nudgedTops.get(header) - box.top) <= 1 && box.bottom > shellTop)
      .map(({ header, box }) => ({ header, box, pinnedTop: box.top + collapseOf(header) }));
    for (const { header, box, pinnedTop } of stuckHeaders) {
      checks += 1;
      // The ceiling is the fixed shell, or the bottom of an outer pinned bar above this header (nested sticky contexts).
      const ceiling = stuckHeaders.reduce((value, other) => {
        if (other.header === header || other.header.contains(header) || header.contains(other.header)) return value;
        const overlapsX = Math.min(other.box.right, box.right) - Math.max(other.box.left, box.left) > 4;
        return overlapsX && other.box.bottom <= pinnedTop + 1 && other.box.bottom > value ? other.box.bottom : value;
      }, Math.max(shellTop, 0));
      // A pinned header whose pinned row sits below its ceiling leaves a strip where scrolled content shows.
      if (pinnedTop - ceiling >= 3) {
        const hit = document.elementFromPoint(Math.round(box.left + box.width / 2), Math.round(ceiling + (pinnedTop - ceiling) / 2));
        const ownedByPinnedBar = hit && stuckHeaders.some((other) => other.header.contains(hit));
        if (hit && !ownedByPinnedBar && !hit.closest('.dp-topbar, .dp-minibar') && hit !== main) {
          findings.push({ kind: 'sticky-gap', position, header: describe(header), detail: `${Math.round(pinnedTop - ceiling)} px of scrolled content shows above the pinned header (${describe(hit)})` });
        }
      }
      // A pinned row that sticks above its ceiling is hidden under the fixed shell or under an outer pinned bar.
      if (ceiling - pinnedTop >= 3) {
        findings.push({ kind: 'sticky-hidden', position, header: describe(header), detail: `${Math.round(ceiling - pinnedTop)} px of the pinned row is hidden under ${ceiling > shellTop ? 'an outer pinned bar' : 'the fixed shell'}` });
      }
      const visibleTop = Math.max(pinnedTop, ceiling) + 1;
      // Whatever is painted where the header is visible must belong to the header (or to an intentional overlay).
      const visibleBottom = Math.min(box.bottom, window.innerHeight) - 1;
      if (visibleBottom <= visibleTop) continue;
      // Every element that overlaps the visible part of the pinned header: whatever is on top at the centre of the
      // overlap must belong to the header (or be an intentional overlay such as a dialog, a toast or a floating button).
      const reported = new Set();
      for (const element of container.querySelectorAll('*')) {
        if (header.contains(element) || element.contains(header)) continue;
        const other = element.getBoundingClientRect();
        const left = Math.max(other.left, box.left);
        const right = Math.min(other.right, box.right);
        const top = Math.max(other.top, visibleTop);
        const bottom = Math.min(other.bottom, visibleBottom);
        if (right - left < 4 || bottom - top < 4) continue;
        const x = Math.round((left + right) / 2);
        const y = Math.round((top + bottom) / 2);
        const hit = document.elementFromPoint(x, y);
        checks += 1;
        if (!hit || header.contains(hit) || hit.contains(header)) continue;
        if (hit.closest('dialog, [popover], .dp-toast-stack, .dp-topbar, .dp-minibar, .dp-phone-fab, .dp-mobile-fab, .dp-mobile-nav, .dp-music-miniplayer')) continue;
        const key = describe(hit);
        if (reported.has(key)) continue;
        reported.add(key);
        findings.push({ kind: 'sticky-overpainted', position, header: describe(header), detail: `${key} paints over the pinned header at ${x},${y}` });
      }
    }
  }
  // At the end of the scroll, the lowest content and the lowest control must be on screen and on top: not under a
  // floating button, the bottom navigation, the mini player or the shell. "Lowest" is by position on the page, not by
  // document order (side columns and toolbars come later in the markup).
  scroller.scrollTop = maxScroll;
  await settle(options.settleMs ?? 120);
  const INTERACTIVE = 'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [tabindex="0"]';
  const pinnedAncestor = (element) => {
    for (let node = element.parentElement; node && node !== container; node = node.parentElement) {
      const position = getComputedStyle(node).position;
      if (position === 'sticky' || position === 'fixed') return true;
    }
    return false;
  };
  // Content in a nested scroller (a split-pane list, a wide table) is reached by scrolling that scroller instead.
  const nested = (element) => {
    const inner = nearestScroller(element);
    return inner !== scroller && inner !== main && inner !== document.scrollingElement;
  };
  const candidates = (selector) => Array.from(container.querySelectorAll(selector))
    .filter((element) => visible(element) && !element.closest('.dp-phone-fab, .dp-mobile-fab, dialog, [popover]') && !pinnedAncestor(element) && !nested(element));
  const lowest = (list) => list.reduce((best, element) => {
    const bottom = element.getBoundingClientRect().bottom;
    return !best || bottom >= best.bottom ? { element, bottom } : best;
  }, null)?.element;
  // Leaf content renders something itself (text, media or a control); wrappers and decorative layers (stickers and
  // ink drawn behind the page content, hidden icons) are skipped.
  const leaves = candidates('*').filter((element) => !element.closest('.dp-decor-layer, [data-decorative]') && !(element.matches('svg') && element.getAttribute('aria-hidden') === 'true' && !element.closest(INTERACTIVE))).filter((element) => element.matches(`${INTERACTIVE}, img, svg, canvas, video`)
    || Array.from(element.childNodes).some((node) => node.nodeType === 3 && node.textContent.trim()));
  const targets = [['content', lowest(leaves)], ['control', lowest(candidates(INTERACTIVE))]]
    .filter(([, element], index, list) => element && list.findIndex(([, other]) => other === element) === index);
  // Pinned headers at the end of the scroll lower the top of the visible area.
  const ceiling = moduleSticky().map((header) => header.getBoundingClientRect())
    .filter((box) => box.bottom > shellTop && box.top < window.innerHeight / 2)
    .reduce((value, box) => Math.max(value, box.bottom), shellTop);
  const bottomEvidence = [];
  for (const [role, element] of targets) {
    checks += 1;
    const box = element.getBoundingClientRect();
    bottomEvidence.push({ role, element: describe(element), top: Math.round(box.top), bottom: Math.round(box.bottom), ceiling: Math.round(ceiling) });
    if (box.bottom > window.innerHeight + 1) {
      findings.push({ kind: 'bottom-unreachable', detail: `the lowest ${role} (${describe(element)}) extends below the screen at the end of the scroll (${Math.round(box.top)}–${Math.round(box.bottom)})` });
      continue;
    }
    // Scrolled past (above the visible area or under a pinned header): not the end of the page, reached by scrolling back.
    if (box.top < ceiling - 1) continue;
    const x = Math.round(box.left + Math.min(Math.max(box.width - 2, 1), 12));
    const y = Math.round(box.top + box.height / 2);
    const hit = document.elementFromPoint(x, y);
    if (hit && !element.contains(hit) && !hit.contains(element)) {
      const path = [element.parentElement, element.parentElement?.parentElement].filter(Boolean).map(describe).join(' < ');
      findings.push({ kind: 'bottom-obstructed', detail: `the lowest ${role} (${describe(element)} in ${path}, ${Math.round(box.width)}×${Math.round(box.height)} at ${Math.round(box.left)},${Math.round(box.top)}) is covered by ${describe(hit)} at ${x},${y} at the end of the scroll` });
    }
  }
  // Space efficiency: at the end of a page that scrolls, the blank space between the last content and whatever floats
  // above the bottom edge (the action button, the mini player, the navigation) should be a margin, not a screenful.
  // Content in a nested list counts by the list's own box (the list itself is reached by scrolling the page).
  const nestedLists = Array.from(container.querySelectorAll('*')).filter((element) => {
    const style = getComputedStyle(element);
    return /(auto|scroll|overlay)/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1 && visible(element)
      && !pinnedAncestor(element) && !nested(element) && !element.closest('.dp-phone-fab, .dp-mobile-fab, dialog, [popover]');
  });
  const lowestContent = lowest([...leaves, ...nestedLists]);
  if (maxScroll > 0 && lowestContent) {
    checks += 1;
    const floorCandidates = [window.innerHeight];
    if (contentScrolls) floorCandidates.push(main.getBoundingClientRect().bottom);
    for (const element of document.querySelectorAll('.dp-phone-fab, .dp-mobile-fab, .dp-mobile-nav, .dp-music-miniplayer.pos-bottom')) {
      if (!visible(element)) continue;
      const position = getComputedStyle(element).position;
      const box = element.getBoundingClientRect();
      if ((position === 'fixed' || position === 'sticky' || element.matches('.dp-music-miniplayer')) && box.top > window.innerHeight / 2) floorCandidates.push(box.top);
    }
    const floor = Math.min(...floorCandidates);
    const blank = Math.round(floor - lowestContent.getBoundingClientRect().bottom);
    bottomEvidence.push({ role: 'blank', floor: Math.round(floor), blank });
    if (blank > Math.max(160, window.innerHeight * 0.2)) {
      findings.push({ kind: 'excess-bottom-space', detail: `${blank} px of blank space below the last content (${describe(lowestContent)}) at the end of the scroll` });
    }
  }
  scroller.scrollTop = 0;
  const overflow = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
  if (overflow > 1) findings.push({ kind: 'horizontal-overflow', detail: `${overflow} px` });
  return { scrollModel, shellTop: Math.round(shellTop), maxScroll, checks, bottom: bottomEvidence, findings };
}
