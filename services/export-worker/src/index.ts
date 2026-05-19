import { Worker } from "bullmq";
import IORedis from "ioredis";
import { createClient } from "@supabase/supabase-js";
import { createWriteStream } from "node:fs";
import { writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import archiver from "archiver";

const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
const conn = new IORedis(redisUrl, { maxRetriesPerRequest: null });
const supa = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false }, db: { schema: "ecomm_engine" }
});

const EXPORT_DIR = process.env.EXPORT_DIR || "/data/exports";
const IMAGES_DIR = process.env.IMAGES_DIR || "/data/images";

async function transition(sku_id: string, to_state: string, current_stage: string, metadata: Record<string, unknown> = {}) {
  const { data: prev } = await supa.from("skus").select("status").eq("id", sku_id).single();
  await supa.from("skus").update({ status: to_state, current_stage }).eq("id", sku_id);
  await supa.from("sku_events").insert({ sku_id, from_state: prev?.status ?? null, to_state, actor: "export-worker", metadata });
}

function csvEscape(s: unknown): string {
  const v = String(s ?? "");
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

async function buildZip(zipPath: string, files: Array<{ name: string; abs_path?: string; content?: string }>): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const out = createWriteStream(zipPath);
    const arc = archiver("zip", { zlib: { level: 9 } });
    out.on("close", () => resolve());
    arc.on("error", reject);
    arc.pipe(out);
    for (const f of files) {
      if (f.abs_path) arc.file(f.abs_path, { name: f.name });
      else if (f.content !== undefined) arc.append(f.content, { name: f.name });
    }
    arc.finalize();
  });
}

const w = new Worker(
  "export",
  async (job) => {
    const { sku_id } = job.data as { sku_id: string };
    console.log(`[export] ${sku_id}`);
    await mkdir(EXPORT_DIR, { recursive: true });

    const { data: skuRow } = await supa.from("skus").select("client_id, source_url").eq("id", sku_id).single();
    const { data: out } = await supa.from("ai_outputs").select("image_prompts_jsonb").eq("sku_id", sku_id).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const { data: imgs } = await supa.from("generated_images").select("slot, file_path, prompt, model, width, height").eq("sku_id", sku_id);

    const prompts = Array.isArray(out?.image_prompts_jsonb) ? (out!.image_prompts_jsonb as Array<Record<string, unknown>>) : [];
    const promptBySlot = new Map(prompts.map((p) => [String(p.slot), p]));

    // Prompt-sheet CSV
    const rows: string[][] = [["slot", "category", "name", "dimensions", "model", "image_file", "positive_prompt", "negative_prompt", "compliance_check"]];
    for (const i of (imgs ?? []) as Array<{ slot: string; file_path: string | null; prompt: string | null; model: string; width: number | null; height: number | null }>) {
      const p = promptBySlot.get(i.slot) ?? {};
      rows.push([
        i.slot, String(p.category ?? ""), String(p.name ?? ""),
        `${i.width ?? ""}x${i.height ?? ""}`, i.model,
        i.file_path ? `images/${i.slot}.png` : "(not generated)",
        String(p.generation_prompt ?? i.prompt ?? ""),
        String(p.negative_prompt ?? ""),
        String(p.compliance_check ?? "")
      ]);
    }
    const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n") + "\n";
    const csvPath = join(EXPORT_DIR, `${sku_id}.csv`);
    await writeFile(csvPath, csv, "utf8");

    // prompts.json — full structured prompt set
    const promptsJson = JSON.stringify({
      sku_id, client_id: skuRow?.client_id, source_url: skuRow?.source_url,
      generated_at: new Date().toISOString(), prompts
    }, null, 2);

    // ZIP — 15 images + csv + json
    const zipFiles: Array<{ name: string; abs_path?: string; content?: string }> = [
      { name: `${sku_id}.csv`, content: csv },
      { name: `prompts.json`, content: promptsJson }
    ];
    let imageCount = 0;
    for (const i of (imgs ?? []) as Array<{ slot: string; file_path: string | null }>) {
      if (i.file_path) { zipFiles.push({ name: `images/${i.slot}.png`, abs_path: join(IMAGES_DIR, i.file_path) }); imageCount++; }
    }
    const zipPath = join(EXPORT_DIR, `${sku_id}.zip`);
    await buildZip(zipPath, zipFiles);

    await supa.from("exports").insert({ sku_id, format: "canva_csv", file_path: `${sku_id}.csv` });
    await supa.from("exports").insert({ sku_id, format: "zip", file_path: `${sku_id}.zip` });
    await transition(sku_id, "FINALIZED", "export", { csv: `${sku_id}.csv`, zip: `${sku_id}.zip`, images: imageCount });
  },
  { connection: conn, concurrency: Number(process.env.EXPORT_CONCURRENCY ?? 2) }
);

w.on("ready", () => console.log("[export-worker] ready — 15-image export"));
w.on("failed", (job, err) => console.error(`[export] ${job?.id}:`, err.message));
process.on("SIGTERM", async () => { await w.close(); await conn.quit(); process.exit(0); });
