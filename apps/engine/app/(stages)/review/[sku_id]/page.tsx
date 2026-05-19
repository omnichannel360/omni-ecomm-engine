import Link from "next/link";
import { supa } from "@/lib/supabase";
import { sendToClient, savePrompts, regenerateAll, regenerateSlot } from "./actions";
import { ImageZoom } from "./ImageZoom";

export const dynamic = "force-dynamic";

type Sku = { id: string; client_id: string; source_url: string; status: string; current_stage: string };
type AiOut = { copy_jsonb: { mode?: string; metadata?: { missing_inputs?: string[] } } | null; image_prompts_jsonb: unknown; model_used: string | null };
type Img = { id: string; slot: string; model: string; prompt: string | null; file_path: string | null; fallback_reason: string | null; width: number | null; height: number | null };
type Audit = { image_id: string; check_name: string; passed: boolean; score: number | null; reason: string | null };
type Approval = { token: string; decision: string | null; expires_at: string };
type PromptItem = { slot?: string; category?: string; name?: string; module_type?: string; generation_prompt?: string; negative_prompt?: string; overlay_text?: unknown; dimensions?: string; compliance_check?: string };

const GALLERY = [
  ["hero", "1 · Hero Product Shot"], ["customer_problem", "2 · Customer Problem"], ["product_solution", "3 · Product Solution"],
  ["use_cases", "4 · Real-Life Use Cases"], ["ease_of_use", "5 · Ease of Use"], ["technical_features", "6 · Technical & Durability"],
  ["dimensions", "7 · Dimensions & Compatibility"], ["brand_trust", "8 · Brand Trust Close"]
] as const;
const APLUS = [
  ["aplus_hero_banner", "A+ 1 · Hero Banner"], ["aplus_problem_solution", "A+ 2 · Problem vs Solution"],
  ["aplus_key_benefits", "A+ 3 · Key Benefits"], ["aplus_real_life", "A+ 4 · Real-Life Applications"],
  ["aplus_technical", "A+ 5 · Technical Breakdown"], ["aplus_ease", "A+ 6 · Ease & Convenience"],
  ["aplus_brand_trust", "A+ 7 · Brand Trust Close"]
] as const;

function overlayText(o: unknown): string {
  if (!o || o === "none") return "";
  if (typeof o === "string") return o;
  if (typeof o === "object") return Object.values(o as Record<string, unknown>).filter(Boolean).join(" · ");
  return String(o);
}

