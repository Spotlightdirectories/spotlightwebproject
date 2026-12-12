"use client";

// ===============================================================
// src/components/CoverCropModal.tsx
//
// Lets a vendor choose which part of their cover picture shows,
// before it is uploaded. The frame has the same shape as the cover
// on the profile page (920 x 300). The vendor drags the picture to
// move it and uses the slider to zoom. "Use this cover" saves exactly
// what is inside the frame, as a 1840 x 600 JPEG.
// ===============================================================

import { useEffect, useRef, useState } from "react";

const RATIO_W = 920;
const RATIO_H = 300;
const OUT_W = 1840;
const OUT_H = 600;

const zoomBtn: React.CSSProperties = {
  width: 34, height: 34, borderRadius: 8, border: "1px solid var(--color-border, #444)",
  background: "transparent", color: "inherit", fontSize: 20, lineHeight: 1, cursor: "pointer",
};

export default function CoverCropModal({
  file, onCancel, onDone,
}: { file: File; onCancel: () => void; onDone: (cropped: File) => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [url, setUrl] = useState("");
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [boxW, setBoxW] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);

  const boxH = boxW * RATIO_H / RATIO_W;

  useEffect(() => {
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);

  useEffect(() => {
    const measure = () => { if (boxRef.current) setBoxW(boxRef.current.clientWidth); };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const base = nat && boxW ? Math.max(boxW / nat.w, boxH / nat.h) : 1;
  const scale = base * zoom;
  const dw = nat ? nat.w * scale : 0;
  const dh = nat ? nat.h * scale : 0;

  function clamp(x: number, y: number, w = dw, h = dh) {
    return {
      x: Math.min(0, Math.max(boxW - w, x)),
      y: Math.min(0, Math.max(boxH - h, y)),
    };
  }

  // Centre the picture once its size and the frame width are known.
  useEffect(() => {
    if (!nat || !boxW) return;
    setOff(clamp((boxW - dw) / 2, (boxH - dh) / 2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nat, boxW]);

  function onZoom(next: number) {
    if (!nat || !boxW) return;
    // Zoom around the middle of the frame.
    const cx = (boxW / 2 - off.x) / scale;
    const cy = (boxH / 2 - off.y) / scale;
    const s2 = base * next;
    const w2 = nat.w * s2;
    const h2 = nat.h * s2;
    setZoom(next);
    setOff(clamp(boxW / 2 - cx * s2, boxH / 2 - cy * s2, w2, h2));
  }

  function onDown(e: React.PointerEvent) {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { px: e.clientX, py: e.clientY, ox: off.x, oy: off.y };
  }
  function onMove(e: React.PointerEvent) {
    if (!drag.current) return;
    setOff(clamp(drag.current.ox + e.clientX - drag.current.px, drag.current.oy + e.clientY - drag.current.py));
  }
  function onUp() { drag.current = null; }

  async function save() {
    const img = imgRef.current;
    if (!img || !nat || !boxW) return;
    setBusy(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = OUT_W;
      canvas.height = OUT_H;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no canvas");
      const r = OUT_W / boxW;
      ctx.drawImage(img, off.x * r, off.y * r, dw * r, dh * r);
      const blob: Blob | null = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.9));
      if (!blob) throw new Error("no blob");
      onDone(new File([blob], `cover-${Date.now()}.jpg`, { type: "image/jpeg" }));
    } catch {
      alert("Sorry, we could not prepare that picture. Please try another one.");
      setBusy(false);
    }
  }

  return (
    <div
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", zIndex: 10000, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}
      role="dialog" aria-modal="true" aria-label="Choose your cover picture"
    >
      <div style={{ background: "var(--color-surface, #141414)", color: "var(--color-text, #fff)", borderRadius: 12, padding: 20, width: "100%", maxWidth: 640 }}>
        <h3 style={{ margin: "0 0 4px", fontSize: 18 }}>Choose your cover picture</h3>
        <p style={{ margin: "0 0 14px", fontSize: 13, opacity: 0.75 }}>
          Drag the picture to move it. Use the slider to zoom. What you see inside the frame is what customers will see.
        </p>
        <div
          ref={boxRef}
          style={{ position: "relative", width: "100%", aspectRatio: `${RATIO_W} / ${RATIO_H}`, overflow: "hidden", borderRadius: 8, background: "#000", touchAction: "none", cursor: "grab" }}
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
        >
          {url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              ref={imgRef} src={url} alt="" draggable={false}
              onLoad={e => setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
              style={{ position: "absolute", left: off.x, top: off.y, width: dw || "auto", height: dh || "auto", maxWidth: "none", userSelect: "none", pointerEvents: "none" }}
            />
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "14px 0", fontSize: 13 }}>
          <button type="button" aria-label="Zoom out" onClick={() => onZoom(Math.max(1, zoom - 0.25))} style={zoomBtn}>−</button>
          <input type="range" aria-label="Zoom" min={1} max={4} step={0.01} value={zoom} onChange={e => onZoom(Number(e.target.value))} style={{ flex: 1 }} />
          <button type="button" aria-label="Zoom in" onClick={() => onZoom(Math.min(4, zoom + 0.25))} style={zoomBtn}>+</button>
        </div>
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button type="button" onClick={onCancel} disabled={busy}
            style={{ padding: "9px 16px", borderRadius: 8, border: "1px solid var(--color-border, #444)", background: "transparent", color: "inherit", cursor: "pointer" }}>
            Cancel
          </button>
          <button type="button" onClick={save} disabled={busy || !nat}
            style={{ padding: "9px 16px", borderRadius: 8, border: "none", background: "#e6b800", color: "#111", fontWeight: 600, cursor: "pointer" }}>
            {busy ? "Preparing..." : "Use this cover"}
          </button>
        </div>
      </div>
    </div>
  );
}
