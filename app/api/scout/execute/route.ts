import { NextResponse } from "next/server";
import {
  createServerSupabaseClient,
} from "@/lib/supabase/server";

export async function POST(req: Request) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { scoutId } = await req.json();

    if (typeof scoutId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(scoutId)) {
      return NextResponse.json(
        { error: "Valid scoutId is required" },
        { status: 400 },
      );
    }

    const { data: scout, error: scoutError } = await supabase
      .from("scouts")
      .select("id")
      .eq("id", scoutId)
      .eq("user_id", user.id)
      .single();

    if (scoutError || !scout) {
      return NextResponse.json(
        { error: "Scout not found or unauthorized" },
        { status: 403 },
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const { data: session } = await supabase.auth.getSession();
    const accessToken = session.session?.access_token;

    if (!supabaseUrl || !accessToken) {
      return NextResponse.json(
        { error: "Session unavailable" },
        { status: 500 },
      );
    }

    const response = await fetch(`${supabaseUrl}/functions/v1/scout-cron`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ scoutId }),
    });

    const result = await response.json();
    if (!response.ok) {
      return NextResponse.json(result, { status: response.status });
    }

    return NextResponse.json({
      success: true,
      message: "Scout execution triggered",
      scoutId,
    });
  } catch (error) {
    console.error("[scout/execute] Error triggering scout execution:", error);
    return NextResponse.json({ error: "Unable to trigger scout" }, { status: 500 });
  }
}
