export class StorageError extends Error {
  constructor(code, message, status = 400) {
    super(message); this.code = code; this.status = status;
  }
}

export const MAX_BYTES = 2 * 1024 * 1024;
export async function readJson(request, maxBytes = MAX_BYTES) {
  if (!request.body) throw new StorageError('invalid_json', 'A JSON body is required.');
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new StorageError('payload_too_large', 'Request exceeds the 2 MB limit.', 413);
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new StorageError('invalid_json', 'Send valid UTF-8 JSON.'); }
}

const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const name = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 128 && !/[\x00-\x1f]/.test(value);
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const fail = message => { throw new StorageError('invalid_workspace', message); };
export function validateWorkspace(state) {
  if (!object(state) || !Array.isArray(state.databases)) fail('Workspace databases must be an array.');
  const unique = (items, label) => {
    if (new Set(items.map(x => String(x).toLowerCase())).size !== items.length) fail(label + ' must be unique.');
  };
  unique(state.databases.map(d => d?.id), 'Database IDs');
  unique(state.databases.map(d => d?.name), 'Database names');
  for (const database of state.databases) {
    if (!object(database) || !identifier(database.id) || !name(database.name) || !Array.isArray(database.tables)) fail('Each database needs a safe ID, name, and tables.');
    unique(database.tables.map(t => t?.id), 'Table IDs');
    unique(database.tables.map(t => t?.name), 'Table names');
    for (const table of database.tables) {
      if (!object(table) || !identifier(table.id) || !name(table.name) || !Array.isArray(table.columns) || !table.columns.length || !table.columns.every(name) || !Array.isArray(table.rows)) fail('Each table needs a safe ID, name, columns, and rows.');
      unique(table.columns, 'Column names');
      if (table.columns.some(c => ['_row_index', '__proto__', 'constructor', 'prototype'].includes(c))) fail('The table contains a reserved column name.');
      for (const row of table.rows) {
        if (!Array.isArray(row) || row.length !== table.columns.length) fail('Every row must match the table column count.');
        for (const value of row) if ((typeof value === 'number' && !Number.isFinite(value)) || (value !== null && !['string', 'number', 'boolean'].includes(typeof value))) fail('Cells must be finite JSON scalar values or null.');
      }
    }
  }
  if (new TextEncoder().encode(JSON.stringify(state)).length > MAX_BYTES) throw new StorageError('workspace_too_large', 'This workspace exceeds the current 2 MB uncompressed limit. Export or split it before writing.', 413);
  return state;
}

export async function digest(value) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))].map(x => x.toString(16).padStart(2, '0')).join('');
}
export async function revision(record) { return record ? '"' + await digest(record.state_json + '\n' + record.updated_at) + '"' : '"empty"'; }
export function requireRevision(request, current) {
  const supplied = request.headers.get('If-Match');
  if (!supplied) throw new StorageError('precondition_required', 'Read the workspace and send its ETag in If-Match.', 428);
  if (supplied !== current) throw new StorageError('write_conflict', 'Another tab or application changed this workspace. Reload before writing. Your changes were not applied.', 412);
}

