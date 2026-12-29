/* ساخت کاتالوگ PDF از «کاتالوگ محصولات» (ستون «کاتالوگ» اکسل)
   ترتیب صفحه‌ها: ۱) جلد (عکس int از پوشه‌ی catalog_cat + سال میلادی بزرگ پایین صفحه)
                 ۲) عکس هر دسته (هم‌نام دسته، از پوشه‌ی catalog_cat) ۳) کاتالوگ محصولاتِ آن دسته
   هر کاتالوگ محصول یک صفحه‌ی کامل PDF می‌شود. بدون کتابخانه‌ی خارجی. */
(function () {
  "use strict";

  const CAT_DIR = "catalog_cat/";
  const IMG_EXTS = ["jpg", "jpeg", "png", "webp"];
  const LONG_EDGE_PT = 841.89;          // لبه‌ی بلند هر صفحه (مثل A4)
  const COVER_MAX = 2400;               // سقف ابعاد جلد (پیکسل)
  const CONCURRENCY = 4;
  const YEAR_FONT_FILE = "fonts/montserrat-latin-200-normal.woff2";   // فونت Montserrat ExtraLight روی خود سایت (بدون وابستگی به اینترنت)
  const YEAR_FONT = '"CatalogYear", "Montserrat", "Helvetica Neue", "Segoe UI", Roboto, Arial, sans-serif';
  const YEAR_WEIGHT = 200;              // فونت نازک (ExtraLight)

  const CATS = [
    { key: "beauty",    fa: "آرایشی و زیبایی",   label: "cat_beauty",    alias: ["آرایشی", "زیبایی"] },
    { key: "hygiene",   fa: "بهداشتی و مراقبتی", label: "cat_hygiene",   alias: ["بهداشتی", "مراقبتی"] },
    { key: "fragrance", fa: "خوشبو کننده",       label: "cat_fragrance", alias: ["خوشبو", "عطر"] },
    { key: "body",      fa: "مراقبت بدن",        label: "cat_body",      alias: ["مراقبتبدن", "بدن"] },
    { key: "cellulose", fa: "سلولزی",            label: "cat_cellulose", alias: ["سلولز"] }
  ];

  const $ = sel => document.querySelector(sel);
  const squash = s => normalizeText(s).replace(/\s+/g, "");

  let busy = false;
  let lastPrint = null;

  /* ---------- دسته‌بندی محصولات ---------- */
  function catKeyOf(product) {
    const s = squash(product.category || "");
    if (!s) return "";
    for (const c of CATS) if (s === squash(c.fa)) return c.key;
    for (const c of CATS) if (c.alias.some(a => s.includes(squash(a)))) return c.key;
    return "";
  }
  const hasCatalog = p => !!safeUrl(p.catalogUrl);

  function counts() {
    const out = { all: 0, custom: selection.ids.size };
    CATS.forEach(c => { out[c.key] = 0; });
    products.forEach(p => {
      if (!hasCatalog(p)) return;
      out.all++;
      const k = catKeyOf(p);
      if (k) out[k]++;
    });
    return out;
  }

  /* ---------- رابط کاربری: باز و بسته شدن منو ---------- */
  function setMenu(open) {
    $("#catalogBox").classList.toggle("open", open);
    $("#catalogToggle").setAttribute("aria-expanded", open ? "true" : "false");
  }

  function setStatus(msg, opts = {}) {
    const box = $("#catalogStatus");
    box.hidden = false;
    box.dataset.kind = opts.kind || "info";
    $("#catalogMsg").textContent = msg;
    $("#catalogBar").style.width = (opts.pct == null ? 0 : Math.round(opts.pct * 100)) + "%";
    box.classList.toggle("no-bar", opts.pct == null);
    const btn = $("#catalogPrint");
    btn.hidden = !opts.print;
    if (opts.print) btn.textContent = t("cat_print");
  }

  window.updateCatalogUI = function () {
    const c = counts();
    document.querySelectorAll(".catalog-option").forEach(btn => {
      const n = btn.dataset.cat === "custom" ? 0 : c[btn.dataset.cat];
      const el = btn.querySelector(".cnt");
      el.textContent = btn.dataset.cat === "custom" ? "" : fmt(n);
      el.hidden = btn.dataset.cat === "custom";
    });
    const count = selection.ids.size;
    $("#selectCount").textContent = t("sel_count", fmt(count));
    $("#selBuild").disabled = busy || count === 0;
  };

  /* ---------- حالت انتخاب (کاتالوگ شخصی‌سازی‌شده) ---------- */
  function setSelectMode(on) {
    selection.mode = on;
    document.body.classList.toggle("select-mode", on);
    $("#selectBar").hidden = !on;
    if (on) setMenu(false);
    window.updateCatalogUI();
  }

  function toggleSelected(id, on) {
    if (on) selection.ids.add(id); else selection.ids.delete(id);
    const mark = document.querySelectorAll(`[data-id="${id}"]`);
    mark.forEach(el => {
      if (el.matches("tr, article")) el.classList.toggle("is-selected", on);
      if (el.matches("input.sel")) el.checked = on;
    });
    window.updateCatalogUI();
  }

  function onSelectionEvents(container) {
    container.addEventListener("change", e => {
      const box = e.target.closest("input.sel");
      if (box) toggleSelected(Number(box.dataset.id), box.checked);
    });
    container.addEventListener("click", e => {
      if (!selection.mode) return;
      if (e.target.closest("a, button, input, label")) return;
      const row = e.target.closest("[data-id]");
      if (!row) return;
      const id = Number(row.dataset.id);
      toggleSelected(id, !selection.ids.has(id));
    });
  }

  /* ---------- ابزارهای تصویر ---------- */
  function sniff(u8) {
    if (u8[0] === 0xFF && u8[1] === 0xD8) return "jpeg";
    if (u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4E && u8[3] === 0x47) return "png";
    if (u8[0] === 0x52 && u8[1] === 0x49 && u8[2] === 0x46 && u8[3] === 0x46 && u8[8] === 0x57 && u8[9] === 0x45) return "webp";
    if (u8[0] === 0x25 && u8[1] === 0x50 && u8[2] === 0x44 && u8[3] === 0x46) return "pdf";
    return "";
  }

  // ابعاد، تعداد کانال رنگی و جهت EXIF یک JPEG
  function jpegInfo(u8) {
    let i = 2, orient = 1;
    while (i + 4 < u8.length) {
      if (u8[i] !== 0xFF) { i++; continue; }
      const marker = u8[i + 1];
      if (marker === 0xFF) { i++; continue; }
      if (marker === 0xD8 || (marker >= 0xD0 && marker <= 0xD7) || marker === 0x01) { i += 2; continue; }
      const len = (u8[i + 2] << 8) | u8[i + 3];
      if (marker === 0xE1 && u8[i + 4] === 0x45 && u8[i + 5] === 0x78) {      // Exif
        const t0 = i + 10, le = u8[t0] === 0x49;
        const r16 = o => le ? u8[o] | (u8[o + 1] << 8) : (u8[o] << 8) | u8[o + 1];
        const r32 = o => le ? (u8[o] | (u8[o + 1] << 8) | (u8[o + 2] << 16) | (u8[o + 3] << 24)) >>> 0
                            : ((u8[o] << 24) | (u8[o + 1] << 16) | (u8[o + 2] << 8) | u8[o + 3]) >>> 0;
        const ifd = t0 + r32(t0 + 4), n = r16(ifd);
        for (let k = 0; k < n && k < 64; k++) {
          const e = ifd + 2 + k * 12;
          if (r16(e) === 0x0112) { orient = r16(e + 8); break; }
        }
      }
      if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
        return { h: (u8[i + 5] << 8) | u8[i + 6], w: (u8[i + 7] << 8) | u8[i + 8], comps: u8[i + 9], orient };
      }
      i += 2 + len;
    }
    return null;
  }

  const canvasJpeg = (canvas, q = 0.92) => new Promise((res, rej) =>
    canvas.toBlob(b => b ? b.arrayBuffer().then(buf => res(new Uint8Array(buf))) : rej(new Error("toBlob")), "image/jpeg", q));

  function pageSize(w, h) {
    return w >= h
      ? { ptW: LONG_EDGE_PT, ptH: LONG_EDGE_PT * h / w }
      : { ptW: LONG_EDGE_PT * w / h, ptH: LONG_EDGE_PT };
  }

  // هر تصویر → یک صفحه (JPEG خام اگر ممکن باشد؛ وگرنه از طریق canvas)
  async function toPage(buf) {
    const u8 = new Uint8Array(buf);
    const kind = sniff(u8);
    if (!kind || kind === "pdf") { const e = new Error("unsupported"); e.code = "unsupported"; throw e; }
    if (kind === "jpeg") {
      const info = jpegInfo(u8);
      if (info && info.comps === 3 && info.orient === 1 && info.w && info.h) return { bytes: u8, w: info.w, h: info.h, ...pageSize(info.w, info.h) };
    }
    const bmp = await createImageBitmap(new Blob([u8]));
    const canvas = document.createElement("canvas");
    canvas.width = bmp.width; canvas.height = bmp.height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    const bytes = await canvasJpeg(canvas);
    return { bytes, w: canvas.width, h: canvas.height, ...pageSize(canvas.width, canvas.height) };
  }

  /* ---------- عکس‌های پوشه‌ی catalog_cat ---------- */
  async function fetchFirst(bases) {
    for (const base of bases) {
      for (const ext of IMG_EXTS) {
        const url = CAT_DIR + encodeURIComponent(base) + "." + ext;
        try {
          const res = await fetch(url, { cache: "no-cache" });
          if (!res.ok) continue;
          const buf = await res.arrayBuffer();
          if (sniff(new Uint8Array(buf)) && sniff(new Uint8Array(buf)) !== "pdf") return { buf, url };
        } catch { /* ادامه */ }
      }
    }
    return null;
  }

  function nameVariants(fa) {
    return [fa, fa.replace(/\s+/g, "_"), fa.replace(/\s+/g, "-"), fa.replace(/\s+/g, ""), fa.replace(/ /g, "\u200c")];
  }

  /* ---------- جلد: عکس int + سال میلادی ---------- */
  let yearFontReady = null;
  function ensureYearFont() {
    if (!yearFontReady) yearFontReady = (async () => {
      try {
        const face = new FontFace("CatalogYear", `url(${YEAR_FONT_FILE})`, { weight: String(YEAR_WEIGHT), style: "normal" });
        await face.load();
        document.fonts.add(face);
      } catch { /* اگر فایل فونت در دسترس نبود، فونت‌های جایگزین استفاده می‌شوند */ }
    })();
    return yearFontReady;
  }

  function drawYear(ctx, w, h, year) {
    // رنگ متن بر اساس روشنی ناحیه‌ی پایین تصویر
    let lum = 60;
    try {
      const y0 = Math.floor(h * 0.7), data = ctx.getImageData(0, y0, w, h - y0).data;
      let sum = 0, n = 0;
      for (let i = 0; i < data.length; i += 4 * 17) { sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]; n++; }
      lum = n ? sum / n : 60;
    } catch { /* canvas آلوده؛ حالت تیره فرض می‌شود */ }
    const dark = lum >= 150;
    const size = Math.round(w * 0.2);
    ctx.save();
    ctx.font = `${YEAR_WEIGHT} ${size}px ${YEAR_FONT}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    if ("letterSpacing" in ctx) ctx.letterSpacing = Math.round(size * 0.05) + "px";
    ctx.shadowColor = dark ? "rgba(255,255,255,.55)" : "rgba(0,0,0,.55)";
    ctx.shadowBlur = size * 0.06;              // سایه‌ی ملایم‌تر تا خطوط نازک تار نشوند
    ctx.shadowOffsetY = size * 0.015;
    ctx.fillStyle = dark ? "#2a2118" : "#f6e3b4";
    ctx.fillText(String(year), w / 2, h - h * 0.06);
    ctx.restore();
  }

  async function makeCover(introBuf, year) {
    await ensureYearFont();
    let canvas = document.createElement("canvas");
    let ctx;
    if (introBuf) {
      const bmp = await createImageBitmap(new Blob([introBuf]));
      const k = Math.min(1, COVER_MAX / Math.max(bmp.width, bmp.height));
      canvas.width = Math.round(bmp.width * k); canvas.height = Math.round(bmp.height * k);
      ctx = canvas.getContext("2d");
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      if (bmp.close) bmp.close();
    } else {
      canvas.width = 1240; canvas.height = 1754;                       // جلد ساده وقتی عکس int نیست
      ctx = canvas.getContext("2d");
      const g = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
      g.addColorStop(0, "#14110d"); g.addColorStop(1, "#2d2212");
      ctx.fillStyle = g; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.strokeStyle = "rgba(218,181,104,.6)"; ctx.lineWidth = 3;
      ctx.strokeRect(70, 70, canvas.width - 140, canvas.height - 140);
      ctx.fillStyle = "#e7c982"; ctx.textAlign = "center";
      ctx.font = '800 118px "Vazirmatn", Tahoma, Arial, sans-serif';
      ctx.direction = document.documentElement.dir || "rtl";
      ctx.fillText(t("cat_cover_title"), canvas.width / 2, 760);
      ctx.direction = "inherit";
    }
    drawYear(ctx, canvas.width, canvas.height, year);
    const bytes = await canvasJpeg(canvas, 0.93);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    return { bytes, w: canvas.width, h: canvas.height, ...pageSize(canvas.width, canvas.height), dataUrl };
  }

  /* ---------- ساخت فایل PDF (هر صفحه هم‌اندازه‌ی تصویرش) ---------- */
  function utf16Hex(text) {
    let hex = "FEFF";
    for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, "0");
    return hex.toUpperCase();
  }

  function buildPdf(pages, title) {
    const enc = new TextEncoder();
    const chunks = [], offsets = [];
    let offset = 0;
    const push = data => { const b = typeof data === "string" ? enc.encode(data) : data; chunks.push(b); offset += b.length; };
    const begin = id => { offsets[id] = offset; };
    const n = pages.length, infoId = 3 + n * 3;
    const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(" ");
    const now = new Date(), pad = v => String(v).padStart(2, "0");
    const created = `D:${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`;

    push("%PDF-1.4\n");
    push(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
    begin(1); push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    begin(2); push(`2 0 obj\n<< /Type /Pages /Count ${n} /Kids [${kids}] >>\nendobj\n`);
    pages.forEach((pg, i) => {
      const pageId = 3 + i * 3, contentId = pageId + 1, imageId = pageId + 2;
      const W = pg.ptW.toFixed(2), H = pg.ptH.toFixed(2);
      const content = `q ${W} 0 0 ${H} 0 0 cm /Im${i} Do Q`;
      begin(pageId);
      push(`${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im${i} ${imageId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`);
      begin(contentId);
      push(`${contentId} 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`);
      begin(imageId);
      push(`${imageId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.bytes.length} >>\nstream\n`);
      push(pg.bytes);
      push("\nendstream\nendobj\n");
    });
    begin(infoId);
    push(`${infoId} 0 obj\n<< /Title <${utf16Hex(title)}> /Author (Emad Pourjafar) /Producer (Coupon Calculator) /CreationDate (${created}) >>\nendobj\n`);
    const xrefAt = offset;
    let xref = `xref\n0 ${infoId + 1}\n0000000000 65535 f \n`;
    for (let id = 1; id <= infoId; id++) xref += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
    push(xref);
    push(`trailer\n<< /Size ${infoId + 1} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`);
    return new Blob(chunks, { type: "application/pdf" });
  }

  // pdf-lib فقط وقتی لازم است (لینک کاتالوگ PDF باشد) بارگذاری می‌شود
  let pdfLibPromise = null;
  function loadPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (!pdfLibPromise) pdfLibPromise = new Promise((resolve, reject) => {
      const el = document.createElement("script");
      el.src = "pdf-lib.min.js?v=1";
      el.onload = () => window.PDFLib ? resolve(window.PDFLib) : reject(new Error("pdf-lib"));
      el.onerror = () => { pdfLibPromise = null; reject(new Error("pdf-lib")); };
      document.head.appendChild(el);
    });
    return pdfLibPromise;
  }

  // items: هر کدام {page} (تصویر JPEG) یا {pdf} (بایت‌های یک فایل PDF)؛ خروجی: Blob و تعداد صفحه
  async function buildMixedPdf(items, title) {
    const { PDFDocument } = await loadPdfLib();
    const out = await PDFDocument.create();
    let count = 0;
    for (const it of items) {
      if (it.page) {
        const img = await out.embedJpg(it.page.bytes);
        out.addPage([it.page.ptW, it.page.ptH]).drawImage(img, { x: 0, y: 0, width: it.page.ptW, height: it.page.ptH });
        count++;
      } else {
        const src = await PDFDocument.load(it.pdf, { ignoreEncryption: true });
        const copied = await out.copyPages(src, src.getPageIndices());
        copied.forEach(p => out.addPage(p));
        count += copied.length;
      }
    }
    out.setTitle(title); out.setAuthor("Emad Pourjafar"); out.setProducer("Coupon Calculator");
    const bytes = await out.save();
    return { blob: new Blob([bytes], { type: "application/pdf" }), count };
  }

  function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  async function mapLimit(items, limit, fn) {
    const out = new Array(items.length);
    let next = 0;
    const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
    return out;
  }

  /* ---------- برنامه‌ی ساخت: چه صفحه‌هایی و به چه ترتیبی ---------- */
  function planFor(kind) {
    const sections = [];
    let skipped = 0;
    const take = list => list.filter(p => { if (hasCatalog(p)) return true; skipped++; return false; });
    if (kind === "all") {
      CATS.forEach(c => sections.push({ cat: c, items: take(products.filter(p => catKeyOf(p) === c.key)) }));
      const rest = products.filter(p => !catKeyOf(p));
      sections.push({ cat: null, items: take(rest) });
    } else if (kind === "custom") {
      sections.push({ cat: null, items: take(products.filter(p => selection.ids.has(p.id))) });
    } else {
      const c = CATS.find(x => x.key === kind);
      sections.push({ cat: c, items: take(products.filter(p => catKeyOf(p) === kind)) });
    }
    return { sections: sections.filter(s => s.items.length), skipped };
  }

  function fileTitle(kind, year) {
    const c = CATS.find(x => x.key === kind);
    const part = c ? c.fa : kind === "all" ? t("cat_title_all") : t("cat_title_custom");
    return `${t("cat_title_prefix")} ${part} ${year}`.replace(/\s+/g, "-");
  }

  async function startBuild(kind) {
    if (busy) return;
    const { sections, skipped } = planFor(kind);
    const productCount = sections.reduce((s, x) => s + x.items.length, 0);
    if (!productCount) { setStatus(t("cat_none"), { kind: "warn" }); return; }

    // کاتالوگ شخصی‌سازی‌شده: با شروع ساخت، نوار انتخاب و مربع‌ها برداشته می‌شوند
    if (kind === "custom") setSelectMode(false);
    busy = true;
    document.body.classList.add("cat-busy");
    window.updateCatalogUI();
    const year = new Date().getFullYear();
    const assets = [{ type: "cover" }];
    sections.forEach(s => {
      if (s.cat) assets.push({ type: "cat", cat: s.cat });
      s.items.forEach(p => assets.push({ type: "product", p }));
    });
    const total = assets.length;
    let done = 0, productOk = 0, netFail = 0;
    const failed = [], missingCats = [];
    let introMissing = false, aborted = false;
    setStatus(t("cat_progress", fmt(0), fmt(total)), { pct: 0, kind: "busy" });

    try {
      const results = await mapLimit(assets, CONCURRENCY, async asset => {
        try {
          if (asset.type === "cover") {
            const intro = await fetchFirst(["int", "INT", "Int", "intro"]);
            if (!intro) introMissing = true;
            const cover = await makeCover(intro ? intro.buf : null, year);
            return { page: cover, print: { src: cover.dataUrl } };
          }
          if (asset.type === "cat") {
            const found = await fetchFirst(nameVariants(asset.cat.fa));
            if (!found) { missingCats.push(asset.cat.fa); return null; }
            return { page: await toPage(found.buf), print: { src: new URL(found.url, location.href).href } };
          }
          const url = safeUrl(asset.p.catalogUrl);
          // پس از چند خطای شبکه، دریافت متوقف می‌شود؛ ولی در نسخه‌ی چاپی (که به CORS نیاز ندارد) همین تصویر می‌آید
          if (aborted) return { page: null, print: { src: url, remote: true } };
          const res = await fetch(url, { referrerPolicy: "no-referrer" });
          if (!res.ok) { const e = new Error("http " + res.status); e.code = "http"; throw e; }
          const buf = await res.arrayBuffer();
          if (sniff(new Uint8Array(buf)) === "pdf") {
            const { PDFDocument } = await loadPdfLib();
            try { (await PDFDocument.load(buf, { ignoreEncryption: true })).getPageCount(); }   // اعتبارسنجی؛ خراب باشد خطا می‌دهد
            catch { const e = new Error("bad pdf"); e.code = "badpdf"; throw e; }
            productOk++;
            return { page: null, pdf: new Uint8Array(buf), print: { src: url, remote: true, pdf: true } };
          }
          const page = await toPage(buf);
          productOk++;
          return { page, print: { src: url, remote: true } };
        } catch (err) {
          if (asset.type === "product") {
            if (err instanceof TypeError) { netFail++; if (netFail >= 3 && productOk === 0) aborted = true; }
            failed.push({ name: asset.p.name, code: err.code || (err instanceof TypeError ? "net" : "err") });
            if (err instanceof TypeError) return { page: null, print: { src: safeUrl(asset.p.catalogUrl), remote: true } };
          }
          return null;
        } finally {
          done++;
          setStatus(t("cat_progress", fmt(done), fmt(total)), { pct: done / total, kind: "busy" });
        }
      });

      const ready = results.filter(Boolean);
      const parts = ready.map(r => r.print);
      const items = ready.filter(r => r.page || r.pdf);
      const title = fileTitle(kind, year);
      lastPrint = { parts, title, year };

      // هیچ کاتالوگ محصولی خوانده نشد
      if (productOk === 0) {
        if (netFail > 0) setStatus(t("cat_blocked"), { kind: "err", print: true });
        else setStatus(t("cat_failed", fmt(failed.length), t("cat_pdf_unsupported")), { kind: "err" });
        return;
      }

      setStatus(t("cat_packing"), { pct: 1, kind: "busy" });
      await new Promise(r => setTimeout(r, 30));
      let blob, pageCount;
      if (items.some(r => r.pdf)) {
        const built = await buildMixedPdf(items, title);
        blob = built.blob; pageCount = built.count;
      } else {
        blob = buildPdf(items.map(r => r.page), title); pageCount = items.length;
      }
      download(blob, title + ".pdf");
      if (kind === "custom") { selection.ids.clear(); render(); }       // بعد از موفقیت، انتخاب‌ها پاک می‌شوند

      const notes = [t("cat_done", fmt(pageCount))];
      if (skipped) notes.push(t("cat_skipped", fmt(skipped)));
      if (failed.length) {
        const why = failed.some(f => f.code === "unsupported") ? t("cat_pdf_unsupported")
          : failed.some(f => f.code === "badpdf") ? t("cat_bad_pdf") : failed[0].code;
        notes.push(t("cat_failed", fmt(failed.length), why));
      }
      if (missingCats.length) notes.push(t("cat_no_catimg", missingCats.join("، ")));
      if (introMissing) notes.push(t("cat_no_intro"));
      setStatus(notes.join(" "), { kind: failed.length || missingCats.length || introMissing ? "warn" : "ok", print: failed.some(f => f.code === "net") });
    } catch (err) {
      console.error(err);
      setStatus(String(err && err.message || err), { kind: "err" });
    } finally {
      busy = false;
      document.body.classList.remove("cat-busy");
      window.updateCatalogUI();
    }
  }

  /* ---------- نسخه‌ی چاپی (وقتی سرور کاتالوگ‌ها خواندن تصویر را مجاز نکند) ---------- */
  function openPrintView() {
    if (!lastPrint) return;
    const w = window.open("", "_blank");
    if (!w) { setStatus(t("cat_popup_blocked"), { kind: "warn", print: true }); return; }
    const imgs = lastPrint.parts.filter(p => !p.pdf && !/\.pdf(\?|#|$)/i.test(p.src)).map(p =>
      `<div class="p"><img src="${escapeHtml(p.src)}"${p.remote ? ' referrerpolicy="no-referrer"' : ""}></div>`).join("");
    w.document.open();
    w.document.write(`<!doctype html><html lang="${document.documentElement.lang}" dir="${document.documentElement.dir}"><head><meta charset="utf-8">
<title>${escapeHtml(lastPrint.title)}</title>
<style>@page{margin:0}html,body{margin:0;background:#fff;font-family:Tahoma,Arial,sans-serif}
.note{padding:12px 16px;background:#fff8e1;color:#5d4a14;font-size:14px;text-align:center}
.p{width:100%;height:100vh;display:flex;align-items:center;justify-content:center;overflow:hidden;break-after:page;page-break-after:always}
.p img{max-width:100%;max-height:100vh;object-fit:contain;display:block}
@media print{.note{display:none}}</style></head><body>
<div class="note">${escapeHtml(t("cat_print_note"))}</div>${imgs}
<script>addEventListener("load",function(){setTimeout(function(){print()},500)})<\/script></body></html>`);
    w.document.close();
  }

  /* ---------- اتصال رویدادها ---------- */
  $("#catalogToggle").addEventListener("click", () => setMenu(!$("#catalogBox").classList.contains("open")));
  $("#catalogPrint").addEventListener("click", openPrintView);

  document.querySelectorAll(".catalog-option").forEach(btn => btn.addEventListener("click", () => {
    if (busy) return;
    const kind = btn.dataset.cat;
    if (kind === "custom") { setSelectMode(true); return; }
    setMenu(false);
    startBuild(kind);
  }));

  $("#selBuild").addEventListener("click", () => { if (selection.ids.size) startBuild("custom"); });
  $("#selCancel").addEventListener("click", () => { setSelectMode(false); });
  $("#selClear").addEventListener("click", () => { selection.ids.clear(); render(); });
  $("#selAll").addEventListener("click", () => { visibleProducts().forEach(p => selection.ids.add(p.id)); render(); });

  onSelectionEvents($("#productTableBody"));
  onSelectionEvents($("#cardsContainer"));
  window.updateCatalogUI();
})();
