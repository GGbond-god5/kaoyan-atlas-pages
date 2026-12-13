// GET /api/dict?w=... —— 在线英文词典代理（本地词表未收录时兜底查有道/FreeDict，规避浏览器 CORS 与 CSP 限制）

const QUERY_RE = /^[A-Za-z0-9\s'.-]+$/;

function jsonRes(body, status = 200, cacheControl = "no-store") {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
    },
  });
}

function cleanText(s) {
  return String(s == null ? "" : s)
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeQuery(raw) {
  const q = String(raw == null ? "" : raw)
    .replace(/’/g, "'")
    .replace(/\s+/g, " ")
    .trim();
  if (!q || q.length > 80) return null;
  if (!/[A-Za-z]/.test(q)) return null;
  if (!QUERY_RE.test(q)) return null;
  return q;
}

export function parseYoudaoPayload(data, fallbackWord = "") {
  if (!data || typeof data !== "object") return null;
  const ec = data.ec && typeof data.ec === "object" ? data.ec : {};
  const rawEcWord = ec.word;
  const ecWord = Array.isArray(rawEcWord) ? rawEcWord[0] : rawEcWord;
  const wordObj = ecWord && typeof ecWord === "object" ? ecWord : {};

  const w = cleanText(wordObj["return-phrase"] || data.input || fallbackWord);
  const uk = cleanText(wordObj.ukphone || "");
  const us = cleanText(wordObj.usphone || "");

  const meanings = [];
  const rawTrs = Array.isArray(wordObj.trs) ? wordObj.trs : [];
  for (const item of rawTrs) {
    if (!item || typeof item !== "object") continue;
    const pos = cleanText(item.pos || "");
    let tran = cleanText(item.tran || "");
    if (!tran && Array.isArray(item.tr)) {
      const nested = [];
      for (const t of item.tr) {
        const li = t && t.l && t.l.i;
        if (Array.isArray(li)) nested.push(li.map(cleanText).filter(Boolean).join("；"));
        else if (typeof li === "string") nested.push(cleanText(li));
      }
      tran = nested.filter(Boolean).join("；");
    }
    if (tran) meanings.push({ pos, tran });
  }

  if (!meanings.length) {
    const wtList = data.web_trans && Array.isArray(data.web_trans["web-translation"])
      ? data.web_trans["web-translation"]
      : [];
    const firstWt = wtList[0];
    const trans = firstWt && Array.isArray(firstWt.trans) ? firstWt.trans : [];
    const seen = new Set();
    const vals = [];
    for (const t of trans) {
      const v = cleanText(t && t.value);
      if (v && !seen.has(v)) {
        seen.add(v);
        vals.push(v);
        if (vals.length >= 4) break;
      }
    }
    if (vals.length) meanings.push({ pos: "网络", tran: vals.join("；") });
  }

  const m = meanings
    .map((item) => (item.pos ? `${item.pos} ${item.tran}` : item.tran))
    .join("\n");

  const eeWord = data.ee && data.ee.word && typeof data.ee.word === "object" ? data.ee.word : null;
  const enList = [];
  if (eeWord && Array.isArray(eeWord.trs)) {
    for (const item of eeWord.trs) {
      const pos = cleanText(item && item.pos);
      const trArr = item && Array.isArray(item.tr) ? item.tr : [];
      for (const tr of trArr) {
        const tran = cleanText(tr && tr.tran);
        if (!tran || /^see\b/i.test(tran)) continue;
        enList.push(pos ? `${pos} ${tran}` : tran);
        if (enList.length >= 2) break;
      }
      if (enList.length >= 2) break;
    }
  }
  const en = enList.join("；");

  const forms = [];
  if (Array.isArray(wordObj.wfs)) {
    for (const item of wordObj.wfs) {
      const wf = item && item.wf;
      if (!wf) continue;
      const name = cleanText(wf.name || "");
      const value = cleanText(wf.value || "");
      if (name && value) forms.push({ name, value });
    }
  }

  const tags = Array.isArray(ec.exam_type)
    ? ec.exam_type.map(cleanText).filter(Boolean).slice(0, 5)
    : [];

  const examples = [];
  const pairs = data.blng_sents_part && Array.isArray(data.blng_sents_part["sentence-pair"])
    ? data.blng_sents_part["sentence-pair"]
    : [];
  for (const p of pairs) {
    if (!p || typeof p !== "object") continue;
    const sentEn = cleanText(p.sentence || p["sentence-eng"] || "");
    const sentCn = cleanText(p["sentence-translation"] || "");
    if (sentEn) {
      examples.push({ en: sentEn, cn: sentCn });
      if (examples.length >= 2) break;
    }
  }

  if (!m && !en) return null;
  return { w: w || fallbackWord, uk, us, m, meanings, en, forms, tags, examples, source: "youdao" };
}

export function parseFreeDictPayload(arr, fallbackWord = "") {
  if (!Array.isArray(arr) || !arr.length) return null;
  const first = arr[0];
  if (!first || typeof first !== "object") return null;

  const w = cleanText(first.word || fallbackWord);
  let uk = "";
  let us = "";
  const phonetics = Array.isArray(first.phonetics) ? first.phonetics : [];
  for (const ph of phonetics) {
    if (!ph || !ph.text) continue;
    const text = cleanText(ph.text).replace(/^\/+|\/+$/g, "");
    if (!text) continue;
    const audio = String(ph.audio || "");
    if (/-uk\b/i.test(audio) && !uk) uk = text;
    else if (/-us\b/i.test(audio) && !us) us = text;
    else if (!uk && !us) { uk = text; us = text; }
  }
  if (!uk && !us && first.phonetic) {
    const raw = cleanText(first.phonetic).replace(/^\/+|\/+$/g, "");
    uk = raw;
    us = raw;
  }

  const meanings = [];
  const enList = [];
  const examples = [];
  const rawMeanings = Array.isArray(first.meanings) ? first.meanings : [];
  for (const item of rawMeanings) {
    if (!item || typeof item !== "object") continue;
    const posRaw = cleanText(item.partOfSpeech || "");
    const pos = posRaw ? `${posRaw.replace(/\.$/, "")}.` : "";
    const defs = Array.isArray(item.definitions) ? item.definitions : [];
    for (const d of defs.slice(0, 2)) {
      const def = cleanText(d && d.definition);
      if (!def) continue;
      meanings.push({ pos, tran: def });
      if (enList.length < 2) enList.push(pos ? `${pos} ${def}` : def);
      if (!examples.length && d && d.example) {
        const ex = cleanText(d.example);
        if (ex) examples.push({ en: ex, cn: "" });
      }
      if (meanings.length >= 4) break;
    }
    if (meanings.length >= 4) break;
  }

  const en = enList.join("；");
  if (!meanings.length && !en) return null;
  return {
    w: w || fallbackWord,
    uk,
    us,
    m: meanings.map((x) => (x.pos ? `${x.pos} ${x.tran}` : x.tran)).join("\n"),
    meanings,
    en,
    forms: [],
    tags: [],
    examples,
    source: "dictionaryapi",
  };
}

export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const query = normalizeQuery(url.searchParams.get("w"));
  if (!query) {
    return jsonRes({ ok: false, error: "请输入有效的英文单词或短语" }, 400);
  }

  let entry = null;
  try {
    const ydUrl = `https://dict.youdao.com/jsonapi_s?doctype=json&jsonversion=4&q=${encodeURIComponent(query)}`;
    const res = await fetch(ydUrl, {
      headers: { "User-Agent": "Mozilla/5.0" },
      signal: AbortSignal.timeout(4500),
    });
    if (res.ok) {
      const data = await res.json();
      entry = parseYoudaoPayload(data, query);
    }
  } catch {
    // Fall through to secondary dictionary
  }

  if (!entry) {
    try {
      const fdUrl = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(query)}`;
      const res = await fetch(fdUrl, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const data = await res.json();
        entry = parseFreeDictPayload(data, query);
      }
    } catch {
      // Both failed or unreachable
    }
  }

  return jsonRes(
    { ok: true, found: Boolean(entry), query, entry },
    200,
    entry ? "public, max-age=86400" : "no-store",
  );
}
