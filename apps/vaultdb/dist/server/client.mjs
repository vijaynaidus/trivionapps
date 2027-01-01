// Server-side client. Never ship a write-capable API key to a browser.
export class DBVaultClient {
  constructor({ baseUrl, apiKey, timeoutMs = 15000, retries = 2, fetch: transport = globalThis.fetch }) {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) throw new Error('Use HTTPS for DBVault.');
    if (url.username || url.password || url.search || url.hash) throw new Error('Use a base URL without credentials, query, or fragment.');
    if (!apiKey) throw new Error('DBVAULT_API_KEY is required.');
    if (!Number.isInteger(retries) || retries < 0 || retries > 5 || !Number.isInteger(timeoutMs) || timeoutMs < 1) throw new Error('Invalid retry/timeout settings.');
    this.baseUrl = url.origin + '/api/v1'; this.apiKey = apiKey; this.timeoutMs = timeoutMs; this.retries = retries; this.fetch = transport;
  }
  async request(path, { method = 'GET', body, etag, idempotencyKey, signal } = {}) {
    if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) throw new Error('Use an API-relative path.');
    const target = new URL(this.baseUrl + path);
    if (target.origin !== new URL(this.baseUrl).origin || !target.pathname.startsWith('/api/v1/')) throw new Error('API path escapes the API root.');
    const headers = { Authorization: 'Bearer ' + this.apiKey, Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (etag) headers['If-Match'] = etag;
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const retryable = method === 'GET' || (!!idempotencyKey && ['POST', 'PATCH', 'DELETE'].includes(method));
    for (let attempt = 0; ; attempt++) {
      let response, error;
      try {
        const timeout = AbortSignal.timeout(this.timeoutMs);
        response = await this.fetch(target.href, { method, headers, redirect: 'error', body: body === undefined ? undefined : JSON.stringify(body), signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        const data = await response.json();
        if (response.ok) return { data, etag: response.headers.get('ETag'), requestId: response.headers.get('X-Request-ID') };
        error = new Error(data.error?.message || data.error || 'DBVault request failed.');
        error.code = data.error?.code; error.status = response.status; error.requestId = data.request_id;
      } catch (cause) { error = cause; }
      if (signal?.aborted || !retryable || attempt >= this.retries || (response && ![429, 502, 503, 504].includes(response.status))) throw error;
      const retryAfter = Number(response?.headers.get('Retry-After')) || 0;
      await new Promise(resolve => setTimeout(resolve, Math.min(60000, Math.max(retryAfter * 1000, 250 * 2 ** attempt))));
    }
  }
  tablePath(database, table) { return '/databases/' + encodeURIComponent(database) + '/tables/' + encodeURIComponent(table); }
  async connect({ signal } = {}) {
    const health = await this.request('/health', { signal });
    const capabilities = await this.request('/meta', { signal });
    const databases = await this.request('/databases', { signal });
    return { health: health.data, capabilities: capabilities.data, databases: databases.data.databases };
  }
  databases(options) { return this.request('/databases', options); }
  tables(database, options) { return this.request('/databases/' + encodeURIComponent(database) + '/tables', options); }
  workspace(options) { return this.request('/workspace', options); }
  changes({ after = '0', limit = 100, signal } = {}) {
    return this.request('/changes?' + new URLSearchParams({ after: String(after), limit: String(limit) }), { signal });
  }
  async editSchema(edit, { signal } = {}) {
    const current = await this.workspace({ signal });
    if (!current.etag) throw new Error('Server did not return a revision. Refusing an unsafe schema write.');
    const state = structuredClone(current.data.state);
    const changed = edit(state);
    if (changed === false) return { data: { ok: true, unchanged: true }, etag: current.etag };
    return this.request('/workspace', { method: 'PUT', body: { state }, etag: current.etag, signal });
  }
  createDatabase(name, { ifNotExists = false, signal } = {}) {
    if (typeof name !== 'string' || !name.trim()) throw new Error('Database name is required.');
    return this.editSchema(state => {
      if (state.databases.some(d => d.name.toLowerCase() === name.toLowerCase())) {
        if (ifNotExists) return false;
        throw new Error('Database already exists.');
      }
      state.databases.push({ id: 'db_' + crypto.randomUUID(), name, tables: [] });
    }, { signal });
  }
  createTable(database, name, columns, { ifNotExists = false, signal } = {}) {
    if (typeof name !== 'string' || !name.trim() || !Array.isArray(columns) || !columns.length || columns.some(c => typeof c !== 'string' || !c.trim()) || new Set(columns.map(c => c.toLowerCase())).size !== columns.length) throw new Error('Provide a table name and unique column names.');
    return this.editSchema(state => {
      const db = state.databases.find(d => d.name === database);
      if (!db) throw new Error('Database does not exist.');
      const existing = db.tables.find(t => t.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        if (ifNotExists && JSON.stringify(existing.columns) === JSON.stringify(columns)) return false;
        throw new Error('Table already exists or has a different schema.');
      }
      db.tables.push({ id: 'tbl_' + crypto.randomUUID(), name, columns: [...columns], rows: [] });
    }, { signal });
  }
  async *importRows(database, table, source, { operationId, batchSize = 100, signal } = {}) {
    if (!operationId || typeof operationId !== 'string' || operationId.length > 150) throw new Error('Persist a unique operationId to safely resume this import.');
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new Error('Batch size must be 1 to 1000.');
    let batch = [], index = 0, processed = 0;
    const flush = async () => {
      const count = batch.length;
      const result = await this.insert(database, table, batch, { idempotencyKey: operationId + ':' + index, signal });
      processed += count;index++;batch = [];
      return { batch: index, processed, result: result.data };
    };
    for await (const row of source) {
      signal?.throwIfAborted();
      if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error('Import items must be row objects. Earlier batches may already be committed.');
      batch.push(row);
      if (batch.length === batchSize) yield await flush();
    }
    if (batch.length) yield await flush();
  }
  async *rows(database, table, { pageSize = 100, signal } = {}) {
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 500) throw new Error('Page size must be 1 to 500.');
    let offset = 0, revision = null;
    for (;;) {
      const page = await this.request(this.tablePath(database, table) + '?limit=' + pageSize + '&offset=' + offset, { signal });
      if (revision && page.etag !== revision) throw new Error('Workspace changed during pagination. Restart the read to avoid missing rows.');
      revision = page.etag;
      for (const row of page.data.rows) yield row;
      if (!page.data.pagination.has_more) return;
      if (!page.data.rows.length) throw new Error('Server returned an empty intermediate page.');
      offset += page.data.rows.length;
    }
  }
  insert(database, table, rows, { idempotencyKey = crypto.randomUUID(), signal } = {}) {
    return this.request(this.tablePath(database, table), { method: 'POST', body: { rows: Array.isArray(rows) ? rows : [rows] }, idempotencyKey, signal });
  }
  update(database, table, where, values, { idempotencyKey = crypto.randomUUID(), etag, signal } = {}) {
    if (!where || !Object.hasOwn(where, 'value')) throw new Error('An explicit selector value is required.');
    return this.request(this.tablePath(database, table) + '?' + new URLSearchParams({ where_column: where.column, where_value: String(where.value) }), { method: 'PATCH', body: { values }, idempotencyKey, etag, signal });
  }
  delete(database, table, where, { idempotencyKey = crypto.randomUUID(), etag, signal } = {}) {
    if (!where || !Object.hasOwn(where, 'value')) throw new Error('An explicit selector value is required.');
    return this.request(this.tablePath(database, table) + '?' + new URLSearchParams({ where_column: where.column, where_value: String(where.value) }), { method: 'DELETE', idempotencyKey, etag, signal });
  }
}
