// GET /api/health —— 部署完先访问这里，确认配置齐了再点「获取验证码」
import { ok } from "../_lib/http.js";
import { smsMode, missingConfig } from "../_lib/sms.js";
import { modelChain } from "../_lib/platform.js";
import { getMeta } from "../_lib/layer1.js";
import { SUBJECT_PROFILES } from "../_lib/subjects.js";
import { GRADING_VERSION } from "../_lib/grading.js";

export async function onRequestGet({ env }) {
  const mode = smsMode(env);
  const aiBase = env.AI_BASE_URL || "https://dashscope.aliyuncs.com/compatible-mode/v1";
  let d1Ok = false, d1LatencyMs = null;
  let worker = { online: false, lastSeenAt: null, ageSec: null, host: null, version: null, activeJobs: 0, pendingAttempts: 0 };
  if (env.DB) {
    const t0 = Date.now();
    try { await env.DB.prepare("SELECT 1").first(); d1Ok = true; d1LatencyMs = Date.now() - t0; } catch {}
    if (d1Ok) {
      try {
        const hbRaw = await getMeta(env, "worker_heartbeat");
        if (hbRaw) {
          const hb = JSON.parse(hbRaw);
          if (hb && Number.isFinite(hb.at)) {
            const ageSec = Math.max(0, Math.round((Date.now() - hb.at) / 1000));
            worker.online = ageSec <= 90;
            worker.lastSeenAt = new Date(hb.at).toISOString();
            worker.ageSec = ageSec;
            worker.host = hb.host || null;
            worker.version = hb.version || null;
            worker.activeJobs = Number(hb.activeJobs) || 0;
          }
        }
      } catch {}
      try {
        const pendingRow = await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM platform_attempts WHERE json_valid(data) AND json_extract(data,'$.serverGrade')=1 AND COALESCE(json_extract(data,'$.workerNotified'),0)<>1"
        ).first();
        worker.pendingAttempts = Number(pendingRow?.n) || 0;
      } catch {}
    }
  }
  let aiHost = "";
  try { aiHost = new URL(aiBase).host; } catch (e) { aiHost = "invalid"; }
  return ok({
    service: "kaoyan-atlas",
    gradingVersion: GRADING_VERSION,
    subjects: Object.keys(SUBJECT_PROFILES),
    dbHealth: { ok: d1Ok, latencyMs: d1LatencyMs },
    worker,
    time: new Date().toISOString(),
    smsMode: mode,
    smsMissing: missingConfig(env),
    ai: {
      host: aiHost,
      model: env.AI_MODEL || "qwen3-vl-plus",
      routing: { cheap: modelChain(env, "cheap"), mid: modelChain(env, "mid"), strong: modelChain(env, "strong"), vision: modelChain(env, "vision") },
      key: Boolean(env.AI_API_KEY || env.DASHSCOPE_API_KEY),
      maxTokens: Number(env.AI_MAX_TOKENS || 3000),
      reasoningEffort: env.AI_REASONING_EFFORT || null,
    },
    bindings: {
      D1: Boolean(env.DB),
      R2: Boolean(env.LIBRARY_FILES),
      SESSION_SECRET: Boolean(env.SESSION_SECRET),
      DASHSCOPE_API_KEY: Boolean(env.DASHSCOPE_API_KEY),
      AI: Boolean(env.AI_API_KEY || env.DASHSCOPE_API_KEY),
      RESEND_API_KEY: Boolean(env.RESEND_API_KEY),
      SMTP: Boolean(env.SMTP_USER && env.SMTP_PASS),
    },
    smsDevCode: env.SMS_DEV_CODE === "1",
    signName: mode === "pnvs" ? env.ALIYUN_SMS_SIGN_NAME || null : null,
    templateCode:
      mode === "pnvs"
        ? env.ALIYUN_SMS_TEMPLATE_CODE || env.ALIYUN_SMS_LOGIN_TEMPLATE_CODE || "100001"
        : null,
  });
}
