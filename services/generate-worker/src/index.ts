import { Worker, Queue } from "bullmq";
import IORedis from "ioredis";
import { createClient } from "@supabase/supabase-js";
import { writeFile, mkdir, unlink } from "node:fs/promises";
import { join } from "node:path";
import { bananaGenerate } from "./banana.js";

const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
const conn = new IORedis(redisUrl, { maxRetriesPerRequest: null });
const supa = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false }, db: { schema: "ecomm_engine" }
});
const auditQueue = new Queue("audit", { connection: conn });

// OmniEcom Master Prompt — 8-slot Amazon gallery
const SLOTS = [
  "hero", "customer_problem", "product_solution", "use_cases",
  "ease_of_use", "technical_features", "dimensions", "brand_trust"
] as const;
type Slot = typeof SLOTS[number];

// Slots that use the real product photo as image-to-image reference for fidelity.
// customer_problem deliberately excluded — product absent/minor in that scene.
const REF_SLOTS = new Set<Slot>(["hero", "product_solution", "use_cases", "ease_of_use", "technical_features", "dimensions", "brand_trust"]);

const IMAGES_DIR = process.env.IMAGES_DIR || "/data/images";

type PromptItem = {
  slot?: string; name?: string; generation_prompt?: string; negative_prompt?: string;
  scene?: string; overlay_text?: string; compliance_check?: string; alt_text?: string;
};

const DEFAULT_NEGATIVE = "watermark, QR code, URL, phone number, competitor logo, fake award, star rating, customer review screenshot, pricing, discount badge, blur, low resolution, deformed product, extra products, distorted proportions, em dash";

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
  const productHint = productTitle ? ` Product: "${productTitle}".` : "";
  // Master prompt supplies a full generation_prompt; fall back to legacy scene field.
  const basePrompt = p?.generation_prompt || p?.scene || `Premium e-commerce gallery image for slot "${slot}".${productHint} Square 2000x2000.`;
  const prompt = `${basePrompt}${p?.generation_prompt ? "" : productHint} sRGB, 2000x2000.`;
  const negative = [p?.negative_prompt, DEFAULT_NEGATIVE].filter(Boolean).join(", ");

  let model = "gemini-2.5-flash-image";
  let file_path: string | null = null;
  let fallback_reason: string | null = null;

  try {
    const refForSlot = REF_SLOTS.has(slot) ? productImage : null;
    const out = await bananaGenerate(prompt, refForSlot, negative);
    if (out?.data) {
      const buf = Buffer.from(out.data, "base64");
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
  await supa.from("generated_images").insert({ sku_id, slot, model, prompt, file_path, width: 2000, height: 2000, fallback_reason });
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

w.on("ready", () => console.log("[generate-worker] ready — OmniEcom Master 8-slot"));
w.on("failed", (job, err) => console.error(`[generate] ${job?.id} failed:`, err.message));
process.on("SIGTERM", async () => { await w.close(); await conn.quit(); process.exit(0); });
