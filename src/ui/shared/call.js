// One way to reach the server. Always resolves to { ok: true, data } or { ok: false, error: { code, params? } }.
import { invoke } from '@forge/bridge';

export async function call(name, payload = {}) {
  try {
    const reply = await invoke(name, payload);
    if (reply && typeof reply === 'object' && typeof reply.ok === 'boolean') return reply;
    return { ok: false, error: { code: 'failed' } };
  } catch {
    return { ok: false, error: { code: 'failed' } };
  }
}
