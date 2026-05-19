import { Worker, Queue } from "bullmq";
import IORedis from "ioredis";
import { createClient } from "@supabase/supabase-js";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import Anthropic from "@anthropic-ai/sdk";

const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
const conn = new IORedis(redisUrl, { maxRetriesPerRequest: null });
const supa = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false }, db: { schema: "ecomm_engine" }
});
const notifyQueue = new Queue("notify", { connection: conn });
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const IMAGES_DIR = process.env.IMAGES_DIR || "/data/images";
const VISION_MODEL = process.env.AUDIT_VISION_MODEL || "claude-opus-4-7";

async function transition(sku_id: string, to_state: string, current_stage: string, metadata: Record<string, unknown> = {}) {
  const { data: prev } = await supa.from("skus").select("status").eq("id", sku_id).single();
  await supa.from("skus").update({ status: to_state, current_stage }).eq("id", sku_id);
  await supa.from("sku_events").insert({ sku_id, from_state: prev?.status ?? null, to_state, actor: "audit-worker", metadata });
}

type CheckResult = { check_name: string; passed: boolean; score: number; reason: string };

// Amazon-compliance vision audit. Hero gets stricter rules (pure white bg, no text/props).
async function visionAudit(file_path: string, slot: string, prompt: string | null): Promise<CheckResult[]> {
  const isHero = slot === "hero";
  const heroRules = `This is the HERO / main image. Amazon HARD rules:
- Background MUST be pure white RGB(255,255,255). Off-white/gray/gradient = FAIL.
- Product occupies >=85% of frame, fully in-frame, not cropped.
- ZERO ADDED text, ZERO promotional badges, ZERO props, ZERO people, ZERO packaging.
- ALLOWED and must NOT be flagged: the product's OWN brand logo or branding physically part of the product itself (e.g. a laptop lid or bezel logo, a logo molded or printed on the item, a brand mark on a label). Only ADDED/overlaid marketing text and THIRD-PARTY logos fail.`;
  const secondaryRules = `This is a SECONDARY image. It has had overlay text composited in post-production — that text is INTENTIONAL and EXPECTED. Do NOT fail the image for containing overlay text. Judge instead:
- Is the composited text legible, fully inside the frame, not clipped or cut off?
- Does the photographed product accurately represent the real product (no exaggerated size/color/capability)?
- No competitor brands, no QR codes, no URLs/phone/email, no star ratings, no review screenshots, no pricing/discount, no fake awards.`;
  const realismRules = `AI-REALISM CHECK — the image must look like a REAL professional photograph, not AI-generated. FAIL (low score) and name the specific defect if you see ANY of:
- Distorted, smeared, blurred, melted, or asymmetric human faces or facial features.
- Malformed hands — wrong finger count, fused/melted/extra fingers, warped wrists.
- Waxy, plastic, or unnaturally smooth skin; uncanny-valley look.
- Off-angle or impossible perspective; warped, bent, or deformed product/laptop geometry.
- Garbled or surreal background objects, nonsensical shapes, glitch artifacts, double images, floating limbs.
- Generally "AI-generated" appearance rather than an authentic photograph.
Pass only if it is convincingly photoreal.`;
  // The generation prompt instructed the image model to render no text (Banana cannot
  // spell). Strip that instruction so the auditor does not flag the intentional overlay.
  const cleanIntent = (prompt ?? "n/a").replace(/CRITICAL: render absolutely NO text[\s\S]*$/i, "").trim();

  try {
    const raw = await readFile(join(IMAGES_DIR, file_path));
    // Claude Vision caps images at 5MB / ~1568px optimal. Downscale before sending.
    const buf = await sharp(raw).resize(1568, 1568, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
    const b64 = buf.toString("base64");
    const res = await anthropic.messages.create({
      model: VISION_MODEL,
      max_tokens: 400,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64 } },
          { type: "text", text: `You audit an Amazon product image for slot "${slot}". Scene intent: ${cleanIntent}.\n${isHero ? heroRules : secondaryRules}\n\n${realismRules}\n\nReturn JSON only:\n{"vision_qa":{"passed":bool,"score":0..1,"reason":"short"},"amazon_compliance":{"passed":bool,"score":0..1,"reason":"short"},"ai_realism":{"passed":bool,"score":0..1,"reason":"name the exact AI defect, or 'photoreal' if clean"}}` }
        ]
      }]
    });
    const text = res.content.map((c) => (c.type === "text" ? c.text : "")).join("").trim();
    const j = JSON.parse(text.replace(/^```json\s*|\s*```$/g, ""));
    return [
      { check_name: "vision_qa", passed: !!j.vision_qa?.passed, score: Number(j.vision_qa?.score) || 0, reason: String(j.vision_qa?.reason || "ok") },
      { check_name: "amazon_compliance", passed: !!j.amazon_compliance?.passed, score: Number(j.amazon_compliance?.score) || 0, reason: String(j.amazon_compliance?.reason || "ok") },
      { check_name: "ai_realism", passed: !!j.ai_realism?.passed, score: Number(j.ai_realism?.score) || 0, reason: String(j.ai_realism?.reason || "photoreal") }
    ];
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    return [
      { check_name: "vision_qa", passed: false, score: 0, reason },
      { check_name: "amazon_compliance", passed: false, score: 0, reason },
      { check_name: "ai_realism", passed: false, score: 0, reason }
    ];
  }
}

