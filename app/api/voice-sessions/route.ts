import { NextRequest, NextResponse } from "next/server";
import { getApiSession } from "@/lib/auth/api-session";
import { pgClient } from "@/lib/db-minimal";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A heartbeat older than this means the recording client went away (closed/crashed), so the
// session is treated as gone — mirrors the Web Lock auto-release used for same-origin liveness.
const STALE_MS = 15_000;

// Raw SQL via the service-role pooled client (db-minimal): the table is under the deny-all
// lockdown (RLS on, grants revoked), so only this connection reaches it. `postgres.camel`
// transforms returned columns to camelCase (noteId, lastHeartbeat, …).

/** GET — the caller's active recording session, or null if none / stale. */
export async function GET() {
  const session = await getApiSession();
  if (!session?.user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    // postgres-js (this pooled config) won't accept a Date param — pass an ISO string and cast.
    const cutoff = new Date(Date.now() - STALE_MS).toISOString();
    const rows = await pgClient`
      SELECT user_id, note_id, title, started_at, last_heartbeat, duration, paused, command, insert_index
      FROM voice_sessions
      WHERE user_id = ${session.user.id} AND last_heartbeat > ${cutoff}::timestamptz
      LIMIT 1`;
    return NextResponse.json({ success: true, data: rows[0] ?? null });
  } catch (error) {
    console.error("Error reading voice session:", error);
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}

/** PUT — the recording client upserts its live state (heartbeat). Returns the stored row,
 *  including any `command` another client has queued (finish / discard). */
export async function PUT(request: NextRequest) {
  const session = await getApiSession();
  if (!session?.user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json();
    const noteId = typeof body?.noteId === "string" ? body.noteId : null;
    if (!noteId) {
      return NextResponse.json({ success: false, error: "noteId required" }, { status: 400 });
    }
    const title = typeof body?.title === "string" ? body.title : null;
    const duration = Number.isFinite(body?.duration) ? Math.floor(body.duration) : 0;
    const paused = !!body?.paused;
    const insertIndex = Number.isFinite(body?.insertIndex) ? Math.floor(body.insertIndex) : null;
    const rows = await pgClient`
      INSERT INTO voice_sessions (user_id, note_id, title, duration, paused, insert_index, started_at, last_heartbeat)
      VALUES (${session.user.id}, ${noteId}, ${title}, ${duration}, ${paused}, ${insertIndex}, now(), now())
      ON CONFLICT (user_id) DO UPDATE SET
        note_id = EXCLUDED.note_id,
        title = EXCLUDED.title,
        duration = EXCLUDED.duration,
        paused = EXCLUDED.paused,
        insert_index = EXCLUDED.insert_index,
        last_heartbeat = now()
      RETURNING user_id, note_id, title, started_at, last_heartbeat, duration, paused, command, insert_index`;
    return NextResponse.json({ success: true, data: rows[0] ?? null });
  } catch (error) {
    console.error("Error upserting voice session:", error);
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}

/** POST — another client queues a command for the recording client: 'finish' or 'discard'. */
export async function POST(request: NextRequest) {
  const session = await getApiSession();
  if (!session?.user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    const body = await request.json();
    const command =
      body?.command === "finish" || body?.command === "discard" ? body.command : null;
    if (!command) {
      return NextResponse.json({ success: false, error: "invalid command" }, { status: 400 });
    }
    await pgClient`UPDATE voice_sessions SET command = ${command} WHERE user_id = ${session.user.id}`;
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error commanding voice session:", error);
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}

/** DELETE — clear the session (recording stopped, transcribed, or discarded). */
export async function DELETE() {
  const session = await getApiSession();
  if (!session?.user) {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  try {
    await pgClient`DELETE FROM voice_sessions WHERE user_id = ${session.user.id}`;
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error clearing voice session:", error);
    return NextResponse.json({ success: false, error: "Failed" }, { status: 500 });
  }
}
