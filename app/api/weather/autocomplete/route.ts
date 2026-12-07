import { NextRequest, NextResponse } from "next/server";
import { getApiSession } from "@/lib/auth/api-session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// City typeahead via Google Places API (New). Returns suggestion descriptions for
// the Settings location field; selection is resolved to coordinates by the geocode
// route, so no Place Details call (and no session token) is needed here.
export async function GET(request: NextRequest) {
  const session = await getApiSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const q = request.nextUrl.searchParams.get("q")?.trim().slice(0, 200);
  if (!q || q.length < 2) {
    return NextResponse.json({ data: [] });
  }

  const apiKey = process.env.GOOGLE_MAPS_API_KEY;
  if (!apiKey) {
    return NextResponse.json({ error: "GOOGLE_MAPS_API_KEY is not set" }, { status: 500 });
  }

  try {
    const res = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey },
      // "(cities)" restricts to localities/administrative areas — what we want here.
      body: JSON.stringify({ input: q, includedPrimaryTypes: ["(cities)"] }),
    });
    if (!res.ok) return NextResponse.json({ data: [] });
    const data = await res.json();
    const suggestions = (data.suggestions || [])
      .map((s: { placePrediction?: { text?: { text?: string }; placeId?: string } }) => ({
        description: s.placePrediction?.text?.text,
        placeId: s.placePrediction?.placeId,
      }))
      .filter((s: { description?: string }) => !!s.description)
      .slice(0, 6);
    return NextResponse.json({ data: suggestions });
  } catch {
    return NextResponse.json({ data: [] });
  }
}
