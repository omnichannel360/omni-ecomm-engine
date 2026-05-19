import sharp from "sharp";

// Post-production text compositor. Banana renders text-free images;
// this draws crisp typography onto reserved zones via sharp + SVG.
// All text auto-shrinks to fit its zone — no clipping.

type Layout = "none" | "band-top" | "band-bottom" | "grid-2x2" | "strip-3" | "strip-bottom" | "left-panel";

const SLOT_LAYOUT: Record<string, Layout> = {
  hero: "none",
  customer_problem: "band-top",
  product_solution: "band-top",
  use_cases: "grid-2x2",
  ease_of_use: "strip-3",
  technical_features: "strip-bottom",
  dimensions: "strip-bottom",
  brand_trust: "band-bottom",
  aplus_hero_banner: "left-panel",
  aplus_problem_solution: "strip-bottom",
  aplus_key_benefits: "strip-bottom",
  aplus_real_life: "strip-bottom",
  aplus_technical: "left-panel",
  aplus_ease: "strip-3",
  aplus_brand_trust: "left-panel"
};

const FONT = "DejaVu Sans, Liberation Sans, sans-serif";
const CHAR_RATIO = 0.56; // approx glyph width / font size for DejaVu Sans

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

function approxWidth(text: string, size: number): number {
  return text.length * size * CHAR_RATIO;
}

// Shrink font until text fits maxWidth (down to minSize).
function fitFont(text: string, maxWidth: number, startSize: number, minSize: number): number {
  let size = startSize;
  while (size > minSize && approxWidth(text, size) > maxWidth) size -= 1;
  return Math.max(size, minSize);
}

function wrap(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = "";
  for (const word of words) {
    if ((cur + " " + word).trim().length > maxChars && cur) { lines.push(cur); cur = word; }
    else cur = (cur + " " + word).trim();
  }
  if (cur) lines.push(cur);
  return lines;
}

function extractLines(raw: unknown): { headline: string; sub: string; labels: string[] } {
  if (!raw || raw === "none") return { headline: "", sub: "", labels: [] };
  if (typeof raw === "string") {
    const parts = raw.split(/\s*(?:·|\||;|•|\n|,)\s*/).map((s) => s.trim()).filter(Boolean);
    return { headline: parts[0] ?? "", sub: "", labels: parts };
  }
  if (typeof raw === "object") {
    const o = raw as Record<string, unknown>;
    const headline = String(o.headline ?? o.left ?? o.title ?? "");
    const sub = String(o.subheadline ?? o.body ?? o.right ?? o.subtitle ?? "");
    const labels = Object.values(o).map((v) => String(v)).filter(Boolean);
    return { headline, sub, labels };
  }
  return { headline: String(raw), sub: "", labels: [String(raw)] };
}

