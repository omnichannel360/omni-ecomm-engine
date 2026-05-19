import { Worker, Queue } from "bullmq";
import IORedis from "ioredis";
import { createClient } from "@supabase/supabase-js";
import { writeFile, mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { bananaGenerate } from "./banana.js";
import { applyOverlay } from "./overlay.js";

const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
const conn = new IORedis(redisUrl, { maxRetriesPerRequest: null });
const supa = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false }, db: { schema: "ecomm_engine" }
});
const auditQueue = new Queue("audit", { connection: conn });

// Image Generator v2.0 — 15 slots: 8 gallery + 7 A+
const GALLERY_SLOTS = ["hero", "customer_problem", "product_solution", "use_cases", "ease_of_use", "technical_features", "dimensions", "brand_trust"] as const;
const APLUS_SLOTS = ["aplus_hero_banner", "aplus_problem_solution", "aplus_key_benefits", "aplus_real_life", "aplus_technical", "aplus_ease", "aplus_brand_trust"] as const;
const SLOTS = [...GALLERY_SLOTS, ...APLUS_SLOTS] as const;
type Slot = typeof SLOTS[number];

// Every slot uses the real product photo as image-to-image reference.
// Slots without a reference let Banana invent a generic device — which it
// brands with a competitor logo (e.g. Apple on a problem-scene laptop).
const NO_REF = new Set<string>();

const IMAGES_DIR = process.env.IMAGES_DIR || "/data/images";

type PromptItem = {
  slot?: string; category?: string; name?: string; generation_prompt?: string;
  negative_prompt?: string; overlay_text?: unknown; dimensions?: string; compliance_check?: string;
};

const DEFAULT_NEGATIVE = "any text, letters, words, numbers, captions, labels, typography, callout text, UI text, on-screen text, watermark, QR code, URL, phone number, email, competitor logo, fake award, star rating, customer review screenshot, pricing, discount badge, blur, low resolution, deformed product, extra products, distorted proportions, em dash, "
  // anti-AI-artifact negatives
  + "AI-generated look, AI art, uncanny valley, distorted face, deformed face, blurred face, smeared facial features, melted face, asymmetric eyes, mangled mouth, malformed hands, extra fingers, missing fingers, fused fingers, melted hands, warped wrist, plastic skin, waxy skin, overly smooth skin, airbrushed skin, off-angle perspective, impossible geometry, warped laptop, bent screen, deformed product geometry, garbled background objects, surreal artifacts, glitch, double image, ghosting, floating limbs, disconnected body parts, unrealistic proportions, mannequin look, CGI render, 3D render look, oversaturated, HDR halo";

// Banana cannot render legible text — diffusion models garble it. Force text-free
// images; crisp typography is composited afterwards by overlay.ts.
const TEXT_FREE_SUFFIX = " CRITICAL: render absolutely NO text, NO letters, NO numbers, NO labels, NO callout text, NO UI text, NO captions, NO typography anywhere in the image. Any product screen shows a simple abstract gradient wallpaper with no readable text. Render ALL product surfaces clean and smooth — do NOT render any brand lettering, model names, or logo text ON the product itself; if the product has a logo, render that area as a clean unmarked surface, never as garbled or invented letters. Laptop and device keyboards must show plain uniform unmarked keycaps or be kept softly out of focus — NEVER garbled or invented key legends. Do NOT show exploded views, cutaways, or internal components — they look CGI; show the product whole and intact. Leave clean low-contrast negative space where overlay text will be added in post-production.";

// Anti-AI-artifact directive — forces authentic photography, kills the "AI look".
const REALISM_SUFFIX = " Shot on a professional full-frame DSLR with a prime lens, authentic editorial commercial photograph indistinguishable from a real photo. Any people have REAL natural faces with correct symmetric anatomy, sharp realistic features, and natural skin texture with visible pores (never waxy, plastic, or airbrushed); hands are anatomically correct with exactly five fingers. Correct real-world perspective and proportions, no warping, no distortion. Background objects are coherent and realistic. NOT AI-generated, NOT CGI, NOT a 3D render — a believable real photograph.";

function parseDims(d: string | undefined): { w: number; h: number } {
  const m = (d ?? "2000x2000").match(/(\d+)\s*x\s*(\d+)/i);
  return { w: m ? Number(m[1]) : 2000, h: m ? Number(m[2]) : 2000 };
}

async function transition(sku_id: string, to_state: string, current_stage: string, metadata: Record<string, unknown> = {}) {
  const { data: prev } = await supa.from("skus").select("status").eq("id", sku_id).single();
  await supa.from("skus").update({ status: to_state, current_stage }).eq("id", sku_id);
  await supa.from("sku_events").insert({ sku_id, from_state: prev?.status ?? null, to_state, actor: "generate-worker", metadata });
}

