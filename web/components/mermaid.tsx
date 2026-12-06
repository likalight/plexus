"use client";
import { useEffect, useId, useState } from "react";

/** Renders a Mermaid chart client-side. Mermaid loads lazily so it never weighs on other pages. */
export function MermaidChart({ source }: { source: string }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const mermaid = (await import("mermaid")).default;
        mermaid.initialize({
          startOnLoad: false, theme: "dark", securityLevel: "strict", fontFamily: "inherit",
          themeVariables: { primaryColor: "#101310", primaryBorderColor: "#2c322c", primaryTextColor: "#eef1e9", lineColor: "#6f766d" },
        });
        const classes = "\nclassDef added fill:#1f2a14,stroke:#d5f5a3,color:#e8fbc9\nclassDef changed fill:#2a2306,stroke:#f5c542,color:#ffe9a8\nclassDef removed fill:#2a0b0b,stroke:#f87171,color:#fecaca,stroke-dasharray:4 3";
        const { svg } = await mermaid.render(`m${id}`, source.trim() + classes);
        if (live) setSvg(svg);
      } catch { if (live) setErr(true); }
    })();
    return () => { live = false; };
  }, [source, id]);
  if (err) return <pre className="text-[12px] font-mono text-muted whitespace-pre-wrap">{source}</pre>;
  if (!svg) return <div className="text-[12px] text-faint py-6 text-center">Drawing…</div>;
  return <div className="flex justify-center [&_svg]:max-w-full [&_.label]:normal-case [&_.label]:tracking-normal [&_.label]:text-[13px] [&_.label]:font-normal" dangerouslySetInnerHTML={{ __html: svg }} />;
}
