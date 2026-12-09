// 考研科目大观 · 服务器批改 worker v2.0
// 在 ECS 上常驻：轮询站点 /api/worker 领取 serverGrade 套卷，逐题请站点批改并写回。
// 批改逻辑、模型路由、额度记账都在站点侧，本服务只做调度，不持有 AI 密钥。
// 配置（环境变量）：ATLAS_SITE（默认 https://kaoyan-atlas-pages.pages.dev）、ATLAS_WORKER_TOKEN（必填）
// 可选环境变量：ATLAS_CONCURRENCY（单卷并发题数，默认 3）、ATLAS_JOB_SLOTS（同时处理套卷数，默认 2）、ATLAS_IDLE_MS（最大空闲轮询间隔，默认 20000）
import os from 'node:os';

const SITE = (process.env.ATLAS_SITE || 'https://kaoyan-atlas-pages.pages.dev').replace(/\/$/, '');
const TOKEN = process.env.ATLAS_WORKER_TOKEN || '';
const WORKER_VERSION = '2.0';
const HOST = os.hostname();
const IDLE_MS = Math.max(5000, Number(process.env.ATLAS_IDLE_MS || 20000) || 20000);
const MIN_IDLE_MS = 5000;
const HEARTBEAT_MS = 45000;
const CONCURRENCY = Math.max(1, Math.min(8, Number(process.env.ATLAS_CONCURRENCY || 3) || 3));
const JOB_SLOTS = Math.max(1, Math.min(6, Number(process.env.ATLAS_JOB_SLOTS || 2) || 2));
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let activeJobs = 0;
let gradedTotal = 0;
let errorTotal = 0;
let shuttingDown = false;
const activeLeases = new Map(); // attemptId -> { uid, attemptId }

async function call(body, timeoutMs = 120000) {
  const r = await fetch(SITE + '/api/worker', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-worker-token': TOKEN },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || j.ok !== true) throw new Error((j && j.error) || 'HTTP ' + r.status);
  return j;
}

async function sendHeartbeat() {
  try {
    await call({
      action: 'heartbeat',
      host: HOST,
      version: WORKER_VERSION,
      activeJobs,
      gradedTotal,
      errorTotal,
    }, 15000);
  } catch (e) {
    log('心跳上报失败', e.message);
  }
}

async function gradeJob(job) {
  log('领取套卷', job.attemptId, job.subject, job.mode, '待批', job.pending.length, '题');
  activeLeases.set(job.attemptId, { uid: job.uid, attemptId: job.attemptId });
  const queue = job.pending.slice();
  let cursor = 0, blocked = null;
  async function w() {
    while (cursor < queue.length && !blocked && !shuttingDown) {
      const qid = queue[cursor++];
      // 单题失败先在本轮内重试一次（多为瞬时网络/网关抖动），再失败由服务端累计错误并在达上限后标记 failed
      let done = false;
      for (let attempt = 1; attempt <= 2 && !done && !blocked && !shuttingDown; attempt++) {
        try {
          const r = await call({ action: 'grade', uid: job.uid, attemptId: job.attemptId, questionId: qid });
          if (r.claimedByOther) {
            log('跳过（已被其他通道认领）', job.attemptId, qid);
            done = true;
            break;
          }
          if (r.blocked) { blocked = r.blocked; return; }
          gradedTotal++;
          log('已批', job.attemptId, qid, '剩余', r.remaining);
          done = true;
        } catch (e) {
          errorTotal++;
          log('批改失败', job.attemptId, qid, '第', attempt, '次：', e.message);
          if (attempt < 2 && !shuttingDown) await sleep(5000);
        }
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: CONCURRENCY }, w));
    if (blocked) {
      log('用户额度受限，释放套卷', job.attemptId, blocked);
      await call({ action: 'release', uid: job.uid, attemptId: job.attemptId }, 15000).catch(() => {});
    } else if (shuttingDown && cursor < queue.length) {
      log('收到停机信号，释放未完成套卷', job.attemptId);
      await call({ action: 'release', uid: job.uid, attemptId: job.attemptId }, 15000).catch(() => {});
    }
  } finally {
    activeLeases.delete(job.attemptId);
  }
}

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log('收到停机信号', signal, '等待在途任务收尾，当前活跃卷数:', activeJobs);
  const deadline = Date.now() + 30000;
  while (activeJobs > 0 && Date.now() < deadline) await sleep(500);
  for (const lease of activeLeases.values()) {
    await call({ action: 'release', uid: lease.uid, attemptId: lease.attemptId }, 10000).catch(() => {});
  }
  log('worker 退出');
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

async function main() {
  if (!TOKEN) { console.error('缺少 ATLAS_WORKER_TOKEN，退出'); process.exit(1); }
  log('worker 启动', 'v' + WORKER_VERSION, '主机', HOST, '站点', SITE, '并发', CONCURRENCY, '槽位', JOB_SLOTS);
  sendHeartbeat();
  const hbTimer = setInterval(() => { if (!shuttingDown) sendHeartbeat(); }, HEARTBEAT_MS);
  if (hbTimer.unref) hbTimer.unref();

  let idleMs = MIN_IDLE_MS;
  let errBackoffMs = 5000;
  while (!shuttingDown) {
    if (activeJobs >= JOB_SLOTS) { await sleep(1500); continue; }
    try {
      const { job } = await call({
        action: 'claim',
        meta: { host: HOST, version: WORKER_VERSION, activeJobs, gradedTotal, errorTotal },
      }, 30000);
      errBackoffMs = 5000;
      if (job && job.type === 'grade') {
        idleMs = MIN_IDLE_MS;
        activeJobs++;
        gradeJob(job)
          .catch((e) => log('套卷处理异常', job.attemptId, e.message))
          .finally(() => { activeJobs--; });
        continue;
      }
      await sleep(idleMs);
      idleMs = Math.min(IDLE_MS, Math.round(idleMs * 1.5));
    } catch (e) {
      log('轮询出错', e.message, `将在 ${Math.round(errBackoffMs / 1000)}s 后重试`);
      await sleep(errBackoffMs);
      errBackoffMs = Math.min(30000, errBackoffMs * 2);
    }
  }
}
main();
