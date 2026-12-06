"use client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** Shows why a settings change was refused (set as ?error= by the action), with a way to dismiss it. */
export function ActionError() {
  const sp = useSearchParams();
  const router = useRouter();
  const path = usePathname();
  const msg = sp.get("error");
  if (!msg) return null;
  const dismiss = () => {
    const next = new URLSearchParams(sp.toString());
    next.delete("error");
    router.replace(`${path}${next.size ? `?${next}` : ""}`, { scroll: false });
  };
  return (
    <div role="alert" className="sticky top-0 z-20 border-b border-danger/30 bg-danger/10 px-4 md:px-6 py-2.5 flex items-start gap-3 text-[13px]">
      <span className="flex-1 text-text">{msg}</span>
      <button onClick={dismiss} className="text-muted hover:text-text shrink-0" aria-label="Dismiss">Dismiss</button>
    </div>
  );
}
