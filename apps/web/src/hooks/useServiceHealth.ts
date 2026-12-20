import { useEffect, useState } from "react";

export type ServiceHealth =
  | { state: "checking" }
  | { state: "up"; detail: string }
  | { state: "down"; detail: string };

/** Pings the Node API's public health route: the local API through the Vite /api proxy, or the deployed API. */
export function useApiHealth(baseUrl: string = import.meta.env.VITE_API_BASE_URL ?? "/api"): ServiceHealth {
  const [health, setHealth] = useState<ServiceHealth>({ state: "checking" });

  useEffect(() => {
    const controller = new AbortController();
    setHealth({ state: "checking" });
    fetch(`${baseUrl}/health`, { signal: controller.signal })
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
  }, [baseUrl]);

  return health;
}