export async function commitWorkspace({ db, owner, record, state, encode, actor = owner, operation = 'workspace.replace', resource = '/api/workspace', requestId = crypto.randomUUID(), keyId = '', database = '', table = '', affected = 0, idempotency = null }) {
  validateWorkspace(state);
  // A server-generated nonce makes each commit distinguishable, including identical writes in the same millisecond.
  const persisted = { ...state, storageRevision: crypto.randomUUID() };
  delete persisted.authenticated; delete persisted.account; delete persisted.result; delete persisted.transactionSnapshot;
  const stored = await encode(JSON.stringify(persisted)), now = new Date().toISOString();
  if (new TextEncoder().encode(stored).length > MAX_BYTES) throw new StorageError('workspace_too_large', 'Compressed storage exceeds the current 2 MB limit. No data was changed.', 413);
  const etag = await revision({ state_json: stored, updated_at: now });
  const payload = { ok: true, updated_at: now, revision: etag, ...(idempotency?.payload || {}) };
  const gate = ' WHERE EXISTS (SELECT 1 FROM dbvault_workspaces WHERE owner_email=? AND state_json=?)';
  const statements = [];
  if (record) statements.push(db.prepare('UPDATE dbvault_workspaces SET state_json=?,updated_at=? WHERE owner_email=? AND state_json=? AND updated_at=?').bind(stored, now, owner, record.state_json, record.updated_at));
  else statements.push(db.prepare('INSERT INTO dbvault_workspaces (id,owner_email,state_json,updated_at) VALUES (?,?,?,?) ON CONFLICT(owner_email) DO NOTHING').bind('ws_' + crypto.randomUUID(), owner, stored, now));
  if (record) statements.push(db.prepare('INSERT INTO dbvault_snapshots (id,owner_email,label,state_json,created_at) SELECT ?,?,?,?,?' + gate).bind('auto_' + crypto.randomUUID(), owner, '[auto] ' + operation, record.state_json, now, owner, stored));
  statements.push(db.prepare('INSERT INTO dbvault_audit_events (id,owner_email,actor,action,resource,request_id,created_at) SELECT ?,?,?,?,?,?,?' + gate).bind('audit_' + crypto.randomUUID(), owner, actor, operation, resource, requestId, now, owner, stored));
  statements.push(db.prepare('INSERT INTO dbvault_change_events (id,owner_email,key_id,operation,database_name,table_name,affected,metadata_json,request_id,created_at) SELECT ?,?,?,?,?,?,?,?,?,?' + gate).bind('chg_' + crypto.randomUUID(), owner, keyId, operation, database, table, affected, JSON.stringify({ revision: etag }), requestId, now, owner, stored));
  if (idempotency) statements.push(db.prepare('INSERT INTO dbvault_idempotency (key_id,idempotency_key,response_json,created_at) SELECT ?,?,?,?' + gate).bind(keyId, idempotency.key, JSON.stringify({ fingerprint: idempotency.fingerprint, payload, status: idempotency.status }), now, owner, stored));
  // Retention only removes automatic snapshots; manual restore points are never evicted by writes.
  statements.push(db.prepare("DELETE FROM dbvault_snapshots WHERE owner_email=? AND id GLOB 'auto_*' AND id NOT IN (SELECT id FROM dbvault_snapshots WHERE owner_email=? AND id GLOB 'auto_*' ORDER BY created_at DESC,rowid DESC LIMIT 20) AND EXISTS (SELECT 1 FROM dbvault_workspaces WHERE owner_email=? AND state_json=?)").bind(owner, owner, owner, stored));
  const results = await db.batch(statements);
  if (!results[0].meta?.changes) throw new StorageError('write_conflict', 'The workspace changed during this request. No changes were committed.', 409);
  return { payload, etag };
}

export async function replay(db, keyId, key, fingerprint) {
  if (!key) return null;
  if (key.length > 200) throw new StorageError('invalid_idempotency_key', 'Idempotency-Key must be at most 200 characters.');
  const record = await db.prepare('SELECT response_json FROM dbvault_idempotency WHERE key_id=? AND idempotency_key=?').bind(keyId, key).first();
  if (!record) return null;
  const cached = JSON.parse(record.response_json);
  if (cached.fingerprint !== fingerprint) throw new StorageError('idempotency_conflict', 'This key was already used for another request. Use a new key.', 409);
  return cached;
}

export function integer(value, fallback, max, min = 0) {
  if (value === null || value === '') return fallback;
  if (!/^\d+$/.test(String(value)) || !Number.isSafeInteger(Number(value)) || Number(value) < min || Number(value) > max) throw new StorageError('invalid_pagination', 'Pagination must use integers within the documented range.');
  return Number(value);
}

export async function admitRequest(db, key, request, requestId) {
  const now = new Date().toISOString(), since = new Date(Date.now() - 60000).toISOString();
  const id = 'use_' + crypto.randomUUID();
  const result = await db.prepare('INSERT INTO dbvault_api_usage (id,key_id,method,path,status,request_id,created_at) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM dbvault_api_usage WHERE key_id=? AND created_at>=?) < ?').bind(id, key.id, request.method, new URL(request.url).pathname, 0, requestId, now, key.id, since, Number(key.rate_limit_per_minute)).run();
  return result.meta?.changes ? id : null;
}
