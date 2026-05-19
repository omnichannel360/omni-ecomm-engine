import Link from "next/link";
import { supa } from "@/lib/supabase";
import { sendToClient, savePrompts, regenerateAll, regenerateSlot } from "./actions";

export const dynamic = "force-dynamic";

type Sku = { id: string; client_id: string; source_url: string; status: string; current_stage: string };
type AplusSection = { section?: string; module_type?: string; heading?: string; subheading?: string; copy?: string; keywords?: string[]; alt_text?: string };
type AiOut = { copy_jsonb: { headers?: string[]; body?: string; bullets?: string[]; trust_badges?: Array<{ label: string }>; aplus_sections?: AplusSection[] } | null; image_prompts_jsonb: unknown; model_used: string | null };
type Img = { id: string; slot: string; model: string; prompt: string | null; file_path: string | null; fallback_reason: string | null };
type Audit = { image_id: string; check_name: string; passed: boolean; score: number | null; reason: string | null };
type Approval = { token: string; decision: string | null; expires_at: string };
type PromptItem = { slot?: string; name?: string; generation_prompt?: string; negative_prompt?: string; scene?: string; overlay_text?: string; compliance_check?: string; alt_text?: string };

const SLOT_ORDER = ["hero", "customer_problem", "product_solution", "use_cases", "ease_of_use", "technical_features", "dimensions", "brand_trust"] as const;
const SLOT_LABEL: Record<string, string> = {
  hero: "1 · Hero Product Shot", customer_problem: "2 · Customer Problem", product_solution: "3 · Product Solution",
  use_cases: "4 · Real-Life Use Cases", ease_of_use: "5 · Ease of Use", technical_features: "6 · Technical & Durability",
  dimensions: "7 · Dimensions / Compatibility", brand_trust: "8 · Brand Trust Close"
};

