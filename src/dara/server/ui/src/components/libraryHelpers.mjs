// Pure helpers for the reference CIF library and the Materials Project key status.

/** Option text for a library CIF: "{formula} (SG {n}) — {filename}". */
export function libraryOptionText(item) {
  const formula = item?.formula || 'Unknown formula';
  const group = item?.spacegroup_number == null ? 'SG ?' : `SG ${item.spacegroup_number}`;
  return `${formula} (${group}) — ${item?.filename ?? ''}`;
}

/** One line per validation message, for tooltips. */
export function validationText(validation) {
  return (Array.isArray(validation) ? validation : [])
    .map(entry => (typeof entry === 'string' ? entry : entry?.message))
    .filter(Boolean)
    .join('\n');
}

const DEFAULT_KEY_HINT = 'Set your API key in Settings › Materials Project API key…';
const DEFAULT_API = typeof process !== 'undefined' && process.env?.NODE_ENV === 'production'
  ? '/api'
  : 'http://localhost:8001/api';

/** Tag descriptor for /api/mp-key/status, or ``null`` when the status is unavailable. */
export function mpKeyTag(status) {
  if (!status || typeof status !== 'object') return null;
  const hint = typeof status.key_hint === 'string' && status.key_hint.trim()
    ? status.key_hint.trim()
    : DEFAULT_KEY_HINT;
  if (status.configured === false) {
    return {
      text: 'MP key not configured',
      color: 'orange',
      tooltip: hint,
    };
  }
  if (status.valid === true) return { text: 'MP key valid', color: 'green', tooltip: null };
  if (status.valid === false) {
    return {
      text: 'MP key rejected',
      color: 'red',
      tooltip: [status.error, hint].filter(Boolean).join(' '),
    };
  }
  return {
    text: 'MP key not verified',
    color: 'default',
    tooltip: status.error || 'The key could not be checked (offline?).',
  };
}

/** Error text from a failed response whose body may be ``{detail: string | {message}}``. */
export async function responseDetailText(response) {
  let detail = `Request failed (HTTP ${response.status})`;
  try {
    const body = await response.json();
    const value = body?.detail;
    if (typeof value === 'string') detail = value;
    else if (value && typeof value.message === 'string') detail = value.message;
    else if (typeof body?.message === 'string') detail = body.message;
  } catch (_) {
    // Keep the HTTP status when the body is not JSON.
  }
  return detail;
}

/**
 * Upload one or more CIF files to the reference library (reusing 409 duplicates by id).
 * Returns ``{ ids, added, reused, errors }``.
 */
export async function uploadLibraryCifs(files, { note = '', api = DEFAULT_API, fetchImpl = fetch } = {}) {
  const list = (Array.isArray(files) ? files : Array.from(files || []))
    .map(item => item?.originFileObj || item)
    .filter(Boolean);
  const ids = [];
  const added = [];
  const reused = [];
  const errors = [];
  for (const file of list) {
    const filename = file.name || 'reference.cif';
    try {
      const body = new FormData();
      body.append('file', file);
      body.append('note', note || '');
      const response = await fetchImpl(`${api}/reference-cifs`, { method: 'POST', body });
      if (response.status === 409) {
        const conflict = await response.json().catch(() => ({}));
        const detail = conflict?.detail && typeof conflict.detail === 'object' ? conflict.detail : conflict;
        const conflictId = detail?.id || conflict?.id;
        const conflictMsg = detail?.message || conflict?.message || 'This CIF is already in the library.';
        if (conflictId) {
          if (!ids.includes(conflictId)) ids.push(conflictId);
          reused.push({ id: conflictId, filename, message: conflictMsg });
          continue;
        }
        errors.push({ filename, message: conflictMsg });
        continue;
      }
      if (!response.ok) {
        errors.push({ filename, message: await responseDetailText(response) });
        continue;
      }
      const item = await response.json().catch(() => ({}));
      if (item?.id) {
        if (!ids.includes(item.id)) ids.push(item.id);
        added.push(item);
      }
    } catch (err) {
      errors.push({ filename, message: err?.message || 'The CIF could not be added to the library. Try again.' });
    }
  }
  return { ids, added, reused, errors };
}
