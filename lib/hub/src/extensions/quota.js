/**
 * 内建插件 · `quota_status` —— insight 组。
 *
 * 与 `usage_report` 相对的一侧：usage_report 回答「花了多少」，quota 回答
 * 「还剩多少」—— 用户在商店里给指定会话分配美元额度，模型据此自我约束。
 *
 * 三件事：
 *   1. `ctx.tools.register(quota_status)` —— 模型查当前会话的额度、已花、剩余；
 *   2. `systemPrompt.context()` 挂一句运行时上下文：有分配时每步自动带
 *      「额度 $X，已用 $Y（Z%）」；没分配时空串（上下文会被丢弃，不占 token）；
 *   3. 不做**强制**切断：额度到顶只提醒，不发假错误、不拦请求 —— 拦截需要动
 *      请求管线，那不是商店插件该有的权限边界。超额状态在上下文里明说。
 *
 * 金额口径与 usage_report 一致：当前会话用精确账本（当时价），跨会话 / 投影
 * 数据按现价表估算（见 host/quota-reader.ts）。
 */
import { fmtUsd } from '../contracts/pricing.js';
import { currentTableId } from '../host/usage-ledger.js';
import { sharedLedgerReader } from '../host/usage-reader.js';
import { quotaStatusOf, sessionUsageOf } from '../host/quota-reader.js';
import { storeDB, resolveDshHome } from '../host/store-db.js';
import { activate, note } from './_runtime.js';
const ID = 'quota';
export const name = 'dsh-plugin-hub/extensions/quota';
export const provide = [];
/**
 * ⚠️ 只声明**本模块真的会读**的服务（cordis 硬依赖，多写一个不存在的 → 整条
 * 装配失败）。`systemPrompt` / `tools` 是 dsh-base 的 core 行。
 */
