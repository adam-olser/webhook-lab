import { z } from 'zod';

/**
 * Turns the committed OpenAPI document into a markdown page, so the API reference is always what
 * the API says it is. It reads only the parts of JSON Schema the API actually uses.
 */

interface Schema {
  /** A name, or several when a field may be null: `["string", "null"]`. */
  readonly type?: string | readonly string[] | undefined;
  readonly format?: string | undefined;
  readonly description?: string | undefined;
  readonly default?: unknown;
  readonly enum?: readonly unknown[] | undefined;
  readonly minimum?: number | undefined;
  readonly maximum?: number | undefined;
  readonly minLength?: number | undefined;
  readonly maxLength?: number | undefined;
  readonly maxItems?: number | undefined;
  readonly items?: Schema | undefined;
  readonly properties?: Readonly<Record<string, Schema>> | undefined;
  readonly required?: readonly string[] | undefined;
  readonly anyOf?: readonly Schema[] | undefined;
}

const schema: z.ZodType<Schema> = z.lazy(() =>
  z.object({
    type: z.union([z.string(), z.array(z.string())]).optional(),
    format: z.string().optional(),
    description: z.string().optional(),
    default: z.unknown().optional(),
    enum: z.array(z.unknown()).optional(),
    minimum: z.number().optional(),
    maximum: z.number().optional(),
    minLength: z.number().optional(),
    maxLength: z.number().optional(),
    maxItems: z.number().optional(),
    items: schema.optional(),
    properties: z.record(z.string(), schema).optional(),
    required: z.array(z.string()).optional(),
    anyOf: z.array(schema).optional(),
  }),
);

const content = z.object({ 'application/json': z.object({ schema }).optional() }).optional();
const operation = z.object({
  summary: z.string().optional(),
  parameters: z
    .array(
      z.object({
        name: z.string(),
        in: z.string(),
        required: z.boolean().optional(),
        schema,
      }),
    )
    .optional(),
  requestBody: z.object({ required: z.boolean().optional(), content }).optional(),
  responses: z
    .record(z.string(), z.object({ description: z.string().optional(), content }))
    .optional(),
});

export const openApiDocument = z.object({
  openapi: z.string(),
  info: z.object({ title: z.string(), version: z.string() }),
  paths: z.record(z.string(), z.record(z.string(), operation)),
});
export type OpenApiDocument = z.infer<typeof openApiDocument>;

const GROUP_TITLE: Record<string, string> = {
  sources: 'Sources',
  endpoints: 'Endpoints',
  events: 'Events',
  deliveries: 'Deliveries',
  stats: 'Stats',
  'api-keys': 'API keys',
  auth: 'Sign-in',
  sessions: 'Sessions',
};

const INTRO = `# API reference

Everything the dashboard does goes through this API. This page is generated from the API's own OpenAPI document (\`/api/v1/openapi.json\`), so it lists exactly what exists.

## Conventions

- **Base path.** Every route is under \`/api/v1\`.
- **Authentication.** Send \`authorization: Bearer <api key>\`. A browser that signed in to the dashboard uses its session cookie instead, and must also send the same-site headers the dashboard sends.
- **Errors.** A failure has the shape \`{"error": {"code": "VALIDATION_ERROR", "requestId": "..."}}\`, with \`details\` when a field is at fault. The code is stable; quote the \`requestId\` when asking about a failure.
- **Lists.** They take \`limit\` (1 to 200, default 50) and an opaque \`cursor\`, newest first. A response has \`items\` and a \`nextCursor\` that is \`null\` on the last page.
- **Ids and times.** Ids are UUIDs. Times are UTC, as ISO 8601 text.
- **Secrets.** A signing or verify secret and a new API key are returned once, when they are created or rotated.
- **Ingest.** Sending events to a source is not here; see [Sending events](03-sending-events.md).
`;

const code = (v: unknown): string => `\`${typeof v === 'string' ? v : JSON.stringify(v)}\``;

function range(s: Schema, lo: 'minimum' | 'minLength', hi: 'maximum' | 'maxLength'): string {
  const a = s[lo];
  const b = s[hi];
  const unit = lo === 'minLength' ? ' characters' : '';
  if (a !== undefined && b !== undefined) return `${String(a)} to ${String(b)}${unit}`;
  if (b !== undefined) return `up to ${String(b)}${unit}`;
  if (a !== undefined) return `at least ${String(a)}${unit}`;
  return '';
}

