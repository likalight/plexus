"use client";

/** Read a .env file in the browser and add its lines to the env-vars box. Nothing is uploaded until you save. */
export function EnvImport({ target }: { target: string }) {
  return (
    <label className="text-[12px] text-accent cursor-pointer hover:underline">
      Import .env file
      <input type="file" accept=".env,.txt,text/plain" className="sr-only" onChange={async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const text = await f.text();
        const box = document.getElementById(target) as HTMLTextAreaElement | null;
        if (!box) return;
        const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*export\s+/, "")).filter((l) => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(l));
        const cur = box.value.trim() === "(unchanged)" ? "" : box.value.trim();
        box.value = [cur, ...lines].filter(Boolean).join("\n");
        e.target.value = "";
      }} />
    </label>
  );
}