export default async function ReviewSkuPage({ params }: { params: Promise<{ sku_id: string }> }) {
  const { sku_id } = await params;
  const db = supa();
  const [sR, aR, iR, apR] = await Promise.all([
    db.from("skus").select("id, client_id, source_url, status, current_stage").eq("id", sku_id).maybeSingle(),
    db.from("ai_outputs").select("copy_jsonb, image_prompts_jsonb, model_used").eq("sku_id", sku_id).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("generated_images").select("id, slot, model, prompt, file_path, fallback_reason").eq("sku_id", sku_id),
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
  const sortedImgs = [...imgs].sort((a, b) => SLOT_ORDER.indexOf(a.slot as typeof SLOT_ORDER[number]) - SLOT_ORDER.indexOf(b.slot as typeof SLOT_ORDER[number]));
  const copy = ai?.copy_jsonb ?? null;
  const aplus = copy?.aplus_sections ?? [];
  const isFinalized = sku.status === "FINALIZED";
  const isGenerating = ["GENERATING", "AUDITING", "PROCESSING", "SCRAPING"].includes(sku.status);

  return (
    <>
      <h2 className="h">Review · <code>{sku.id.slice(0, 8)}</code></h2>
      <p className="sub">{sku.client_id} · <a href={sku.source_url} target="_blank" rel="noreferrer">{sku.source_url}</a> · <span className={`tag ${isFinalized ? "good" : isGenerating ? "warn" : ""}`}>{sku.status}</span>{ai?.model_used && <> · <span className="tag">{ai.model_used}</span></>}</p>

      <div className="card">
        <h3 style={{ margin: "0 0 12px" }}>A+ Content Copy</h3>
        {!copy ? <p style={{ color: "var(--muted)" }}>No copy yet.</p> : (
          <div>
            {copy.headers?.length ? (<div style={{ marginBottom: 12 }}><div style={{ color: "var(--muted)", fontSize: 12, textTransform: "uppercase" }}>Headers</div>{copy.headers.map((h, i) => <div key={i} style={{ fontWeight: 600, fontSize: 16 }}>{h}</div>)}</div>) : null}
            {copy.body ? (<div style={{ marginBottom: 12 }}><div style={{ color: "var(--muted)", fontSize: 12, textTransform: "uppercase" }}>Body</div><div>{copy.body}</div></div>) : null}
            {copy.bullets?.length ? (<div style={{ marginBottom: 12 }}><div style={{ color: "var(--muted)", fontSize: 12, textTransform: "uppercase" }}>Bullets</div><ul>{copy.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul></div>) : null}
          </div>
        )}
      </div>

      {aplus.length > 0 && (
        <div className="card">
          <h3 style={{ margin: "0 0 12px" }}>A+ Content Modules ({aplus.length}/7)</h3>
          <table>
            <thead><tr><th>Section</th><th>Module type</th><th>Heading</th><th>Copy</th></tr></thead>
            <tbody>{aplus.map((m, i) => (
              <tr key={i}>
                <td><code>{m.section}</code></td>
                <td style={{ fontSize: 12, color: "var(--muted)" }}>{m.module_type}</td>
                <td><strong>{m.heading}</strong>{m.subheading && <div style={{ fontSize: 12, color: "var(--muted)" }}>{m.subheading}</div>}</td>
                <td style={{ fontSize: 12, maxWidth: 360 }}>{m.copy}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <form action={regenerateAll}>
        <input type="hidden" name="sku_id" value={sku.id} />
        <div className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
            <h3 style={{ margin: 0 }}>8-Image Amazon Gallery — edit generation prompt + negative prompt</h3>
            <div>
              <button className="btn secondary" formAction={savePrompts}>Save Prompts</button>{" "}
              <button className="btn" type="submit" disabled={isGenerating}>{isGenerating ? "running…" : "Regenerate All"}</button>
            </div>
          </div>
          <p className="sub" style={{ margin: "0 0 12px" }}>OmniEcom Master Prompt 1.0 — hero enforces pure-white RGB(255,255,255), 85%+ frame, no text/props. Amazon compliance audited per image.</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(380px, 1fr))", gap: 16 }}>
            {SLOT_ORDER.map((slot) => {
              const img = sortedImgs.find((i) => i.slot === slot);
              const audits = img ? auditByImg[img.id] ?? [] : [];
              const vision = audits.find((a) => a.check_name === "vision_qa");
              const compliance = audits.find((a) => a.check_name === "amazon_compliance");
              const p = prompts.find((x) => x.slot === slot);
              return (
                <div key={slot} style={{ background: "#0e1118", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden", display: "flex", flexDirection: "column" }}>
                  <div style={{ aspectRatio: "1/1", background: "#000", display: "flex", alignItems: "center", justifyContent: "center" }}>
                    {img?.file_path ? (<img src={`/api/images/${sku.id}/${slot}`} alt={p?.alt_text ?? slot} style={{ width: "100%", height: "100%", objectFit: "cover" }} />) : (<span style={{ color: "var(--muted)", fontSize: 12 }}>{img?.fallback_reason ?? "no image"}</span>)}
                  </div>
                  <div style={{ padding: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <div style={{ fontSize: 12, fontWeight: 700 }}>{SLOT_LABEL[slot]}</div>
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>{img?.model ?? "—"}</div>
                    </div>
                    <div style={{ margin: "6px 0", display: "flex", gap: 6, flexWrap: "wrap" }}>
                      {vision && <span className={`tag ${vision.passed ? "good" : "bad"}`}>vision {vision.passed ? "pass" : "fail"} {vision.score !== null ? Number(vision.score).toFixed(2) : ""}</span>}
                      {compliance && <span className={`tag ${compliance.passed ? "good" : "bad"}`}>Amazon {compliance.passed ? "OK" : "FLAG"}</span>}
                    </div>
                    {compliance && !compliance.passed && <div style={{ fontSize: 11, color: "var(--bad)", marginBottom: 4 }}>{compliance.reason}</div>}
                    {p?.alt_text && <div style={{ fontSize: 11, color: "var(--muted)", marginBottom: 6 }}>alt: {p.alt_text}</div>}
                    <label style={{ marginTop: 6 }}>Generation prompt</label>
                    <textarea name={`gen_${slot}`} rows={5} defaultValue={p?.generation_prompt ?? p?.scene ?? ""} placeholder="Full text-to-image prompt..." style={{ width: "100%", fontFamily: "inherit", fontSize: 12, padding: 8, background: "#0b0d12", color: "var(--fg)", border: "1px solid var(--border)", borderRadius: 6 }} />
                    <label style={{ marginTop: 8 }}>Negative prompt</label>
                    <textarea name={`negative_${slot}`} rows={2} defaultValue={p?.negative_prompt ?? ""} placeholder="What to exclude..." style={{ width: "100%", fontFamily: "inherit", fontSize: 12, padding: 8, background: "#0b0d12", color: "var(--fg)", border: "1px solid var(--border)", borderRadius: 6 }} />
                    {p?.overlay_text && p.overlay_text !== "none" && <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 6 }}>overlay: {p.overlay_text}</div>}
                    <div style={{ marginTop: 10 }}>
                      <button className="btn secondary" formAction={regenerateSlot} name="slot" value={slot} disabled={isGenerating} style={{ fontSize: 12 }}>Regenerate this slot</button>
                    </div>
                  </div>
                </div>
              );
            })}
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
          <a className="btn" href={`/api/export/${sku.id}?format=zip`}>Download ZIP (CSV + 8 images)</a>
          <a className="btn secondary" href={`/api/export/${sku.id}?format=csv`} style={{ marginLeft: 8 }}>Download CSV only</a>
        </div>
      )}
    </>
  );
}
