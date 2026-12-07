import { NextRequest, NextResponse } from "next/server";
import { getApiSession } from "@/lib/auth/api-session";
import { getCoordinates } from "@/lib/weather-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Resolve a free-text location to a canonical place via Google Geocoding, so the
// Settings UI can validate + confirm a city before saving it (instead of storing a
// raw string that only fails silently later when the widget tries to fetch).
export async function GET(request: NextRequest) {
  const session = await getApiSession();
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const location = request.nextUrl.searchParams.get("location")?.trim().slice(0, 200);
  if (!location) {
    return NextResponse.json({ error: "Missing location" }, { status: 400 });
  }

  try {
    const coords = await getCoordinates(location);
    return NextResponse.json({
      data: { address: coords.formatted_address, lat: coords.lat, lng: coords.lng },
    });
  } catch {
    return NextResponse.json({ error: "Location not found" }, { status: 404 });
  }
}
