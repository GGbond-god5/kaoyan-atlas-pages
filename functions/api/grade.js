import { grade, isDeterministicObjective, userAiConfig } from '../_lib/platform.js';
import { resolveActiveSession } from '../_lib/security.js';
import { ok, fail, readJson } from '../_lib/http.js';
import { checkQuota, noteUsage } from '../_lib/layer1.js';

export async function onRequestPost({request,env}) {
  const gate = await resolveActiveSession(request, env);
  if (!gate.uid) return fail(gate.status, gate.error);
  const uid = gate.uid;
  const payload = await readJson(request);
  if (!payload) return fail(400,'请求解析失败');
  let userCfg = null;
  try { userCfg = userAiConfig(request, env); } catch (e) { return fail(400, e.message); }
  const deterministic = isDeterministicObjective(payload);
  if (!userCfg && !deterministic) {
    const blocked = await checkQuota(env, gate.user, 'grade');
    if (blocked) return fail(429, blocked);
  }
  try {
    const result = await grade(env,payload,userCfg);
    const isDet = String(result.grader || '').startsWith('deterministic');
    if (!userCfg && !isDet) await noteUsage(env, uid, 'grade');
    return ok({...result,model:isDet ? result.grader : (userCfg ? userCfg.model : (env.AI_MODEL || 'qwen3-vl-plus'))});
  } catch (e) {
    const status = e.message === 'AI 服务未配置' ? 503 : /请先作答|照片格式|缺少题目|满分必须/.test(e.message) ? 400 : 502;
    return fail(status,e.message);
  }
}
