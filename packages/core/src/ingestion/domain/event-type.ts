/** Header first, then `$.type` of a JSON object payload. Filters match this exactly. */
export function extractEventType(
  headers: Readonly<Record<string, string | undefined>>,
  payload: unknown,
): string | undefined {
  const header = headers['webhook-event-type'];
  if (header !== undefined && header !== '') return header;
  if (typeof payload === 'object' && payload !== null && 'type' in payload) {
    const t = payload.type;
    return typeof t === 'string' && t !== '' ? t : undefined;
  }
  return undefined;
}
