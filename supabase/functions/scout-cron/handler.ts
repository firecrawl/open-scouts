import type { Scout } from "./types.ts";

type Claim = { status: string; execution_id?: string; cooldown_remaining?: number };

type Dependencies = {
  serviceKey: string | undefined;
  corsHeaders: Record<string, string>;
  getUser(token: string): Promise<string | null>;
  getScout(scoutId: string, userId: string | null, token: string): Promise<Scout | null>;
  claim(scoutId: string, runType: "manual" | "scheduled", userId: string | null): Promise<Claim>;
  dispatch(scout: Scout, executionId: string): void;
};

export function createScoutHandler(deps: Dependencies) {
  const json = (body: object, status: number) => new Response(JSON.stringify(body), {
    status,
    headers: { ...deps.corsHeaders, "Content-Type": "application/json" },
  });

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: deps.corsHeaders });
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const token = /^Bearer (.+)$/i.exec(req.headers.get("Authorization") ?? "")?.[1];
    if (!token || !deps.serviceKey) return json({ error: "Unauthorized" }, 401);

    const scheduled = token === deps.serviceKey;
    let userId: string | null = null;
    if (!scheduled) {
      userId = await deps.getUser(token);
      if (!userId) return json({ error: "Unauthorized" }, 401);
    }

    try {
      const body = await req.json();
      const scoutId = body?.scoutId;
      if (typeof scoutId !== "string" ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scoutId)) {
        return json({ error: "Valid scoutId is required" }, 400);
      }

      const scout = await deps.getScout(scoutId, userId, token);
      if (!scout || (userId && scout.user_id !== userId)) {
        return json({ error: "Scout not found" }, 404);
      }

      const result = await deps.claim(scoutId, scheduled ? "scheduled" : "manual", userId);
      if (result.status !== "accepted" || !result.execution_id) {
        if (result.status === "cooldown") {
          return json({
            error: `Please wait ${Math.ceil((result.cooldown_remaining ?? 0) / 60)} minutes before running this scout again`,
            cooldownRemaining: result.cooldown_remaining,
          }, 429);
        }
        if (result.status === "busy") return json({ error: "Scout execution already in progress" }, 409);
        return json({ error: "Scout is not ready to run" }, 400);
      }

      deps.dispatch(scout, result.execution_id);
      return json({ success: true, scoutId }, 202);
    } catch (error) {
      console.error("Unable to start scout:", error);
      return json({ error: "Unable to start scout" }, 500);
    }
  };
}
