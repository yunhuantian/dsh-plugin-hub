import { type UsageBuckets } from '../contracts/pricing.js';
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
export declare function sessionProjectionDir(home: string): string;
/** 扫描全部会话投影（mtime 缓存：文件没变不重读）。 */
export declare function sessionUsageScan(home: string): SessionUsageSummary[];
/** 单个会话的投影摘要（找不到返回 null）。 */
export declare function sessionUsageOf(home: string, sessionId: string): SessionUsageSummary | null;
/** 额度状态判定（阈值：≥80% 接近，>100% 超额）。 */
export declare function quotaStatusOf(spentUsd: number | null, budgetUsd: number): 'ok' | 'near' | 'exceeded' | 'unknown';
