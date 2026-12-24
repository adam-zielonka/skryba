// Wstrzykiwane do strony przed jej skryptami. Daje window.__phone: pomiary układu na wąskim ekranie.
// Wszystko tu tylko czyta stronę (poza scrollEnd, mark i simulateIos, które wołający uruchamia świadomie).
(() => {
  const round = (n) => Math.round(n * 10) / 10;
  const LAYER_SEL =
    '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="popover-content"], [data-slot="sheet-content"], [data-slot="drawer-content"]';
  const CONTROL_SEL =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="tab"], [role="checkbox"], [role="switch"], [role="radio"], [role="combobox"], [role="slider"], [contenteditable="true"], [tabindex]:not([tabindex="-1"])';
  const TEXT_FIELD = new Set(["text", "search", "email", "url", "tel", "password", "number", "date", "time", "datetime-local", "month", "week", ""]);

  let styles = new WeakMap();
  const cs = (el) => {
    let s = styles.get(el);
    if (!s) styles.set(el, (s = getComputedStyle(el)));
    return s;
  };

  function nameOf(el) {
    const labelled = el.getAttribute("aria-labelledby");
    const byId = labelled ? labelled.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ") : "";
    const icon = el.querySelector?.("svg[class*='lucide-']")?.getAttribute("class")?.match(/lucide-([a-z0-9-]+)/)?.[1];
    const text = el.getAttribute("aria-label") || byId || (el.innerText ?? el.textContent ?? "") || el.getAttribute("title") || el.getAttribute("placeholder") || (el.labels?.[0]?.innerText ?? "") || (icon ? `‹${icon}›` : "");
    return text.trim().replace(/\s+/g, " ").slice(0, 60);
  }
  function describe(el) {
    if (!el || el.nodeType !== 1) return String(el);
    const tag = el.tagName.toLowerCase();
    const role = el.getAttribute("role");
    const slot = el.getAttribute("data-slot");
    const type = tag === "input" ? `:${el.type}` : "";
    const cls = String(el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean).slice(0, 5).join(".");
    return `${tag}${type}${el.id ? `#${el.id}` : ""}${role ? `[${role}]` : ""}${slot ? `{${slot}}` : ""} „${nameOf(el).slice(0, 44)}” .${cls}`;
  }
  function rendered(el) {
    if (!el.isConnected) return false;
    if (el.checkVisibility && !el.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  }
  function opacityOf(el) {
    let o = 1;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= Number.parseFloat(cs(n).opacity);
    return o;
  }
  const isTiny = (r) => r.width <= 1.5 && r.height <= 1.5; // sr-only

  function scrollable(el, axis) {
    const s = cs(el);
    const v = axis === "x" ? s.overflowX : s.overflowY;
    if (v !== "auto" && v !== "scroll") return false;
    return axis === "x" ? el.scrollWidth > el.clientWidth + 1 : el.scrollHeight > el.clientHeight + 1;
  }
  function clipsOn(el, axis) {
    const s = cs(el);
    const v = axis === "x" ? s.overflowX : s.overflowY;
    return v !== "visible";
  }
  function boxOf(el) {
    const r = el.getBoundingClientRect();
    const l = r.left + el.clientLeft;
    const t = r.top + el.clientTop;
    // Element svg nie ma clientWidth liczonego jak blok: jego pole to cały prostokąt.
    const w = el.clientWidth || r.width;
    const h = el.clientHeight || r.height;
    return { l, t, r: l + w, b: t + h };
  }
  function holdsFixed(el) {
    const s = cs(el);
    return s.transform !== "none" || s.filter !== "none" || s.perspective !== "none" || (s.backdropFilter && s.backdropFilter !== "none") || /paint|layout|strict|content/.test(s.contain) || /transform|filter|perspective/.test(s.willChange);
  }
  let clipCache = new WeakMap();
  /** Pomiary z poprzedniego wywołania są nieważne: strona mogła się przewinąć albo zmienić. */
  function fresh() {
    styles = new WeakMap();
    clipCache = new WeakMap();
  }
  /** Tekst tylko dla czytników ekranu: pudełko 1×1 px z przycięciem. */
  function srOnly(el) {
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
      if (n.classList.contains("sr-only")) return true;
      const s = cs(n);
      // Komunikaty przeciągania (dnd-kit) stoją w pudełku `fixed`, nie `absolute`.
      if ((s.position === "absolute" || s.position === "fixed") && s.overflowX !== "visible" && n.offsetWidth <= 2 && n.offsetHeight <= 2) return true;
    }
    return false;
  }
  /** Elementy, które przycinają zawartość `el` (od najbliższego). */
  function clippersInside(el) {
    let list = clipCache.get(el);
    if (list) return list;
    list = [];
    if (el !== document.documentElement && el !== document.body) {
      const x = clipsOn(el, "x");
      const y = clipsOn(el, "y");
      if (x || y) list.push({ el, x: x ? (scrollable(el, "x") ? "scroll" : "clip") : null, y: y ? (scrollable(el, "y") ? "scroll" : "clip") : null, box: boxOf(el) });
      list = list.concat(clippersOf(el));
    }
    clipCache.set(el, list);
    return list;
  }
  /** Elementy, które przycinają samo `el`: przodkowie według bloku zawierającego. */
  function clippersOf(el) {
    const pos = cs(el).position;
    let anc = el.parentElement;
    if (pos === "fixed") {
      while (anc && anc !== document.documentElement && !holdsFixed(anc)) anc = anc.parentElement;
      if (!anc || anc === document.documentElement) return [];
    } else if (pos === "absolute") {
      while (anc && anc !== document.documentElement && cs(anc).position === "static" && !holdsFixed(anc)) anc = anc.parentElement;
      if (!anc || anc === document.documentElement) return [];
    }
    return anc ? clippersInside(anc) : [];
  }

  /**
   * Co z prostokąta zostaje na ekranie. Zwraca { rect, cuts }: cuts to przycięcia przez elementy,
   * których nie da się przewinąć; rect === null, gdy całość jest poza widokiem przewijanej listy.
   */
  function seen(input, clippers, tolX = 1.5, tolY = 1.5) {
    const rect = { l: input.l, t: input.t, r: input.r, b: input.b };
    const cuts = [];
    const scrolled = { x: false, y: false };
    for (const c of clippers) {
      if (c.x) {
        const cut = Math.max(c.box.l - rect.l, rect.r - c.box.r);
        if (cut > tolX) {
          if (c.x === "clip") cuts.push({ axis: "x", by: c.el, px: round(cut) });
          else scrolled.x = true;
          rect.l = Math.max(rect.l, c.box.l);
          rect.r = Math.min(rect.r, c.box.r);
        }
      }
      if (c.y) {
        const cut = Math.max(c.box.t - rect.t, rect.b - c.box.b);
        if (cut > tolY) {
          if (c.y === "clip") cuts.push({ axis: "y", by: c.el, px: round(cut) });
          else scrolled.y = true;
          rect.t = Math.max(rect.t, c.box.t);
          rect.b = Math.min(rect.b, c.box.b);
        }
      }
      if (rect.r - rect.l <= 0.5 || rect.b - rect.t <= 0.5) return { rect: null, cuts, scrolled };
    }
    return { rect, cuts, scrolled };
  }

  /** Panel na cały ekran (position: fixed), który nie jest oknem dialogowym: na telefonie zasłania widok tak samo. */
  function fullScreenPanels() {
    const out = [];
    for (const el of document.querySelectorAll("body *")) {
      if (el.matches(LAYER_SEL) || el.matches('[data-slot$="-overlay"], [data-phone-mark]')) continue;
      const s = getComputedStyle(el);
      if (s.position !== "fixed" || s.pointerEvents === "none") continue;
      const r = el.getBoundingClientRect();
      if (r.width >= innerWidth - 1 && r.height >= innerHeight - 1 && rendered(el) && !el.querySelector(LAYER_SEL)) out.push(el);
    }
    return out;
  }
  function layers() {
    const all = [...document.querySelectorAll(LAYER_SEL), ...fullScreenPanels()].filter(rendered);
    return all.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  }
  function topLayer() {
    const all = layers();
    return all.length > 0 ? all[all.length - 1] : null;
  }
  function layerName(el) {
    const title = el.querySelector?.('[data-slot$="-title"], h1, h2, h3')?.textContent?.trim();
    return `${el.getAttribute("role") ?? el.getAttribute("data-slot")}:${(el.getAttribute("aria-label") || title || nameOf(el)).slice(0, 40)}`;
  }

  function hash(text) {
    let h = 5381;
    for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  function signature() {
    fresh();
    const text = (document.body.innerText ?? "").replace(/\s+/g, " ");
    const fields = [...document.querySelectorAll("input, textarea")].filter(rendered).map((f) => `${f.type}:${f.value?.length ?? 0}:${f.checked ? 1 : 0}`).join(",");
    const pressed = [...document.querySelectorAll('[aria-pressed="true"], [aria-checked="true"], [aria-selected="true"], [data-state="on"], [aria-expanded="true"]')].filter(rendered).map(nameOf).join(",");
    return `${location.hash}|${layers().map(layerName).join(">")}|${hash(text)}|${hash(fields)}|${hash(pressed)}`;
  }

  const CAND_SEL =
    'button, summary, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], [role="tab"], [role="checkbox"], [role="switch"], [role="radio"], [role="combobox"], input[type="checkbox"], input[type="radio"], [aria-haspopup]';
  function candidateElements() {
    fresh();
    const scope = topLayer() ?? document.body;
    const out = [];
    const counts = new Map();
    for (const el of scope.querySelectorAll(CAND_SEL)) {
      if (!rendered(el) || el.disabled || el.getAttribute("aria-disabled") === "true" || el.closest("[inert]")) continue;
      if (isTiny(el.getBoundingClientRect()) && !el.labels?.length) continue;
      const kind = el.getAttribute("role") || (el.tagName === "INPUT" ? el.type : el.tagName.toLowerCase());
      const key = `${kind}|${nameOf(el)}`;
      const n = counts.get(key) ?? 0;
      counts.set(key, n + 1);
      out.push({ el, key, n, kind });
    }
    return out;
  }
  function candidates() {
    return candidateElements().map(({ key, n, kind }) => ({ key, n, kind }));
  }
  function links() {
    return [...new Set([...document.querySelectorAll('a[href^="#/"]')].filter(rendered).map((a) => a.getAttribute("href")))];
  }
  /** Element z listy kandydatów; dla pola ukrytego pod etykietą zwraca etykietę, bo w nią trafia palec. */
  function pick(key, n) {
    const found = candidateElements().find((c) => c.key === key && c.n === n);
    if (!found) return null;
    const r = found.el.getBoundingClientRect();
    if (isTiny(r) && found.el.labels?.[0]) return found.el.labels[0];
    return found.el;
  }

  function scrollers() {
    return [...document.querySelectorAll("*")].filter((el) => rendered(el) && scrollable(el, "y"));
  }
  function scrollEnd() {
    fresh();
    const scope = topLayer();
    let moved = 0;
    for (const el of scrollers()) {
      if (scope && !scope.contains(el) && !el.contains(scope) && el !== scope) continue;
      const before = el.scrollTop;
      el.scrollTop = el.scrollHeight;
      if (el.scrollTop !== before) moved++;
    }
    return moved;
  }
  function scrollInfo() {
    return scrollers().map((el) => ({ el: describe(el), top: el.scrollTop, client: el.clientHeight, height: el.scrollHeight }));
  }

  /** Udaje poprawki motywu iOS dla pól daty i godziny z natywnym wyglądem (RenderThemeIOS). */
  function simulateIos() {
    let adjusted = 0;
    for (const field of document.querySelectorAll('input[type="date"], input[type="time"], input[type="datetime-local"], input[type="month"], input[type="week"]')) {
      if (getComputedStyle(field).appearance === "none") continue;
      field.style.boxSizing = "content-box";
      field.style.minWidth = field.type === "time" ? "56px" : "104px";
      adjusted++;
    }
    return adjusted;
  }

  let measurer = null;
  function placeholderHeight(area, style, width) {
    if (!measurer) {
      measurer = document.createElement("div");
      measurer.style.cssText = "position:fixed;left:-9999px;top:0;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;";
      document.body.append(measurer);
    }
    for (const p of ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "wordSpacing", "textTransform", "fontFeatureSettings", "fontVariationSettings"]) measurer.style[p] = style[p];
    measurer.style.width = `${width}px`;
    measurer.textContent = area.placeholder;
    return measurer.getBoundingClientRect().height;
  }
  let canvas = null;
  function textWidth(text, style) {
    canvas ??= document.createElement("canvas").getContext("2d");
    canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const spacing = Number.parseFloat(style.letterSpacing) || 0;
    return canvas.measureText(text).width + spacing * text.length;
  }

  function audit(opts = {}) {
    fresh();
    const VW = innerWidth;
    const VH = innerHeight;
    const safe = { top: 0, bottom: 0, left: 0, right: 0, ...(opts.safe ?? {}) };
    const found = [];
    const marks = [];
    const add = (kind, el, detail = {}, rect = null) => {
      found.push({ kind, el: typeof el === "string" ? el : describe(el), ...detail });
      const r = rect ?? (typeof el === "string" ? null : el.getBoundingClientRect());
      if (r) marks.push({ kind, l: r.left ?? r.l, t: r.top ?? r.t, w: r.width ?? r.r - r.l, h: r.height ?? r.b - r.t });
    };
    const top = topLayer();
    const inTop = (el) => !top || top.contains(el) || Boolean(el.closest("[data-notice]"));

    // 1. Strona jako całość nie przewija się w żadną stronę: przewijają się jej części.
    const doc = document.documentElement;
    if (doc.scrollWidth > VW + 1 || document.body.scrollWidth > VW + 1) add("strona-szersza-niz-ekran", "html", { scrollWidth: Math.max(doc.scrollWidth, document.body.scrollWidth), ekran: VW });
    if (doc.scrollHeight > VH + 1) add("strona-wyzsza-niz-ekran", "html", { scrollHeight: doc.scrollHeight, ekran: VH });

    // 2. Przewijanie w poziomie: zamierzone bywa w paskach narzędzi, w oknie jest błędem.
    for (const el of document.querySelectorAll("*")) {
      if (!rendered(el)) continue;
      if (scrollable(el, "x")) add(/overflow-x-auto|overflow-auto|overflow-x-scroll|cm-scroller/.test(String(el.getAttribute("class"))) ? "pasek-przewijany-w-poziomie" : "przewija-sie-w-poziomie-niechcacy", el, { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth });
    }

    // 3. Tekst: każdy wiersz ma być widoczny w całości albo dać się przewinąć.
    const texts = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.nodeValue || !/\S/.test(node.nodeValue)) continue;
      const parent = node.parentElement;
      if (!parent || !rendered(parent) || parent.closest("script, style, noscript, [data-phone-mark]")) continue;
      if (parent === measurer) continue;
      if (opacityOf(parent) < 0.05 || srOnly(parent)) continue;
      range.selectNodeContents(node);
      const clippers = clippersInside(parent);
      for (const r of range.getClientRects()) {
        if (r.width < 0.5 || r.height < 0.5) continue;
        const input = { l: r.left, t: r.top, r: r.right, b: r.bottom };
        const tolY = Math.max(1.5, r.height * 0.3);
        const { rect, cuts, scrolled } = seen(input, clippers, 1.5, tolY);
        const snippet = node.nodeValue.trim().replace(/\s+/g, " ").slice(0, 50);
        for (const cut of cuts) {
          if (cut.axis === "x") {
            let ellipsis = false;
            for (let n = parent; n; n = n.parentElement) {
              if (cs(n).textOverflow === "ellipsis") ellipsis = true;
              if (n === cut.by) break;
            }
            if (ellipsis) add("skrocony-wielokropkiem", parent, { tekst: snippet, widac: round(Math.max(0, (rect ? rect.r - rect.l : 0))), calosc: round(r.width), w: describe(cut.by).slice(0, 70) }, r);
            else add("tekst-uciety-w-poziomie", parent, { tekst: snippet, px: cut.px, przez: describe(cut.by) }, r);
          } else {
            const clamp = cs(cut.by).webkitLineClamp;
            if (clamp && clamp !== "none") add("skrocony-do-wierszy", parent, { tekst: snippet, wierszy: clamp });
            else add("tekst-uciety-w-pionie", parent, { tekst: snippet, px: cut.px, wysokosc: round(r.height), przez: describe(cut.by) }, r);
          }
        }
        if (!rect) continue;
        if (rect.r > VW + 1.5 || rect.l < -1.5) add("tekst-poza-ekranem-w-poziomie", parent, { tekst: snippet, od: round(rect.l), do: round(rect.r) }, r);
        else if (rect.b > VH + tolY || rect.t < -tolY) add("tekst-poza-ekranem-w-pionie", parent, { tekst: snippet, od: round(rect.t), do: round(rect.b) }, r);
        else {
          if (inTop(parent) && !scrolled.x && (rect.l < safe.left + 3 || rect.r > VW - safe.right - 3)) add("tekst-przy-krawedzi", parent, { tekst: snippet, od: round(rect.l), do: round(rect.r) }, r);
          texts.push({ parent, rect, snippet });
        }
      }
    }

    // 4. Teksty, które na siebie nachodzą (oba widoczne w swoim środku).
    const onTop = (t) => {
      const hit = document.elementFromPoint((t.rect.l + t.rect.r) / 2, (t.rect.t + t.rect.b) / 2);
      return Boolean(hit && (hit === t.parent || t.parent.contains(hit) || hit.contains(t.parent)));
    };
    const visibleTexts = texts.filter((t) => inTop(t.parent) && t.rect.t < VH && t.rect.b > 0 && onTop(t));
    visibleTexts.sort((a, b) => a.rect.t - b.rect.t);
    for (let i = 0; i < visibleTexts.length; i++) {
      const a = visibleTexts[i];
      for (let j = i + 1; j < visibleTexts.length; j++) {
        const b = visibleTexts[j];
        if (b.rect.t >= a.rect.b) break;
        if (a.parent === b.parent || a.parent.contains(b.parent) || b.parent.contains(a.parent)) continue;
        const w = Math.min(a.rect.r, b.rect.r) - Math.max(a.rect.l, b.rect.l);
        const h = Math.min(a.rect.b, b.rect.b) - Math.max(a.rect.t, b.rect.t);
        if (w < 3 || h < 3) continue;
        const smaller = Math.min((a.rect.r - a.rect.l) * (a.rect.b - a.rect.t), (b.rect.r - b.rect.l) * (b.rect.b - b.rect.t));
        if ((w * h) / smaller > 0.3) add("teksty-nachodza-na-siebie", a.parent, { a: a.snippet, b: b.snippet, wspolne: `${round(w)}×${round(h)}` }, { l: Math.max(a.rect.l, b.rect.l), t: Math.max(a.rect.t, b.rect.t), r: Math.min(a.rect.r, b.rect.r), b: Math.min(a.rect.b, b.rect.b) });
      }
    }

    // Napis przycisku złamany na dwa wiersze w przycisku, który nie urósł razem z nim.
    const BUTTON_FACE = 'button, [data-slot="button"], .btn, .btn-primary, .btn-ghost, [role="tab"], [role="menuitem"], [role="option"]';
    const tightWrap = (face) => {
      const tops = new Set();
      const walker = document.createTreeWalker(face, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (!node.nodeValue.trim() || srOnly(node.parentElement)) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const lr of range.getClientRects()) if (lr.width > 1) tops.add(`${lr.top},${lr.bottom}`);
      }
      // Dwa napisy są w różnych wierszach dopiero wtedy, gdy ich zakresy w pionie się nie stykają.
      const spans = [...tops].map((t) => t.split(",").map(Number)).sort((x, y) => x[0] - y[0]);
      tops.clear();
      let end = -Infinity;
      for (const [top, bottom] of spans) {
        if (top >= end - 2) tops.add(top);
        end = Math.max(end, bottom);
      }
      const pad = Number.parseFloat(cs(face).paddingTop) + Number.parseFloat(cs(face).paddingBottom);
      const height = face.getBoundingClientRect().height;
      if (tops.size > 1 && pad < 8 && height <= 48) add("napis-w-dwoch-wierszach-ciasno", face, { wiersze: tops.size, wysokosc: round(height) });
    };

    // 5. Elementy, w które się trafia palcem, oraz obrazy i wykresy.
    const controls = [...document.querySelectorAll(`${CONTROL_SEL}, img, canvas, svg:not(svg svg)`)];
    for (const el of controls) {
      if (!rendered(el) || el.closest("[data-phone-mark]")) continue;
      const r = el.getBoundingClientRect();
      const media = el.matches("img, canvas, svg");
      if (media && el.closest(CONTROL_SEL)) continue; // ikona w przycisku liczy się razem z nim
      const isControl = !media;
      if (isTiny(r)) continue;
      const input = { l: r.left, t: r.top, r: r.right, b: r.bottom };
      const { rect, cuts, scrolled } = seen(input, clippersOf(el));
      for (const cut of cuts) add(isControl ? "element-uciety" : "obraz-uciety", el, { os: cut.axis, px: cut.px, przez: describe(cut.by) });
      if (!rect) continue;
      if (rect.r > VW + 1.5 || rect.l < -1.5) add("element-poza-ekranem-w-poziomie", el, { od: round(rect.l), do: round(rect.r) });
      if (rect.b > VH + 1.5 && rect.t < VH && cuts.length === 0 && cs(el).position !== "static") add("element-wystaje-pod-ekran", el, { do: round(rect.b), ekran: VH });
      if (!isControl) continue;
      if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
      const opacity = opacityOf(el);
      const onScreen = rect.t < VH && rect.b > 0 && rect.l < VW && rect.r > 0;
      if (onScreen && inTop(el) && opacity < 0.05 && cs(el).pointerEvents !== "none") add("niewidoczny-a-dziala", el, { opacity: round(opacity) });
      if (!onScreen || !inTop(el) || opacity < 0.05) continue;

      // Czy coś go zasłania.
      const cx = (Math.max(rect.l, 0) + Math.min(rect.r, VW)) / 2;
      const cy = (Math.max(rect.t, 0) + Math.min(rect.b, VH)) / 2;
      const hit = document.elementFromPoint(cx, cy);
      // Skrawek przy krawędzi przewijanego obszaru to nie cel: liczy się dopiero to, w co da się trafić.
      const visibleEnough = Math.min(rect.r, VW) - Math.max(rect.l, 0) >= 6 && Math.min(rect.b, VH) - Math.max(rect.t, 0) >= 6;
      if (visibleEnough && hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !(el.labels && [...el.labels].some((l) => l.contains(hit))) && !hit.closest("[data-phone-mark]")) {
        const label = hit.closest("label");
        if (!(label && label.contains(el))) add("zasloniety", el, { przez: describe(hit), punkt: `${round(cx)},${round(cy)}` });
      }
      // Pasek u dołu ekranu iPhone'a.
      const inScroller = clippersOf(el).some((c) => c.y === "scroll");
      const atEnd = !inScroller || clippersOf(el).filter((c) => c.y === "scroll").every((c) => c.el.scrollTop + c.el.clientHeight >= c.el.scrollHeight - 2);
      if (safe.bottom > 0 && atEnd) {
        const overlap = Math.min(rect.b, VH) - Math.max(rect.t, VH - safe.bottom);
        if (overlap > (rect.b - rect.t) * 0.5) add("w-pasie-wskaznika-u-dolu", el, { od: round(rect.t), do: round(rect.b), pas: `${VH - safe.bottom}–${VH}` });
      }
      for (const side of ["left", "right"]) {
        if (safe[side] <= 0) continue;
        const overlap = side === "left" ? Math.min(rect.r, safe.left) - rect.l : rect.r - Math.max(rect.l, VW - safe.right);
        if (overlap > (rect.r - rect.l) * 0.5) add("pod-wycieciem-ekranu", el, { strona: side, od: round(rect.l), do: round(rect.r) });
      }

      // Wielkość celu. Pole ukryte pod etykietą liczy się razem z nią; odnośnik w zdaniu pomijamy.
      let target = scrolled.x || scrolled.y ? input : rect;
      if (el.labels?.length) {
        for (const label of el.labels) {
          const lr = label.getBoundingClientRect();
          target = { l: Math.min(target.l, lr.left), t: Math.min(target.t, lr.top), r: Math.max(target.r, lr.right), b: Math.max(target.b, lr.bottom) };
        }
      }
      const label = el.closest("label");
      if (label) {
        const lr = label.getBoundingClientRect();
        target = { l: Math.min(target.l, lr.left), t: Math.min(target.t, lr.top), r: Math.max(target.r, lr.right), b: Math.max(target.b, lr.bottom) };
      }
      // Pole dotyku powiększone niewidocznym ::after (przełącznik, pole wyboru, uchwyt suwaka).
      const after = getComputedStyle(el, "::after");
      if (after.content !== "none" && after.position === "absolute" && cs(el).position !== "static") {
        const grow = (v) => (v.endsWith("px") && Number.parseFloat(v) < 0 ? -Number.parseFloat(v) : 0);
        target = { l: target.l - grow(after.left), t: target.t - grow(after.top), r: target.r + grow(after.right), b: target.b + grow(after.bottom) };
      }
      const tw = target.r - target.l;
      const th = target.b - target.t;
      if (el.matches(BUTTON_FACE)) tightWrap(el);
      const inline = el.tagName === "A" && cs(el).display.startsWith("inline") && el.parentElement && (el.parentElement.innerText ?? "").trim().length > (el.innerText ?? "").trim().length + 8;
      if (!inline && !el.matches('[contenteditable="true"]')) {
        if (Math.min(tw, th) < 24) add("cel-ponizej-24", el, { rozmiar: `${round(tw)}×${round(th)}` });
        else if (Math.min(tw, th) < 32) add("cel-ponizej-32", el, { rozmiar: `${round(tw)}×${round(th)}` });
        else if (Math.min(tw, th) < 40) add("cel-ponizej-40", el, { rozmiar: `${round(tw)}×${round(th)}` });
      }

      // Pola: przybliżanie strony przy wejściu w pole z pismem poniżej 16 px.
      const tag = el.tagName;
      const editable = (tag === "INPUT" && TEXT_FIELD.has(el.getAttribute("type") ?? "")) || tag === "TEXTAREA" || tag === "SELECT" || el.matches('[contenteditable="true"]');
      if (editable) {
        const size = Number.parseFloat(cs(el).fontSize);
        if (size < 16) add("pole-z-pismem-ponizej-16", el, { pismo: `${round(size)}px` });
      }
      if (tag === "INPUT" && /^(date|time|datetime-local|month|week)$/.test(el.type) && cs(el).appearance !== "none") add("pole-daty-z-natywnym-wygladem", el, { appearance: cs(el).appearance });
      if (tag === "SELECT" || (tag === "INPUT" && /^(file|range|color)$/.test(el.type))) add("natywna-kontrolka", el, { type: el.type ?? "select" });

      // Podpowiedź w pustym polu.
      if ((tag === "INPUT" || tag === "TEXTAREA") && el.placeholder && !el.value) {
        const s = cs(el);
        const padX = Number.parseFloat(s.paddingLeft) + Number.parseFloat(s.paddingRight);
        const padY = Number.parseFloat(s.paddingTop) + Number.parseFloat(s.paddingBottom);
        const borderY = Number.parseFloat(s.borderTopWidth) + Number.parseFloat(s.borderBottomWidth);
        if (tag === "INPUT") {
          const room = el.clientWidth - padX;
          const need = textWidth(el.placeholder, s);
          if (need > room + 1) add("podpowiedz-nie-miesci-sie", el, { podpowiedz: el.placeholder.slice(0, 50), potrzeba: round(need), miejsca: round(room), wielokropek: s.textOverflow === "ellipsis" });
          else if (need > room - 6) add("podpowiedz-na-styk", el, { podpowiedz: el.placeholder.slice(0, 50), potrzeba: round(need), miejsca: round(room) });
        } else {
          const p = placeholderHeight(el, s, el.clientWidth - padX);
          const line = Number.parseFloat(s.lineHeight) || Number.parseFloat(s.fontSize) * 1.2;
          const minH = Number.parseFloat(s.minHeight) || 0;
          const sizing = s.fieldSizing === "content";
          // WebKit przy field-sizing: content: wysokość pola = max(najmniejsza, jeden wiersz z odstępami, sama podpowiedź).
          const webkit = sizing ? Math.max(minH, line + padY + borderY, p) : r.height;
          const missing = p + padY + borderY - webkit;
          if (missing > 1) add("podpowiedz-ucieta-na-iphonie", el, { podpowiedz: el.placeholder.slice(0, 50), wierszy: round(p / line), brakuje: round(missing), wysokoscTu: round(r.height), wysokoscWebKit: round(webkit) });
          if (!sizing && p > el.clientHeight - padY + 1) add("podpowiedz-ucieta", el, { podpowiedz: el.placeholder.slice(0, 50), wierszy: round(p / line), wysokosc: round(r.height) });
        }
      }
    }

    // Przyciskiem bywa też etykieta ukrytego pola (wybór pliku). Samo pole jest za małe, żeby pętla wyżej
    // je mierzyła, więc etykiety idą osobno.
    for (const label of document.querySelectorAll("label.btn, label.btn-primary, label.btn-ghost")) {
      if (rendered(label) && inTop(label) && !label.closest("[data-phone-mark]")) tightWrap(label);
    }

    // 6. Okna, menu i listy wyboru: w całości na ekranie, a gdy treść jest wyższa, dają się przewinąć.
    for (const layer of layers()) {
      const r = layer.getBoundingClientRect();
      const detail = { od: `${round(r.left)},${round(r.top)}`, do: `${round(r.right)},${round(r.bottom)}`, ekran: `${VW}×${VH}` };
      if (r.left < -0.5 || r.right > VW + 0.5 || r.top < -0.5 || r.bottom > VH + 0.5) add("warstwa-poza-ekranem", layer, detail);
      else if ((r.left < 4 || r.right > VW - 4) && r.width < VW - 1) add("warstwa-przy-krawedzi", layer, detail);
      if (safe.bottom > 0 && r.bottom > VH - safe.bottom + 0.5 && r.height < VH - 1) add("warstwa-w-pasie-wskaznika", layer, detail);
      const s = cs(layer);
      if (layer.scrollHeight > layer.clientHeight + 1 && s.overflowY !== "auto" && s.overflowY !== "scroll") add("warstwa-nie-przewija-sie", layer, { scrollHeight: layer.scrollHeight, clientHeight: layer.clientHeight, overflowY: s.overflowY });
    }
    return { found, marks, viewport: `${VW}×${VH}`, layers: layers().map(layerName) };
  }

  function mark(marks) {
    unmark();
    const host = document.createElement("div");
    host.setAttribute("data-phone-mark", "");
    host.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:2147483647;";
    for (const m of marks) {
      const box = document.createElement("div");
      box.style.cssText = `position:absolute;left:${m.l}px;top:${m.t}px;width:${m.w}px;height:${m.h}px;outline:1.5px solid #ff2d55;outline-offset:1px;background:rgba(255,45,85,.08);`;
      host.append(box);
    }
    document.body.append(host);
  }
  function unmark() {
    document.querySelector("[data-phone-mark]")?.remove();
  }

  window.__phone = { audit, candidates, links, pick, signature, layers: () => layers().map(layerName), scrollEnd, scrollInfo, simulateIos, mark, unmark, describe };
})();
