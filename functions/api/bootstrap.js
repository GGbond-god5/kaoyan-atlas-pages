// GET /api/bootstrap —— 首页首屏聚合启动接口：单次 HTTP 请求并发返回登录态、档案、公告、常用状态与套卷摘要计数
import { ok, publicUser } from "../_lib/http.js";
import { resolveActiveSession, currentSession, clearedCookie, isSecureRequest } from "../_lib/security.js";
import { ensureLayer1, effectiveEdition, getMeta, touchActivity } from "../_lib/layer1.js";
import { getProfile } from "../_lib/profile.js";

const BOOT_NAMESPACES = ["plan", "inbox", "onboarding", "review", "practice", "vocab", "marks"];

export async function onRequestGet({ request, env, waitUntil }) {
  let rawSession = null;
  try {
    rawSession = await currentSession(request, env);
  } catch {
    rawSession = null;
  }

  if (!rawSession) {
    const announcement = await getMeta(env, "announcement");
    return ok(
      { user: null, profile: null, announcement: announcement || "", states: {}, attemptsMeta: null },
      200,
      { "Cache-Control": "private, no-store" }
    );
  }

  const gate = await resolveActiveSession(request, env);
  if (!gate.uid) {
    const announcement = await getMeta(env, "announcement");
    const headers = { "Cache-Control": "private, no-store" };
    if (gate.status === 401 || gate.status === 403) {
      headers["Set-Cookie"] = clearedCookie(isSecureRequest(request));
    }
    return ok(
      { user: null, profile: null, announcement: announcement || "", states: {}, attemptsMeta: null },
      200,
      headers
    );
  }

  const uid = gate.uid;
  let user = gate.user;
  if (user && !Object.hasOwn(user, "edition")) {
    await ensureLayer1(env).catch(() => {});
    user = (await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(uid).first().catch(() => null)) || user;
  }

  const placeholders = BOOT_NAMESPACES.map(() => "?").join(",");
  const [profile, stateRows, announcement, attemptsRow] = await Promise.all([
    getProfile(env, uid).catch(() => null),
    env.DB.prepare(
      `SELECT namespace, data, revision FROM platform_state WHERE uid = ? AND namespace IN (${placeholders})`
    )
      .bind(uid, ...BOOT_NAMESPACES)
      .all()
      .then((r) => r.results || [])
      .catch(() => []),
    getMeta(env, "announcement"),
    env.DB.prepare(
      "SELECT COUNT(*) AS total, MAX(json_extract(data,'$.createdAt')) AS latestAt FROM platform_attempts WHERE uid = ?"
    )
      .bind(uid)
      .first()
      .catch(() => null),
  ]);

  const states = {};
  for (const r of stateRows) {
    try {
      states[r.namespace] = { data: JSON.parse(r.data), revision: r.revision };
    } catch {}
  }

  const activeTask = touchActivity(env, uid, user?.last_active_at);
  if (typeof waitUntil === "function") waitUntil(activeTask.catch(() => {}));
  else await activeTask;

  return ok(
    {
      user: publicUser(user, effectiveEdition(env, user)),
      profile,
      announcement: announcement || "",
      states,
      attemptsMeta: {
        total: Number(attemptsRow?.total) || 0,
        latestAt: attemptsRow?.latestAt || null,
      },
    },
    200,
    { "Cache-Control": "private, no-store" }
  );
}
