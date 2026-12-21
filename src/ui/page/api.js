import { call } from '../shared/call.js';
import { errorOf } from './model.js';

/** One server call. Always resolves to { data } or { error: { code, params } }. */
export async function run(name, payload = {}) {
  try {
    const reply = await call(name, payload);
    const error = errorOf(reply);
    if (error) return { error };
    return { data: reply && reply.ok === true ? reply.data : reply };
  } catch (e) {
    return { error: { code: (e && e.code) || 'jira-failed', params: {} } };
  }
}
