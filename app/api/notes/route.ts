import { NextRequest, NextResponse } from 'next/server';
import { and, eq, desc, sql } from 'drizzle-orm';
import { getApiSession } from "@/lib/auth/api-session";
import { dbMinimal } from '@/lib/db-minimal';
import { notes } from '@/shared/schema-tables';
import { createHash } from 'node:crypto';

/**
 * A stable note id for a client draft: the same (user, draft key) always maps to the same UUID.
 * Creating a note is otherwise not idempotent — a retry after a request that failed in the
 * browser but succeeded on the server (slow server, dropped connection) made a duplicate note.
 */
function noteIdForDraft(userId: string, draftKey: string): string {
  const h = createHash('sha256').update(`note-draft:${userId}:${draftKey}`).digest('hex');
  // Format as an RFC 4122 v4-shaped UUID (the column is uuid).
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest) {
  try {
    const session = await getApiSession();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const user = session.user;

    const allNotes = await dbMinimal
      .select()
      .from(notes)
      .where(eq(notes.userId, user.id))
      .orderBy(desc(notes.updatedAt));

    return NextResponse.json({ success: true, data: allNotes || [] });
  } catch (error) {
    console.error('Error fetching notes:', error);

    // If it's a UUID error, return empty array instead of failing
    if (error && typeof error === 'object' && 'code' in error && error.code === '22P02') {
      return NextResponse.json({ success: true, data: [] });
    }

    return NextResponse.json({ success: false, error: 'Failed to fetch notes' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await getApiSession();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const userId = session.user.id;

    const body = await request.json();
    const { title, content, temporaryId } = body;

    // The client's draft id makes the create idempotent: a retry lands on the note it already made.
    const draftKey =
      typeof temporaryId === 'string' && temporaryId.length > 0 && temporaryId.length <= 100
        ? temporaryId
        : null;
    const id = draftKey ? noteIdForDraft(userId, draftKey) : undefined;

    const insertValues = {
      ...(id ? { id } : {}),
      userId,
      title: title || 'Untitled',
      content: content || { ops: [{ insert: '\n' }] }
    };

    const upsertSet = {
      title: sql`excluded.title`,
      content: sql`excluded.content`,
      updatedAt: new Date(),
    };

    // A repeat for the same draft updates that note with the (newer) content this retry carries,
    // instead of creating a second note. The id is derived from this user, so a conflict is
    // always this user's own draft.
    const [newNote] = id
      ? await dbMinimal
          .insert(notes)
          .values(insertValues)
          .onConflictDoUpdate({
            target: notes.id,
            set: upsertSet,
            where: eq(notes.userId, userId),
          })
          .returning()
      : await dbMinimal.insert(notes).values(insertValues).returning();

    if (newNote) return NextResponse.json({ success: true, data: newNote });
    return NextResponse.json({ success: false, error: 'Failed to create note' }, { status: 500 });
  } catch (error) {
    console.error('Error creating note:', error);

    if (error && typeof error === 'object' && 'code' in error && error.code === '22P02') {
      return NextResponse.json({ success: false, error: 'Invalid user ID format' }, { status: 400 });
    }

    return NextResponse.json({ success: false, error: 'Failed to create note' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const session = await getApiSession();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const userId = session.user.id;

    const body = await request.json();
    const { noteId, title, content } = body;

    if (!noteId) {
      return NextResponse.json({ success: false, error: 'Note ID is required' }, { status: 400 });
    }

    const updateValues = {
      title: title || 'Untitled',
      content: content || { ops: [{ insert: '\n' }] }
    } as const;

    const [updatedNote] = await dbMinimal
      .update(notes)
      .set(updateValues)
      .where(and(eq(notes.id, noteId), eq(notes.userId, userId)))
      .returning();

    if (!updatedNote) {
      return NextResponse.json({ success: false, error: 'Note not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: updatedNote });
  } catch (error) {
    console.error('Error updating note:', error);
    return NextResponse.json({ success: false, error: 'Failed to update note' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = await getApiSession();
    if (!session?.user) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const userId = session.user.id;

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'Note ID is required' }, { status: 400 });
    }

    await dbMinimal
      .delete(notes)
      .where(and(eq(notes.id, id), eq(notes.userId, userId)));

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting note:', error);
    return NextResponse.json({ success: false, error: 'Failed to delete note' }, { status: 500 });
  }
}
