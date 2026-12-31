type Dependencies = {
  corsHeaders: Record<string, string>;
  resendApiKey: string | undefined;
  getUser(token: string): Promise<string | null>;
  getUserById(userId: string): Promise<{ email?: string | null } | null>;
  sendEmail(to: string): Promise<Response>;
};

export function createSendTestEmailHandler(deps: Dependencies) {
  const json = (body: object, status: number) => new Response(JSON.stringify(body), {
    status,
    headers: { ...deps.corsHeaders, "Content-Type": "application/json" },
  });

  return async (req: Request): Promise<Response> => {
    // Handle CORS preflight
    if (req.method === "OPTIONS") return new Response("ok", { headers: deps.corsHeaders });

    try {
      const token = /^Bearer (.+)$/i.exec(req.headers.get("Authorization") ?? "")?.[1];
      if (!token) return json({ error: "Unauthorized" }, 401);

      const callerId = await deps.getUser(token);
      if (!callerId) return json({ error: "Unauthorized" }, 401);

      if (!deps.resendApiKey) {
        return json({
          error: "RESEND_API_KEY not configured in Supabase secrets. Please run: npx supabase secrets set RESEND_API_KEY=your_key",
        }, 400);
      }

      // Get userId from request body
      const body = await req.json().catch(() => ({}));
      const { userId } = body;

      if (!userId) return json({ error: "userId is required" }, 400);
      if (userId !== callerId) return json({ error: "Forbidden" }, 403);

      const user = await deps.getUserById(userId);
      if (!user) return json({ error: "User not found" }, 404);

      if (!user.email) {
        return json({ error: "Your account doesn't have an email address configured." }, 400);
      }

      console.log(`Sending test email to: ${user.email}`);
      return await deps.sendEmail(user.email);
    } catch (error: any) {
      console.error("Error in send-test-email:", error);
      return json({ error: error.message }, 500);
    }
  };
}
