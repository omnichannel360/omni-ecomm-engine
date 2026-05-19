import Link from "next/link";
import { supa } from "@/lib/supabase";

export const dynamic = "force-dynamic";

const GALLERY = [
  { slot: "hero", n: 1, label: "Hero Product Shot", desc: "Pure white RGB(255,255,255), 88% frame, no text/props. Amazon main image." },
  { slot: "customer_problem", n: 2, label: "Customer Problem", desc: "Pain point visualization, desaturated cool grade." },
  { slot: "product_solution", n: 3, label: "Product Solution", desc: "Same scene resolved, warm grade, product in use." },
  { slot: "use_cases", n: 4, label: "Real-Life Use Cases", desc: "2x2 grid, 4 distinct scenarios." },
  { slot: "ease_of_use", n: 5, label: "Ease of Use", desc: "3-step setup sequence, hands demonstrating." },
  { slot: "technical_features", n: 6, label: "Technical & Durability", desc: "Charcoal bg, edge-lit, callout lines." },
  { slot: "dimensions", n: 7, label: "Dimensions & Compatibility", desc: "Measurement lines, inches + cm." },
  { slot: "brand_trust", n: 8, label: "Brand Trust Close", desc: "Cinematic golden-hour emotional close." }
];
const APLUS = [
  { slot: "aplus_hero_banner", label: "Hero Banner", dim: "1464x600" },
  { slot: "aplus_problem_solution", label: "Problem vs Solution", dim: "1300x600" },
  { slot: "aplus_key_benefits", label: "Key Benefits", dim: "970x600" },
  { slot: "aplus_real_life", label: "Real-Life Applications", dim: "1300x600" },
  { slot: "aplus_technical", label: "Technical Breakdown", dim: "1464x600" },
  { slot: "aplus_ease", label: "Ease & Convenience", dim: "970x600" },
  { slot: "aplus_brand_trust", label: "Brand Trust Close", dim: "1464x600" }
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
      <p className="sub">Amazon Image Generation Engine v2.0 — Gemini 2.5 Flash Image (Nano Banana), image-to-image with the real product photo.</p>

      <div className="card">
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
          <span style={{ fontSize: 20 }}>🎨</span>
          <h3 style={{ margin: 0 }}>Image Generation Agent</h3>
          <span className="tag good">active</span>
          <span className="tag">15 images per SKU</span>
        </div>
        <p style={{ color: "var(--muted)", margin: "0 0 14px" }}>
          Image-generation only — no listing copy. Produces 8 gallery images + 7 A+ Content images,
          each with positive prompt, negative prompt, render specs, and Amazon compliance verdict.
          Edit prompts per slot in <Link href="/review">Review</Link>.
        </p>
        <h4 style={{ margin: "12px 0 8px", fontSize: 13 }}>Gallery Flow — 8 images (2000x2000, hero 3000x3000)</h4>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 12 }}>
          {GALLERY.map((g) => (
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
        <h3 style={{ margin: "0 0 12px" }}>A+ Content Flow — 7 images (wide banner modules)</h3>
        <table>
          <thead><tr><th>#</th><th>Module</th><th>Canvas</th><th>Slot</th></tr></thead>
          <tbody>{APLUS.map((a, i) => (
            <tr key={a.slot}><td>{i + 1}</td><td><strong>{a.label}</strong></td><td>{a.dim}</td><td><code>{a.slot}</code></td></tr>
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