function SlotCard({ sku, slot, label, prompts, imgs, auditByImg, isGenerating }: {
  sku: Sku; slot: string; label: string; prompts: PromptItem[]; imgs: Img[];
  auditByImg: Record<string, Audit[]>; isGenerating: boolean;
}) {
  const img = imgs.find((i) => i.slot === slot);
  const audits = img ? auditByImg[img.id] ?? [] : [];
  const vision = audits.find((a) => a.check_name === "vision_qa");
  const compliance = audits.find((a) => a.check_name === "amazon_compliance");
  const realism = audits.find((a) => a.check_name === "ai_realism");
  const p = prompts.find((x) => x.slot === slot);
  const ov = overlayText(p?.overlay_text);
  const dimMatch = (p?.dimensions ?? "").match(/(\d+)\s*x\s*(\d+)/i);
  const ratio = dimMatch ? `${dimMatch[1]}/${dimMatch[2]}` : (img?.width && img?.height ? `${img.width}/${img.height}` : "1/1");
  return (
    <div style={{ background: "#0e1118", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      {img?.file_path ? (
        <ImageZoom src={`/api/images/${sku.id}/${slot}`} alt={slot} ratio={ratio} />
      ) : (
        <div style={{ aspectRatio: "1/1", background: "#000", display: "flex", alignItems: "center", justifyContent: "center" }}>
          <span style={{ color: "var(--muted)", fontSize: 12 }}>{img?.fallback_reason ?? "no image"}</span>
        </div>
      )}
      <div style={{ padding: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ fontSize: 12, fontWeight: 700 }}>{label}</div>
          <div style={{ fontSize: 11, color: "var(--muted)" }}>{p?.dimensions ?? `${img?.width ?? ""}x${img?.height ?? ""}`}</div>
        </div>
        {p?.module_type && <div style={{ fontSize: 11, color: "var(--muted)" }}>{p.module_type}</div>}
        <div style={{ margin: "6px 0", display: "flex", gap: 6, flexWrap: "wrap" }}>
          {vision && <span className={`tag ${vision.passed ? "good" : "bad"}`}>vision {vision.passed ? "pass" : "fail"} {vision.score !== null ? Number(vision.score).toFixed(2) : ""}</span>}
          {compliance && <span className={`tag ${compliance.passed ? "good" : "bad"}`}>Amazon {compliance.passed ? "OK" : "FLAG"}</span>}
          {realism && <span className={`tag ${realism.passed ? "good" : "bad"}`}>realism {realism.passed ? "OK" : "AI-LOOK"} {realism.score !== null ? Number(realism.score).toFixed(2) : ""}</span>}
        </div>
        {compliance && !compliance.passed && <div style={{ fontSize: 11, color: "var(--bad)", marginBottom: 4 }}>{compliance.reason}</div>}
        {realism && !realism.passed && <div style={{ fontSize: 11, color: "var(--bad)", marginBottom: 4 }}>AI artifact: {realism.reason}</div>}
        <label style={{ marginTop: 6 }}>Positive prompt</label>
        <textarea name={`gen_${slot}`} rows={5} defaultValue={p?.generation_prompt ?? ""} style={{ width: "100%", fontFamily: "inherit", fontSize: 12, padding: 8, background: "#0b0d12", color: "var(--fg)", border: "1px solid var(--border)", borderRadius: 6 }} />
        <label style={{ marginTop: 8 }}>Negative prompt</label>
        <textarea name={`negative_${slot}`} rows={2} defaultValue={p?.negative_prompt ?? ""} style={{ width: "100%", fontFamily: "inherit", fontSize: 12, padding: 8, background: "#0b0d12", color: "var(--fg)", border: "1px solid var(--border)", borderRadius: 6 }} />
        {ov && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>overlay: {ov}</div>}
        <div style={{ marginTop: 10 }}>
          <button className="btn secondary" formAction={regenerateSlot} name="slot" value={slot} disabled={isGenerating} style={{ fontSize: 12 }}>Regenerate this slot</button>
        </div>
      </div>
    </div>
  );
}

export default async function ReviewSkuPage({ params }: { params: Promise<{ sku_id: string }> }) {
  const { sku_id } = await params;
  const db = supa();
  const [sR, aR, iR, apR] = await Promise.all([
    db.from("skus").select("id, client_id, source_url, status, current_stage").eq("id", sku_id).maybeSingle(),
    db.from("ai_outputs").select("copy_jsonb, image_prompts_jsonb, model_used").eq("sku_id", sku_id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("generated_images").select("id, slot, model, prompt, file_path, fallback_reason, width, height").eq("sku_id", sku_id),
    db.from("approvals").select("token, decision, expires_at").eq("sku_id", sku_id).order("created_at", { ascending: false }).limit(1).maybeSingle()
  ]);
  const sku = sR.data as Sku | null;
  const ai = aR.data as AiOut | null;
  const imgs = (iR.data ?? []) as Img[];
  const approval = apR.data as Approval | null;
  const prompts: PromptItem[] = Array.isArray(ai?.image_prompts_jsonb) ? (ai!.image_prompts_jsonb as PromptItem[]) : [];

  const auditByImg: Record<string, Audit[]> = {};
  if (imgs.length) {
    const { data } = await db.from("audit_results").select("image_id, check_name, passed, score, reason").in("image_id", imgs.map((i) => i.id));
    for (const r of (data ?? []) as Audit[]) (auditByImg[r.image_id] ||= []).push(r);
  }

  if (!sku) return (<><h2 className="h">Not found</h2></>);
  const isFinalized = sku.status === "FINALIZED";
  const isGenerating = ["GENERATING", "AUDITING", "PROCESSING", "SCRAPING"].includes(sku.status);
  const missing = ai?.copy_jsonb?.metadata?.missing_inputs ?? [];
  const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(380px, 1fr))", gap: 16 } as const;

  return (
    <>
      <h2 className="h">Review · <code>{sku.id.slice(0, 8)}</code></h2>
      <p className="sub">{sku.client_id} · <a href={sku.source_url} target="_blank" rel="noreferrer">{sku.source_url}</a> · <span className={`tag ${isFinalized ? "good" : isGenerating ? "warn" : ""}`}>{sku.status}</span>{ai?.model_used && <> · <span className="tag">{ai.model_used}</span></>}</p>
      {missing.length > 0 && <div className="card" style={{ borderColor: "var(--bad)" }}><strong style={{ color: "var(--bad)" }}>Missing inputs:</strong> {missing.join(", ")}</div>}

      <form action={regenerateAll}>
        <input type="hidden" name="sku_id" value={sku.id} />

        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <h3 style={{ margin: 0 }}>Amazon Gallery — 8 images</h3>
            <div>
              <button className="btn secondary" formAction={savePrompts}>Save Prompts</button>{" "}
              <button className="btn" type="submit" disabled={isGenerating}>{isGenerating ? "running…" : "Regenerate All 15"}</button>
            </div>
          </div>
          <p className="sub" style={{ margin: "0 0 12px" }}>Image Generator v2.0 — hero enforces pure-white RGB(255,255,255), 85%+ frame, no text/props. Amazon compliance audited per image.</p>
          <div style={grid}>
            {GALLERY.map(([slot, label]) => (
              <SlotCard key={slot} sku={sku} slot={slot} label={label} prompts={prompts} imgs={imgs} auditByImg={auditByImg} isGenerating={isGenerating} />
            ))}
          </div>
        </div>

        <div className="card">
          <h3 style={{ margin: "0 0 6px" }}>A+ Content — 7 images</h3>
          <p className="sub" style={{ margin: "0 0 12px" }}>Wide banner modules. Overlay text rendered separately in post for crisp typography.</p>
          <div style={grid}>
            {APLUS.map(([slot, label]) => (
              <SlotCard key={slot} sku={sku} slot={slot} label={label} prompts={prompts} imgs={imgs} auditByImg={auditByImg} isGenerating={isGenerating} />
            ))}
          </div>
        </div>
      </form>

      {!isFinalized && (
        <div className="card">
          <h3 style={{ margin: "0 0 12px" }}>Send to Client</h3>
          <form action={sendToClient}>
            <input type="hidden" name="sku_id" value={sku.id} />
            <button className="btn" type="submit">Generate Client Approval Link</button>
          </form>
        </div>
      )}

      {approval && (
        <div className="card">
          <h3 style={{ margin: "0 0 12px" }}>Client Approval Link</h3>
          <div>Token: <code>{approval.token.slice(0, 12)}…</code> · expires {new Date(approval.expires_at).toLocaleString()} · <span className={`tag ${approval.decision === "approved" ? "good" : "warn"}`}>{approval.decision ?? "pending"}</span></div>
          <div style={{ marginTop: 8 }}><Link className="btn" href={`/omni-approval/${approval.token}`} target="_blank">Open client portal</Link></div>
        </div>
      )}

      {isFinalized && (
        <div className="card">
          <h3 style={{ margin: "0 0 12px" }}>Export</h3>
          <a className="btn" href={`/api/export/${sku.id}?format=zip`}>Download ZIP (15 images + prompts)</a>
          <a className="btn secondary" href={`/api/export/${sku.id}?format=csv`} style={{ marginLeft: 8 }}>Download prompt sheet CSV</a>
        </div>
      )}
    </>
  );
}
