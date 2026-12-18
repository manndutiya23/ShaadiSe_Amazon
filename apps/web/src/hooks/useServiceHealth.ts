import { useEffect, useState } from "react";

export type ServiceHealth =
  | { state: "checking" }
  | { state: "up"; detail: string }
  | { state: "down"; detail: string };

/** Pings the local Node API health route through the Vite /api proxy. */
export function useApiHealth(): ServiceHealth {
  const [health, setHealth] = useState<ServiceHealth>({ state: "checking" });

  useEffect(() => {
    const controller = new AbortController();
    fetch(`${import.meta.env.VITE_API_BASE_URL ?? "/api"}/health`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`API returned HTTP ${response.status}`);
        const body = (await response.json()) as { service?: string };
        setHealth({ state: "up", detail: body.service ?? "API connected" });
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        setHealth({ state: "down", detail: error instanceof Error ? error.message : "API unavailable" });
      });
    return () => controller.abort();
  }, []);

  return health;
}
