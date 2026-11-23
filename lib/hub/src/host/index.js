var __runInitializers = (this && this.__runInitializers) || function (thisArg, initializers, value) {
    var useValue = arguments.length > 2;
    for (var i = 0; i < initializers.length; i++) {
        value = useValue ? initializers[i].call(thisArg, value) : initializers[i].call(thisArg);
    }
    return useValue ? value : void 0;
};
var __esDecorate = (this && this.__esDecorate) || function (ctor, descriptorIn, decorators, contextIn, initializers, extraInitializers) {
    function accept(f) { if (f !== void 0 && typeof f !== "function") throw new TypeError("Function expected"); return f; }
    var kind = contextIn.kind, key = kind === "getter" ? "get" : kind === "setter" ? "set" : "value";
    var target = !descriptorIn && ctor ? contextIn["static"] ? ctor : ctor.prototype : null;
    var descriptor = descriptorIn || (target ? Object.getOwnPropertyDescriptor(target, contextIn.name) : {});
    var _, done = false;
    for (var i = decorators.length - 1; i >= 0; i--) {
        var context = {};
        for (var p in contextIn) context[p] = p === "access" ? {} : contextIn[p];
        for (var p in contextIn.access) context.access[p] = contextIn.access[p];
        context.addInitializer = function (f) { if (done) throw new TypeError("Cannot add initializers after decoration has completed"); extraInitializers.push(accept(f || null)); };
        var result = (0, decorators[i])(kind === "accessor" ? { get: descriptor.get, set: descriptor.set } : descriptor[key], context);
        if (kind === "accessor") {
            if (result === void 0) continue;
            if (result === null || typeof result !== "object") throw new TypeError("Object expected");
            if (_ = accept(result.get)) descriptor.get = _;
            if (_ = accept(result.set)) descriptor.set = _;
            if (_ = accept(result.init)) initializers.unshift(_);
        }
        else if (_ = accept(result)) {
            if (kind === "field") initializers.unshift(_);
            else descriptor[key] = _;
        }
    }
    if (target) Object.defineProperty(target, contextIn.name, descriptor);
    done = true;
};
/**
 * dsh-plugin-hub host service: the Typert Remote surface the web client
 * talks to. Owns the local database (mirror cache + ratings + audit log), the
 * GitHub data source with scheduled mirror sync, and the one-click
 * install/uninstall/enable/disable pipeline.
 */
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { readFileSync, existsSync, mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { storeDB, resolveDshHome } from './store-db.js';
import { GitHubClient, runMirrorSync, extractUsage, extractBestPractices, extractHighlights } from './github.js';
import { resolveProfile, installPlugin as runInstall, uninstallPlugin as runUninstall, setPluginEnabled, gitSpecFor, } from './installer.js';
import { npmAvailability, clearNpmCache } from './npm-probe.js';
import { addListSource, crawlSource, installSpecFor, readSourceIndex, removeSource } from './list-sources.js';
import { repoKeyOf } from '../../../hub-market-index/src/index.js';
import { publishPlugin as runPublish } from './publish.js';
import { computeHealth } from '../../../hub-score/src/index.js';
import { syncTrustLevels } from './trust-sync.js';
import { syncBlueWhaleCatalog } from './catalog-sync.js';
import { syncSkills, parseSkillFrontmatter } from './skill-sync.js';
import { sessionUsageScan, sessionUsageOf, quotaStatusOf } from './quota-reader.js';
import { currentVersion, historySnapshot } from '../contracts/pricing.js';
import { buildDiagnosticReport } from './diagnostics.js';
import { HUB_PLUGINS, HUB_PLUGIN_GROUPS, pluginById, isPluginEnabled, readStatuses, writeOverride, resolveActivation, dependentsOf, } from './plugins-state.js';
const SELF = 'dsh-plugin-hub';
/** Infrastructure entry ids that must never be disabled from the store UI. */
const PROTECTED_ENTRY_IDS = new Set([
    'api-gateway', 'api-remotes', 'connection', 'client-hmr', 'client-locale',
    'client-modules', 'client-runtime', 'cordis-host-runner', 'hmr', 'include',
    'locale', 'modules', 'runtime', 'timer', 'ui-settings', 'ui-settings-general',
    'ui-settings-plugins', 'webserver',
]);
/** System-side sub-group labels (display buckets for Loader infra entries). */
const SYSTEM_GROUP_META = {
    core: '核心服务', ui: '界面增强', tool: '开发工具', other: '其他系统组件',
};
/**
 * hub 自己的归属分组（`hub`）。
 *
 * 之前 hub 的包内子插件（`dsh-plugin-hub/extensions/*`）在 Loader 里是独立条目、
 * 又在 profile 依赖表里查不到，于是被当成「系统组件」扫进 `other`（其他系统组件）——
 * 结果商店的插件和 DSH 自带基建混在一个兜底桶里。现在凡是归属 hub 的一律进这里，
 * 与系统条目彻底分开。
 */
const HUB_GROUP = 'hub';
const HUB_GROUP_LABEL = '插件商店';
/**
 * 非系统兜底分组。
 *
 * `other`（其他系统组件）从此**只属于系统轨**：用户装的东西要么归到声明的分组，
 * 要么落这里，绝不会再冒充系统组件。
 */
const THIRD_PARTY_GROUP = 'thirdparty';
const THIRD_PARTY_GROUP_LABEL = '第三方插件';
/**
 * 判断一个 Loader 条目 / 依赖名是否归属 hub 包。
 *
 * 命中两种写法：
 *   - `dsh-plugin-hub`              —— 商店本体
 *   - `dsh-plugin-hub/extensions/*` —— 包内子插件（一个包、多个内部插件）
 */
export function hubOwnedOf(packageName) {
    const p = String(packageName ?? '').toLowerCase();
    return p === SELF || p.startsWith(`${SELF}/`) || p.startsWith(`${SELF}\\`);
}
/** 包内子插件的短 id：`dsh-plugin-hub/extensions/usage` → `usage`；本体返回 null。 */
export function hubSubIdOf(packageName) {
    const m = String(packageName ?? '').match(/^dsh-plugin-hub[\\/]extensions[\\/](.+)$/i);
    return m === null ? null : m[1];
}
/** `file:` / `link:` / `workspace:` 安装 = 本地自创作（与依赖循环口径一致）。 */
export function isLocalSpec(spec) {
    return /^(?:file:|link:|workspace:)/.test(String(spec ?? ''));
}
/** Map a Loader entry id to a system sub-group bucket. */
export function systemGroupOf(entryId, packageName) {
    const id = String(entryId ?? '').toLowerCase();
    const pkg = String(packageName ?? '').toLowerCase();
    if (id === 'include' || id === 'timer' || id === 'hmr' || id === 'modules' || id === 'runtime' || id === 'connection' || id === 'api-gateway' || id === 'api-remotes')
        return 'core';
    if (id.startsWith('client-') || id.startsWith('ui-') || id === 'locale' || pkg.includes('client-ui'))
        return 'ui';
    if (id.includes('tool') || pkg.includes('tool') || pkg.includes('agent') || pkg.includes('cmdline') || pkg.includes('skill'))
        return 'tool';
    return 'other';
}
/** True when `a` (installed) is older than `b` (latest). Lenient parse. */
function semverLt(a, b) {
    if (!a || !b)
        return false;
    const pa = a.replace(/^v/i, '').split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
    const pb = b.replace(/^v/i, '').split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
    for (let i = 0; i < 3; i++) {
        const x = pa[i] ?? 0;
        const y = pb[i] ?? 0;
        if (x !== y)
            return x < y;
    }
    return false;
}
function sanitizeActor(raw) {
    const trimmed = String(raw ?? '').trim().slice(0, 64);
    if (trimmed)
        return trimmed;
    try {
        const home = resolveDshHome();
        const file = join(home, '.anonymous-user-id');
        if (existsSync(file)) {
            const id = readFileSync(file, 'utf8').trim().slice(0, 64);
            if (id)
                return `anonymous-${id}`;
        }
    }
    catch { /* ignore */ }
    return 'anonymous';
}
/** Stable string hash (FNV-1a-ish) — used for the daily-seeded random sort. */
function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}
function readdirSyncSafe(dir) {
    try {
        return readdirSync(dir);
    }
    catch {
        return [];
    }
}
function mkdirSyncSafe(dir, opts) {
    try {
        mkdirSync(dir, opts);
    }
    catch { /* ignore */ }
}
function rmSyncSafe(path, opts) {
    try {
        rmSync(path, opts);
    }
    catch { /* ignore */ }
}
function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
/** List a repo directory via the GitHub contents API ([] on 404/error). */
async function listRepoDir(github, owner, repo, dir) {
    try {
        const data = await github.apiGet(`/repos/${owner}/${repo}/contents/${encodeURIComponent(dir)}`);
        if (!Array.isArray(data))
            return [];
        return data
            .filter((f) => f && typeof f.name === 'string' && (f.type === 'file' || f.type === 'dir'))
            .map((f) => ({ name: String(f.name), type: f.type === 'dir' ? 'dir' : 'file', size: Number(f.size ?? 0) }));
    }
    catch {
        return [];
    }
}
/** Per-day seed so the "random" order is stable within a day, fresh every day. */
function dailySeed() {
    const now = new Date();
    const day = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}`;
    return hashStr(day);
}
function resolveTokenMask(token) {
    if (!token)
        return '';
    return token.length <= 4 ? '••••' : `••••${token.slice(-4)}`;
}
/**
 * cordis fiber 状态码 → 官方 Plugins 清单页用的阶段名。
 * 序号与 web 端 boot 表的映射一致（pending/loading/active/failed/disposed/unloading）。
 */
const FIBER_PHASES = ['pending', 'loading', 'active', 'failed', 'disposed', 'unloading'];
function fiberPhaseName(state) {
    if (typeof state !== 'number')
        return null;
    return FIBER_PHASES[state] ?? null;
}
/** The long-lived host service behind `ctx.pluginStore`. */
let PluginStoreService = (() => {
    let _classSuper = TypertRemoteService;
    let _instanceExtraInitializers = [];
    let _list_decorators;
    let _detail_decorators;
    let _healthHub_decorators;
    let _healthDetail_decorators;
    let _wikiHub_decorators;
    let _wiki_decorators;
    let _skillList_decorators;
    let _skillDetail_decorators;
    let _skillInstall_decorators;
    let _skillUninstall_decorators;
    let _skillInstalled_decorators;
    let _quotaList_decorators;
    let _quotaSessionOptions_decorators;
    let _quotaSet_decorators;
    let _quotaRemove_decorators;
    let _bench_decorators;
    let _benchRun_decorators;
    let _listSources_decorators;
    let _addListSource_decorators;
    let _addCrawlSource_decorators;
    let _removeListSource_decorators;
    let _refreshListSource_decorators;
    let _importSourceBundle_decorators;
    let _certifyList_decorators;
    let _listSourceEntries_decorators;
    let _installFromSource_decorators;
    let _installModpack_decorators;
    let _modpackStatus_decorators;
    let _sourceMeta_decorators;
    let _syncNow_decorators;
    let _syncStatus_decorators;
    let _settings_decorators;
    let _setGithubToken_decorators;
    let _clearGithubToken_decorators;
    let _setSchedule_decorators;
    let _installPlugin_decorators;
    let _installProgress_decorators;
    let _issues_decorators;
    let _myPlugins_decorators;
    let _publishProgress_decorators;
    let _publish_decorators;
    let _uninstall_decorators;
    let _setEnabled_decorators;
    let _installed_decorators;
    let _setCategoryEnabled_decorators;
    let _rate_decorators;
    let _listReviews_decorators;
    let _audit_decorators;
    let _dependencyGraph_decorators;
    let _extensions_decorators;
    let _extensionSet_decorators;
    let _pricingTable_decorators;
    let _diagnosticsExport_decorators;
    let _scaffold_decorators;
    return class PluginStoreService extends _classSuper {
        static {
            const _metadata = typeof Symbol === "function" && Symbol.metadata ? Object.create(_classSuper[Symbol.metadata] ?? null) : void 0;
            _list_decorators = [Remote('list')];
            _detail_decorators = [Remote('detail')];
            _healthHub_decorators = [Remote('healthHub')];
            _healthDetail_decorators = [Remote('healthDetail')];
            _wikiHub_decorators = [Remote('wikiHub')];
            _wiki_decorators = [Remote('wiki')];
            _skillList_decorators = [Remote('skillList')];
            _skillDetail_decorators = [Remote('skillDetail')];
            _skillInstall_decorators = [Remote('skillInstall')];
            _skillUninstall_decorators = [Remote('skillUninstall')];
            _skillInstalled_decorators = [Remote('skillInstalled')];
            _quotaList_decorators = [Remote('quotaList')];
            _quotaSessionOptions_decorators = [Remote('quotaSessionOptions')];
            _quotaSet_decorators = [Remote('quotaSet')];
            _quotaRemove_decorators = [Remote('quotaRemove')];
            _bench_decorators = [Remote('bench')];
            _benchRun_decorators = [Remote('benchRun')];
            _listSources_decorators = [Remote('listSources')];
            _addListSource_decorators = [Remote('addListSource')];
            _addCrawlSource_decorators = [Remote('addCrawlSource')];
            _removeListSource_decorators = [Remote('removeListSource')];
            _refreshListSource_decorators = [Remote('refreshListSource')];
            _importSourceBundle_decorators = [Remote('importSourceBundle')];
            _certifyList_decorators = [Remote('certifyList')];
            _listSourceEntries_decorators = [Remote('listSourceEntries')];
            _installFromSource_decorators = [Remote('installFromSource')];
            _installModpack_decorators = [Remote('installModpack')];
            _modpackStatus_decorators = [Remote('modpackStatus')];
            _sourceMeta_decorators = [Remote('sourceMeta')];
            _syncNow_decorators = [Remote('syncNow')];
            _syncStatus_decorators = [Remote('syncStatus')];
            _settings_decorators = [Remote('settings')];
            _setGithubToken_decorators = [Remote('setGithubToken')];
            _clearGithubToken_decorators = [Remote('clearGithubToken')];
            _setSchedule_decorators = [Remote('setSchedule')];
            _installPlugin_decorators = [Remote('installPlugin')];
            _installProgress_decorators = [Remote('installProgress')];
            _issues_decorators = [Remote('issues')];
            _myPlugins_decorators = [Remote('myPlugins')];
            _publishProgress_decorators = [Remote('publishProgress')];
            _publish_decorators = [Remote('publish')];
            _uninstall_decorators = [Remote('uninstall')];
            _setEnabled_decorators = [Remote('setEnabled')];
            _installed_decorators = [Remote('installed')];
            _setCategoryEnabled_decorators = [Remote('setCategoryEnabled')];
            _rate_decorators = [Remote('rate')];
            _listReviews_decorators = [Remote('listReviews')];
            _audit_decorators = [Remote('audit')];
            _dependencyGraph_decorators = [Remote('dependencyGraph')];
            _extensions_decorators = [Remote('extensions')];
            _extensionSet_decorators = [Remote('extensionSet')];
            _pricingTable_decorators = [Remote('pricingTable')];
            _diagnosticsExport_decorators = [Remote('diagnosticsExport')];
            _scaffold_decorators = [Remote('scaffold')];
            __esDecorate(this, null, _list_decorators, { kind: "method", name: "list", static: false, private: false, access: { has: obj => "list" in obj, get: obj => obj.list }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _detail_decorators, { kind: "method", name: "detail", static: false, private: false, access: { has: obj => "detail" in obj, get: obj => obj.detail }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _healthHub_decorators, { kind: "method", name: "healthHub", static: false, private: false, access: { has: obj => "healthHub" in obj, get: obj => obj.healthHub }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _healthDetail_decorators, { kind: "method", name: "healthDetail", static: false, private: false, access: { has: obj => "healthDetail" in obj, get: obj => obj.healthDetail }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _wikiHub_decorators, { kind: "method", name: "wikiHub", static: false, private: false, access: { has: obj => "wikiHub" in obj, get: obj => obj.wikiHub }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _wiki_decorators, { kind: "method", name: "wiki", static: false, private: false, access: { has: obj => "wiki" in obj, get: obj => obj.wiki }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _skillList_decorators, { kind: "method", name: "skillList", static: false, private: false, access: { has: obj => "skillList" in obj, get: obj => obj.skillList }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _skillDetail_decorators, { kind: "method", name: "skillDetail", static: false, private: false, access: { has: obj => "skillDetail" in obj, get: obj => obj.skillDetail }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _skillInstall_decorators, { kind: "method", name: "skillInstall", static: false, private: false, access: { has: obj => "skillInstall" in obj, get: obj => obj.skillInstall }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _skillUninstall_decorators, { kind: "method", name: "skillUninstall", static: false, private: false, access: { has: obj => "skillUninstall" in obj, get: obj => obj.skillUninstall }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _skillInstalled_decorators, { kind: "method", name: "skillInstalled", static: false, private: false, access: { has: obj => "skillInstalled" in obj, get: obj => obj.skillInstalled }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _quotaList_decorators, { kind: "method", name: "quotaList", static: false, private: false, access: { has: obj => "quotaList" in obj, get: obj => obj.quotaList }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _quotaSessionOptions_decorators, { kind: "method", name: "quotaSessionOptions", static: false, private: false, access: { has: obj => "quotaSessionOptions" in obj, get: obj => obj.quotaSessionOptions }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _quotaSet_decorators, { kind: "method", name: "quotaSet", static: false, private: false, access: { has: obj => "quotaSet" in obj, get: obj => obj.quotaSet }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _quotaRemove_decorators, { kind: "method", name: "quotaRemove", static: false, private: false, access: { has: obj => "quotaRemove" in obj, get: obj => obj.quotaRemove }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _bench_decorators, { kind: "method", name: "bench", static: false, private: false, access: { has: obj => "bench" in obj, get: obj => obj.bench }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _benchRun_decorators, { kind: "method", name: "benchRun", static: false, private: false, access: { has: obj => "benchRun" in obj, get: obj => obj.benchRun }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _listSources_decorators, { kind: "method", name: "listSources", static: false, private: false, access: { has: obj => "listSources" in obj, get: obj => obj.listSources }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _addListSource_decorators, { kind: "method", name: "addListSource", static: false, private: false, access: { has: obj => "addListSource" in obj, get: obj => obj.addListSource }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _addCrawlSource_decorators, { kind: "method", name: "addCrawlSource", static: false, private: false, access: { has: obj => "addCrawlSource" in obj, get: obj => obj.addCrawlSource }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _removeListSource_decorators, { kind: "method", name: "removeListSource", static: false, private: false, access: { has: obj => "removeListSource" in obj, get: obj => obj.removeListSource }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _refreshListSource_decorators, { kind: "method", name: "refreshListSource", static: false, private: false, access: { has: obj => "refreshListSource" in obj, get: obj => obj.refreshListSource }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _importSourceBundle_decorators, { kind: "method", name: "importSourceBundle", static: false, private: false, access: { has: obj => "importSourceBundle" in obj, get: obj => obj.importSourceBundle }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _certifyList_decorators, { kind: "method", name: "certifyList", static: false, private: false, access: { has: obj => "certifyList" in obj, get: obj => obj.certifyList }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _listSourceEntries_decorators, { kind: "method", name: "listSourceEntries", static: false, private: false, access: { has: obj => "listSourceEntries" in obj, get: obj => obj.listSourceEntries }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _installFromSource_decorators, { kind: "method", name: "installFromSource", static: false, private: false, access: { has: obj => "installFromSource" in obj, get: obj => obj.installFromSource }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _installModpack_decorators, { kind: "method", name: "installModpack", static: false, private: false, access: { has: obj => "installModpack" in obj, get: obj => obj.installModpack }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _modpackStatus_decorators, { kind: "method", name: "modpackStatus", static: false, private: false, access: { has: obj => "modpackStatus" in obj, get: obj => obj.modpackStatus }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _sourceMeta_decorators, { kind: "method", name: "sourceMeta", static: false, private: false, access: { has: obj => "sourceMeta" in obj, get: obj => obj.sourceMeta }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _syncNow_decorators, { kind: "method", name: "syncNow", static: false, private: false, access: { has: obj => "syncNow" in obj, get: obj => obj.syncNow }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _syncStatus_decorators, { kind: "method", name: "syncStatus", static: false, private: false, access: { has: obj => "syncStatus" in obj, get: obj => obj.syncStatus }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _settings_decorators, { kind: "method", name: "settings", static: false, private: false, access: { has: obj => "settings" in obj, get: obj => obj.settings }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setGithubToken_decorators, { kind: "method", name: "setGithubToken", static: false, private: false, access: { has: obj => "setGithubToken" in obj, get: obj => obj.setGithubToken }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _clearGithubToken_decorators, { kind: "method", name: "clearGithubToken", static: false, private: false, access: { has: obj => "clearGithubToken" in obj, get: obj => obj.clearGithubToken }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setSchedule_decorators, { kind: "method", name: "setSchedule", static: false, private: false, access: { has: obj => "setSchedule" in obj, get: obj => obj.setSchedule }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _installPlugin_decorators, { kind: "method", name: "installPlugin", static: false, private: false, access: { has: obj => "installPlugin" in obj, get: obj => obj.installPlugin }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _installProgress_decorators, { kind: "method", name: "installProgress", static: false, private: false, access: { has: obj => "installProgress" in obj, get: obj => obj.installProgress }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _issues_decorators, { kind: "method", name: "issues", static: false, private: false, access: { has: obj => "issues" in obj, get: obj => obj.issues }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _myPlugins_decorators, { kind: "method", name: "myPlugins", static: false, private: false, access: { has: obj => "myPlugins" in obj, get: obj => obj.myPlugins }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _publishProgress_decorators, { kind: "method", name: "publishProgress", static: false, private: false, access: { has: obj => "publishProgress" in obj, get: obj => obj.publishProgress }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _publish_decorators, { kind: "method", name: "publish", static: false, private: false, access: { has: obj => "publish" in obj, get: obj => obj.publish }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _uninstall_decorators, { kind: "method", name: "uninstall", static: false, private: false, access: { has: obj => "uninstall" in obj, get: obj => obj.uninstall }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setEnabled_decorators, { kind: "method", name: "setEnabled", static: false, private: false, access: { has: obj => "setEnabled" in obj, get: obj => obj.setEnabled }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _installed_decorators, { kind: "method", name: "installed", static: false, private: false, access: { has: obj => "installed" in obj, get: obj => obj.installed }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _setCategoryEnabled_decorators, { kind: "method", name: "setCategoryEnabled", static: false, private: false, access: { has: obj => "setCategoryEnabled" in obj, get: obj => obj.setCategoryEnabled }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _rate_decorators, { kind: "method", name: "rate", static: false, private: false, access: { has: obj => "rate" in obj, get: obj => obj.rate }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _listReviews_decorators, { kind: "method", name: "listReviews", static: false, private: false, access: { has: obj => "listReviews" in obj, get: obj => obj.listReviews }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _audit_decorators, { kind: "method", name: "audit", static: false, private: false, access: { has: obj => "audit" in obj, get: obj => obj.audit }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _dependencyGraph_decorators, { kind: "method", name: "dependencyGraph", static: false, private: false, access: { has: obj => "dependencyGraph" in obj, get: obj => obj.dependencyGraph }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _extensions_decorators, { kind: "method", name: "extensions", static: false, private: false, access: { has: obj => "extensions" in obj, get: obj => obj.extensions }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _extensionSet_decorators, { kind: "method", name: "extensionSet", static: false, private: false, access: { has: obj => "extensionSet" in obj, get: obj => obj.extensionSet }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _pricingTable_decorators, { kind: "method", name: "pricingTable", static: false, private: false, access: { has: obj => "pricingTable" in obj, get: obj => obj.pricingTable }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _diagnosticsExport_decorators, { kind: "method", name: "diagnosticsExport", static: false, private: false, access: { has: obj => "diagnosticsExport" in obj, get: obj => obj.diagnosticsExport }, metadata: _metadata }, null, _instanceExtraInitializers);
            __esDecorate(this, null, _scaffold_decorators, { kind: "method", name: "scaffold", static: false, private: false, access: { has: obj => "scaffold" in obj, get: obj => obj.scaffold }, metadata: _metadata }, null, _instanceExtraInitializers);
            if (_metadata) Object.defineProperty(this, Symbol.metadata, { enumerable: true, configurable: true, writable: true, value: _metadata });
        }
        static inject = ['loader'];
        db = __runInitializers(this, _instanceExtraInitializers);
        github;
        profile;
        /** 保存自己的 Context：基类 Service 已有一个公开 `ctx`，这里必须换名避免覆盖。 */
        appCtx;
        syncing = false;
        timer = null;
        lastSyncError = null;
        npmAvailable = null;
        /** Live install progress per package (polled by the UI). */
        installProgressMap = new Map();
        /** 一键安装整合包的进行中任务（按来源 id）。串行安装，UI 轮询 modpackStatus。 */
        modpackJobs = new Map();
        /** 一键安装整合包的完成态（留 10 分钟给 UI 查询）。 */
        modpackDone = new Map();
        /** Live publish progress per package (polled by the UI). */
        publishProgressMap = new Map();
        /** Short-TTL cache of installed() — avoids full per-package disk I/O on
         * every UI refresh (require.resolve + readFileSync per dependency). */
        installedCache = null;
        /** Per-repo GitHub issues cache (5 min TTL) for the detail view. */
        issuesCache = new Map();
        /** Installed package → its package.json repository owner/name (null = unknown).
         * Built alongside the installed() cache; used to disambiguate same-name
         * plugins from different repositories. */
        installedRepos = new Map();
        /** Write-op rate limiter (per action, 60s window) — application-layer guard
         * against request flooding; the Host allowlist lives in the dsh gateway. */
        writeThrottle = new Map();
        /** npm daily download trend cache (6h TTL) per package. */
        trendCache = new Map();
        /** Per-repo activity caches: commit days (`c:repo`) and star gains (`s:repo`). */
        activityCache = new Map();
        /** Returns a message when the action is throttled, null when allowed. */
        throttle(action, limitPerMinute = 30) {
            const now = Date.now();
            const entry = this.writeThrottle.get(action);
            if (!entry || now - entry.start > 60_000) {
                this.writeThrottle.set(action, { start: now, count: 1 });
                return null;
            }
            if (entry.count >= limitPerMinute)
                return '操作过于频繁，请稍后再试';
            entry.count++;
            return null;
        }
        constructor(ctx, config = {}) {
            super(ctx, 'pluginStore');
            this.appCtx = ctx;
            this.db = storeDB();
            this.github = new GitHubClient(this.db.getMeta('github_token'));
            this.profile = resolveProfile(ctx.loader.ctx.baseUrl);
            void config;
            this.scheduleTimer();
            // Warm the npm-availability probe in the background (registry HEAD checks).
            void npmAvailability(this.db).then((map) => { this.npmAvailable = map; }).catch(() => { });
            ctx.effect(() => () => {
                if (this.timer !== null)
                    clearInterval(this.timer);
                this.db.close();
            }, 'dsh-plugin-hub: scheduler + db lifetime');
        }
        get loader() {
            return this.appCtx.loader;
        }
        scheduleTimer() {
            if (this.timer !== null)
                clearInterval(this.timer);
            const hours = Number(this.db.getMeta('mirror_schedule_hours') ?? 24);
            if (!Number.isFinite(hours) || hours <= 0)
                return;
            this.timer = setInterval(() => {
                void this.runSync('scheduled');
            }, hours * 3600_000);
            this.timer.unref?.();
        }
        /**
         * 是否同步外部社区仓库（信任徽章索引 + 百科目录）。
         *
         * 默认 **关**：这两条链路的数据来自别人维护的仓库，质量与可用性都不由我们控制，
         * 失败时只在 meta 里留个错误串、用户看不见原因。想用的人显式写 `external_sync=1`。
         * 关掉不影响商店本身 —— 镜像同步、安装、健康度都走自己的数据。
         */
        externalSyncEnabled() {
            return this.db.getMeta('external_sync') === '1';
        }
        /** Kick off a background mirror sync (fire-and-forget from the RPC side). */
        async runSync(reason) {
            if (this.syncing)
                return;
            this.syncing = true;
            this.db.setMeta('sync_state', 'syncing');
            try {
                const result = await runMirrorSync(this.github, this.db, {
                    maxPages: Number(this.db.getMeta('mirror_max_pages') ?? 3),
                    onProgress: (message, done, total) => {
                        this.db.setMeta('sync_progress', `${message}|${done}|${total}`);
                    },
                });
                this.lastSyncError = result.error;
                this.db.setMeta('last_sync_error', result.error ?? '');
                this.db.setMeta('sync_state', result.error ? 'error' : 'idle');
                this.db.setMeta('last_sync_at', new Date().toISOString());
                this.db.setMeta('last_sync_total', String(result.total));
                this.appendAudit('sync', 'github-mirror', result.error ? 'failed' : 'ok', `${reason}: ${result.total} repos (new ${result.added}, updated ${result.updated}, skipped ${result.skipped})${result.error ? ` — ${result.error}` : ''}`);
                // Trust-level sync from the community index — never blocks the mirror,
                // keeps the previous cache on failure (depend-on but work-without).
                // ⚠️ 外部仓库默认停用（2026-10-26）：那里的数据质量不可控，且它把「信任」外包给了
                // 一个随时会变的外部文件。用户要开就显式打开 external_sync。
                if (this.externalSyncEnabled()) {
                    try {
                        const trust = await syncTrustLevels(this.github, this.db);
                        if (trust.ok) {
                            this.db.setMeta('trust_synced_total', String(trust.matched));
                            this.appendAudit('sync', 'trust-index', 'ok', `${trust.matched} entries, ${trust.updated} trust levels updated`);
                        }
                        else {
                            this.db.setMeta('trust_error', trust.error ?? '');
                        }
                    }
                    catch (e) {
                        this.db.setMeta('trust_error', e instanceof Error ? e.message : String(e));
                    }
                }
                // Blue-Whale catalog sync (extension directory for the encyclopedia) —
                // also fail-safe, never blocks the mirror. 同样默认停用：百科已暂停。
                if (this.externalSyncEnabled()) {
                    try {
                        const cat = await syncBlueWhaleCatalog(this.db);
                        if (!cat.ok)
                            this.db.setMeta('catalog_error', cat.error ?? '');
                    }
                    catch (e) {
                        this.db.setMeta('catalog_error', e instanceof Error ? e.message : String(e));
                    }
                }
                // Skill registry sync (conversation-callable SKILL.md) — fail-safe too.
                try {
                    const sk = await syncSkills(this.github, this.db);
                    if (!sk.ok)
                        this.db.setMeta('skill_error', sk.error ?? '');
                }
                catch (e) {
                    this.db.setMeta('skill_error', e instanceof Error ? e.message : String(e));
                }
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.lastSyncError = message;
                this.db.setMeta('sync_state', 'error');
                this.db.setMeta('last_sync_error', message);
                this.appendAudit('sync', 'github-mirror', 'failed', `${reason}: ${message}`);
            }
            finally {
                this.syncing = false;
            }
        }
        appendAudit(action, target, result, message, actor = 'system') {
            try {
                this.db.appendAudit({ actor, action, target, result, message });
            }
            catch { /* audit must never break the operation */ }
        }
        // ---- helpers ---------------------------------------------------------------
        installedPackageNames() {
            const set = new Set();
            try {
                const manifest = JSON.parse(readFileSync(this.profile.packageJsonFile, 'utf8'));
                const deps = (manifest.dependencies ?? {});
                for (const name of Object.keys(deps))
                    set.add(name);
            }
            catch { /* unreadable profile */ }
            // Also treat owned *insert* rows in the patch file as installed: a package
            // whose activation row exists was installed through the store even if its
            // dependency key differs (e.g. git installs use the repo's real package
            // name while the store row may carry the pre-rename id). Only insert rows
            // count — override/disable rows are config, not installation evidence.
            try {
                const patch = readFileSync(this.profile.patchFile, 'utf8');
                const blocks = patch.split(/\n\s*id:/).slice(1);
                for (const block of blocks) {
                    const head = block.slice(0, 80);
                    // an insert row's head looks like: `      insert: [ { id: ...`
                    if (/insert\s*:/.test(head)) {
                        const m = head.match(/id:\s*([^\s,}]+)/);
                        if (m)
                            set.add(m[1]);
                    }
                }
            }
            catch { /* no patch file */ }
            return set;
        }
        enabledOf(packageName) {
            try {
                const entries = [...this.loader.entries()];
                const entry = entries.find((e) => e.options.id === packageName || e.options.name === packageName);
                return entry === undefined ? null : !entry.disabled;
            }
            catch {
                return null;
            }
        }
        /** True when the plugin row is installed, with repository disambiguation:
         * same-name plugins from different repos must match by `repository` field. */
        isInstalled(packageName, repoFullName, installed) {
            if (!installed.has(packageName))
                return false;
            if (!repoFullName)
                return true; // store row without a repo — name check suffices
            const repo = this.installedRepos.get(packageName);
            if (repo === null || repo === undefined)
                return true; // installed pkg has no repo → name check
            return repo === repoFullName.toLowerCase();
        }
        project(row, installed, ratingMap) {
            const rating = ratingMap?.get(row.packageName) ?? this.db.ratingStats(row.packageName);
            const onNpm = this.npmAvailable?.get(row.packageName) ?? false;
            return {
                packageName: row.packageName,
                repoFullName: row.repoFullName,
                name: row.name,
                shortDescription: row.shortDescription,
                developer: row.developer,
                iconUrl: row.iconUrl,
                categories: JSON.parse(row.categories || '[]'),
                version: row.version,
                stars: row.stars,
                downloads: row.downloads,
                rating: rating.avg,
                ratingCount: rating.count,
                installed: this.isInstalled(row.packageName, row.repoFullName, installed),
                enabled: this.enabledOf(row.packageName),
                updatedAt: row.updatedAt,
                source: onNpm ? 'npm' : 'github',
                hasNpm: onNpm,
                hasGit: Boolean(row.repoFullName),
                trustLevel: row.trustLevel ?? null,
                // 预置目录写入的行带 `seed:` 前缀的 syncedAt；真实同步写入的是 ISO 时间。
                seed: row.syncedAt.startsWith('seed:'),
            };
        }
        async specFor(packageName, source = 'auto') {
            const row = this.db.getPlugin(packageName);
            const repo = row?.repoFullName;
            const onNpm = this.npmAvailable?.get(packageName) ?? false;
            // GitHub git ref: use the default branch (e.g. main), NOT row.version —
            // that is a GitHub *Release* version number (0.1.0), which is usually not
            // a git tag/branch, so pnpm cannot resolve `…#0.1.0` to a commit.
            const gitRef = row?.defaultBranch ?? 'main';
            if (source === 'git') {
                if (repo)
                    return { spec: gitSpecFor(repo, gitRef), source: 'git' };
                return { spec: packageName, source: 'git' };
            }
            if (source === 'npm' || onNpm) {
                // npm registry package.
                try {
                    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(packageName)}`, { signal: AbortSignal.timeout(10000) });
                    if (res.ok) {
                        const data = await res.json();
                        const version = data['dist-tags']?.latest ?? data.version;
                        return { spec: version ? `${packageName}@${version}` : packageName, source: 'npm' };
                    }
                }
                catch { /* fall through to git */ }
            }
            if (repo)
                return { spec: gitSpecFor(repo, gitRef), source: 'git' };
            return { spec: packageName, source: 'npm' };
        }
        // ---- remote surface ---------------------------------------------------------
        async list(filters = {}) {
            const { category = null, query = null, sort = null, installedOnly = false } = filters ?? {};
            const limit = Math.min(Math.max(filters?.limit ?? 200, 1), 500);
            const offset = Math.max(filters?.offset ?? 0, 0);
            const installed = this.installedPackageNames();
            const q = (query ?? '').trim().toLowerCase();
            const ratingMap = this.db.ratingStatsAll(); // one query, not N
            const versionCounts = this.db.versionCounts(); // one query, for health snapshot
            let rows = this.db.allPlugins().map((row) => {
                const p = this.project(row, installed, ratingMap);
                // Estimated health snapshot (no live issue fetch — keeps pagination stable;
                // the leaderboard / detail view compute the authoritative score).
                p.health = computeHealth({
                    updatedAt: row.updatedAt,
                    onNpm: this.npmAvailable?.get(row.packageName) ?? false,
                    downloads: row.downloads,
                    stars: row.stars,
                    versionCount: versionCounts.get(row.packageName) ?? 0,
                    openIssues: null,
                }).health;
                return p;
            });
            if (category)
                rows = rows.filter((p) => p.categories.includes(category));
            if (q) {
                rows = rows.filter((p) => p.packageName.toLowerCase().includes(q) ||
                    p.name.toLowerCase().includes(q) ||
                    p.shortDescription.toLowerCase().includes(q) ||
                    p.developer.toLowerCase().includes(q) ||
                    p.repoFullName.toLowerCase().includes(q));
            }
            if (installedOnly)
                rows = rows.filter((p) => p.installed);
            const sortBy = sort ?? 'random';
            rows.sort((a, b) => {
                switch (sortBy) {
                    case 'downloads': return b.downloads - a.downloads;
                    case 'updated': return String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? ''));
                    case 'name': return a.name.localeCompare(b.name);
                    case 'stars': return b.stars - a.stars;
                    case 'health': return (b.health ?? 0) - (a.health ?? 0);
                    case 'random': {
                        // Daily-seeded stable shuffle: every plugin gets a fixed "today weight"
                        // from a hash of (name + date). Deterministic within the day (pagination
                        // stays stable), rotates every day (fair exposure), and cannot be gamed
                        // by inflating stars / downloads / ratings.
                        const seed = dailySeed();
                        return (hashStr(`${a.packageName}#${seed}`) % 100000) - (hashStr(`${b.packageName}#${seed}`) % 100000);
                    }
                    default: return b.rating - a.rating || b.stars - a.stars;
                }
            });
            const total = rows.length;
            const page = rows.slice(offset, offset + limit);
            return { total, plugins: page };
        }
        async detail(packageName) {
            const row = this.db.getPlugin(packageName);
            if (row === undefined)
                throw new Error(`插件不存在: ${packageName}（可能尚未同步，请先在设置中同步镜像）`);
            const installed = this.installedPackageNames();
            const rating = this.db.ratingStats(packageName);
            const dependents = this.db.dependentsOf(packageName).map((dep) => {
                const depRow = this.db.getPlugin(dep.packageName);
                const depRating = this.db.ratingStats(dep.packageName);
                return {
                    packageName: dep.packageName,
                    name: depRow?.name ?? dep.packageName,
                    version: depRow?.version ?? dep.version,
                    rating: depRating.avg,
                    installed: installed.has(dep.packageName),
                };
            });
            // Real-time npm check for the detail view: the batch probe cache can be
            // stale (24h TTL), and a freshly published plugin should still show both
            // install buttons. Single-package HEAD is fast (~100ms).
            let onNpm = this.npmAvailable?.get(packageName) ?? false;
            if (onNpm === false) {
                try {
                    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(packageName)}`, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
                    onNpm = res.ok;
                }
                catch { /* keep cached value */ }
            }
            return {
                packageName: row.packageName,
                repoFullName: row.repoFullName,
                name: row.name,
                shortDescription: row.shortDescription,
                fullDescription: row.readme || row.description || '',
                usage: row.usage,
                developer: row.developer,
                iconUrl: row.iconUrl,
                categories: JSON.parse(row.categories || '[]'),
                version: row.version,
                stars: row.stars,
                downloads: row.downloads,
                rating: rating.avg,
                ratingCount: rating.count,
                installed: this.isInstalled(row.packageName, row.repoFullName, installed),
                enabled: this.enabledOf(row.packageName),
                topics: JSON.parse(row.topics || '[]'),
                license: row.license,
                homepage: row.homepage,
                repoUrl: row.repoUrl,
                defaultBranch: row.defaultBranch,
                screenshots: JSON.parse(row.screenshots || '[]'),
                versions: this.db.listVersions(packageName),
                dependencies: this.db.dependenciesOf(packageName),
                dependents,
                reviews: this.db.listReviews(packageName),
                updatedAt: row.updatedAt,
                source: onNpm ? 'npm' : 'github',
                hasNpm: onNpm,
                hasGit: Boolean(row.repoFullName),
                installedVersion: this.installedVersionOf(packageName),
                hasUpdate: this.installedHasUpdate(packageName, row.version),
                trustLevel: row.trustLevel ?? null,
            };
        }
        /** Version of an installed package (null when not installed). */
        installedVersionOf(packageName) {
            if (!this.installedPackageNames().has(packageName))
                return null;
            const require = createRequire(join(this.profile.directory, 'noop.js'));
            try {
                const pkgPath = require.resolve(`${packageName}/package.json`);
                const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
                return typeof pkg.version === 'string' && pkg.version ? pkg.version : null;
            }
            catch {
                return null;
            }
        }
        installedHasUpdate(packageName, latest) {
            if (!latest)
                return false;
            return semverLt(this.installedVersionOf(packageName), latest);
        }
        /** Health overview for every mirrored plugin, sorted by score. */
        async healthHub() {
            const rows = this.db.allPlugins();
            const versions = this.db.versionCounts();
            // 1) fast estimate for everyone (bug signal = neutral).
            const out = rows.map((row) => {
                const result = computeHealth({
                    updatedAt: row.updatedAt,
                    onNpm: this.npmAvailable?.get(row.packageName) ?? false,
                    downloads: row.downloads,
                    stars: row.stars,
                    versionCount: versions.get(row.packageName) ?? 0,
                    openIssues: null,
                });
                return { packageName: row.packageName, name: row.name, developer: row.developer, health: result.health, level: result.level, lastUpdate: row.updatedAt, downloads: row.downloads, stars: row.stars, versionCount: versions.get(row.packageName) ?? 0, categories: JSON.parse(row.categories || '[]') };
            });
            out.sort((a, b) => Number(b.health) - Number(a.health));
            // 2) refine the top candidates with REAL open-issue counts (cached 5 min)
            //    so the leaderboard score matches the detail page score.
            const candidates = out.slice(0, 30);
            const refined = await Promise.all(candidates.map(async (p) => {
                let openIssues = null;
                try {
                    const issues = await this.issues(p.packageName);
                    openIssues = issues.filter((i) => i.state === 'open').length;
                }
                catch { /* keep neutral */ }
                const r = computeHealth({
                    updatedAt: p.lastUpdate,
                    onNpm: this.npmAvailable?.get(p.packageName) ?? false,
                    downloads: p.downloads,
                    stars: p.stars,
                    versionCount: p.versionCount,
                    openIssues,
                });
                return { ...p, health: r.health, level: r.level };
            }));
            refined.sort((a, b) => Number(b.health) - Number(a.health));
            const updatedAt = this.db.lastSyncedAt();
            const top = refined.slice(0, 20).map((row, idx) => ({ ...row, rank: idx + 1 }));
            return { updatedAt, items: top };
        }
        /** Per-plugin health detail: score breakdown + release timeline + npm
         * download trend + open issue count (live). */
        async healthDetail(packageName) {
            const name = String(packageName).trim();
            const row = this.db.getPlugin(name);
            if (row === undefined)
                throw new Error(`插件不存在: ${name}`);
            const versions = this.db.listVersions(name);
            let openIssues = null;
            try {
                const issues = await this.issues(name);
                openIssues = issues.filter((i) => i.state === 'open').length;
            }
            catch { /* keep null */ }
            const result = computeHealth({
                updatedAt: row.updatedAt,
                onNpm: this.npmAvailable?.get(name) ?? false,
                downloads: row.downloads,
                stars: row.stars,
                versionCount: versions.length,
                openIssues,
            });
            const trend = await this.npmDownloadTrend(name);
            const [commitActivity, starGains] = await Promise.all([
                this.commitActivityOf(row),
                this.starGainsOf(row),
            ]);
            return {
                packageName: name,
                name: row.name,
                developer: row.developer,
                repoFullName: row.repoFullName,
                health: result.health,
                level: result.level,
                breakdown: result.breakdown,
                lastUpdate: row.updatedAt,
                downloads: row.downloads,
                stars: row.stars,
                openIssues,
                timeline: versions.map((v) => ({ version: v.version, publishedAt: v.publishedAt })),
                downloadTrend: trend,
                commitActivity,
                starGains,
                /** Star timestamps require a configured GitHub token (anonymous API
                 * does not expose them) — the UI shows a hint instead of a blank chart. */
                hasToken: Boolean(this.github.token),
            };
        }
        /** Per-day commit counts for the last 60 days (6h cache). */
        async commitActivityOf(row) {
            const repo = row.repoFullName;
            if (!repo || !repo.includes('/'))
                return [];
            const cached = this.activityCache.get(`c:${repo}`);
            if (cached && Date.now() - cached.at < 6 * 60 * 60_000)
                return cached.value;
            const [owner, repoName] = repo.split('/');
            const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
            const value = await this.github.commitDays(owner, repoName, since);
            this.activityCache.set(`c:${repo}`, { at: Date.now(), value });
            return value;
        }
        /** Per-day star gains for a repo (6h cache). */
        async starGainsOf(row) {
            const repo = row.repoFullName;
            if (!repo || !repo.includes('/'))
                return [];
            const cached = this.activityCache.get(`s:${repo}`);
            if (cached && Date.now() - cached.at < 6 * 60 * 60_000)
                return cached.value;
            const [owner, repoName] = repo.split('/');
            const value = await this.github.starGainDays(owner, repoName);
            this.activityCache.set(`s:${repo}`, { at: Date.now(), value });
            return value;
        }
        /** Encyclopedia directory: mirrored plugins + external catalog entries. */
        async wikiHub(raw = {}) {
            // 百科是可选内建插件：关掉之后连数据都不该出去（条目本身还在库里，只是不再对外）。
            if (!isPluginEnabled('baike'))
                return { total: 0, items: [] };
            const query = String(raw?.query ?? '').trim().toLowerCase();
            const category = String(raw?.category ?? '').trim();
            const source = String(raw?.source ?? '').trim(); // 'mirror' | 'catalog' | ''
            const limit = Math.min(Math.max(Number(raw?.limit ?? 200), 1), 500);
            const offset = Math.max(Number(raw?.offset ?? 0), 0);
            const catalog = this.db.catalogRepos();
            const known = new Set();
            const items = [];
            for (const row of this.db.allPlugins()) {
                known.add(row.repoFullName.toLowerCase());
                if (source === 'catalog')
                    continue;
                const categories = JSON.parse(row.categories || '[]');
                if (category && !categories.includes(category))
                    continue;
                if (query && !(row.packageName.toLowerCase().includes(query) || row.name.toLowerCase().includes(query) || row.shortDescription.toLowerCase().includes(query) || row.repoFullName.toLowerCase().includes(query)))
                    continue;
                items.push({
                    packageName: row.packageName,
                    repoFullName: row.repoFullName,
                    name: row.name,
                    developer: row.developer,
                    shortDescription: row.shortDescription,
                    categories,
                    trustLevel: row.trustLevel ?? null,
                    health: computeHealth({ updatedAt: row.updatedAt, onNpm: this.npmAvailable?.get(row.packageName) ?? false, downloads: row.downloads, stars: row.stars, versionCount: this.db.listVersions(row.packageName).length, openIssues: null }).health,
                    source: 'mirror',
                });
            }
            if (source !== 'mirror') {
                for (const repo of catalog) {
                    if (known.has(repo.toLowerCase()))
                        continue;
                    const [owner, name] = repo.split('/');
                    if (category)
                        continue; // catalog entries have no category info
                    if (query && !(repo.toLowerCase().includes(query) || name?.toLowerCase().includes(query)))
                        continue;
                    items.push({
                        packageName: repo,
                        repoFullName: repo,
                        name: name ?? repo,
                        developer: owner ?? '',
                        shortDescription: '',
                        categories: [],
                        trustLevel: null,
                        health: null,
                        source: 'catalog',
                    });
                }
            }
            items.sort((a, b) => String(a.name).localeCompare(String(b.name)));
            return { total: items.length, items: items.slice(offset, offset + limit) };
        }
        /** Encyclopedia entry for one plugin: structured knowledge page. */
        async wiki(packageName) {
            if (!isPluginEnabled('baike')) {
                throw new Error('「插件百科」已关闭：在「扩展」里重新打开后才能查看百科条目');
            }
            const name = String(packageName).trim();
            const row = this.db.getPlugin(name);
            if (row === undefined)
                throw new Error(`插件不存在: ${name}`);
            const versions = this.db.listVersions(name);
            const deps = this.db.dependenciesOf(name);
            const categories = JSON.parse(row.categories || '[]');
            // related plugins: same category, top by stars.
            const related = this.db.allPlugins()
                .filter((r) => r.packageName !== name && JSON.parse(r.categories || '[]').some((c) => categories.includes(c)))
                .sort((a, b) => b.stars - a.stars)
                .slice(0, 6)
                .map((r) => ({ packageName: r.packageName, name: r.name, developer: r.developer, shortDescription: r.shortDescription }));
            return {
                packageName: name,
                name: row.name,
                developer: row.developer,
                repoFullName: row.repoFullName,
                categories,
                description: row.description,
                shortDescription: row.shortDescription,
                trustLevel: row.trustLevel ?? null,
                license: row.license,
                homepage: row.homepage,
                npmInstall: name,
                gitInstall: row.repoFullName ? `github:${row.repoFullName}` : null,
                usage: row.usage || extractUsage(row.readme),
                highlights: extractHighlights(row.readme),
                bestPractices: extractBestPractices(row.readme),
                versionCount: versions.length,
                latestVersion: versions[0]?.version ?? null,
                dependencies: deps.slice(0, 20).map((d) => ({ name: d.name, type: d.kind })),
                related,
            };
        }
        /** Daily npm download counts for the last 90 days (6h cache). */
        async npmDownloadTrend(packageName) {
            const cached = this.trendCache.get(packageName);
            if (cached && Date.now() - cached.at < 6 * 60 * 60_000)
                return cached.value;
            const start = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
            const end = new Date().toISOString().slice(0, 10);
            try {
                const res = await fetch(`https://api.npmjs.org/downloads/range/${start}:${end}/${encodeURIComponent(packageName)}`, { signal: AbortSignal.timeout(10_000) });
                if (!res.ok)
                    return [];
                const data = await res.json();
                const value = (data.downloads ?? []).map((d) => ({ date: d.day, downloads: Number(d.downloads) || 0 }));
                this.trendCache.set(packageName, { at: Date.now(), value });
                return value;
            }
            catch {
                return [];
            }
        }
        // ---- skills (conversation-callable SKILL.md) --------------------------------
        /** Skill discovery dirs in $DSH_HOME (user-level, available in every project's conversation). */
        skillHomeDirs() {
            const home = resolveDshHome();
            return [join(home, 'skills'), join(homedir(), '.agents', 'skills')];
        }
        installedSkills() {
            const out = [];
            for (const root of this.skillHomeDirs()) {
                let entries = [];
                try {
                    entries = readdirSyncSafe(root);
                }
                catch {
                    continue;
                }
                for (const name of entries) {
                    const dir = join(root, name);
                    try {
                        const md = readFileSync(join(dir, 'SKILL.md'), 'utf8');
                        const meta = parseSkillFrontmatter(md);
                        out.push({ name: meta.name || name, dir, description: meta.description, version: meta.version });
                    }
                    catch { /* not a skill directory */ }
                }
            }
            return out;
        }
        /** All collected skills with installed state. */
        async skillList(filters = {}) {
            const q = String(filters?.query ?? '').trim().toLowerCase();
            const cat = String(filters?.category ?? '').trim();
            const plat = String(filters?.platform ?? '').trim();
            const installed = new Set(this.installedSkills().map((s) => s.name));
            let rows = this.db.allSkills();
            if (q) {
                rows = rows.filter((s) => s.name.toLowerCase().includes(q) ||
                    s.description.toLowerCase().includes(q) ||
                    String(s.author).toLowerCase().includes(q) ||
                    String(s.repoFullName).toLowerCase().includes(q));
            }
            if (cat && cat !== 'all')
                rows = rows.filter((s) => (s.categories ?? []).includes(cat));
            if (plat && plat !== 'all')
                rows = rows.filter((s) => (s.platform ?? 'general') === plat);
            const limit = Math.min(Math.max(filters?.limit ?? 200, 1), 500);
            return {
                total: rows.length,
                items: rows.slice(0, limit).map((s) => ({
                    id: s.id,
                    name: s.name,
                    description: s.description,
                    descriptionZh: s.descriptionZh,
                    version: s.version,
                    author: s.author,
                    repoFullName: s.repoFullName,
                    categories: s.categories ?? [],
                    platform: s.platform ?? 'general',
                    installed: installed.has(s.name),
                })),
            };
        }
        /** Full SKILL.md content for the detail view. */
        async skillDetail(id) {
            const skill = this.db.getSkill(String(id).trim());
            if (!skill)
                throw new Error('Skill 不存在（可能尚未同步，试试先「立即同步」）');
            const installed = this.installedSkills().find((s) => s.name === skill.name);
            return {
                id: skill.id,
                name: skill.name,
                description: skill.description,
                descriptionZh: skill.descriptionZh,
                version: skill.version,
                author: skill.author,
                repoFullName: skill.repoFullName,
                skillPath: skill.skillPath,
                categories: skill.categories ?? [],
                platform: skill.platform ?? 'general',
                content: skill.content,
                installed: Boolean(installed),
                installedDir: installed?.dir ?? null,
            };
        }
        /** Install a skill: copy SKILL.md (+ small sibling files) into $DSH_HOME/skills/<name>/. */
        async skillInstall(id, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const skill = this.db.getSkill(String(id).trim());
            if (!skill)
                return { ok: false, message: 'Skill 不存在', detail: null };
            const target = join(resolveDshHome(), 'skills', skill.name);
            try {
                mkdirSyncSafe(join(target, 'assets'), { recursive: true });
                writeFileSync(join(target, 'SKILL.md'), skill.content ?? '', 'utf8');
                // best-effort: pull small sibling files (scripts/references/assets) so the
                // skill works offline — limited count & size, never fails the install.
                if (skill.repoFullName && skill.skillPath) {
                    const [owner, repo] = skill.repoFullName.split('/');
                    const dir = skill.skillPath.replace(/SKILL\.md$/i, '').replace(/\/$/, '');
                    const siblings = await this.skillSiblings(owner, repo, dir);
                    for (const s of siblings) {
                        try {
                            const buf = await this.github.rawFile(owner, repo, 'HEAD', s);
                            if (buf === null)
                                continue;
                            const rel = s.replace(new RegExp(`^${escapeRegExp(dir)}/`), '');
                            writeFileSync(join(target, rel), buf, 'utf8');
                        }
                        catch { /* best-effort */ }
                    }
                }
                this.appendAudit('skill_install', skill.name, 'ok', `installed from ${skill.repoFullName}`, actor);
                return { ok: true, message: `Skill「${skill.name}」已安装，重启后可在对话中调用`, detail: join(target, 'SKILL.md') };
            }
            catch (error) {
                return { ok: false, message: `安装失败: ${error instanceof Error ? error.message : String(error)}`, detail: null };
            }
        }
        /** Remove an installed skill directory. */
        async skillUninstall(name, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const target = join(resolveDshHome(), 'skills', String(name).trim());
            try {
                if (!existsSync(join(target, 'SKILL.md')))
                    return { ok: false, message: `Skill「${name}」未安装`, detail: null };
                rmSyncSafe(target, { recursive: true, force: true });
                this.appendAudit('skill_uninstall', String(name), 'ok', 'removed', actor);
                return { ok: true, message: `Skill「${name}」已卸载`, detail: null };
            }
            catch (error) {
                return { ok: false, message: `卸载失败: ${error instanceof Error ? error.message : String(error)}`, detail: null };
            }
        }
        /** Locally installed skills (from $DSH_HOME/skills + ~/.agents/skills). */
        async skillInstalled() {
            return this.installedSkills().map((s) => ({
                name: s.name,
                dir: s.dir,
                description: s.description,
                version: s.version,
            }));
        }
        // ---- 用量分配（quota）------------------------------------------------------
        /** 额度分配一览：每条带上「按现价估算」的已花 / 剩余 / 状态。 */
        async quotaList() {
            const allocations = this.db.allQuotaAllocations();
            const items = allocations.map((a) => {
                const usage = sessionUsageOf(resolveDshHome(), a.sessionId);
                return {
                    sessionId: a.sessionId,
                    label: a.label,
                    budgetUsd: a.budgetUsd,
                    createdAt: a.createdAt,
                    updatedAt: a.updatedAt,
                    title: usage?.title ?? null,
                    lastPromptAt: usage?.lastPromptAt ?? 0,
                    spentUsd: usage?.estimatedUsd ?? null,
                    totals: usage === null
                        ? null
                        : { uncachedInput: usage.totals.inputTokens ?? 0, cacheRead: usage.totals.cacheReadTokens ?? 0, cacheWrite: usage.totals.cacheWriteTokens ?? 0, output: usage.totals.outputTokens ?? 0 },
                    model: usage?.model ?? null,
                    status: quotaStatusOf(usage?.estimatedUsd ?? null, a.budgetUsd),
                };
            });
            return { currentPriceVersion: currentVersion(), items };
        }
        /** 可选会话清单（额度分配的选择器数据）：全部有 token 数据的会话。 */
        async quotaSessionOptions() {
            const allocated = new Set(this.db.allQuotaAllocations().map((a) => a.sessionId));
            const sessions = sessionUsageScan(resolveDshHome());
            return {
                currentPriceVersion: currentVersion(),
                items: sessions.map((s) => ({
                    sessionId: s.sessionId,
                    title: s.title,
                    model: s.model,
                    lastPromptAt: s.lastPromptAt,
                    estimatedUsd: s.estimatedUsd,
                    allocated: allocated.has(s.sessionId),
                    tokens: (s.totals.inputTokens ?? 0) + (s.totals.cacheReadTokens ?? 0) + (s.totals.cacheWriteTokens ?? 0) + (s.totals.outputTokens ?? 0),
                })),
            };
        }
        /** 设置 / 修改一个会话的美元额度。 */
        async quotaSet(sessionId, budgetUsd, label) {
            const id = String(sessionId ?? '').trim();
            const budget = Number(budgetUsd);
            if (id === '')
                return { ok: false, message: '缺少会话 id', detail: null };
            if (!Number.isFinite(budget) || budget <= 0)
                return { ok: false, message: '额度必须是大于 0 的数字（美元）', detail: null };
            const usage = sessionUsageOf(resolveDshHome(), id);
            // label 缺省时带出会话标题，UI 与工具输出都更好认
            this.db.upsertQuotaAllocation({ sessionId: id, label: String(label ?? '').trim() || usage?.title || '', budgetUsd: budget });
            this.appendAudit('quota_set', id, 'ok', `预算 $${budget.toFixed(2)}（${usage?.title ?? '未知会话'}）`, 'ui');
            return { ok: true, message: `已设置额度 $${budget.toFixed(2)}`, detail: null };
        }
        /** 移除一个会话的额度分配（只删记录，不动会话本身）。 */
        async quotaRemove(sessionId) {
            const id = String(sessionId ?? '').trim();
            if (id === '')
                return { ok: false, message: '缺少会话 id', detail: null };
            const removed = this.db.deleteQuotaAllocation(id);
            if (!removed)
                return { ok: false, message: '该会话没有额度分配', detail: null };
            this.appendAudit('quota_remove', id, 'ok', '移除额度分配', 'ui');
            return { ok: true, message: '已移除额度分配', detail: null };
        }
        /** dsh-bench 跑分（独立项目产出，按插件名索引；报告缺失/失败优雅降级）。 */
        async bench(packageName) {
            const path = process.env.DSH_BENCH_JSON || join(resolveDshHome(), 'storages', 'dsh-bench', 'benchmark.json');
            try {
                const data = JSON.parse(readFileSync(path, 'utf8'));
                const entries = Array.isArray(data.entries) ? data.entries : [];
                const entry = entries.find((e) => String(e.target ?? '') === String(packageName)) ?? null;
                const ok = entries.filter((e) => e.ok);
                const avgScore = ok.length > 0
                    ? Math.round(ok.reduce((s, e) => s + Number(e.score ?? 0), 0) / ok.length)
                    : null;
                return { found: entry !== null, updatedAt: data.generatedAt ?? null, entry, ecosystemAvg: avgScore };
            }
            catch {
                return { found: false, updatedAt: null, entry: null, ecosystemAvg: null };
            }
        }
        /** 在 dsh 内触发「立即跑分」：调用 dsh-bench CLI 现场跑 Mock（零 token）。 */
        async benchRun(packageName, mode = 'mock') {
            const benchPkg = join(resolveDshHome(), 'profiles', this.profile.profileName, 'node_modules', 'dsh-bench');
            const bin = join(benchPkg, 'src', 'index.js');
            if (!existsSync(bin)) {
                return { ok: false, message: 'dsh-bench 未安装。请先安装 dsh-bench 插件（本地安装会自动归入「自创作插件」/ 可扩展类）。', detail: null };
            }
            // E2E 需要 API key（消耗用户 token）
            if (mode === 'e2e' && !process.env.DEEPSEEK_API_KEY) {
                return { ok: false, message: '端到端跑分需要 DEEPSEEK_API_KEY（消耗你的 token）。请先在启动 dsh 的环境中 export DEEPSEEK_API_KEY=... 再试。', detail: null };
            }
            const outDir = join(resolveDshHome(), 'storages', 'dsh-bench');
            mkdirSyncSafe(outDir, { recursive: true });
            const outPath = join(outDir, mode === 'e2e' ? 'e2e-report.json' : 'benchmark.json');
            const args = mode === 'e2e' ? ['--e2e', packageName, '--out', outPath] : [packageName, '--out', outPath];
            return new Promise((resolve) => {
                const child = spawn(process.execPath, [bin, ...args], { cwd: benchPkg, env: { ...process.env, DSH_HOME: resolveDshHome() }, stdio: 'ignore', windowsHide: true });
                // E2E 内部有 120s 超时，这里再兜底 150s
                const timer = setTimeout(() => { try {
                    child.kill();
                }
                catch { /* gone */ } }, mode === 'e2e' ? 150_000 : 180_000);
                child.on('exit', async (code) => {
                    clearTimeout(timer);
                    let bench = { found: false, updatedAt: null, entry: null, ecosystemAvg: null };
                    try {
                        const data = JSON.parse(readFileSync(outPath, 'utf8'));
                        const entries = Array.isArray(data.entries) ? data.entries : [];
                        const entry = entries.find((e) => String(e.target ?? '') === String(packageName)) ?? null;
                        const ok = entries.filter((e) => e.ok);
                        bench = {
                            found: entry !== null,
                            updatedAt: data.generatedAt ?? null,
                            entry,
                            ecosystemAvg: ok.length > 0 ? Math.round(ok.reduce((s, e) => s + Number(e.score ?? 0), 0) / ok.length) : null,
                        };
                    }
                    catch { /* keep not-found */ }
                    resolve({ ok: code === 0, message: code === 0 ? (mode === 'e2e' ? '端到端跑分完成（消耗 token，见成本报告）' : '跑分完成（Mock 模式，零 token）') : `dsh-bench 退出码 ${code}`, detail: bench });
                });
                child.on('error', (err) => {
                    clearTimeout(timer);
                    resolve({ ok: false, message: `无法启动 dsh-bench: ${err.message}`, detail: null });
                });
            });
        }
        async skillSiblings(owner, repo, dir) {
            const out = [];
            if (!dir)
                return out;
            const entries = await listRepoDir(this.github, owner, repo, dir);
            for (const e of entries) {
                if (e.type === 'dir') {
                    const sub = await this.skillSiblings(owner, repo, `${dir}/${e.name}`);
                    out.push(...sub);
                }
                else if (e.type === 'file' && e.name.toLowerCase() !== 'skill.md' && e.size <= 300_000) {
                    out.push(`${dir}/${e.name}`);
                }
                if (out.length >= 15)
                    break;
            }
            return out;
        }
        // ---- 列表来源（自动识别 / 认证列表 / 整合包）----------------------------
        /**
         * 注册表里的全部来源。`kind` 由调用方过滤（0 列表 / 1 整合包）：
         * 商店两区只看 kind=0，整合包页只看 kind=1。
         */
        async listSources() {
            return { items: this.db.listListSources() };
        }
        /**
         * 添加一份列表来源：URL / 上传文件 / 粘贴文本皆可。
         * 容器类型与 `expect` 不符会直接报错（两个页面各管各的，不互相污染）。
         */
        async addListSource(input) {
            const throttled = this.throttle('add-list', 20);
            if (throttled)
                return { ok: false, message: throttled, detail: null, row: null, warnings: [] };
            const expect = Number(input.expect) === 1 ? 1 : 0;
            try {
                const { row, warnings } = await addListSource(this.db, resolveDshHome(), {
                    url: typeof input.url === 'string' ? input.url : undefined,
                    text: typeof input.text === 'string' ? input.text : undefined,
                    base64: typeof input.base64 === 'string' ? input.base64 : undefined,
                    label: typeof input.label === 'string' ? input.label : undefined,
                    expect,
                    provenance: expect === 0 && input.certified === true ? 'certified' : 'auto',
                });
                this.appendAudit('list_add', row.label, 'ok', `${row.format} → ${row.entries} 条（${row.id}）`, 'ui');
                return {
                    ok: true,
                    message: `已添加「${row.label}」，${row.entries} 条`,
                    detail: warnings.length > 0 ? warnings.join('\n') : null,
                    row,
                    warnings,
                };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit('list_add', String(input.url ?? input.label ?? 'text'), 'failed', message, 'ui');
                return { ok: false, message, detail: null, row: null, warnings: [] };
            }
        }
        /** 添加一个自动爬取的来源（GitHub 用户 / 组织 / 仓库 / topic）。 */
        async addCrawlSource(spec, label) {
            const throttled = this.throttle('add-crawl', 10);
            if (throttled)
                return { ok: false, message: throttled, detail: null, row: null, warnings: [] };
            try {
                const { row, warnings } = await crawlSource(this.db, resolveDshHome(), this.github, spec);
                if (typeof label === 'string' && label.trim() !== '') {
                    row.label = label.trim();
                    this.db.upsertListSource(row);
                }
                this.appendAudit('list_crawl', row.label, 'ok', `${row.entries} 条`, 'ui');
                return { ok: true, message: `已爬取「${row.label}」，${row.entries} 条`, detail: null, row, warnings };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit('list_crawl', String(spec), 'failed', message, 'ui');
                return { ok: false, message, detail: null, row: null, warnings: [] };
            }
        }
        async removeListSource(id) {
            const row = this.db.getListSource(String(id));
            if (!row)
                return { ok: false, message: '来源不存在', detail: null };
            removeSource(this.db, resolveDshHome(), row.id);
            this.appendAudit('list_remove', row.label, 'ok', row.id, 'ui');
            return { ok: true, message: `已移除「${row.label}」`, detail: null };
        }
        /**
         * 刷新一份远程来源：重新下载、原地覆盖，来源 id 不变。
         *
         * 数据与代码分离之后必须有这一步 —— 否则「导入」只是拍一张快照，
         * 作者更新了列表或整合包，用户手里还是导入那天的旧副本，
         * 只能靠 hub 发新版本才能让数据变，等于没分开。
         *
         * 本地上传 / 粘贴得来的来源没有地址，直接说明原因，不做猜测。
         */
        async refreshListSource(id) {
            const throttled = this.throttle('refresh-list', 20);
            if (throttled)
                return { ok: false, message: throttled, detail: null, row: null, warnings: [] };
            const source = this.db.getListSource(String(id));
            if (!source)
                return { ok: false, message: '来源不存在', detail: null, row: null, warnings: [] };
            if (source.url === '') {
                return {
                    ok: false,
                    message: '这份来源来自本地文件，没有可刷新的地址；重新导入一次即可替换',
                    detail: null,
                    row: null,
                    warnings: [],
                };
            }
            try {
                const { row, warnings } = await addListSource(this.db, resolveDshHome(), {
                    url: source.url,
                    expect: source.kind,
                    label: source.label,
                    provenance: source.provenance,
                });
                const before = source.entries;
                const after = row.entries;
                const message = before === after
                    ? `「${row.label}」已是最新，${after} 条`
                    : `「${row.label}」已更新：${before} → ${after} 条`;
                this.appendAudit('list_refresh', row.label, 'ok', `${before} → ${after} 条（${row.id}）`, 'ui');
                return { ok: true, message, detail: warnings.length > 0 ? warnings.join('\n') : null, row, warnings };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit('list_refresh', source.label, 'failed', message, 'ui');
                return { ok: false, message, detail: null, row: null, warnings: [] };
            }
        }
        /**
         * 按资源清单（`sources.json`）一次注册多份来源。
         *
         * 数据单独放在一个仓库时，最省事的用法是给对方**一个**地址：
         * 清单里的 `file` 按清单自身位置解析成绝对地址，逐份走 addListSource。
         * 以后新增列表或整合包只改清单，hub 不用发版。
         *
         * 单份失败不影响其余 —— 返回里分开列，不吞错也不整体回滚。
         */
        async importSourceBundle(url) {
            const empty = { imported: [], failed: [] };
            const throttled = this.throttle('add-list', 20);
            if (throttled)
                return { ok: false, message: throttled, ...empty };
            const target = String(url).trim();
            if (!/^https?:\/\//i.test(target)) {
                return { ok: false, message: '资源清单需要一个 http(s) 地址，本地文件请直接导入', ...empty };
            }
            let list;
            try {
                const res = await fetch(target, {
                    redirect: 'follow',
                    signal: AbortSignal.timeout(30_000),
                    headers: { 'User-Agent': 'dsh-plugin-hub' },
                });
                if (!res.ok)
                    return { ok: false, message: `下载失败：HTTP ${res.status} ${res.statusText}`, ...empty };
                const obj = JSON.parse(await res.text());
                list = Array.isArray(obj.sources) ? obj.sources : [];
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                return { ok: false, message: `读取资源清单失败：${message}`, ...empty };
            }
            if (list.length === 0) {
                return { ok: false, message: '这份文件里没有 sources 数组', ...empty };
            }
            const imported = [];
            const failed = [];
            // 上限只是防呆：一份清单被误填成几千条时，不至于卡住整个商店。
            for (const item of list.slice(0, 50)) {
                const label = typeof item.name === 'string' ? item.name.trim() : '';
                const file = typeof item.file === 'string' ? item.file.trim() : '';
                if (file === '') {
                    failed.push({ label: label || '(未命名)', message: '缺少 file 字段' });
                    continue;
                }
                let fileUrl = file;
                try {
                    fileUrl = new URL(file, target).href;
                }
                catch { /* 不是合法相对路径就按原样交给 addListSource 报错 */ }
                try {
                    const { row } = await addListSource(this.db, resolveDshHome(), {
                        url: fileUrl,
                        expect: Number(item.kind) === 1 ? 1 : 0,
                        label: label === '' ? undefined : label,
                    });
                    imported.push({ id: row.id, label: row.label, kind: row.kind, entries: row.entries });
                }
                catch (error) {
                    failed.push({ label: label || file, message: error instanceof Error ? error.message : String(error) });
                }
            }
            const ok = imported.length > 0;
            const message = failed.length === 0
                ? `已从资源清单导入 ${imported.length} 份`
                : `导入 ${imported.length} 份，失败 ${failed.length} 份`;
            this.appendAudit('list_bundle', target, ok ? 'ok' : 'failed', message, 'ui');
            return { ok, message, imported, failed };
        }
        /**
         * 认证一份列表：逐个插件记录「当前版本」。
         *
         * 认证是版本级事实：插件升级后版本对不上，UI 显示「有过认证」而不是「已认证」。
         * 这样不需要每次发版都重签，也不会让旧认证冒充当前版本。
         */
        async certifyList(id) {
            const source = this.db.getListSource(String(id));
            if (!source)
                return { ok: false, message: '来源不存在', detail: null, count: 0 };
            if (source.kind !== 0)
                return { ok: false, message: '整合包不能逐插件认证', detail: null, count: 0 };
            const index = readSourceIndex(source, resolveDshHome());
            const now = new Date().toISOString();
            const publisher = source.publisher.trim() !== '' ? source.publisher : '云幻天';
            let certified = 0;
            let missing = 0;
            for (let i = 0; i < index.count; i++) {
                const name = index.name(i);
                const version = this.db.getPlugin(name)?.version ?? '';
                if (version === '')
                    missing++;
                this.db.upsertCert({ packageName: name, version, publisher, certifiedAt: now });
                certified++;
            }
            source.provenance = 'certified';
            source.syncedAt = now;
            this.db.upsertListSource(source);
            this.appendAudit('list_certify', source.label, 'ok', `${certified} 个（其中 ${missing} 个无本地版本信息）`, 'ui');
            return {
                ok: true,
                message: `已认证「${source.label}」的 ${certified} 个插件${missing > 0 ? `（${missing} 个无本地版本信息，按名称认证）` : ''}`,
                detail: null,
                count: certified,
            };
        }
        /** 读取一个来源的条目（分页 + 关键字过滤）。 */
        async listSourceEntries(id, query, limit, offset) {
            const source = this.db.getListSource(String(id));
            if (!source)
                throw new Error('来源不存在');
            const index = readSourceIndex(source, resolveDshHome());
            const needle = (query ?? '').trim().toLowerCase();
            const max = Math.max(1, Math.min(500, Number(limit) || 200));
            const skip = Math.max(0, Number(offset) || 0);
            const items = [];
            let matched = 0;
            for (let i = 0; i < index.count; i++) {
                const name = index.name(i);
                const description = index.description(i);
                if (needle !== '' && !name.toLowerCase().includes(needle) && !description.toLowerCase().includes(needle))
                    continue;
                matched++;
                if (matched <= skip)
                    continue;
                if (items.length >= max)
                    continue;
                const cert = this.db.getCert(name);
                const currentVersion = this.db.getPlugin(name)?.version ?? '';
                // 版本级认证：认证过且版本仍一致 = 已认证；认证过但版本变了 = 有过认证。
                const certState = cert === undefined
                    ? 'none'
                    : (currentVersion === '' || cert.version === currentVersion ? 'certified' : 'legacy');
                const entry = {
                    name,
                    url: index.url(i),
                    description,
                    category: index.category(i),
                    deps: index.deps(i),
                    flags: index.flags(i),
                    repoKey: repoKeyOf(index.url(i)),
                    installSpec: installSpecFor({ name, url: index.url(i) }),
                    cert: certState,
                    inStore: this.db.getPlugin(name) !== undefined,
                    certVersion: cert?.version ?? null,
                    currentVersion: currentVersion === '' ? null : currentVersion,
                };
                items.push(entry);
            }
            return { source, total: matched, items };
        }
        /**
         * 从列表条目一键安装：条目自带 tarball / npm / GitHub 地址时直接用该地址装，
         * 已经在镜像库里的包走原有安装链路（它会挑 npm 还是 git）。
         */
        async installFromSource(sourceId, name, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const source = this.db.getListSource(String(sourceId));
            if (!source)
                return { ok: false, message: '来源不存在', detail: null, packageName: String(name), restartRequired: false, reloadRequired: false };
            const index = readSourceIndex(source, resolveDshHome());
            const target = String(name);
            let entry = null;
            for (let i = 0; i < index.count; i++) {
                if (index.name(i) === target) {
                    entry = { name: target, url: index.url(i) };
                    break;
                }
            }
            if (entry === null)
                return { ok: false, message: `列表里没有 ${target}`, detail: null, packageName: target, restartRequired: false, reloadRequired: false };
            if (this.db.getPlugin(target))
                return this.installPlugin(target, actor, 'auto');
            const spec = installSpecFor(entry);
            if (spec === null) {
                return { ok: false, message: '该条目的地址不是可安装的产物（既不是 npm/tarball 也不是 GitHub 仓库）', detail: entry.url, packageName: target, restartRequired: false, reloadRequired: false };
            }
            const throttled = this.throttle('install', 30);
            if (throttled)
                return { ok: false, message: throttled, detail: null, packageName: target, restartRequired: false, reloadRequired: false };
            try {
                this.installProgressMap.set(target, { phase: 'resolving', percent: 0, detail: `来自「${source.label}」…`, updatedAt: Date.now() });
                const receipt = await runInstall(this.profile, spec, target, actor, (p) => this.installProgressMap.set(target, { ...p, updatedAt: Date.now() }));
                this.appendAudit('install', target, receipt.ok ? 'ok' : 'failed', `list:${source.label} → ${spec}`, actor);
                this.installProgressMap.delete(target);
                if (receipt.ok)
                    this.installedCache = null;
                return { ...receipt, packageName: target };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit('install', target, 'failed', message, actor);
                this.installProgressMap.delete(target);
                return { ok: false, message, detail: null, packageName: target, restartRequired: false, reloadRequired: false };
            }
        }
        /** 一键安装整合包：后台串行安装（并发写 profile 的 node_modules 会互相踩），UI 轮询 modpackStatus。 */
        async installModpack(sourceId, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const source = this.db.getListSource(String(sourceId));
            if (!source)
                return { ok: false, message: '来源不存在', detail: null, state: 'idle', total: 0, installed: 0, skipped: 0, failed: [] };
            if (source.kind !== 1)
                return { ok: false, message: '该来源不是整合包', detail: source.label, state: 'idle', total: 0, installed: 0, skipped: 0, failed: [] };
            const existing = this.modpackJobs.get(source.id);
            if (existing && existing.state === 'running') {
                return { ok: true, message: '这个整合包正在安装中', detail: source.label, state: existing.state, total: existing.total, installed: existing.installed, skipped: existing.skipped, failed: existing.failed };
            }
            const index = readSourceIndex(source, resolveDshHome());
            const entries = [];
            for (let i = 0; i < index.count; i++)
                entries.push({ name: index.name(i), url: index.url(i) });
            if (entries.length === 0)
                return { ok: false, message: '整合包是空的', detail: null, state: 'idle', total: 0, installed: 0, skipped: 0, failed: [] };
            // 整包算一次写操作：内部逐个装不再各自计数。
            const throttled = this.throttle('modpack-install', 6);
            if (throttled)
                return { ok: false, message: throttled, detail: null, state: 'idle', total: 0, installed: 0, skipped: 0, failed: [] };
            const job = {
                state: 'running',
                total: entries.length,
                installed: 0,
                skipped: 0,
                failed: [],
                current: '',
                startedAt: Date.now(),
                finishedAt: 0,
            };
            this.modpackJobs.set(source.id, job);
            void this.runModpackInstall(source, entries, job, actor);
            return { ok: true, message: `开始安装「${source.label}」（${entries.length} 个）`, detail: source.label, state: job.state, total: job.total, installed: 0, skipped: 0, failed: [] };
        }
        async runModpackInstall(source, entries, job, actor) {
            try {
                for (const entry of entries) {
                    job.current = entry.name;
                    try {
                        // 跳过的是「已安装」，不是「镜像库里有」—— 后者只是元数据，绝大多数都没装。
                        if (this.installedPackageNames().has(entry.name)) {
                            job.skipped++;
                            continue;
                        }
                        // 镜像库里有 → 走 npm 安装（与单条安装一致，自带已安装检查）。
                        if (this.db.getPlugin(entry.name)) {
                            const r = await this.installPlugin(entry.name, actor, 'auto');
                            if (r.ok) {
                                job.installed++;
                                this.installedCache = null;
                            }
                            else
                                job.failed.push({ name: entry.name, message: `${String(r.message ?? '安装失败')}${r.detail ? ` · ${String(r.detail).split('\n').slice(-3).join(' ').slice(0, 300)}` : ''}` });
                            continue;
                        }
                        const spec = installSpecFor(entry);
                        if (spec === null) {
                            job.failed.push({ name: entry.name, message: '地址不是可安装的产物' });
                            this.appendAudit('install', entry.name, 'failed', `modpack:${source.label} → 不可安装的地址`, actor);
                            continue;
                        }
                        this.installProgressMap.set(entry.name, { phase: 'resolving', percent: 0, detail: `整合包「${source.label}」`, updatedAt: Date.now() });
                        const receipt = await runInstall(this.profile, spec, entry.name, actor, (p) => this.installProgressMap.set(entry.name, { ...p, updatedAt: Date.now() }));
                        this.installProgressMap.delete(entry.name);
                        if (receipt.ok) {
                            job.installed++;
                            this.installedCache = null;
                        }
                        else
                            job.failed.push({ name: entry.name, message: `${receipt.message}${receipt.detail ? ` · ${String(receipt.detail).split('\n').slice(-3).join(' ').slice(0, 300)}` : ''}` });
                        this.appendAudit('install', entry.name, receipt.ok ? 'ok' : 'failed', `modpack:${source.label} → ${spec}`, actor);
                    }
                    catch (error) {
                        const message = error instanceof Error ? error.message : String(error);
                        this.installProgressMap.delete(entry.name);
                        job.failed.push({ name: entry.name, message });
                        this.appendAudit('install', entry.name, 'failed', message, actor);
                    }
                }
                job.state = job.failed.length > 0 && job.installed === 0 && job.skipped === 0 ? 'error' : 'done';
            }
            catch (error) {
                job.state = 'error';
                job.failed.push({ name: job.current, message: error instanceof Error ? error.message : String(error) });
            }
            finally {
                job.current = '';
                job.finishedAt = Date.now();
                this.modpackJobs.delete(source.id);
                // 完成态留 10 分钟给 UI 查询，之后由查询时惰性清理。
                const done = { ...job };
                this.modpackDone.set(source.id, { ...done, finishedAt: Date.now() });
            }
        }
        async modpackStatus(sourceId) {
            const id = String(sourceId);
            const running = this.modpackJobs.get(id);
            if (running) {
                return { state: running.state, total: running.total, installed: running.installed, skipped: running.skipped, failed: running.failed, current: running.current, message: running.current !== '' ? `正在装 ${running.current}（${running.installed + running.skipped + running.failed.length}/${running.total}）` : '准备中' };
            }
            const done = this.modpackDone.get(id);
            if (done) {
                if (Date.now() - done.finishedAt > 10 * 60_000)
                    this.modpackDone.delete(id);
                return {
                    state: done.state,
                    total: done.total,
                    installed: done.installed,
                    skipped: done.skipped,
                    failed: done.failed,
                    current: '',
                    message: done.state === 'error'
                        ? `安装失败：${done.failed.map((f) => `${f.name}（${f.message}）`).join('、')}`
                        : `完成：新装 ${done.installed} 个、已存在跳过 ${done.skipped} 个${done.failed.length > 0 ? `、失败 ${done.failed.length} 个（${done.failed.map((f) => f.name).join('、')}）` : ''}`,
                };
            }
            return { state: 'idle', total: 0, installed: 0, skipped: 0, failed: [], current: '', message: '' };
        }
        /** 读来源文件的署名元数据（展示用；信任判断不在这一层）。整合包页用它显示简介。 */
        async sourceMeta(sourceId) {
            const row = this.db.getListSource(String(sourceId));
            if (row === undefined)
                throw new Error('来源不存在');
            try {
                const index = readSourceIndex(row, resolveDshHome());
                const m = index.meta;
                return {
                    name: m.name ?? '',
                    publisher: m.publisher ?? '',
                    description: m.description ?? '',
                    intro: m.intro ?? '',
                    createdAt: m.createdAt ?? '',
                };
            }
            catch {
                return { name: '', publisher: '', description: '', intro: '', createdAt: '' };
            }
        }
        async syncNow() {
            if (this.syncing)
                return { ok: false, message: '镜像同步正在进行中，请稍候', detail: null };
            void this.runSync('manual');
            // The mirror may have discovered new plugins — drop the stale npm probe.
            this.npmAvailable = null;
            clearNpmCache(this.db);
            void npmAvailability(this.db).then((map) => { this.npmAvailable = map; }).catch(() => { });
            return { ok: true, message: '镜像同步已启动，可在设置页查看进度', detail: null };
        }
        async syncStatus() {
            const state = this.db.getMeta('sync_state') ?? 'idle';
            const lastSyncAt = this.db.getMeta('last_sync_at');
            const lastSyncTotal = Number(this.db.getMeta('last_sync_total') ?? 0);
            const lastError = this.db.getMeta('last_sync_error') || this.lastSyncError;
            const scheduleHours = Number(this.db.getMeta('mirror_schedule_hours') ?? 24);
            let nextSyncAt = null;
            if (scheduleHours > 0 && lastSyncAt) {
                nextSyncAt = new Date(new Date(lastSyncAt).getTime() + scheduleHours * 3600_000).toISOString();
            }
            return { state, lastSyncAt, lastSyncTotal, lastError, nextSyncAt, scheduleHours };
        }
        async settings() {
            const token = this.db.getMeta('github_token');
            return {
                tokenConfigured: token !== null,
                tokenMasked: resolveTokenMask(token),
                scheduleHours: Number(this.db.getMeta('mirror_schedule_hours') ?? 24),
                profileName: this.profile.profileName,
                rateLimitRemaining: this.github.rateLimit().remaining,
                dbPath: this.db.path,
                pluginCount: this.db.countPlugins(),
            };
        }
        async setGithubToken(token, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const trimmed = String(token ?? '').trim();
            if (!trimmed) {
                this.db.deleteMeta('github_token');
                this.github.setToken(null);
                this.appendAudit('token_set', 'github-token', 'failed', 'empty token rejected', actor);
                return { ok: false, message: 'Token 不能为空', detail: null };
            }
            if (!/^gh[pousr]_[A-Za-z0-9]{20,}$/.test(trimmed) && trimmed.length < 20) {
                this.appendAudit('token_set', 'github-token', 'failed', 'token format suspicious', actor);
                return { ok: false, message: 'Token 格式可疑：GitHub 私人 Token 通常以 gh_ 开头且较长，请确认', detail: null };
            }
            this.db.setMeta('github_token', trimmed);
            this.github.setToken(trimmed);
            this.appendAudit('token_set', 'github-token', 'ok', 'private token configured', actor);
            return { ok: true, message: 'Token 已保存，搜索与镜像同步将获得更高限频额度', detail: null };
        }
        async clearGithubToken(actorRaw) {
            const actor = sanitizeActor(actorRaw);
            this.db.deleteMeta('github_token');
            this.github.setToken(null);
            this.appendAudit('token_clear', 'github-token', 'ok', 'private token removed', actor);
            return { ok: true, message: 'Token 已清除', detail: null };
        }
        async setSchedule(hours, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const h = Number(hours);
            if (!Number.isFinite(h) || h < 0 || h > 24 * 7) {
                this.appendAudit('schedule_set', 'mirror-schedule', 'failed', `invalid interval ${hours}`, actor);
                return { ok: false, message: '同步间隔需在 0（关闭）到 168（7 天）小时之间', detail: null };
            }
            this.db.setMeta('mirror_schedule_hours', String(h));
            this.scheduleTimer();
            this.appendAudit('schedule_set', 'mirror-schedule', 'ok', `interval ${h}h`, actor);
            return { ok: true, message: h > 0 ? `镜像将每 ${h} 小时自动同步一次` : '自动同步已关闭', detail: null };
        }
        async installPlugin(packageName, actorRaw, sourceRaw) {
            const actor = sanitizeActor(actorRaw);
            const throttled = this.throttle('install', 30);
            if (throttled)
                return { ok: false, message: throttled, detail: null, restartRequired: false, reloadRequired: false, packageName: String(packageName).trim() };
            const name = String(packageName).trim();
            const source = (sourceRaw ?? 'auto') === 'npm' ? 'npm' : (sourceRaw ?? 'auto') === 'git' ? 'git' : 'auto';
            if (name === SELF) {
                this.appendAudit('install', name, 'failed', 'self-install blocked', actor);
                return { ok: false, message: '不能通过商店安装插件商店自身', detail: null, restartRequired: false, reloadRequired: false, packageName: name };
            }
            if (this.installedPackageNames().has(name)) {
                return { ok: true, message: `${name} 已安装`, detail: null, restartRequired: false, reloadRequired: false, packageName: name };
            }
            try {
                this.installProgressMap.set(name, { phase: 'resolving', percent: 0, detail: '准备安装…', updatedAt: Date.now() });
                const { spec, source: usedSource } = await this.specFor(name, source);
                const receipt = await runInstall(this.profile, spec, name, actor, (p) => this.installProgressMap.set(name, { ...p, updatedAt: Date.now() }));
                this.appendAudit('install', name, receipt.ok ? 'ok' : 'failed', `pnpm ${usedSource}: ${receipt.message}`, actor);
                this.installProgressMap.delete(name);
                if (receipt.ok)
                    this.installedCache = null;
                return { ...receipt, packageName: name };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit('install', name, 'failed', message, actor);
                this.installProgressMap.delete(name);
                return { ok: false, message, detail: null, restartRequired: false, reloadRequired: false, packageName: name };
            }
        }
        /** Polled by the UI to render the install progress bar. Returns null when no
         * install is in flight for this package. */
        async installProgress(packageName) {
            const name = String(packageName).trim();
            const entry = this.installProgressMap.get(name);
            if (!entry)
                return null;
            // stale guard: entries older than 10 min are treated as gone.
            if (Date.now() - entry.updatedAt > 10 * 60_000) {
                this.installProgressMap.delete(name);
                return null;
            }
            return entry;
        }
        /** Issues of a plugin's GitHub repo (read-only, 5-min cache). */
        async issues(packageName) {
            const name = String(packageName).trim();
            const row = this.db.getPlugin(name);
            const repo = row?.repoFullName;
            if (!repo || !repo.includes('/'))
                return [];
            const cached = this.issuesCache.get(repo);
            if (cached && Date.now() - cached.at < 5 * 60_000)
                return cached.value;
            const [owner, repoName] = repo.split('/');
            const list = await this.github.issues(owner, repoName);
            this.issuesCache.set(repo, { at: Date.now(), value: list });
            return list;
        }
        /** Locally-developed plugins (自创作分类) with their package.json, ready to publish. */
        async myPlugins() {
            const list = await this.installed();
            const result = [];
            for (const p of list) {
                if (p.category !== 'own' || typeof p.packageName !== 'string')
                    continue;
                const manifest = (() => {
                    try {
                        const require = createRequire(join(this.profile.directory, 'noop.js'));
                        const pkgPath = require.resolve(`${p.packageName}/package.json`);
                        const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
                        return pkg;
                    }
                    catch {
                        return null;
                    }
                })();
                result.push({
                    packageName: p.packageName,
                    name: p.name,
                    localPath: p.localPath ?? null,
                    published: p.published ?? false,
                    repoUrl: p.repoUrl ?? null,
                    version: manifest?.version ?? null,
                    description: manifest?.description ?? null,
                    pkgName: manifest?.name ?? p.packageName,
                });
            }
            return result;
        }
        /** Polled by the UI during a publish. Returns null when no publish is in flight. */
        async publishProgress(packageName) {
            const name = String(packageName).trim();
            const entry = this.publishProgressMap.get(name);
            if (!entry)
                return null;
            if (Date.now() - entry.updatedAt > 30 * 60_000) {
                this.publishProgressMap.delete(name);
                return null;
            }
            return entry;
        }
        /** One-click publish of a locally-developed plugin to GitHub and/or npm. */
        async publish(raw, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const throttled = this.throttle('publish', 10);
            if (throttled)
                return { ok: false, message: throttled, detail: null, repoUrl: null, npmUrl: null };
            const name = String(raw?.packageName ?? '').trim();
            if (!name)
                return { ok: false, message: '请选择要发布的插件', detail: null, repoUrl: null, npmUrl: null };
            // Tokens are session-only: the UI passes them for this publish and they
            // are never persisted (security — a token must be re-entered every time).
            const githubToken = String(raw?.githubToken ?? '').trim();
            const npmToken = String(raw?.npmToken ?? '').trim();
            const request = {
                packageName: name,
                target: raw?.target === 'npm' || raw?.target === 'both' ? raw.target : 'github',
                githubToken,
                npmToken,
                visibility: raw?.visibility === 'private' ? 'private' : 'public',
                description: String(raw?.description ?? ''),
                topics: Array.isArray(raw?.topics) ? raw.topics.map(String) : [],
            };
            const key = name;
            this.publishProgressMap.set(key, { phase: '启动发布…', percent: 0, detail: '', updatedAt: Date.now() });
            const report = (phase, percent, detail) => {
                const cur = this.publishProgressMap.get(key);
                this.publishProgressMap.set(key, {
                    phase, percent, detail: detail ?? cur?.detail ?? '',
                    updatedAt: Date.now(),
                });
            };
            try {
                const receipt = await runPublish(this.profile, request, (phase, percent, detail) => report(phase, percent, detail));
                this.appendAudit('publish', name, receipt.ok ? 'ok' : 'failed', `${request.target}: ${receipt.message}`, actor);
                report(receipt.ok ? '完成' : '失败', 100, receipt.message);
                return { ...receipt, packageName: name };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit('publish', name, 'failed', message, actor);
                report('失败', 100, message);
                return { ok: false, message, detail: null, repoUrl: null, npmUrl: null, packageName: name };
            }
        }
        async uninstall(packageName, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const throttled = this.throttle('uninstall');
            if (throttled)
                return { ok: false, message: throttled, detail: null, restartRequired: false, reloadRequired: false, packageName: String(packageName).trim() };
            const name = String(packageName).trim();
            // Uninstalling the store itself is allowed (the user may want to remove
            // it; dsh itself stays healthy — only the store UI disappears). The
            // front-end shows a strong confirmation for this case.
            try {
                const receipt = await runUninstall(this.profile, name, name, actor);
                this.appendAudit('uninstall', name, receipt.ok ? 'ok' : 'failed', receipt.message, actor);
                if (receipt.ok)
                    this.installedCache = null;
                return { ...receipt, packageName: name };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit('uninstall', name, 'failed', message, actor);
                return { ok: false, message, detail: null, restartRequired: false, reloadRequired: false, packageName: name };
            }
        }
        async setEnabled(packageName, enabled, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const throttled = this.throttle('setEnabled', 60);
            if (throttled)
                return { ok: false, message: throttled, detail: null, restartRequired: false, reloadRequired: false, packageName: String(packageName).trim() };
            const name = String(packageName).trim();
            if (name === SELF && !enabled) {
                this.appendAudit('disable', name, 'failed', 'self-disable blocked', actor);
                return { ok: false, message: '不能禁用插件商店自身', detail: null, restartRequired: false, reloadRequired: false, packageName: name };
            }
            try {
                const entries = [...this.loader.entries()];
                const entry = entries.find((e) => e.options.id === name || e.options.name === name);
                if (entry !== undefined && !enabled && PROTECTED_ENTRY_IDS.has(entry.options.id)) {
                    this.appendAudit('disable', name, 'failed', 'protected entry', actor);
                    return { ok: false, message: `${name} 属于系统核心组件，不能禁用（避免破坏 DSH 正常运行）`, detail: null, restartRequired: false, reloadRequired: false, packageName: name };
                }
                if (entry === undefined) {
                    const message = `未找到已加载的插件条目 ${name}`;
                    this.appendAudit(enabled ? 'enable' : 'disable', name, 'failed', message, actor);
                    return { ok: false, message, detail: null, restartRequired: false, reloadRequired: false, packageName: name };
                }
                if (!entry.disabled === enabled) {
                    return { ok: true, message: `${name} 已经是${enabled ? '启用' : '禁用'}状态`, detail: null, restartRequired: false, reloadRequired: false, packageName: name };
                }
                await setPluginEnabled(this.profile, entry.options.id, entry.options.name, enabled);
                await this.waitForEntry(entry.options.id, enabled);
                this.appendAudit(enabled ? 'enable' : 'disable', name, 'ok', enabled ? 'enabled' : 'disabled', actor);
                this.installedCache = null;
                return { ok: true, message: `${name} 已${enabled ? '启用' : '禁用'}`, detail: null, restartRequired: false, reloadRequired: false, packageName: name };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit(enabled ? 'enable' : 'disable', name, 'failed', message, actor);
                return { ok: false, message, detail: null, restartRequired: false, reloadRequired: false, packageName: name };
            }
        }
        async waitForEntry(entryId, enabled, timeoutMs = 8000) {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline) {
                try {
                    const entry = [...this.loader.entries()].find((e) => e.options.id === entryId);
                    if (entry !== undefined && !entry.disabled === enabled && entry._initTask === void 0 && entry._disposing === 0)
                        return;
                }
                catch { /* loader unavailable */ }
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            throw new Error(`等待插件条目 ${entryId} ${enabled ? '启用' : '禁用'}超时，请刷新页面后重试`);
        }
        async installed() {
            const now = Date.now();
            if (this.installedCache && now - this.installedCache.at < 10_000)
                return this.installedCache.value;
            this.installedRepos.clear();
            // Merge real Loader entries (system infra) with profile dependencies so the
            // UI can group everything into 系统插件 / 下载插件 / 自创作插件.
            // Loader entries that correspond to installed package dependencies are
            // classified by the dependency loop below (download/own), NOT as system —
            // otherwise user-installed plugins (including this store itself) would be
            // locked into the protected system bucket and become unmanageable.
            const result = [];
            const seen = new Set();
            let loaderEntries = [];
            try {
                loaderEntries = [...this.loader.entries()];
            }
            catch { /* loader unavailable */ }
            let manifest = {};
            try {
                manifest = JSON.parse(readFileSync(this.profile.packageJsonFile, 'utf8'));
            }
            catch { /* manifest unavailable */ }
            const deps = (manifest.dependencies ?? {});
            const depNames = new Set(Object.keys(deps));
            // hub 本体怎么装的，包内子插件就跟着走：本地 file:/link: ⇒ 自创作，
            // 其余（npm / registry）⇒ 下载。这样一整包 hub 的东西始终待在同一大类下。
            const hubCategory = isLocalSpec(deps[SELF]) ? 'own' : 'download';
            // 包内子插件自己上报的运行阶段（'usage' → active 等），用于给行填真实状态。
            let hubStatuses = {};
            try {
                hubStatuses = readStatuses();
            }
            catch { /* 状态文件不可读 */ }
            // 1) System-side entries from the Loader itself — only true infrastructure
            //    (entries NOT backed by an installed dependency package).
            for (const entry of loaderEntries) {
                const id = entry.options.id;
                const pkgName = entry.options.name ?? id;
                if (seen.has(id))
                    continue;
                // Backed by an installed dependency → let the dependency loop classify
                // it (download/own). Do NOT add to `seen` here, or the loop below will
                // skip it entirely and the plugin disappears from the list.
                if (depNames.has(pkgName))
                    continue;
                // 归属 hub 的包内子插件：它不是 DSH 基建，而是商店自带的一部分。
                // 归到「插件商店」分组、非系统大类，并可按条目单独开关。
                // name 保持 Loader 里的模块标识（`dsh-plugin-hub/extensions/xxx`），
                // 因为开关操作要靠它回写 patch 行；显示层再美化。
                if (hubOwnedOf(pkgName)) {
                    seen.add(id);
                    const subId = hubSubIdOf(pkgName);
                    const reported = subId === null ? void 0 : hubStatuses[subId];
                    result.push({
                        packageName: pkgName,
                        entryId: id,
                        name: pkgName,
                        category: hubCategory,
                        group: HUB_GROUP,
                        groupLabel: HUB_GROUP_LABEL,
                        enabled: !entry.disabled,
                        phase: reported?.phase ?? null,
                        managed: true,
                        protected: false,
                        type: hubCategory,
                        localPath: null,
                        published: false,
                        repoUrl: null,
                        uninstallable: false,
                    });
                    continue;
                }
                seen.add(id);
                const protectedEntry = PROTECTED_ENTRY_IDS.has(id);
                result.push({
                    packageName: pkgName,
                    entryId: id,
                    name: id,
                    category: 'system',
                    group: systemGroupOf(id, pkgName),
                    groupLabel: SYSTEM_GROUP_META[systemGroupOf(id, pkgName)] ?? '其他系统组件',
                    enabled: !entry.disabled,
                    phase: null,
                    managed: false,
                    protected: protectedEntry,
                    type: 'system',
                    localPath: null,
                    published: false,
                    repoUrl: null,
                    uninstallable: false,
                });
            }
            // 2) Installed package dependencies not already listed above. Split into
            //    下载插件 (registry/git installs) and 自创作插件 (local file:/link:
            //    installs — the way plugins created with the DSH scaffold or forked
            //    locally are installed). Classification is by *who owns the source*,
            //    NOT by publish state: a local install means the code lives on this
            //    machine and is editable, so it is the user's own plugin regardless of
            //    whether it was published. Publish state is surfaced as a badge
            //    (`published`) instead of changing the category — this keeps published
            //    self-made plugins visible under 自创作 and does not punish creators
            //    who publish (they don't "lose" their plugin to the download tab).
            const require = createRequire(join(this.profile.directory, 'noop.js'));
            const patchSource = existsSync(this.profile.patchFile) ? readFileSync(this.profile.patchFile, 'utf8') : '';
            for (const [name, spec] of Object.entries(deps)) {
                if (seen.has(name))
                    continue;
                seen.add(name);
                const specValue = String(spec ?? '');
                const isLocal = /^(?:file:|link:|workspace:)/.test(specValue);
                let group = THIRD_PARTY_GROUP;
                let groupLabel = THIRD_PARTY_GROUP_LABEL;
                let isDsh = false;
                let localPath = null;
                let published = false;
                let repoUrl = null;
                let pkg = {};
                try {
                    const pkgPath = require.resolve(`${name}/package.json`);
                    pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
                    const dsh = (pkg.dsh ?? {});
                    const declared = dsh.pluginManager?.group;
                    const keywords = Array.isArray(pkg.keywords) ? pkg.keywords.map(String) : [];
                    isDsh = Boolean(dsh?.bundle || dsh?.client || keywords.includes('dsh-plugin') || /dsh|harness|cordis/i.test(String(pkg.description ?? '')));
                    // 可扩展类：扩展 hub 能力的插件（dsh-bench 等，keyword: hub-ext）
                    const isHubExt = keywords.includes('hub-ext');
                    const labelMap = {
                        core: '核心服务', ui: '界面增强', tool: '开发工具', llm: '模型与 LLM', agent: 'Agent', workflow: '工作流', data: '数据处理', notification: '通知', hubExt: '可扩展类', hub: HUB_GROUP_LABEL, thirdparty: THIRD_PARTY_GROUP_LABEL,
                    };
                    // 商店本体永远归「插件商店」；其余按 声明 → hub-ext 关键字 → dsh → 第三方兜底。
                    // 兜底不再落 `other`：那顶帽子只留给系统轨（其他系统组件）。
                    group = name === SELF
                        ? HUB_GROUP
                        : typeof declared === 'string' && declared
                            ? declared
                            : isHubExt ? 'hubExt' : isDsh ? 'tool' : THIRD_PARTY_GROUP;
                    groupLabel = labelMap[group] ?? group;
                    if (isLocal)
                        localPath = pkgPath.replace(/[\\/]package\.json$/, '');
                    // Remember the package's declared repository (owner/name) for
                    // same-name disambiguation across different GitHub repos.
                    const repoRaw = typeof pkg.repository?.url === 'string'
                        ? pkg.repository.url
                        : typeof pkg.repository === 'string' ? pkg.repository : '';
                    const repoMatch = String(repoRaw).match(/(?:github\.com\/|github:)([^/]+\/[^/.#]+)/i);
                    this.installedRepos.set(name, repoMatch ? repoMatch[1].toLowerCase() : null);
                    if (isLocal) {
                        // Published = exists on the npm registry (we probe the mirror) or
                        // the package declares a public repository. Only informational.
                        const onNpm = this.npmAvailable?.get(name);
                        const repo = pkg.repository?.url;
                        repoUrl = typeof repo === 'string' && repo ? repo : null;
                        published = onNpm === true || repoUrl !== null;
                    }
                }
                catch {
                    group = THIRD_PARTY_GROUP;
                    groupLabel = THIRD_PARTY_GROUP_LABEL;
                }
                if (!isDsh && group === 'tool') {
                    group = THIRD_PARTY_GROUP;
                    groupLabel = THIRD_PARTY_GROUP_LABEL;
                }
                const managed = patchSource.includes(`id: ${name}`);
                // Category by source ownership: local install ⇒ user's own plugin.
                const category = isLocal ? 'own' : 'download';
                const localVersion = String(pkg?.version ?? '');
                const storeRow = this.db.getPlugin(name);
                const latestVersion = storeRow?.version ?? null;
                result.push({
                    packageName: name,
                    entryId: name,
                    name,
                    category,
                    group,
                    groupLabel,
                    enabled: this.enabledOf(name) ?? true,
                    phase: null,
                    managed,
                    protected: false,
                    type: category,
                    localPath: category === 'own' ? localPath : null,
                    published,
                    repoUrl: category === 'own' ? repoUrl : null,
                    version: localVersion || null,
                    latestVersion,
                    hasUpdate: semverLt(localVersion, latestVersion),
                    uninstallable: true,
                });
            }
            this.installedCache = { at: Date.now(), value: result };
            return result;
        }
        async setCategoryEnabled(category, enabled, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const throttled = this.throttle('setCategoryEnabled', 20);
            if (throttled)
                return { ok: false, message: throttled, detail: null, skipped: 0, changed: 0 };
            const cat = String(category ?? '').trim();
            if (cat !== 'system' && cat !== 'download' && cat !== 'own') {
                return { ok: false, message: `未知分类: ${cat}`, detail: null, skipped: 0, changed: 0 };
            }
            const list = (await this.installed());
            const targets = list.filter((p) => p.category === cat && p.protected !== true);
            let changed = 0;
            const skipped = [];
            for (const p of targets) {
                const name = String(p.packageName);
                const entryId = String(p.entryId ?? name);
                const current = this.enabledOf(name);
                if (current === enabled)
                    continue;
                try {
                    await setPluginEnabled(this.profile, entryId, String(p.name ?? name), enabled);
                    changed++;
                }
                catch (error) {
                    skipped.push({ packageName: name, message: error instanceof Error ? error.message : String(error) });
                }
            }
            this.appendAudit(cat === 'system' ? 'system_toggle' : 'download_toggle', cat, changed > 0 || skipped.length === 0 ? 'ok' : 'failed', `${enabled ? '启用' : '禁用'} ${changed} 项${skipped.length ? `，跳过 ${skipped.length} 项` : ''}`, actor);
            if (changed > 0)
                this.installedCache = null;
            return { ok: skipped.length === 0, message: `${enabled ? '已启用' : '已禁用'} ${changed} 项${skipped.length ? `，${skipped.length} 项失败（受保护或加载中）` : ''}`, detail: null, changed, skipped };
        }
        async rate(packageName, score, comment, actorRaw) {
            const actor = sanitizeActor(actorRaw);
            const throttled = this.throttle('rate', 60);
            if (throttled)
                return { ok: false, message: throttled, detail: null };
            const name = String(packageName).trim();
            const s = Math.min(5, Math.max(1, Math.round(Number(score) || 0)));
            const c = String(comment ?? '').trim().slice(0, 2000);
            if (!this.db.getPlugin(name)) {
                this.appendAudit('rate', name, 'failed', 'unknown plugin', actor);
                return { ok: false, message: `插件不存在: ${name}`, detail: null };
            }
            this.db.upsertRating(name, actor, s, c);
            this.appendAudit('rate', name, 'ok', `score ${s}${c ? ` — ${c.slice(0, 80)}` : ''}`, actor);
            return { ok: true, message: '评分已提交，感谢反馈', detail: null };
        }
        async listReviews(packageName) {
            return this.db.listReviews(String(packageName).trim()).map((row) => ({ ...row }));
        }
        async audit(query = {}) {
            const { total, rows } = this.db.queryAudit({
                action: query.action ?? null,
                actor: query.actor ?? null,
                target: query.target ?? null,
                limit: query.limit ?? 100,
                offset: query.offset ?? 0,
            });
            return { total, rows };
        }
        async dependencyGraph(packageName) {
            const name = String(packageName).trim();
            const row = this.db.getPlugin(name);
            if (row === undefined)
                throw new Error(`插件不存在: ${name}`);
            const installed = this.installedPackageNames();
            const dependents = this.db.dependentsOf(name).map((dep) => {
                const depRow = this.db.getPlugin(dep.packageName);
                const depRating = this.db.ratingStats(dep.packageName);
                return {
                    packageName: dep.packageName,
                    name: depRow?.name ?? dep.packageName,
                    version: depRow?.version ?? dep.version,
                    rating: depRating.avg,
                    installed: installed.has(dep.packageName),
                };
            });
            return {
                root: name,
                rootName: row.name,
                dependencies: this.db.dependenciesOf(name),
                dependents,
            };
        }
        /**
         * hub 内建插件名册 + 实时状态（0.2 的「一个包、多个内部插件」）。
         *
         * 数据来源四处合一：
         *   - `HUB_PLUGINS`：静态名册（包内事实，编译期确定）
         *   - `plugins.json`：用户开关（本 Remote 与插件同时读同一份）
         *   - `plugins-status.json`：各插件自己上报的运行阶段
         *   - loader 里对应行的真实阶段
         * 于是 UI 能区分「关掉了」「依赖没开让位了」「开了但没起来」三种情况。
         */
        async extensions() {
            const statuses = readStatuses();
            const loaderPhases = new Map();
            try {
                for (const entry of [...this.loader.entries()]) {
                    const id = entry.options?.id ?? entry.options?.name;
                    if (typeof id === 'string')
                        loaderPhases.set(id, fiberPhaseName(entry.fiber?.state));
                }
            }
            catch {
                // loader 不可用时只少了 loaderPhase，不影响开关与状态展示。
            }
            const rows = HUB_PLUGINS.map((plugin) => {
                const status = statuses[plugin.id];
                const decision = resolveActivation(plugin.id);
                return {
                    id: plugin.id,
                    rowId: plugin.rowId,
                    entry: plugin.entry,
                    name: plugin.name,
                    nameEn: plugin.nameEn,
                    description: plugin.description,
                    descriptionEn: plugin.descriptionEn,
                    group: plugin.group,
                    requires: [...plugin.requires],
                    dependents: dependentsOf(plugin.id).map((d) => ({ id: d.id, name: d.name })),
                    /** 自己的开关值（不含依赖判定）。 */
                    enabled: decision.enabled,
                    /** 开关 + 依赖都满足 → 真的在跑。 */
                    runnable: decision.runnable,
                    /** 因依赖没开而让位时，列出缺的那几个。 */
                    blockedBy: decision.missing.map((d) => ({ id: d.id, name: d.name })),
                    phase: status?.phase ?? 'idle',
                    detail: status?.detail ?? '',
                    reportedAt: status?.at ?? 0,
                    service: plugin.service,
                    ui: plugin.ui,
                    order: plugin.order,
                    loaderPhase: loaderPhases.get(plugin.rowId) ?? null,
                };
            });
            return {
                currentPriceVersion: currentVersion(),
                pluginCount: HUB_PLUGINS.length,
                activeCount: rows.filter((r) => r.phase === 'active').length,
                groups: [...HUB_PLUGIN_GROUPS],
                rows,
            };
        }
        /**
         * 开关一个内建插件。写入 `plugins.json`（插件启动时读同一份），
         * 因此**重启 dsh 后生效** —— 与 harness 自身的插件开关语义一致。
         */
        async extensionSet(id, enabled) {
            const key = String(id).trim();
            const plugin = pluginById(key);
            if (plugin === undefined)
                return { ok: false, message: `未知内建插件：${key}`, detail: null };
            // 关掉一个「别人还依赖着」的插件时，把连带影响说清楚 —— 但不阻止，
            // 用户有权关掉任何东西；依赖判定会让下游自动 blocked，随时能开回来。
            const affected = enabled ? [] : dependentsOf(plugin.id);
            if (affected.length > 0 && !enabled) {
                const names = affected.map((d) => d.name).join('、');
                const throttled = this.throttle('extensionSet', 60);
                if (throttled)
                    return { ok: false, message: throttled, detail: null };
                try {
                    writeOverride(plugin.id, false);
                    this.appendAudit('extension', plugin.rowId, 'ok', `${plugin.id} → disabled（连带 ${affected.map((d) => d.id).join(',')}）`);
                    return {
                        ok: true,
                        message: `「${plugin.name}」已关闭`,
                        detail: `${names} 依赖它，重启后会显示「依赖阻塞」并让位；想恢复就把「${plugin.name}」再打开。`,
                    };
                }
                catch (error) {
                    const message = error instanceof Error ? error.message : String(error);
                    this.appendAudit('extension', plugin.rowId, 'failed', message);
                    return { ok: false, message, detail: null };
                }
            }
            const throttled = this.throttle('extensionSet', 60);
            if (throttled)
                return { ok: false, message: throttled, detail: null };
            try {
                writeOverride(plugin.id, Boolean(enabled));
                this.appendAudit('extension', plugin.rowId, 'ok', `${plugin.id} → ${enabled ? 'enabled' : 'disabled'}`);
                return {
                    ok: true,
                    message: `「${plugin.name}」已${enabled ? '开启' : '关闭'}`,
                    detail: '重启 dsh 后生效（插件在启动时读取开关）',
                };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit('extension', plugin.rowId, 'failed', message);
                return { ok: false, message, detail: null };
            }
        }
        /**
         * 版本化价格表快照 —— 「当时价 vs 现价」的口径来源。
         * 单独开这个 Remote，是为了让其它插件复用同一份价格表而不必各自硬编码单价。
         */
        async pricingTable() {
            return { current: currentVersion(), versions: historySnapshot() };
        }
        /**
         * 导出诊断报告。
         *
         * 走 Remote 而不是只留 `pluginDiagnostics` 服务，理由有两条：
         *   1. 设置页要能**直接**点导出 —— 而 diagnostics 插件默认关闭，关掉的插件
         *      不提供服务，让 UI 依赖一个可能不存在的服务会表现为"按钮点了没反应"；
         *   2. 报告里最有用的两节（花费、loader 真实阶段）只有 host 侧拿得到。
         *
         * `sessionId` 可选：带上是"从会话里点的导出"，报告会多一节用量与花费；
         * 不带就是纯环境报告（设置页默认路径）。
         */
        async diagnosticsExport(sessionId) {
            const loaderPhases = new Map();
            // 会话只用于"花费"那一节；拿不到就当纯环境报告，绝不影响导出本身。
            let session = null;
            if (typeof sessionId === 'string' && sessionId !== '') {
                try {
                    const bindings = this.appCtx?.uiConversation;
                    session = bindings?.binding?.(sessionId)?.session ?? null;
                }
                catch {
                    session = null;
                }
            }
            try {
                const report = buildDiagnosticReport(this.profile, storeDB(), { loaderPhases, session });
                this.appendAudit('diagnostics', 'report', report.ok ? 'ok' : 'failed', report.summary);
                return {
                    ok: report.ok,
                    path: report.path,
                    summary: report.summary,
                    body: report.body,
                };
            }
            catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                this.appendAudit('diagnostics', 'report', 'failed', message);
                return { ok: false, path: null, summary: `导出失败：${message}`, body: '' };
            }
        }
        async scaffold() {
            return {
                templateRepo: 'deepseek-ai/deepseek-harness',
                templateUrl: 'https://github.com/deepseek-ai/deepseek-harness',
                docsUrl: 'https://github.com/deepseek-ai/deepseek-harness#readme',
                guide: 'DSH 插件是一个 npm 包：package.json 中声明 dsh.bundle.patch（host 端 cordis.patch.yml 层）与 dsh.client.platform: "web"（浏览器端 UI 包）。' +
                    '开发完成后用 dsh plugin add 本地安装（自动归入「自创作插件」），然后打开商店「发布」页：输入 GitHub / npm 令牌 → 选择插件 → 填 Markdown 图文介绍 → ' +
                    '选公开/私人 + 标签 → 一键发布。发布前会经过安全扫描（高风险自动驳回），公开即上线，下次镜像同步后即可在本商店中被检索与一键安装。',
                commands: [
                    'git clone https://github.com/your-name/my-dsh-plugin && cd my-dsh-plugin   # 或从零 npm init',
                    'npm init -y   # 添加 dsh.bundle / dsh.client 声明',
                    'dsh plugin --profile web add .   # 本地安装调试（自动进入「自创作插件」）',
                    '# 打开商店「发布」页 → 填令牌 → 一键发布（安全扫描自动拦截高风险）',
                    'npm view dsh-plugin-hub # 或直接在本商店「发布」页完成 GitHub + npm 双通道发布',
                ],
                categories: ['tool', 'agent', 'ui', 'data'],
            };
        }
    };
})();
export { PluginStoreService };
export default PluginStoreService;
