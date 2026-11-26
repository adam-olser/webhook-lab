import { z } from 'zod';
import { select, type Queryable } from './query';

/** Opaque cursor on (time, id), newest first (rules §3.22). */
export function encodeCursor(time: string, id: string): string {
  return Buffer.from(JSON.stringify([time, id])).toString('base64url');
}
const cursorSchema = z.tuple([z.string(), z.string()]);
export function decodeCursor(c: string | undefined): [string, string] | undefined {
  if (!c) return undefined;
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(c, 'base64url').toString()));
  } catch {
    return undefined;
  }
}

export interface Page<T> {
  readonly items: T[];
  readonly nextCursor: string | null;
}

export async function page<S extends z.ZodType<{ id: string }>>(
  db: Queryable,
  schema: S,
  cols: string,
  table: string,
  timeCol: string,
  where: string,
  params: unknown[],
  limit: number,
  cursor: string | undefined,
  timeKey: 'receivedAt' | 'createdAt',
): Promise<Page<z.infer<S>>> {
  const c = decodeCursor(cursor);
  const args = [...params];
  let cursorSql = '';
  if (c) {
    args.push(c[0], c[1]);
    cursorSql = ` AND (${timeCol}, id) < ($${String(args.length - 1)}::timestamptz, $${String(args.length)}::uuid)`;
  }
  args.push(limit + 1);
  const rows = await select(
    db,
    schema,
    `SELECT ${cols} FROM ${table} WHERE ${where}${cursorSql}
     ORDER BY ${timeCol} DESC, id DESC LIMIT $${String(args.length)}`,
    args,
  );
  const items = rows.slice(0, limit);
  const last = items[items.length - 1] as Record<string, unknown> | undefined;
  const more = rows.length > limit && last !== undefined;
  return {
    items,
    nextCursor: more ? encodeCursor(String(last[timeKey]), String(last.id)) : null,
  };
}
