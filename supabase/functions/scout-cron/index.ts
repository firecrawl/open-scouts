import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

import { corsHeaders } from "./constants.ts";
import { executeScoutAgent } from "./agent.ts";
import { createScoutHandler } from "./handler.ts";

const url = Deno.env.get("SUPABASE_URL");
const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

serve(createScoutHandler({
  serviceKey,
  corsHeaders,
  async getUser(token) {
    if (!url || !anonKey) return null;
    const { data: { user }, error } = await createClient(url, anonKey).auth.getUser(token);
    return error ? null : user?.id ?? null;
  },
  async getScout(scoutId, userId, token) {
    if (!url || !anonKey || !serviceKey) throw new Error("Supabase configuration missing");
    const client = userId
      ? createClient(url, anonKey, { global: { headers: { Authorization: `Bearer ${token}` } } })
      : createClient(url, serviceKey);
    const query = client.from("scouts").select("*").eq("id", scoutId);
    if (userId) query.eq("user_id", userId);
    const { data, error } = await query.single();
    return error ? null : data;
  },
  async claim(scoutId, runType, userId) {
    if (!url || !serviceKey) throw new Error("Supabase configuration missing");
    const client = createClient(url, serviceKey);
    const { data, error } = await client.rpc("claim_scout_execution", {
      p_scout_id: scoutId,
      p_run_type: runType,
      p_user_id: userId,
    });
    if (error) throw error;
    return data;
  },
  dispatch(scout, executionId) {
    if (!url || !serviceKey) throw new Error("Supabase configuration missing");
    const client = createClient(url, serviceKey);
    EdgeRuntime.waitUntil(executeScoutAgent(scout, client, executionId));
  },
}));
