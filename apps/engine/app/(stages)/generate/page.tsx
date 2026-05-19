import Link from "next/link";
import { supa } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const GALLERY_FLOW = [
  { slot: "hero", n: 1, label: "Hero Product Shot", desc: "Clean white background, premium angled product image for clarity and depth." },
  { slot: "customer_problem", n: 2, label: "Customer Problem", desc: "Highlight common pain points or frustrations the product solves." },
  { slot: "product_solution", n: 3, label: "Product Solution", desc: "Demonstrate the key benefit and how the product improves the situation." },
  { slot: "use_cases", n: 4, label: "Real-Life Use Cases", desc: "Practical everyday applications and target users." },
  { slot: "ease_of_use", n: 5, label: "Ease of Use", desc: "Visual step-by-step setup or simplified usage demonstration." },
  { slot: "technical_features", n: 6, label: "Technical & Durability", desc: "Materials, strength, reliability, build quality." },
  { slot: "dimensions", n: 7, label: "Dimensions / Compatibility", desc: "Sizing, fit, storage capacity, adjustable features." },
  { slot: "brand_trust", n: 8, label: "Brand Trust / Emotional Close", desc: "Confidence, peace of mind, preparedness, reliability messaging." }
];

const APLUS_FLOW = [
  ["Hero Banner", "Emotional lifestyle image with core value proposition"],
  ["Problem vs Solution", "Customer pain point and product benefit"],
  ["Key Benefits", "Simplified feature highlights focused on customer value"],
  ["Real-Life Applications", "Everyday usage scenarios and versatility"],
  ["Technical Breakdown", "Construction, durability, quality details"],
  ["Ease & Convenience", "Setup and usability messaging"],
  ["Brand Trust Close", "Reliability, heritage, emotional reassurance"]
];

export default async function GeneratePage() {
  let inFlight: Array<{ id: string; client_id: string; status: string }> = [];
  try {
    const db = supa();
    const { data } = await db.from("skus").select("id, client_id, status").in("status", ["GENERATING", "AUDITING"]).order("updated_at", { ascending: false }).limit(10);
    if (data) inFlight = data as typeof inFlight;
  } catch {}

  return (
    <>
      <h2 className="h">Stage 3 · Generate</h2>
      <p className="sub">Gemini 2.5 Flash Image (Nano Banana). Image-to-image with the real product photo as reference.</p>

      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
          <span style={{ fontSize: 20 }}>🎨</span>
          <h3 style={{ margin: 0 }}>Gallery Flow Agent</h3>
          <span className="tag good">active</span>
        </div>
        <p style={{ color: "var(--muted)", margin: "0 0 14px" }}>
          Runs automatically on every SKU after Stage 2. Generates 8 gallery images + 7-section A+ Content.
          Edit per-slot prompts and negative prompts in <Link href="/review">Review</Link>.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
          {GALLERY_FLOW.map((g) => (
            <div key={g.slot} style={{ background: "#0e1118", border: "1px solid var(--border)", borderRadius: 10, padding: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ width: 22, height: 22, borderRadius: 6, background: "var(--accent)", color: "#fff", fontSize: 12, fontWeight: 700, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>{g.n}</span>
                <strong style={{ fontSize: 13 }}>{g.label}</strong>
              </div>
              <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 6 }}>{g.desc}</div>
              <code style={{ fontSize: 11, marginTop: 6, display: "inline-block" }}>{g.slot}</code>
            </div>
          ))}
        </div>
      </div>

      <div className="card">
        <h3 style={{ margin: "0 0 12px" }}>A+ Content Flow — 7 sections</h3>
        <table>
          <thead><tr><th>#</th><th>Section</th><th>Purpose</th></tr></thead>
          <tbody>{APLUS_FLOW.map(([s, p], i) => (
            <tr key={s}><td>{i + 1}</td><td><strong>{s}</strong></td><td style={{ color: "var(--muted)" }}>{p}</td></tr>
          ))}</tbody>
        </table>
      </div>

      <div className="card">
        <h3 style={{ margin: "0 0 12px" }}>In-flight generation jobs</h3>
        {inFlight.length === 0 ? <p style={{ color: "var(--muted)" }}>No SKUs generating right now.</p> : (
          <table>
            <thead><tr><th>SKU</th><th>Client</th><th>Status</th><th></th></tr></thead>
            <tbody>{inFlight.map((s) => (
              <tr key={s.id}><td><code>{s.id.slice(0, 8)}</code></td><td>{s.client_id}</td><td><span className="tag warn">{s.status}</span></td><td><Link className="btn secondary" href={`/review/${s.id}`}>Open</Link></td></tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
