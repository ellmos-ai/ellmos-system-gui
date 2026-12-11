// Layout probe for the GUI walkthrough and the browser tests (agenda A12, ticket T-20261205-491049329).
// `layoutProbe` is serialised into the page (page.evaluate), so it must stay self-contained: no imports, no closures.
// It finds what a horizontal-overflow check cannot see: interactive elements whose boxes overlap each other and text that is
// cut off inside its own box (scrollWidth > clientWidth) without a tooltip that gives the full label.
// Three things are deliberately not overlaps (measured false positives of the first walkthrough, 2026-12-05):
//  - a link that wraps over several lines: only its line boxes count, not the union box that spans the neighbours;
//  - content that has really been scrolled under a sticky or fixed bar (header, toolbar): a pair of one bar element and one
//    page-flow element is skipped only when the page or a scrollable ancestor of the flow element is scrolled (scrollY or
//    scrollTop > 0). At scroll 0 nothing is "under the bar because of scrolling", so every overlap there is a defect: a floating
//    button over a page button, a sticky header covering the first control. Pairs of two different bars, and of two controls in
//    the same bar or in the flow, are always checked. The walkthrough probes at scroll 0.
//  - decoration marked data-layout-probe="ignore" (for example the header's waterline with the paper boat).
export function layoutProbe(options = {}) {
  const MAX = options.max ?? 20;
  const MIN_OVERLAP_SHARE = options.minOverlapShare ?? 0.1; // intersection / area of the smaller box
  const MIN_SIDE = 3; // px: hairline touching or sub-pixel rounding is not an overlap
  const INTERACTIVE = 'a[href], button, summary, input:not([type="hidden"]), select, textarea, [role="button"], [role="switch"], [role="tab"], [role="menuitem"]';
  const describe = el => {
    const text = (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 48);
    const id = el.id ? '#' + el.id : '';
    const cls = typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '';
    const action = el.dataset && el.dataset.action ? '[data-action=' + el.dataset.action + ']' : '';
    return el.tagName.toLowerCase() + id + cls + action + (text ? ' "' + text + '"' : '');
  };
  const shown = el => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return null;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return null;
    // children of a closed <details> are not rendered; its <summary> is
    const closed = el.closest('details:not([open])');
    if (closed && !(el.tagName === 'SUMMARY' && el.parentElement === closed)) return null;
    if (el.closest('[hidden], [inert], dialog:not([open])')) return null;
    return rect;
  };
  const fixedBar = el => {
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const position = getComputedStyle(node).position;
      if (position === 'fixed' || position === 'sticky') return node;
    }
    return null;
  };
  const scrolledUnderBar = el => {
    if (window.scrollY > 0) return true;
    for (let node = el.parentElement; node && node !== document.documentElement; node = node.parentElement) {
      if (node.scrollTop > 0) return true;
    }
    return false;
  };
  const boxesOf = el => (getComputedStyle(el).display === 'inline' ? Array.from(el.getClientRects()) : [el.getBoundingClientRect()])
    .filter(box => box.width >= 2 && box.height >= 2);
  const items = [];
  for (const el of document.querySelectorAll(INTERACTIVE)) {
    const rect = shown(el);
    if (rect && !el.closest('[data-layout-probe="ignore"]')) items.push({el, rect, boxes: boxesOf(el), bar: fixedBar(el)});
  }
  const overlaps = [];
  for (let i = 0; i < items.length && overlaps.length < MAX; i += 1) {
    for (let j = i + 1; j < items.length && overlaps.length < MAX; j += 1) {
      const a = items[i], b = items[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      if (a.bar !== b.bar && !(a.bar && b.bar) && scrolledUnderBar(a.bar ? b.el : a.el)) continue; // scrolled under a bar: by design
      let share = 0;
      for (const boxA of a.boxes) {
        for (const boxB of b.boxes) {
          const width = Math.min(boxA.right, boxB.right) - Math.max(boxA.left, boxB.left);
          const height = Math.min(boxA.bottom, boxB.bottom) - Math.max(boxA.top, boxB.top);
          if (width <= MIN_SIDE || height <= MIN_SIDE) continue;
          const smaller = Math.min(boxA.width * boxA.height, boxB.width * boxB.height);
          share = Math.max(share, width * height / smaller);
        }
      }
      if (share < MIN_OVERLAP_SHARE) continue;
      overlaps.push({a: describe(a.el), b: describe(b.el), share: Math.round(share * 100) / 100});
    }
  }
  const clipped = [];
  const candidates = new Set(items.map(item => item.el));
  for (const el of document.querySelectorAll('*')) {
    if (clipped.length >= MAX) break;
    const style = getComputedStyle(el);
    const cuts = style.overflowX === 'hidden' || style.overflowX === 'clip' || style.textOverflow === 'ellipsis';
    const interactive = candidates.has(el) && !/^(select|input|textarea)$/i.test(el.tagName);
    if (!interactive && !cuts) continue;
    if (/^(html|body|select|input|textarea|svg)$/i.test(el.tagName)) continue;
    if (!shown(el)) continue;
    if (!(el.innerText || '').trim()) continue;
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    if (el.getAttribute('title') || (el.closest('[title]') && el.closest('[title]').getAttribute('title'))) continue; // truncated on purpose, full label as tooltip
    clipped.push({el: describe(el), scrollWidth: el.scrollWidth, clientWidth: el.clientWidth});
  }
  return {overlaps, clipped};
}
