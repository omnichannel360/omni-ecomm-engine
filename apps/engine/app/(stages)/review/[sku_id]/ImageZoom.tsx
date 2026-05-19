"use client";
import { useState } from "react";

// Click thumbnail → full-image lightbox overlay. Click anywhere or Esc to close.
export function ImageZoom({ src, alt, ratio }: { src: string; alt: string; ratio: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div
        onClick={() => setOpen(true)}
        style={{ aspectRatio: ratio, background: "#000", display: "flex", alignItems: "center", justifyContent: "center", cursor: "zoom-in", position: "relative" }}
        title="Click to view full image"
      >
        <img src={src} alt={alt} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
        <span style={{ position: "absolute", bottom: 6, right: 8, fontSize: 10, color: "#fff", background: "rgba(0,0,0,0.6)", padding: "2px 6px", borderRadius: 4 }}>⤢ zoom</span>
      </div>
      {open && (
        <div
          onClick={() => setOpen(false)}
          style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.92)", zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", cursor: "zoom-out", padding: 24 }}
        >
          <img src={src} alt={alt} style={{ maxWidth: "96vw", maxHeight: "94vh", objectFit: "contain", boxShadow: "0 0 40px rgba(0,0,0,0.8)" }} />
          <span style={{ position: "absolute", top: 16, right: 24, color: "#fff", fontSize: 28, fontWeight: 700 }}>×</span>
        </div>
      )}
    </>
  );
}