async function genOneSlot(args: { sku_id: string; slot: Slot; prompts: PromptItem[]; productImage: string | null; productTitle: string; }) {
  const { sku_id, slot, prompts, productImage, productTitle } = args;
  const dir = join(IMAGES_DIR, sku_id);
  await mkdir(dir, { recursive: true });

  const p = prompts.find((x) => x.slot === slot);
  const productHint = productTitle && !p?.generation_prompt ? ` Product: "${productTitle}".` : "";
  const { w, h } = parseDims(p?.dimensions);
  const base = p?.generation_prompt || `Premium Amazon e-commerce image for slot "${slot}".${productHint}`;

  // Feedback loop: if the prior render of this slot failed the AI-realism audit,
  // feed the named defect back into the prompt so the model corrects it.
  let correction = "";
  const { data: priorImgs } = await supa.from("generated_images").select("id").eq("sku_id", sku_id).eq("slot", slot);
  const priorIds = (priorImgs ?? []).map((r: { id: string }) => r.id);
  if (priorIds.length) {
    const { data: priorAudit } = await supa.from("audit_results")
      .select("reason, passed").eq("check_name", "ai_realism").in("image_id", priorIds)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (priorAudit && priorAudit.passed === false && priorAudit.reason) {
      correction = ` The previous attempt was rejected for this AI-artifact defect: "${priorAudit.reason}". Eliminate that defect completely in this render.`;
    }
  }

  const prompt = `${base} Target canvas ${w}x${h}, sRGB.${REALISM_SUFFIX}${TEXT_FREE_SUFFIX}${correction}`;
  const negative = [p?.negative_prompt, DEFAULT_NEGATIVE].filter(Boolean).join(", ");

  let model = "gemini-2.5-flash-image";
  let file_path: string | null = null;
  let fallback_reason: string | null = null;

  try {
    const refForSlot = NO_REF.has(slot) ? null : productImage;
    const out = await bananaGenerate(prompt, refForSlot, negative);
    if (out?.data) {
      let buf = Buffer.from(out.data, "base64");
      // Banana ignores aspect ratio — normalize to the exact target canvas.
      // White-bg slots (hero, dimensions) must keep the WHOLE product in-frame:
      // pad with white (Amazon-compliant) instead of cropping. Other slots crop.
      const whiteBg = slot === "hero" || slot === "dimensions";
      try {
        buf = await sharp(buf)
          .resize(w, h, whiteBg
            ? { fit: "contain", background: { r: 255, g: 255, b: 255, alpha: 1 } }
            : { fit: "cover", position: "centre" })
          .png().toBuffer();
      } catch (e) { console.error(`[resize] ${slot}:`, e instanceof Error ? e.message : e); }
      // Composite crisp typography onto the text-free Banana image.
      try { buf = await applyOverlay(buf, slot, p?.overlay_text); }
      catch (e) { console.error(`[overlay] ${slot}:`, e instanceof Error ? e.message : e); }
      const fname = `${slot}.png`;
      await writeFile(join(dir, fname), buf);
      file_path = `${sku_id}/${fname}`;
    } else {
      fallback_reason = "no_image_returned";
      model = "stub";
    }
  } catch (e) {
    fallback_reason = e instanceof Error ? e.message : String(e);
    model = "stub";
  }

  const { data: existing } = await supa.from("generated_images").select("id").eq("sku_id", sku_id).eq("slot", slot);
  const ids = (existing ?? []).map((r: { id: string }) => r.id);
  if (ids.length) {
    await supa.from("audit_results").delete().in("image_id", ids);
    await supa.from("generated_images").delete().in("id", ids);
  }
  await supa.from("generated_images").insert({ sku_id, slot, model, prompt, file_path, width: w, height: h, fallback_reason });
}

const w = new Worker(
  "generate",
  async (job) => {
    const { sku_id, slot } = job.data as { sku_id: string; slot?: Slot };
    console.log(`[generate] ${sku_id}${slot ? ` slot=${slot}` : ""}`);

    const { data: out } = await supa.from("ai_outputs").select("image_prompts_jsonb").eq("sku_id", sku_id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const { data: scrape } = await supa.from("raw_assets").select("content_jsonb").eq("sku_id", sku_id).eq("type", "scrape").order("created_at", { ascending: false }).limit(1).maybeSingle();

    const prompts = Array.isArray(out?.image_prompts_jsonb) ? (out!.image_prompts_jsonb as PromptItem[]) : [];
    const ctx = (scrape?.content_jsonb ?? {}) as { title?: string; product_image?: string };
    const productImage = ctx.product_image || null;
    const productTitle = ctx.title?.replace(/^Amazon\.com\s*:\s*/i, "").slice(0, 200) ?? "";

    if (slot && SLOTS.includes(slot)) {
      await genOneSlot({ sku_id, slot, prompts, productImage, productTitle });
      await transition(sku_id, "AUDITING", "audit", { single_slot: slot });
      await auditQueue.add("audit", { sku_id });
      return;
    }

    for (const s of SLOTS) {
      try { await unlink(join(IMAGES_DIR, sku_id, `${s}.png`)); } catch {}
    }
    for (const s of SLOTS) {
      await genOneSlot({ sku_id, slot: s, prompts, productImage, productTitle });
    }
    await transition(sku_id, "AUDITING", "audit", { slots: SLOTS.length });
    await auditQueue.add("audit", { sku_id });
  },
  { connection: conn, concurrency: Number(process.env.GENERATE_CONCURRENCY ?? 2) }
);

w.on("ready", () => console.log("[generate-worker] ready — Image Generator v2.0, 15 slots"));
w.on("failed", (job, err) => console.error(`[generate] ${job?.id} failed:`, err.message));
process.on("SIGTERM", async () => { await w.close(); await conn.quit(); process.exit(0); });