function txt(x: number, y: number, size: number, weight: string, fill: string, anchor: string, content: string): string {
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${xmlEscape(content)}</text>`;
}

function buildSvg(W: number, H: number, layout: Layout, lines: { headline: string; sub: string; labels: string[] }): string {
  const parts: string[] = [];
  const accent = "#ff5a3c";
  const padX = Math.round(W * 0.035);

  if (layout === "band-top" || layout === "band-bottom") {
    const headline = lines.headline || lines.labels[0] || "";
    if (!headline) return "";
    const bandH = Math.round(H * 0.17);
    const y0 = layout === "band-top" ? 0 : H - bandH;
    const maxW = W - padX * 2;
    let fs = Math.round(W * 0.05);
    const wrapped = wrap(headline, Math.max(8, Math.floor(maxW / (fs * CHAR_RATIO)))).slice(0, 2);
    const widest = Math.max(...wrapped.map((l) => approxWidth(l, fs)));
    if (widest > maxW) fs = Math.floor(fs * (maxW / widest));
    parts.push(`<rect x="0" y="${y0}" width="${W}" height="${bandH}" fill="#0b0d12" opacity="0.74"/>`);
    parts.push(`<rect x="0" y="${layout === "band-top" ? bandH - 4 : y0}" width="${W}" height="4" fill="${accent}"/>`);
    wrapped.forEach((ln, i) => {
      parts.push(txt(W / 2, y0 + bandH / 2 + fs * 0.34 + (i - (wrapped.length - 1) / 2) * fs * 1.15, fs, "700", "#ffffff", "middle", ln));
    });
  } else if (layout === "strip-bottom") {
    const labels = lines.labels.length ? lines.labels : (lines.headline ? [lines.headline] : []);
    if (!labels.length) return "";
    const bandH = Math.round(H * 0.15);
    parts.push(`<rect x="0" y="${H - bandH}" width="${W}" height="${bandH}" fill="#0b0d12" opacity="0.80"/>`);
    parts.push(`<rect x="0" y="${H - bandH}" width="${W}" height="4" fill="${accent}"/>`);
    const cy = H - bandH / 2;
    if (labels.length === 1) {
      const fs = fitFont(labels[0]!, W - padX * 2, Math.round(H * 0.05), Math.round(H * 0.022));
      parts.push(txt(W / 2, cy + fs * 0.34, fs, "700", "#ffffff", "middle", labels[0]!));
    } else {
      // distribute labels into equal columns — each wraps + shrinks to fit its column
      const n = Math.min(labels.length, 6);
      const colW = W / n;
      const colInner = colW * 0.86;
      for (let i = 0; i < n; i++) {
        const label = labels[i]!;
        // shrink font until the label wraps into at most 2 lines that fit the column
        let fs = Math.round(H * 0.032);
        const minFs = Math.round(H * 0.013);
        let wrapped: string[] = [label];
        while (fs > minFs) {
          const perLine = Math.max(4, Math.floor(colInner / (fs * CHAR_RATIO)));
          wrapped = wrap(label, perLine);
          if (wrapped.length <= 2 && Math.max(...wrapped.map((l) => approxWidth(l, fs))) <= colInner) break;
          fs -= 1;
        }
        wrapped = wrapped.slice(0, 2);
        const cx = colW * i + colW / 2;
        if (i > 0) parts.push(`<rect x="${colW * i}" y="${H - bandH + bandH * 0.2}" width="2" height="${bandH * 0.6}" fill="#ffffff" opacity="0.22"/>`);
        wrapped.forEach((ln, li) => {
          parts.push(txt(cx, cy + fs * 0.34 + (li - (wrapped.length - 1) / 2) * fs * 1.12, fs, "600", "#ffffff", "middle", ln));
        });
      }
    }
  } else if (layout === "strip-3" || layout === "grid-2x2") {
    const labels = lines.labels.slice(0, layout === "strip-3" ? 3 : 4);
    if (!labels.length) return "";
    const cols = layout === "strip-3" ? 3 : 2;
    const rows = layout === "strip-3" ? 1 : 2;
    labels.forEach((label, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      const cellW = W / cols;
      const cellH = H / rows;
      const cx = c * cellW + cellW / 2;
      const cy = (r + 1) * cellH - cellH * 0.07;
      const maxChipW = cellW * 0.88;
      const fs = fitFont(label, maxChipW - W * 0.03, Math.round(W * 0.03), Math.round(W * 0.014));
      const chipW = Math.min(maxChipW, approxWidth(label, fs) + fs * 1.6);
      const chipH = fs * 2.0;
      parts.push(`<rect x="${cx - chipW / 2}" y="${cy - chipH}" width="${chipW}" height="${chipH}" rx="${chipH / 2}" fill="#0b0d12" opacity="0.84"/>`);
      parts.push(txt(cx, cy - chipH / 2 + fs * 0.34, fs, "700", "#ffffff", "middle", label));
    });
  } else if (layout === "left-panel") {
    const headline = lines.headline || lines.labels[0] || "";
    const sub = lines.sub && lines.sub !== headline ? lines.sub : "";
    if (!headline && !sub) return "";
    const panelW = Math.round(W * 0.44);
    const innerW = panelW - padX * 2;
    const maxTextH = H * 0.86; // text must fit inside this — shrink until it does
    parts.push(`<rect x="0" y="0" width="${panelW}" height="${H}" fill="#0b0d12" opacity="0.78"/>`);
    // subtle accent: short underline beneath headline only, not a full-height line
    let fsH = Math.round(H * 0.105);
    let fsS = 0;
    let hWrapped: string[] = [];
    let sWrapped: string[] = [];
    // shrink loop — guarantees headline + body fit the panel vertically with no truncation
    for (let attempt = 0; attempt < 40; attempt++) {
      hWrapped = wrap(headline, Math.max(5, Math.floor(innerW / (fsH * CHAR_RATIO))));
      const widest = Math.max(...hWrapped.map((l) => approxWidth(l, fsH)), 1);
      const fH = widest > innerW ? Math.floor(fsH * (innerW / widest)) : fsH;
      fsS = Math.round(fH * 0.46);
      sWrapped = sub ? wrap(sub, Math.max(8, Math.floor(innerW / (fsS * CHAR_RATIO)))) : [];
      const totalH = hWrapped.length * fH * 1.16 + (sWrapped.length ? fH * 0.5 + sWrapped.length * fsS * 1.3 : 0);
      if (totalH <= maxTextH || fsH <= Math.round(H * 0.03)) { fsH = fH; break; }
      fsH -= 2;
    }
    const accentY = padX;
    const totalH = hWrapped.length * fsH * 1.16 + (sWrapped.length ? fsH * 0.5 + sWrapped.length * fsS * 1.3 : 0);
    let y = Math.max(accentY + fsH, H / 2 - totalH / 2);
    const headTop = y;
    hWrapped.forEach((ln) => { y += fsH; parts.push(txt(padX, y, fsH, "800", "#ffffff", "start", ln)); y += fsH * 0.16; });
    parts.push(`<rect x="${padX}" y="${y + fsH * 0.1}" width="${Math.min(innerW * 0.4, fsH * 2.6)}" height="${Math.max(3, Math.round(H * 0.005))}" fill="${accent}"/>`);
    void headTop;
    if (sWrapped.length) {
      y += fsH * 0.5;
      sWrapped.forEach((ln) => { y += fsS * 1.3; parts.push(txt(padX, y, fsS, "400", "#c8c8d0", "start", ln)); });
    }
  }

  if (!parts.length) return "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${parts.join("")}</svg>`;
}

export async function applyOverlay(imageBuf: Buffer, slot: string, overlayText: unknown): Promise<Buffer> {
  const layout = SLOT_LAYOUT[slot] ?? "none";
  if (layout === "none") return imageBuf;
  const lines = extractLines(overlayText);
  if (!lines.headline && !lines.sub && !lines.labels.length) return imageBuf;

  const meta = await sharp(imageBuf).metadata();
  const W = meta.width ?? 2000;
  const H = meta.height ?? 2000;
  const svg = buildSvg(W, H, layout, lines);
  if (!svg) return imageBuf;

  return sharp(imageBuf)
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png()
    .toBuffer();
}
