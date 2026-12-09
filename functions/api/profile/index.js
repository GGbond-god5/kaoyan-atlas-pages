// GET /api/profile 当前用户档案；PUT /api/profile 保存档案
import { ok, fail, readJson } from '../../_lib/http.js';
import { resolveActiveSession } from '../../_lib/security.js';
import { getProfile, saveProfile } from '../../_lib/profile.js';

export async function onRequestGet({ request, env }) {
  const gate = await resolveActiveSession(request, env);
  if (!gate.uid) return fail(gate.status, gate.error);
  try {
    return ok({ profile: await getProfile(env, gate.uid) });
  } catch (e) {
    return fail(503, '档案服务暂不可用');
  }
}

export async function onRequestPut({ request, env }) {
  const gate = await resolveActiveSession(request, env);
  if (!gate.uid) return fail(gate.status, gate.error);
  const body = await readJson(request);
  if (!body) return fail(400, '请求格式不正确');
  try {
    return ok({ profile: await saveProfile(env, gate.uid, body) });
  } catch (e) {
    return fail(503, '档案保存失败，请稍后再试');
  }
}