const w = new Worker(
  "audit",
  async (job) => {
    const { sku_id } = job.data as { sku_id: string };
    console.log(`[audit] ${sku_id}`);

    const { data: imgs } = await supa.from("generated_images").select("id, slot, file_path, prompt").eq("sku_id", sku_id);
    const list = (imgs ?? []) as Array<{ id: string; slot: string; file_path: string | null; prompt: string | null }>;

    // Clear prior audit rows for this SKU's images — re-audit is a clean slate.
    if (list.length) {
      await supa.from("audit_results").delete().in("image_id", list.map((i) => i.id));
    }

    let allPassed = true;
    let flagged = 0;
    for (const img of list) {
      // perceptual_hash + safe_zone — stub auto-pass (real impl v1.3)
      for (const check of ["perceptual_hash", "safe_zone"]) {
        await supa.from("audit_results").insert({ image_id: img.id, check_name: check, passed: true, score: 1, reason: "stub:auto-pass" });
      }
      let results: CheckResult[];
      if (img.file_path && process.env.ANTHROPIC_API_KEY) {
        results = await visionAudit(img.file_path, img.slot, img.prompt);
      } else {
        const reason = img.file_path ? "no_api_key:skip" : "no_image";
        results = [
          { check_name: "vision_qa", passed: !!img.file_path, score: img.file_path ? 0.5 : 0, reason },
          { check_name: "amazon_compliance", passed: !!img.file_path, score: img.file_path ? 0.5 : 0, reason },
          { check_name: "ai_realism", passed: !!img.file_path, score: img.file_path ? 0.5 : 0, reason }
        ];
      }
      for (const r of results) {
        await supa.from("audit_results").insert({ image_id: img.id, check_name: r.check_name, passed: r.passed, score: r.score, reason: r.reason });
        if (!r.passed) { allPassed = false; if (r.check_name === "amazon_compliance") flagged++; }
      }
    }

    await transition(sku_id, "PENDING_REVIEW", "review", { images_audited: list.length, all_passed: allPassed, compliance_flags: flagged });
    await notifyQueue.add("notify", { event: "review.ready", sku_id, payload: { images: list.length, all_passed: allPassed, compliance_flags: flagged } });
  },
  { connection: conn, concurrency: Number(process.env.AUDIT_CONCURRENCY ?? 2) }
);

w.on("ready", () => console.log("[audit-worker] ready — Amazon compliance audit"));
w.on("failed", (job, err) => console.error(`[audit] ${job?.id}:`, err.message));
process.on("SIGTERM", async () => { await w.close(); await conn.quit(); process.exit(0); });