export const inject = ['tools', 'systemPrompt'];
const TOOL_NAME = 'quota_status';
export function apply(ctx) {
    activate(ctx, ID, () => {
        // ── 1. 给模型的工具 ────────────────────────────────────────────────────
        ctx.tools.register({
            name: TOOL_NAME,
            description: 'Report the budget quota allocated to this conversation (if any) and how much of it has been spent. '
                + 'Use it when the user asks about remaining budget / quota, before starting an expensive multi-step task, '
                + 'or when you want to check whether the conversation is close to its spending limit. Spending figures come '
                + 'from the same usage ledger as usage_report (exact for this session; other sessions are estimated at today\'s prices).',
            // ⚠️ `ctx.tools.register()` 路径：`parameters` 必须是**完整 JSON Schema**
            //    （显式 object 根），否则 wire 上是 `type: null`，服务端拒绝整个请求。
            parameters: {
                type: 'object',
                properties: {},
            },
            // ⚠️ output.schema 一个 `required` 都不要写（宿主校验器在任何节点上都拒绝
            //    required，写了会废掉整个扩展的装配）。必填性对渲染无意义。
            output: {
                schema: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        allocated: { type: 'boolean' },
                        summary: { type: 'string' },
                        budget_usd: { type: 'number' },
                        spent_known: { type: 'boolean' },
                        spent_usd: { type: 'number' },
                        remaining_known: { type: 'boolean' },
                        remaining_usd: { type: 'number' },
                        status: { type: 'string' },
                        session_id: { type: 'string' },
                        session_spent_known: { type: 'boolean' },
                        session_spent_usd: { type: 'number' },
                        price_version: { type: 'string' },
                    },
                },
                render: (_args, value) => [{
                        type: 'text',
                        text: value.summary,
                    }],
            },
            execute(_args, exec) {
                const session = exec?.agent?.session ?? null;
                const sessionId = String(session?.id ?? '');
                const ledger = sharedLedgerReader.ledgerOf(session);
                const db = storeDB(resolveDshHome());
                const allocation = sessionId !== '' ? db.getQuotaAllocation(sessionId) : undefined;
                const sessionSpentKnown = ledger !== null;
                const sessionSpent = sessionSpentKnown ? Number(ledger.totals.chargedUsd.toFixed(4)) : 0;
                if (!allocation) {
                    return Promise.resolve({
                        allocated: false,
                        summary: sessionId === ''
                            ? '当前没有可读的会话，也没有额度分配。'
                            : `本会话没有分配额度。会话累计花费${sessionSpentKnown ? ` ${fmtUsd(sessionSpent)}` : '暂不可估算'}（可用 usage_report 查明细）。用户可以在 商店 → 额度分配 里给这个会话设置预算。`,
                        budget_usd: 0,
                        spent_known: false,
                        spent_usd: 0,
                        remaining_known: false,
                        remaining_usd: 0,
                        status: 'unknown',
                        session_id: sessionId,
                        session_spent_known: sessionSpentKnown,
                        session_spent_usd: sessionSpent,
                        price_version: currentTableId(),
                    });
                }
                // 已花：优先精确账本（本会话、当时价）；账本不可读时退回投影估算（现价）。
                const spentKnown = sessionSpentKnown || (sessionUsageOf(resolveDshHome(), allocation.sessionId)?.estimatedUsd ?? null) !== null;
                const spent = sessionSpentKnown
                    ? sessionSpent
                    : sessionUsageOf(resolveDshHome(), allocation.sessionId)?.estimatedUsd ?? 0;
                const remainingKnown = spentKnown;
                const remaining = spentKnown ? Math.max(0, Number((allocation.budgetUsd - spent).toFixed(4))) : 0;
                const status = quotaStatusOf(spentKnown ? spent : null, allocation.budgetUsd);
                const pct = spentKnown ? `${Math.min(999, Math.round((spent / allocation.budgetUsd) * 100))}%` : '—';
                const statusLine = status === 'exceeded'
                    ? '⚠️ 已超出额度，请提醒用户，避免继续产生大额开销。'
                    : status === 'near'
                        ? '接近额度上限，注意控制开销。'
                        : '';
                const spentLine = spentKnown ? `已花 ${fmtUsd(spent)}（${pct}）` : '花费金额暂不可估算（会话模型未收录价格）';
                return Promise.resolve({
                    allocated: true,
                    summary: `本会话额度 ${fmtUsd(allocation.budgetUsd)}，${spentLine}，剩余 ${remainingKnown ? fmtUsd(remaining) : '—'}。${statusLine}`,
                    budget_usd: allocation.budgetUsd,
                    spent_known: spentKnown,
                    spent_usd: spent,
                    remaining_known: remainingKnown,
                    remaining_usd: remaining,
                    status,
                    session_id: allocation.sessionId,
                    session_spent_known: sessionSpentKnown,
                    session_spent_usd: sessionSpent,
                    price_version: currentTableId(),
                });
            },
            presentCall() {
                return { card: 'generic', title: 'Quota: session budget', kind: 'other' };
            },
        });
        // ── 2. 每步自动带的一句话（有分配才说，没分配不占 token）───────────────
        try {
            ctx.systemPrompt.context({
                name: 'plugin-hub:quota',
                order: 221, // 紧跟 usage(220)：同属"运行环境事实"
                text: (assembly) => {
                    const scoped = assembly?.scope?.agent ?? assembly?.agent ?? null;
                    const session = scoped?.session ?? null;
                    const sessionId = String(session?.id ?? '');
                    if (sessionId === '')
                        return '';
                    let allocation;
                    try {
                        allocation = storeDB(resolveDshHome()).getQuotaAllocation(sessionId);
                    }
                    catch {
                        return ''; // 读不到库绝不抛 —— 抛错会打断整条装配
                    }
                    if (!allocation)
                        return '';
                    const ledger = sharedLedgerReader.ledgerOf(session);
                    const spent = ledger === null
                        ? sessionUsageOf(resolveDshHome(), sessionId)?.estimatedUsd ?? null
                        : Number(ledger.totals.chargedUsd.toFixed(4));
                    const status = quotaStatusOf(spent, allocation.budgetUsd);
                    const parts = [`本会话已分配额度 ${fmtUsd(allocation.budgetUsd)}。`];
                    if (spent === null) {
                        parts.push('当前花费暂不可估算。');
                    }
                    else {
                        const pct = Math.min(999, Math.round((spent / allocation.budgetUsd) * 100));
                        parts.push(`已花 ${fmtUsd(spent)}（${pct}%），剩余 ${fmtUsd(Math.max(0, allocation.budgetUsd - spent))}。`);
                        if (status === 'exceeded')
                            parts.push('⚠️ 已超出额度，请提醒用户，避免继续产生大额开销。');
                        else if (status === 'near')
                            parts.push('接近额度上限，注意控制开销。');
                    }
                    parts.push(`需要准确数字时调用 ${TOOL_NAME}。`);
                    return parts.join('');
                },
            });
        }
        catch (error) {
            note(ID, `运行时上下文未挂载：${error instanceof Error ? error.message : String(error)}`);
        }
        note(ID, `工具 ${TOOL_NAME} 已注册`);
    });
}
export default { name, provide, inject, apply };
