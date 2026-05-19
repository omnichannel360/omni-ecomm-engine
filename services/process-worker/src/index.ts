import { Worker, Queue } from "bullmq";
import IORedis from "ioredis";
import { createClient } from "@supabase/supabase-js";
import Anthropic from "@anthropic-ai/sdk";
import { SYSTEM_PROMPT, MASTER_PROMPT_VERSION } from "./prompts/system.js";

const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
const conn = new IORedis(redisUrl, { maxRetriesPerRequest: null });
const supa = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false }, db: { schema: "ecomm_engine" }
});
const generateQueue = new Queue("generate", { connection: conn });
const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

async function transition(sku_id: string, to_state: string, current_stage: string, metadata: Record<string, unknown> = {}) {
  const { data: prev } = await supa.from("skus").select("status").eq("id", sku_id).single();
  await supa.from("skus").update({ status: to_state, current_stage }).eq("id", sku_id);
  await supa.from("sku_events").insert({ sku_id, from_state: prev?.status ?? null, to_state, actor: "process-worker", metadata });
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch {}
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
  if (fenced) { try { return JSON.parse(fenced[1]!); } catch {} }
  const trimmed = text.replace(/^[^{]*/, "").replace(/[^}]*$/, "");
  try { return JSON.parse(trimmed); } catch {}
  return { raw: text };
}

const w = new Worker(
  "process",
  async (job) => {
    const { sku_id } = job.data as { sku_id: string };
    console.log(`[process] ${sku_id} (${MASTER_PROMPT_VERSION})`);

    const { data: assets } = await supa.from("raw_assets").select("content_jsonb").eq("sku_id", sku_id).eq("type", "scrape").order("created_at", { ascending: false }).limit(1).maybeSingle();
    const ctx = (assets?.content_jsonb ?? {}) as { title?: string; meta?: { description?: string; og_description?: string }; product_image?: string };

    const userMessage = `Scraped product page context:\n` +
      `TITLE: ${ctx.title ?? "(none)"}\n` +
      `META DESCRIPTION: ${ctx.meta?.description ?? ctx.meta?.og_description ?? "(none)"}\n` +
      `PRODUCT IMAGE URL: ${ctx.product_image ?? "(none — flag MISSING_INPUTS)"}\n` +
      `\nGenerate the full Amazon-compliant gallery (8) + A+ (7) JSON now. Anchor every generation_prompt to the exact product in the title.`;

    const model = process.env.CLAUDE_DEFAULT_MODEL || "claude-sonnet-4-6";
    const res = await anthropic.messages.create({
      model,
      max_tokens: 16000,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: userMessage }]
    });
    const text = res.content.map((c) => (c.type === "text" ? c.text : "")).join("").trim();
    if (res.stop_reason === "max_tokens") console.warn(`[process] ${sku_id} hit max_tokens`);
    const copy = parseJson(text) as Record<string, unknown>;

    const imagePrompts = Array.isArray(copy?.image_prompts) ? copy.image_prompts : [];
    await supa.from("ai_outputs").insert({
      sku_id, copy_jsonb: copy, image_prompts_jsonb: imagePrompts,
      model_used: `${model} / ${MASTER_PROMPT_VERSION}`,
      tokens_in: res.usage?.input_tokens ?? null, tokens_out: res.usage?.output_tokens ?? null
    });
    await transition(sku_id, "GENERATING", "generate", { model, prompts: imagePrompts.length });
    await generateQueue.add("generate", { sku_id });
  },
  { connection: conn, concurrency: Number(process.env.PROCESS_CONCURRENCY ?? 6) }
);

w.on("ready", () => console.log(`[process-worker] ready — ${MASTER_PROMPT_VERSION}`));
w.on("failed", async (job, err) => {
  console.error(`[process] failed:`, err.message);
  if (job?.data?.sku_id) {
    await supa.from("skus").update({ status: "FAILED", error_message: err.message }).eq("id", job.data.sku_id);
  }
});
process.on("SIGTERM", async () => { await w.close(); await conn.quit(); process.exit(0); });
