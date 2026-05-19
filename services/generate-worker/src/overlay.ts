import sharp from "sharp";

// Post-production text compositor. Banana renders text-free images;
// this draws crisp typography onto reserved zones via sharp + SVG.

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

function xmlEscape(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

// overlay_text comes as: "none" | string | {headline,subheadline} | {left,right} | {headline,body}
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

const FONT = "DejaVu Sans, Liberation Sans, sans-serif";

function textTag(x: number, y: number, size: number, weight: string, fill: string, anchor: string, content: string): string {
  return `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${xmlEscape(content)}</text>`;
}

function buildSvg(W: number, H: number, layout: Layout, lines: { headline: string; sub: string; labels: string[] }): string {
  const parts: string[] = [];
  const accent = "#ff5a3c";

  if (layout === "band-top" || layout === "band-bottom") {
    const headline = lines.headline || lines.labels[0] || "";
    if (!headline) return "";
    const bandH = Math.round(H * 0.16);
    const y0 = layout === "band-top" ? 0 : H - bandH;
    const fs = Math.round(W * 0.045);
    const wrapped = wrap(headline, Math.floor(W / (fs * 0.55)));
    parts.push(`<rect x="0" y="${y0}" width="${W}" height="${bandH}" fill="#0b0d12" opacity="0.72"/>`);
    wrapped.slice(0, 2).forEach((ln, i) => {
      parts.push(textTag(W / 2, y0 + bandH / 2 + fs * 0.35 + (i - (wrapped.length - 1) / 2) * fs * 1.15, fs, "700", "#ffffff", "middle", ln));
    });
  } else if (layout === "strip-bottom") {
    const labels = lines.labels.length ? lines.labels : (lines.headline ? [lines.headline] : []);
    if (!labels.length) return "";
    const bandH = Math.round(H * 0.13);
    const fs = Math.round(W * 0.026);
    parts.push(`<rect x="0" y="${H - bandH}" width="${W}" height="${bandH}" fill="#0b0d12" opacity="0.78"/>`);
    parts.push(`<rect x="0" y="${H - bandH}" width="${W}" height="4" fill="${accent}"/>`);
    const joined = labels.join("    •    ");
    const wrapped = wrap(joined, Math.floor(W / (fs * 0.52)));
    wrapped.slice(0, 2).forEach((ln, i) => {
      parts.push(textTag(W / 2, H - bandH / 2 + fs * 0.35 + (i - (wrapped.length - 1) / 2) * fs * 1.15, fs, "600", "#ffffff", "middle", ln));
    });
  } else if (layout === "strip-3" || layout === "grid-2x2") {
    const labels = lines.labels.slice(0, layout === "strip-3" ? 3 : 4);
    if (!labels.length) return "";
    const cols = layout === "strip-3" ? 3 : 2;
    const rows = layout === "strip-3" ? 1 : 2;
    const fs = Math.round(W * 0.028);
    labels.forEach((label, idx) => {
      const c = idx % cols;
      const r = Math.floor(idx / cols);
      const cellW = W / cols;
      const cellH = H / rows;
      const cx = c * cellW + cellW / 2;
      const cy = (r + 1) * cellH - cellH * 0.08;
      const chipW = Math.min(cellW * 0.86, label.length * fs * 0.62 + fs * 1.4);
      const chipH = fs * 1.9;
      parts.push(`<rect x="${cx - chipW / 2}" y="${cy - chipH}" width="${chipW}" height="${chipH}" rx="${chipH / 2}" fill="#0b0d12" opacity="0.82"/>`);
      parts.push(textTag(cx, cy - chipH / 2 + fs * 0.35, fs, "700", "#ffffff", "middle", label));
    });
  } else if (layout === "left-panel") {
    const headline = lines.headline || lines.labels[0] || "";
    const sub = lines.sub || "";
    if (!headline && !sub) return "";
    const panelW = Math.round(W * 0.42);
    parts.push(`<rect x="0" y="0" width="${panelW}" height="${H}" fill="#0b0d12" opacity="0.74"/>`);
    parts.push(`<rect x="${panelW - 5}" y="0" width="5" height="${H}" fill="${accent}"/>`);
    const fsH = Math.round(H * 0.10);
    const fsS = Math.round(H * 0.055);
    const padX = Math.round(W * 0.04);
    const hWrapped = wrap(headline, Math.floor((panelW - padX * 2) / (fsH * 0.55)));
    let y = H / 2 - (hWrapped.length * fsH * 1.1) / 2;
    hWrapped.slice(0, 3).forEach((ln) => { y += fsH; parts.push(textTag(padX, y, fsH, "800", "#ffffff", "start", ln)); });
    if (sub) {
      const sWrapped = wrap(sub, Math.floor((panelW - padX * 2) / (fsS * 0.55)));
      y += fsS * 0.6;
      sWrapped.slice(0, 4).forEach((ln) => { y += fsS * 1.2; parts.push(textTag(padX, y, fsS, "400", "#c8c8d0", "start", ln)); });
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
