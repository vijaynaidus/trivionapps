export function apiSpec(origin) {
  const ref = name => ({ $ref: '#/components/schemas/' + name });
  const json = schema => ({ 'application/json': { schema } });
  const parameter = (name, location, schema, required = false, description = undefined) => ({ name, in: location, required, schema, ...(description ? { description } : {}) });
  const resource = [parameter('database', 'path', { type: 'string' }, true), parameter('table', 'path', { type: 'string' }, true)];
  const idem = parameter('Idempotency-Key', 'header', { type: 'string', minLength: 1, maxLength: 200 }, false, 'Reuse only for the identical method, URL and JSON body.');
  const etag = required => parameter('If-Match', 'header', { type: 'string' }, required, 'Opaque ETag returned by a previous GET.');
  const errors = Object.fromEntries([400, 401, 403, 404, 409, 412, 413, 428, 429, 503].map(code => [code, { description: 'Request rejected or unavailable. Inspect error.code.', content: json(ref('Error')) }]));
  const operation = (summary, schema, extra = {}, status = '200') => ({ summary, responses: { [status]: { description: 'Success', content: json(schema), headers: { ETag: { schema: { type: 'string' }, description: 'Workspace revision, when applicable.' } } }, ...errors }, ...extra });
  const body = schema => ({ required: true, content: json(schema) });
  const selector = [parameter('where_column', 'query', { type: 'string' }, true), parameter('where_value', 'query', { type: 'string' }, true)];
  return {
    openapi: '3.1.0', info: { title: 'DBVault API', version: '1.2.0', description: 'Current workspace-document API. Not a native SQL database protocol. Workspace storage and request limits are 2 MB. Use API keys only from trusted servers.' },
    servers: [{ url: origin + '/api/v1' }], security: [{ bearerAuth: [] }],
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } }, schemas: {
      Scalar: { type: ['string', 'number', 'boolean', 'null'] },
      Row: { type: 'object', additionalProperties: ref('Scalar') },
      Table: { type: 'object', required: ['id', 'name', 'columns', 'rows'], properties: { id: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,128}$' }, name: { type: 'string', minLength: 1, maxLength: 128 }, columns: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'string' } }, rows: { type: 'array', items: { type: 'array', items: ref('Scalar') } } }, additionalProperties: true },
      Database: { type: 'object', required: ['id', 'name', 'tables'], properties: { id: { type: 'string' }, name: { type: 'string' }, tables: { type: 'array', items: ref('Table') } }, additionalProperties: true },
      State: { type: 'object', required: ['databases'], properties: { databases: { type: 'array', items: ref('Database') } }, additionalProperties: true },
      Workspace: { type: 'object', required: ['state'], properties: { state: ref('State'), updated_at: { type: ['string', 'null'] } } },
      Mutation: { type: 'object', required: ['ok', 'updated_at', 'revision'], properties: { ok: { const: true }, updated_at: { type: 'string', format: 'date-time' }, revision: { type: 'string' }, inserted: { type: 'integer' }, updated: { type: 'integer' }, deleted: { type: 'integer' }, request_id: { type: 'string' } } },
      Rows: { type: 'object', required: ['database', 'table', 'columns', 'rows', 'pagination'], properties: { database: { type: 'string' }, table: { type: 'string' }, columns: { type: 'array', items: { type: 'string' } }, rows: { type: 'array', items: ref('Row') }, pagination: { type: 'object', required: ['offset', 'limit', 'total', 'has_more'], properties: { offset: { type: 'integer' }, limit: { type: 'integer', minimum: 1, maximum: 500 }, total: { type: 'integer' }, has_more: { type: 'boolean' } } } } },
      Error: { type: 'object', required: ['error', 'request_id'], properties: { error: { type: 'object', required: ['code', 'message'], properties: { code: { type: 'string' }, message: { type: 'string' } } }, request_id: { type: 'string' } } },
      Change: { type: 'object', required: ['sequence', 'id', 'operation', 'created_at'], properties: { sequence: { type: 'integer' }, id: { type: 'string' }, operation: { type: 'string' }, database_name: { type: 'string' }, table_name: { type: 'string' }, affected: { type: 'integer' }, metadata: { type: 'object' }, created_at: { type: 'string', format: 'date-time' } } }
    } },
    paths: {
      '/health': { get: operation('Check database connectivity', { type: 'object', properties: { status: { const: 'ok' }, service: { const: 'dbvault' } } }, { security: [] }) },
      '/meta': { get: operation('Read API limits and capabilities', { type: 'object', properties: { api_version: { type: 'string' }, capabilities: { type: 'array', items: { type: 'string' } }, limits: { type: 'object', additionalProperties: { type: 'integer' } } } }) },
      '/workspace': { get: operation('Read the account workspace and revision', ref('Workspace')), put: operation('Replace databases with conflict protection', ref('Mutation'), { parameters: [etag(true)], requestBody: body(ref('Workspace')) }) },
      '/databases': { get: operation('List databases', { type: 'object', properties: { databases: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, tables: { type: 'integer' }, rows: { type: 'integer' } } } } } }) },
      '/databases/{database}/tables': { get: operation('List tables', { type: 'object', properties: { database: { type: 'string' }, tables: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, columns: { type: 'array', items: { type: 'string' } }, rows: { type: 'integer' } } } } } }, { parameters: [resource[0]] }) },
      '/databases/{database}/tables/{table}': {
        get: operation('Read one page; _row_index is not a stable record ID', ref('Rows'), { parameters: [...resource, parameter('limit', 'query', { type: 'integer', minimum: 1, maximum: 500, default: 100 }), parameter('offset', 'query', { type: 'integer', minimum: 0, default: 0 }), parameter('filter', 'query', { type: 'string' }), parameter('filter_value', 'query', { type: 'string' }), parameter('sort', 'query', { type: 'string' }), parameter('order', 'query', { type: 'string', enum: ['asc', 'desc'] })] }),
        post: operation('Insert records with atomic idempotency', ref('Mutation'), { parameters: [...resource, idem, etag(false)], requestBody: body({ oneOf: [ref('Row'), { type: 'object', required: ['rows'], properties: { rows: { type: 'array', minItems: 1, maxItems: 1000, items: ref('Row') } } }] }) }, '201'),
        patch: operation('Update matching records', ref('Mutation'), { parameters: [...resource, ...selector, idem, etag(false)], requestBody: body({ type: 'object', required: ['values'], properties: { values: ref('Row') } }) }),
        delete: operation('Delete matching records', ref('Mutation'), { parameters: [...resource, ...selector, idem, etag(false)] })
      },
      '/changes': { get: operation('Read committed changes using sequence cursors', { type: 'object', properties: { events: { type: 'array', items: ref('Change') }, cursor: { type: 'string', pattern: '^[0-9]+$' }, cursor_version: { const: 2 }, has_more: { type: 'boolean' } } }, { parameters: [parameter('after', 'query', { type: 'string', pattern: '^[0-9]+$', default: '0' }, false, 'Version 2 sequence cursor. Legacy timestamp cursors are rejected. Reset after restoring/rebuilding the entire database.'), parameter('limit', 'query', { type: 'integer', minimum: 1, maximum: 500 })] }) },
      '/analytics': { get: operation('Read the last 24 hours of usage', { type: 'object', properties: { window: { const: '24h' }, requests: { type: 'array', items: { type: 'object', properties: { method: { type: 'string' }, status: { type: 'integer' }, count: { type: 'integer' } } } }, changes: { type: 'array', items: { type: 'object', properties: { operation: { type: 'string' }, count: { type: 'integer' }, affected: { type: 'integer' } } } } } }) }
    }
  };
}
