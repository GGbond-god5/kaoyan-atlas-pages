// POST /api/auth/login  { phone, password } 或 { phone, code }
import { ok, fail, readJson, PHONE_RE, CODE_RE, publicUser } from "../../_lib/http.js";
import { getLoginContext, completeLogin, noteLoginFail } from "../../_lib/db.js";
import { consumeCode } from "../../_lib/verify.js";
import { effectiveEdition } from "../../_lib/layer1.js";
import { hashPassword, signSession, sessionCookie, safeEqual, isSecureRequest, normalizedSessionVersion } from "../../_lib/security.js";

export async function onRequestPost({ request, env, waitUntil }) {
  if (!env.SESSION_SECRET) return fail(500, "站点配置缺失：未设置 SESSION_SECRET");

  const body = await readJson(request);
  if (!body) return fail(400, "请求格式不正确");

  const phone = String(body.phone || "").trim();
  const password = String(body.password || "");
  const code = String(body.code || "").trim();
  const useCode = Boolean(code) && !password;

  if (!PHONE_RE.test(phone)) return fail(400, "请输入正确的 11 位手机号");

  let ctx;
  try {
    ctx = await getLoginContext(env, phone);
  } catch {
    return fail(503, "数据库未就绪，请检查 Pages 的 D1 绑定（变量名应为 DB）");
  }
  const { user, hasFailRow, lockedMinutes: locked } = ctx;
  if (!user) return fail(404, "该手机号还没有注册，请先注册");
  if (user.banned) return fail(403, "账号已被封禁");

  if (useCode) {
    if (!CODE_RE.test(code)) return fail(400, "请输入 6 位数字验证码");
    const bad = await consumeCode(env, phone, code);
    if (bad) return fail(bad.status, bad.error);
  } else {
    if (!password) return fail(400, "请输入密码");
    if (locked > 0) return fail(429, `密码错误次数过多，请 ${locked} 分钟后再试`);

    const calc = await hashPassword(password, user.salt, user.iterations || 20000);
    if (!safeEqual(calc, user.hash)) {
      const left = await noteLoginFail(env, phone);
      if (left === 0) return fail(429, "密码错误次数过多，已锁定 10 分钟");
      return fail(401, `手机号或密码不正确，还可以试 ${left} 次`);
    }
  }

  const sv = normalizedSessionVersion(user.session_version);
  const finish = completeLogin(env, phone, !useCode && hasFailRow);
  const tokenPromise = signSession({ uid: user.id, phone, sessionVersion: sv }, env.SESSION_SECRET);
  let token, lastLoginAt;
  if (typeof waitUntil === "function") {
    token = await tokenPromise;
    lastLoginAt = new Date().toISOString();
    waitUntil(finish.catch(() => {}));
  } else {
    [token, lastLoginAt] = await Promise.all([tokenPromise, finish]);
  }
  return ok(
    { user: publicUser({ ...user, last_login_at: lastLoginAt }, effectiveEdition(env, user)), token },
    200,
    { "Set-Cookie": sessionCookie(token, isSecureRequest(request)) }
  );
}
