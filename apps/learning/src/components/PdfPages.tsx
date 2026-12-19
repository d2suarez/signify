"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Dict } from "@/lib/i18n";
import type { Pin } from "@/lib/work-pins";
import { PinBoard } from "./WorkText";

/** PDF.js, fetched only when a PDF is about to be seen. Its worker is served by us, like every other script. */
let loading: Promise<typeof import("pdfjs-dist")> | null = null;
const pdfjs = () => (loading ??= import("pdfjs-dist").then((lib) => {
  lib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  return lib;
}).catch((e) => { loading = null; throw e; }));

/** Whether an element is on screen or about a screen away. */
function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (!ref.current) return;
    const seen = new IntersectionObserver((all) => setNear(all[all.length - 1].isIntersecting), { rootMargin: "800px 0px" });
    seen.observe(ref.current);
    return () => seen.disconnect();
  }, [ref]);
  return near;
}

/** One page, the width of its place. Drawn only while near the screen, so a long PDF doesn't fill the memory. */
function Page({ doc, n, label }: { doc: PDFDocumentProxy; n: number; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const near = useNear(box);
  const [shape, setShape] = useState("8.5 / 11");
  const [words, setWords] = useState("");
  useEffect(() => {
    const el = canvas.current;
    if (!near || !el) return;
    let stop = () => {}, gone = false;
    void (async () => {
      const page = await doc.getPage(n);
      const size = page.getViewport({ scale: 1 });
      if (gone) return;
      setShape(`${size.width} / ${size.height}`);
      const width = Math.min(2400, Math.max(700, el.clientWidth) * Math.min(2, window.devicePixelRatio || 1));
      const viewport = page.getViewport({ scale: width / size.width });
      el.width = Math.round(viewport.width);
      el.height = Math.round(viewport.height);
      const task = page.render({ canvasContext: el.getContext("2d")!, viewport });
      stop = () => task.cancel();
      await task.promise;
      const text = await page.getTextContent();
      if (!gone) setWords(text.items.map((i) => ("str" in i ? i.str : "")).join(" ").replace(/\s+/g, " ").trim());
    })().catch(() => { /* left before it was drawn, or a page that can't be: the Open link still shows the file */ });
    return () => { gone = true; stop(); };
  }, [near, doc, n]);
  return (
    <div ref={box} className="pdf-page" style={{ aspectRatio: shape }}>
      {near && <canvas ref={canvas} role="img" aria-label={label} />}
      {words && <p className="sr-only">{words}</p>}
    </div>
  );
}

/**
 * A handed-in PDF, page by page, so comments can sit on its pages.
 * `children` draws each page (`picture`) with what goes around it; `only`
 * limits it to some pages. `fallback` when the PDF can't be read here.
 */
export default function PdfPages({ src, only, fallback, children, d }: {
  src: string; only?: number[]; fallback: ReactNode;
  children: (page: number, picture: ReactNode, label: string) => ReactNode; d: Dict;
}) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNear(box);
  const [seen, setSeen] = useState(false);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { if (near) setSeen(true); }, [near]);
  useEffect(() => {
    if (!seen) return;
    let gone = false, close = () => {};
    void (async () => {
      const lib = await pdfjs();
      if (gone) return;
      // A student's file: no code from inside it ever runs.
      const task = lib.getDocument({ url: src, isEvalSupported: false, enableXfa: false });
      close = () => void task.destroy();
      const got = await task.promise;
      if (!gone) setDoc(got);
    })().catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; close(); };
  }, [seen, src]);
  if (failed) return <>{fallback}</>;
  return (
    <div ref={box} className="stack" style={{ gap: 14 }}>
      {!doc && <p className="muted" role="status" style={{ margin: 0, minHeight: 120 }}>{d.wcPdfLoading}</p>}
      {doc && Array.from({ length: doc.numPages }, (_, i) => i + 1).filter((n) => !only || only.includes(n)).map((n) => {
        const label = d.wcPage.replace("{n}", String(n)).replace("{total}", String(doc.numPages));
        return <Fragment key={n}>{children(n, <Page doc={doc} n={n} label={label} />, label)}</Fragment>;
      })}
    </div>
  );
}

/** The student's own page: only the pages with comments, and their numbers. The comments are listed under it either way. */
export function PinnedPdf({ src, pins, d }: { src: string; pins: { id: string; n: number; body: string; pin: Pin }[]; d: Dict }) {
  return (
    <PdfPages src={src} only={[...new Set(pins.map((p) => p.pin.page!))]} fallback={null} d={d}>
      {(page, picture) => <div className="pin-board"><PinBoard pins={pins.filter((p) => p.pin.page === page)} d={d}>{picture}</PinBoard></div>}
    </PdfPages>
  );
}
