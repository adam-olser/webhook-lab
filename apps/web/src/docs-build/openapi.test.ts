import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { openApiDocument, openApiToMarkdown, type OpenApiDocument } from './openapi';
import { parseDocs, renderPage } from './render';

const spec: OpenApiDocument = {
  openapi: '3.1.0',
  info: { title: 'Webhook Lab API', version: '1.0.0' },
  paths: {
    '/api/v1/sources': {
      post: {
        summary: 'Create a source',
        parameters: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string', minLength: 1, maxLength: 200 },
                  signed: { default: false, type: 'boolean' },
                },
                required: ['name'],
              },
            },
          },
        },
        responses: {
          '201': {
            description: 'OK',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    createdAt: {},
                    archivedAt: { anyOf: [{}, { type: 'null' }] },
                    verifySecret: { type: 'string' },
                  },
                  required: ['id', 'createdAt', 'archivedAt'],
                },
              },
            },
          },
          default: { description: 'Error' },
        },
      },
      get: {
        summary: 'List sources',
        parameters: [
          {
            name: 'limit',
            in: 'query',
            required: true,
            schema: { default: 50, type: 'integer', minimum: 1, maximum: 200 },
          },
          { name: 'cursor', in: 'query', required: false, schema: { type: 'string' } },
          {
            name: 'types',
            in: 'query',
            required: false,
            schema: {
              description: 'event types, repeated or comma separated',
              type: 'array',
              items: { type: 'string' },
            },
          },
          {
            name: 'result',
            in: 'query',
            required: false,
            schema: { type: 'string', enum: ['delivered', 'failed'] },
          },
        ],
        responses: {
          '200': {
            description: 'OK',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    items: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: { id: { type: 'string' } },
                        required: ['id'],
                      },
                    },
                    nextCursor: { anyOf: [{ type: 'string' }, { type: 'null' }] },
                  },
                  required: ['items', 'nextCursor'],
                },
              },
            },
          },
        },
      },
    },
    '/api/v1/sources/{id}/rotate-secret': {
      post: {
        summary: 'Rotate the verify secret',
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: { '200': { description: 'OK' } },
      },
    },
    '/api/v1/events': {
      get: { summary: 'List events', parameters: [], responses: { '200': { description: 'OK' } } },
    },
  },
};

describe('openApiToMarkdown', () => {
  const md = openApiToMarkdown(spec);

  it('starts with the title and how to authenticate, page and read errors', () => {
    expect(md.startsWith('# API reference')).toBe(true);
    expect(md).toContain('authorization: Bearer');
    expect(md).toContain('nextCursor');
    expect(md).toContain('"requestId"');
  });

  it('groups operations by what they work on, in the order they appear', () => {
    const headings = [...md.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(headings).toEqual(['Conventions', 'Sources', 'Events']);
    // rotate-secret is a sources route: it stays under Sources, not in a group of its own
    expect(md.indexOf('rotate-secret')).toBeLessThan(md.indexOf('## Events'));
  });

  it('gives every operation a heading with its method and path, and its summary', () => {
    expect(md).toContain('### POST /api/v1/sources');
    expect(md).toContain('### GET /api/v1/sources');
    expect(md).toContain('### POST /api/v1/sources/{id}/rotate-secret');
    expect(md).toContain('Create a source');
  });

  it('lists parameters with where they go, whether they are needed, and their limits', () => {
    expect(md).toMatch(/\| `limit` \| query \| integer, 1 to 200 \| yes \|/);
    expect(md).toMatch(/\| `cursor` \| query \| string \| no \|/);
    expect(md).toMatch(/\| `id` \| path \| string \(uuid\) \| yes \|/);
    expect(md).toMatch(/\| `result` \| query \| one of `delivered`, `failed` \| no \|/);
    expect(md).toContain('event types, repeated or comma separated');
  });

  it('describes a JSON body field by field', () => {
    expect(md).toContain('**Request body** (`application/json`)');
    expect(md).toMatch(/\| `name` \| string, 1 to 200 characters \| yes \|/);
    expect(md).toMatch(/\| `signed` \| boolean \| no \| default `false`/);
  });

  it('describes the response by status, including the fields of list items', () => {
    expect(md).toContain('**Response** `201`');
    expect(md).toMatch(/\| `id` \| string \| yes \|/);
    expect(md).toMatch(/\| `items\[\]\.id` \| string \| yes \|/);
    expect(md).toMatch(/\| `nextCursor` \| string or null \| yes \|/);
  });

  it('calls a time a time, and does not print an empty schema as nothing', () => {
    expect(md).toMatch(/\| `createdAt` \| string \(time\) \| yes \|/);
    expect(md).toMatch(/\| `archivedAt` \| string \(time\) or null \| yes \|/);
    expect(md).not.toMatch(/undefined|\[object Object\]/);
  });

  it('notes a field that may be missing', () => {
    expect(md).toMatch(/\| `verifySecret` \| string \| no \|/);
  });
});

describe('the real document', () => {
  const real = openApiDocument.parse(
    JSON.parse(
      readFileSync(fileURLToPath(new URL('../../../api/openapi.json', import.meta.url)), 'utf8'),
    ),
  );
  const md = openApiToMarkdown(real);

  it('has a heading for every operation in it', () => {
    for (const [path, item] of Object.entries(real.paths))
      for (const method of Object.keys(item))
        expect(md).toContain(`### ${method.toUpperCase()} ${path}`);
  });

  it('prints nothing that is not text, and renders as a docs page', () => {
    expect(md).not.toMatch(/undefined|\[object Object\]|\$ref/);
    const pages = parseDocs([{ file: '07-api-reference.md', markdown: md }]);
    const html = renderPage(
      pages[0] ??
        (() => {
          throw new Error('no page');
        })(),
      pages,
      undefined,
    );
    expect(html).toContain('<title>API reference · Webhook Lab docs</title>');
    expect(html).not.toMatch(/<script/i);
  });
});
