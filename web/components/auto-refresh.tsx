"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-render the server page every few seconds while something is still running. */
export function AutoRefresh({ when, ms = 5000 }: { when: boolean; ms?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!when) return;
    const i = setInterval(() => router.refresh(), ms);
    return () => clearInterval(i);
  }, [when, ms, router]);
  return null;
}
