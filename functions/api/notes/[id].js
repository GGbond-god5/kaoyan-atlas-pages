// GET /api/notes/:id  PUT /api/notes/:id  DELETE /api/notes/:id
import { ok, fail, readJson } from '../../_lib/http.js';
import { resolveActiveSession } from '../../_lib/security.js';
import { getNote, updateNote, deleteNote } from '../../_lib/notes.js';

export async function onRequestGet({ request, env, params }) {
  const gate = await resolveActiveSession(request, env);
  if (!gate.uid) return fail(gate.status, gate.error);
  const note = await getNote(env, gate.uid, params.id);
  return note ? ok({ note }) : fail(404, '笔记不存在');
}

export async function onRequestPut({ request, env, params }) {
  const gate = await resolveActiveSession(request, env);
  if (!gate.uid) return fail(gate.status, gate.error);
  const body = await readJson(request);
  if (!body) return fail(400, '请求格式不正确');
  try {
    const note = await updateNote(env, gate.uid, params.id, body);
    return note ? ok({ note }) : fail(404, '笔记不存在');
  } catch (e) {
    const msg = e.message || '保存失败';
    return fail(/标题|内容|章节/.test(msg) ? 400 : 503, msg);
  }
}

export async function onRequestDelete({ request, env, params }) {
  const gate = await resolveActiveSession(request, env);
  if (!gate.uid) return fail(gate.status, gate.error);
  const removed = await deleteNote(env, gate.uid, params.id);
  return removed ? ok({}) : fail(404, '笔记不存在');
}
