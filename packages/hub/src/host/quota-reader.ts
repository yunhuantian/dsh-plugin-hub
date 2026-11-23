/**
 * 用量分配（quota）的 host 侧读取层。
 *
 * 数据源与口径：
 *   - **当前会话**：`usage-ledger` 的精确账本（逐请求、当时价）—— 由
 *     `sharedLedgerReader` 提供，`extensions/quota.ts` 里取；
 *   - **任意会话（含已关闭的）**：读 host 落盘的会话投影缓存
 *     `$DSH_HOME/storages/session_projcache/sessions/session-*.json`。
 *     每份里有 `tokenUsage.totals`（token-meter 的累计桶）、`title`、
 *     `modelSelection.lastUsed` 与 `sessionListMetadata.lastPromptAt`。
 *
 * 为什么不读会话日志：日志是 zstd 压缩的 JSONL，还要逐会话重放；投影缓存是
 * 纯 JSON 且由 host 自己维护，token 合计**完整**（见 memory ⑥ 的结论）。
 * 代价是没有逐请求时间，所以金额只能按**现价**估算 —— 展示口径统一标注
 * 「按现价表估算」，与「用量」tab 的「现价」一致，不用当时价冒充精确值。
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalRoute, settleRequest, type UsageBuckets } from '../contracts/pricing.js';

/** 一条会话的投影摘要（quota 相关字段，其余一律不看）。 */
export interface SessionUsageSummary {
  sessionId: string;
  title: string;
  /** 最近一次使用的模型（投影记录；老会话可能没有）。 */
  provider: string | null;
  model: string | null;
  totals: UsageBuckets;
  /** 最近一次用户输入时间（ms epoch；缺失为 0）。 */
  lastPromptAt: number;
  /** 按现价估算的美元花费；模型未收录时为 null（不是 0）。 */
  estimatedUsd: number | null;
  /** 投影文件最后修改时间（缓存键 + "数据新鲜度"提示）。 */
  scannedAt: number;
}

/** 投影缓存目录（不存在 = host 还没跑过或版本不同）。 */
export function sessionProjectionDir(home: string): string {
  return join(home, 'storages', 'session_projcache', 'sessions');
}

function readBuckets(raw: unknown): UsageBuckets | null {
  if (raw === null || typeof raw !== 'object') return null;
  const u = raw as Record<string, unknown>;
  const total =
    Number(u.uncachedInputTokens ?? 0) + Number(u.outputTokens ?? 0) +
    Number(u.cacheReadTokens ?? 0) + Number(u.cacheWriteTokens ?? 0);
  if (!Number.isFinite(total) || total <= 0) return null;
  return {
    inputTokens: Number(u.uncachedInputTokens ?? 0),
    outputTokens: Number(u.outputTokens ?? 0),
    cacheReadTokens: Number(u.cacheReadTokens ?? 0),
    cacheWriteTokens: Number(u.cacheWriteTokens ?? 0),
    reasoningTokens: 0,
  };
}

function parseProjectionFile(file: string, sessionId: string, now: number): SessionUsageSummary | null {
  try {
    const doc = JSON.parse(readFileSync(file, 'utf8')) as { record?: { rows?: Record<string, any> } };
    const rows = doc.record?.rows ?? {};
    const totals = readBuckets(rows.tokenUsage?.val?.totals);
    if (totals === null) return null; // 没有 token 数据的会话与额度无关，直接跳过
    const lastUsed = rows.modelSelection?.val?.lastUsed ?? null;
    const provider = typeof lastUsed?.provider === 'string' ? lastUsed.provider : null;
    const model = typeof lastUsed?.model === 'string' ? lastUsed.model : null;
    let estimatedUsd: number | null = null;
    if (provider !== null && model !== null) {
      const route = canonicalRoute(provider, model);
      // time 传 now：charged 与"现价"是同一个表 —— 我们没有逐请求时间，不假装有。
      const settled = settleRequest(totals, route.provider, route.model, now);
      estimatedUsd = settled.chargedKnown ? Number(settled.chargedUsd.toFixed(4)) : null;
    }
    return {
      sessionId,
      title: typeof rows.title?.val === 'string' && rows.title.val.trim() !== '' ? rows.title.val : '(未命名会话)',
      provider: routeOrNull(provider),
      model: routeOrNull(model),
      totals,
      lastPromptAt: Number(rows.sessionListMetadata?.val?.lastPromptAt ?? 0),
      estimatedUsd,
      scannedAt: statSync(file).mtimeMs,
    };
  } catch {
    return null; // 单份损坏跳过，不拖垮整张表
  }
}

function routeOrNull(v: string | null): string | null {
  return v !== null && v.trim() !== '' ? v : null;
}

/** 扫描全部会话投影（mtime 缓存：文件没变不重读）。 */
export function sessionUsageScan(home: string): SessionUsageSummary[] {
  const dir = sessionProjectionDir(home);
  if (!existsSync(dir)) return [];
  const out: SessionUsageSummary[] = [];
  const now = Date.now();
  for (const entry of readdirSync(dir)) {
    if (!entry.startsWith('session-') || !entry.endsWith('.json')) continue;
    const file = join(dir, entry);
    const sessionId = entry.slice('session-'.length, -'.json'.length);
    const parsed = parseProjectionFile(file, sessionId, now);
    if (parsed !== null) out.push(parsed);
  }
  out.sort((a, b) => b.lastPromptAt - a.lastPromptAt);
  return out;
}

/** 单个会话的投影摘要（找不到返回 null）。 */
export function sessionUsageOf(home: string, sessionId: string): SessionUsageSummary | null {
  const file = join(sessionProjectionDir(home), `session-${sessionId}.json`);
  if (!existsSync(file)) return null;
  return parseProjectionFile(file, sessionId, Date.now());
}

/** 额度状态判定（阈值：≥80% 接近，>100% 超额）。 */
export function quotaStatusOf(spentUsd: number | null, budgetUsd: number): 'ok' | 'near' | 'exceeded' | 'unknown' {
  if (spentUsd === null) return 'unknown';
  if (spentUsd > budgetUsd) return 'exceeded';
  if (budgetUsd > 0 && spentUsd >= budgetUsd * 0.8) return 'near';
  return 'ok';
}