/** What a field is, in words. An empty schema is a time when its name says so (the API's times). */
function typeText(s: Schema, name: string): string {
  if (s.anyOf !== undefined) {
    const nullable = s.anyOf.some((p) => p.type === 'null');
    const rest = s.anyOf.filter((p) => p.type !== 'null').map((p) => typeText(p, name));
    return [...new Set(rest)].join(' or ') + (nullable ? ' or null' : '');
  }
  if (s.enum !== undefined) return `one of ${s.enum.map(code).join(', ')}`;
  if (s.type !== undefined && typeof s.type !== 'string') {
    const nullable = s.type.includes('null');
    const rest = s.type.filter((t) => t !== 'null').map((t) => typeText({ ...s, type: t }, name));
    return rest.join(' or ') + (nullable ? ' or null' : '');
  }
  if (s.type === undefined) return name.endsWith('At') ? 'string (time)' : 'any';
  if (s.type === 'array') {
    const inner =
      s.items === undefined
        ? 'any'
        : s.items.type === 'object'
          ? 'objects'
          : typeText(s.items, name);
    return `array of ${inner}${s.maxItems === undefined ? '' : `, at most ${String(s.maxItems)}`}`;
  }
  if (s.type === 'string') {
    if (s.format === 'uuid') return 'string (uuid)';
    if (s.format === 'date-time') return 'string (time)';
    const r = range(s, 'minLength', 'maxLength');
    return r === '' ? 'string' : `string, ${r}`;
  }
  if (s.type === 'integer' || s.type === 'number') {
    const r = range(s, 'minimum', 'maximum');
    return r === '' ? s.type : `${s.type}, ${r}`;
  }
  return s.type;
}

const escapeCell = (text: string): string => text.replaceAll('|', '\\|').replaceAll('\n', ' ');

function table(head: readonly string[], rows: readonly (readonly string[])[]): string {
  const line = (cells: readonly string[]) => `| ${cells.map(escapeCell).join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...rows.map(line)].join('\n');
}

/** One row per field, with the fields of nested objects and list items as `items[].id`. */
function fieldRows(s: Schema, prefix = '', depth = 0): string[][] {
  const required = new Set(s.required ?? []);
  return Object.entries(s.properties ?? {}).flatMap(([name, field]) => {
    const path = `${prefix}${name}`;
    const notes = [
      field.description ?? '',
      field.default === undefined ? '' : `default ${code(field.default)}`,
    ]
      .filter((n) => n !== '')
      .join('. ');
    const row = [`\`${path}\``, typeText(field, name), required.has(name) ? 'yes' : 'no', notes];
    const inner = field.type === 'array' ? field.items : field;
    const nested =
      depth < 2 && inner?.properties !== undefined
        ? fieldRows(inner, `${path}${field.type === 'array' ? '[]' : ''}.`, depth + 1)
        : [];
    return [row, ...nested];
  });
}

const METHOD_ORDER = ['get', 'post', 'put', 'patch', 'delete'];

function operationMarkdown(path: string, method: string, op: z.infer<typeof operation>): string {
  const out = [`### ${method.toUpperCase()} ${path}`, '', op.summary ?? ''];
  const params = op.parameters ?? [];
  if (params.length > 0) {
    out.push(
      '',
      '**Parameters**',
      '',
      table(
        ['Name', 'In', 'Type', 'Required', 'Description'],
        params.map((p) => [
          `\`${p.name}\``,
          p.in,
          typeText(p.schema, p.name),
          p.required === true ? 'yes' : 'no',
          p.schema.description ?? '',
        ]),
      ),
    );
  }
  const body = op.requestBody?.content?.['application/json']?.schema;
  if (body?.properties !== undefined)
    out.push(
      '',
      '**Request body** (`application/json`)',
      '',
      table(['Field', 'Type', 'Required', 'Notes'], fieldRows(body)),
    );
  for (const [status, response] of Object.entries(op.responses ?? {})) {
    if (!status.startsWith('2')) continue;
    const shape = response.content?.['application/json']?.schema;
    out.push('', `**Response** \`${status}\``);
    if (shape?.properties !== undefined)
      out.push('', table(['Field', 'Type', 'Present', 'Notes'], fieldRows(shape)));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n');
}

export function openApiToMarkdown(doc: OpenApiDocument): string {
  const groups = new Map<string, string[]>();
  for (const [path, item] of Object.entries(doc.paths)) {
    const key = path.replace(/^\/api\/v1\//, '').split('/')[0] ?? '';
    const methods = Object.keys(item).sort(
      (a, b) => METHOD_ORDER.indexOf(a) - METHOD_ORDER.indexOf(b),
    );
    for (const method of methods) {
      const op = item[method];
      if (op === undefined) continue;
      groups.set(key, [...(groups.get(key) ?? []), operationMarkdown(path, method, op)]);
    }
  }
  const sections = [...groups].map(
    ([key, ops]) =>
      `## ${GROUP_TITLE[key] ?? key.charAt(0).toUpperCase() + key.slice(1)}\n\n${ops.join('\n\n')}`,
  );
  return `${INTRO}\n${sections.join('\n\n')}\n`;
}
