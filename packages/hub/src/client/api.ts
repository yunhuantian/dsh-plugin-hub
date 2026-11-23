/**
 * Client facade over the `pluginStore` Typert Remote + tiny UI state stores.
 * All calls return the unwrapped value and throw on an error envelope.
 */
import { TYPERT_REMOTE } from '../contracts/remote.js';

export type Category = 'tool' | 'agent' | 'ui' | 'data' | 'vision' | 'docs' | 'memory' | 'usage' | 'notify' | 'dev' | 'chat' | 'hub' | 'hub-ext' | 'other';

export interface PluginSummary {
  packageName: string;
  repoFullName: string;
  name: string;
  shortDescription: string;
  developer: string;
  iconUrl: string | null;
  categories: Category[];
  version: string | null;
  stars: number;
  downloads: number;
  rating: number;
  ratingCount: number;
  installed: boolean;
  enabled: boolean | null;
  updatedAt: string | null;
  /** Download source: 'npm' (registry, direct) or 'github' (clone, may need proxy). */
  source: 'npm' | 'github';
  /** Whether the package is published on npm (can install via npm registry). */
  hasNpm: boolean;
  /** Whether the package has a GitHub repository (can install via git clone). */
  hasGit: boolean;
  /** Trust level from the ecosystem index; null = unknown. */
  trustLevel?: string | null;
  /** True when the row came from the bundle's offline seed catalog (not synced yet). */
  seed?: boolean;
  /** Estimated health snapshot (0-100) — for list sorting. */
  health: number;
}

export interface VersionRow {
  version: string;
  publishedAt: string | null;
  changelog: string | null;
  tagName: string | null;
}

export interface DepEdge {
  name: string;
  version: string | null;
  kind: 'runtime' | 'dev' | 'peer';
}

export interface ReviewRow {
  id: number;
  actor: string;
  score: number;
  comment: string;
  createdAt: string;
}

export interface DependentRow {
  packageName: string;
  name: string;
  version: string | null;
  rating: number;
  installed: boolean;
}

export interface PluginDetail extends PluginSummary {
  fullDescription: string;
  usage: string;
  topics: string[];
  license: string | null;
  homepage: string | null;
  repoUrl: string;
  defaultBranch: string;
  screenshots: string[];
  versions: VersionRow[];
  dependencies: DepEdge[];
  dependents: DependentRow[];
  reviews: ReviewRow[];
  /** Locally installed version (null when not installed). */
  installedVersion?: string | null;
  /** True when installed and an update is available. */
  hasUpdate?: boolean;
}

export interface OpResult {
  ok: boolean;
  message: string;
  detail: string | null;
}

export interface InstallReceipt extends OpResult {
  packageName: string;
  restartRequired: boolean;
  reloadRequired: boolean;
  /** Environment variables the plugin reads that the user may need to configure. */
  requiredEnv?: string[];
}

/**
 * 一个「列表来源」。
 * kind: 0 = 插件列表（商店），1 = 整合包（整合包页）。
 * provenance: auto = 自动识别，certified = 认证。
 */
export interface ListSource {
  id: string;
  label: string;
  url: string;
  kind: number;
  format: string;
  provenance: 'auto' | 'certified';
  publisher: string;
  entries: number;
  addedAt: string;
  syncedAt: string | null;
  error: string | null;
}

/** 列表里的一条条目。 */
export interface ListEntry {
  name: string;
  url: string;
  description: string;
  category: string;
  deps: string[];
  flags: number;
  repoKey: string;
  installSpec: string | null;
  /** 版本级认证：certified 当前版本已认证 / legacy 有过认证 / none 未认证。 */
  cert: 'certified' | 'legacy' | 'none';
  /** 是否在本地镜像库里（能打开商店完整详情）。 */
  inStore: boolean;
  certVersion: string | null;
  currentVersion: string | null;
}

export interface ListMutation {
  ok: boolean;
  message: string;
  detail: string | null;
  row: ListSource | null;
  warnings: string[];
}

/** 资源清单（sources.json）一次导入多份来源的结果。 */
export interface SourceBundleResult {
  ok: boolean;
  message: string;
  imported: { id: string; label: string; kind: number; entries: number }[];
  failed: { label: string; message: string }[];
}

export interface SyncStatus {
  state: 'idle' | 'syncing' | 'error';
  lastSyncAt: string | null;
  lastSyncTotal: number;
  lastError: string | null;
  nextSyncAt: string | null;
  scheduleHours: number;
}

export interface StoreSettings {
  tokenConfigured: boolean;
  tokenMasked: string;
  scheduleHours: number;
  profileName: string;
  rateLimitRemaining: number | null;
  dbPath: string;
  pluginCount: number;
}

export interface AuditRow {
  id: number;
  actor: string;
  action: string;
  target: string;
  result: string;
  message: string;
  createdAt: string;
}

export interface AuditPage {
  total: number;
  rows: AuditRow[];
}

export interface InstalledPlugin {
  packageName: string;
  entryId: string;
  name: string;
  /** 'system' (Loader infra), 'download' (registry/git installs), or 'own' (local file:/link: — user-created plugins). */
  category: 'system' | 'download' | 'own';
  /** Sub-group within the parent category. */
  group: string;
  groupLabel: string;
  enabled: boolean;
  phase: string | null;
  managed: boolean;
  /** Infrastructure entries that must not be disabled from the UI. */
  protected: boolean;
  /** Whether this row can be uninstalled on its own (false for system entries and hub's in-package plugins). */
  uninstallable?: boolean;
  /** Alias of category. */
  type: string;
  /** Local install path for 自创作插件; null otherwise. */
  localPath: string | null;
  /** Whether the local plugin has been published (npm exists / repository declared). */
  published: boolean;
  /** Public repository URL for published local plugins; null otherwise. */
  repoUrl: string | null;
  /** Installed version read from the local package.json. */
  version?: string | null;
  /** Latest known version from the store mirror (npm / GitHub release). */
  latestVersion?: string | null;
  /** True when the installed version is older than the latest known one. */
  hasUpdate?: boolean;
}

export interface CategoryToggleResult {
  ok: boolean;
  message: string;
  detail: string | null;
  changed: number;
  skipped: Array<{ packageName: string; message: string }>;
}

export interface ScaffoldInfo {
  templateRepo: string;
  templateUrl: string;
  docsUrl: string;
  guide: string;
  commands: string[];
  categories: string[];
}

export interface ListFilters {
  category?: Category | null;
  query?: string | null;
  sort?: 'random' | 'health' | 'stars' | 'rating' | 'downloads' | 'updated' | 'name' | null;
  installedOnly?: boolean | null;
  limit?: number | null;
  offset?: number | null;
}

export interface RemoteApi {
  list(filters: ListFilters): Promise<{ total: number; plugins: PluginSummary[] }>;
  detail(packageName: string): Promise<PluginDetail>;
  syncNow(): Promise<OpResult>;
  syncStatus(): Promise<SyncStatus>;
  settings(): Promise<StoreSettings>;
  setGithubToken(token: string, actor: string): Promise<OpResult>;
  clearGithubToken(actor: string): Promise<OpResult>;
  setSchedule(hours: number, actor: string): Promise<OpResult>;
  install(packageName: string, actor: string, source?: 'auto' | 'npm' | 'git'): Promise<InstallReceipt>;
  installProgress(packageName: string): Promise<{ phase: string; percent: number | null; detail: string; updatedAt: number } | null>;
  /** Locally-developed plugins available for one-click publishing. */
  myPlugins(): Promise<Array<{
    packageName: string; name: string; localPath: string | null; published: boolean;
    repoUrl: string | null; version: string | null; description: string | null; pkgName: string;
  }>>;
  /** One-click publish to GitHub / npm. */
  publish(payload: {
    packageName: string; target: 'github' | 'npm' | 'both';
    githubToken?: string; npmToken?: string;
    visibility: 'public' | 'private'; description?: string; topics?: string[];
    writeReadme?: boolean;
  }, actor: string): Promise<{
    ok: boolean; message: string; detail: string | null; repoUrl: string | null; npmUrl: string | null; packageName: string;
    security?: { level: 'clean' | 'warning' | 'malicious'; findings: Array<{ severity: 'critical' | 'warning'; rule: string; target: string; detail: string }> };
  }>;
  publishProgress(packageName: string): Promise<{ phase: string; percent: number | null; detail: string; updatedAt: number } | null>;
  uninstall(packageName: string, actor: string): Promise<InstallReceipt>;
  setEnabled(packageName: string, enabled: boolean, actor: string): Promise<InstallReceipt>;
  setCategoryEnabled(category: 'system' | 'download' | 'own', enabled: boolean, actor: string): Promise<CategoryToggleResult>;
  installed(): Promise<InstalledPlugin[]>;
  rate(packageName: string, score: number, comment: string, actor: string): Promise<OpResult>;
  listReviews(packageName: string): Promise<ReviewRow[]>;
  /** GitHub issues of a plugin's repo (read-only discussion board). */
  issues(packageName: string): Promise<Array<{ number: number; title: string; state: 'open' | 'closed'; comments: number; createdAt: string | null; user: string | null }>>;
  audit(query: { action?: string | null; actor?: string | null; target?: string | null; limit?: number | null; offset?: number | null }): Promise<AuditPage>;
  dependencyGraph(packageName: string): Promise<{ root: string; rootName: string; dependencies: DepEdge[]; dependents: DependentRow[] }>;
  scaffold(): Promise<ScaffoldInfo>;
  /** Encyclopedia directory: mirrored plugins + external catalog entries. */
  wikiHub(filters?: { query?: string; category?: string; source?: string; limit?: number; offset?: number }): Promise<{
    total: number;
    items: Array<{
      packageName: string; repoFullName: string; name: string; developer: string; shortDescription: string;
      categories: string[]; trustLevel: string | null; health: number | null; source: 'mirror' | 'catalog';
    }>;
  }>;
  /** Encyclopedia entry for one plugin (structured knowledge page). */
  wiki(packageName: string): Promise<{
    packageName: string; name: string; developer: string; repoFullName: string | null;
    categories: string[]; description: string; shortDescription: string; trustLevel: string | null;
    license: string | null; homepage: string | null; npmInstall: string; gitInstall: string | null;
    usage: string; highlights: string; bestPractices: string; versionCount: number; latestVersion: string | null;
    dependencies: Array<{ name: string; type: string }>;
    related: Array<{ packageName: string; name: string; developer: string; shortDescription: string }>;
  }>;
  /** Health leaderboard — top 20 by score, with last-sync time. */
  healthHub(): Promise<{
    updatedAt: string | null;
    items: Array<{
      packageName: string; name: string; developer: string;
      health: number; level: 'healthy' | 'attention' | 'stale'; rank: number;
      lastUpdate: string | null; downloads: number; stars: number; versionCount: number; categories: string[];
    }>;
  }>;
  /** Per-plugin health detail: score breakdown + release timeline + download trend. */
  healthDetail(packageName: string): Promise<{
    packageName: string; name: string; developer: string; repoFullName: string | null;
    health: number; level: 'healthy' | 'attention' | 'stale';
    breakdown: { activity: number; distribution: number; bugs: number; community: number; releases: number };
    lastUpdate: string | null; downloads: number; stars: number; openIssues: number | null;
    timeline: Array<{ version: string; publishedAt: string | null }>;
    downloadTrend: Array<{ date: string; downloads: number }>;
    commitActivity: Array<{ date: string; count: number }>;
    starGains: Array<{ date: string; count: number }>;
    /** Whether a GitHub token is configured (star timestamps need it). */
    hasToken: boolean;
  }>;
  /** Collected skills (conversation-callable SKILL.md) with installed state. */
  skillList(filters?: { query?: string | null; category?: string | null; platform?: string | null; limit?: number | null }): Promise<{
    total: number;
    items: Array<{ id: string; name: string; description: string; descriptionZh: string; version: string; author: string; repoFullName: string; categories: string[]; platform: string; installed: boolean }>;
  }>;
  /** Full SKILL.md content for the detail view. */
  skillDetail(id: string): Promise<{
    id: string; name: string; description: string; descriptionZh: string; version: string;
    author: string; repoFullName: string; skillPath: string; categories: string[]; platform: string;
    content: string; installed: boolean; installedDir: string | null;
  }>;
  skillInstall(id: string, actor: string): Promise<OpResult>;
  skillUninstall(name: string, actor: string): Promise<OpResult>;
  /** Locally installed skills (from $DSH_HOME/skills + ~/.agents/skills). */
  skillInstalled(): Promise<Array<{ name: string; dir: string; description: string; version: string }>>;
  /** 用量分配一览（spentUsd 为按现价表估算；模型未收录时 null）。 */
  quotaList(): Promise<{
    currentPriceVersion: string;
    items: Array<{
      sessionId: string; label: string; budgetUsd: number;
      createdAt: string; updatedAt: string;
      title: string | null; lastPromptAt: number;
      spentUsd: number | null; model: string | null;
      totals: { uncachedInput: number; cacheRead: number; cacheWrite: number; output: number } | null;
      status: 'ok' | 'near' | 'exceeded' | 'unknown';
    }>;
  }>;
  /** 额度分配选择器的会话清单（含未分配的）。 */
  quotaSessionOptions(): Promise<{
    currentPriceVersion: string;
    items: Array<{
      sessionId: string; title: string; model: string | null;
      lastPromptAt: number; estimatedUsd: number | null;
      allocated: boolean; tokens: number;
    }>;
  }>;
  /** 设置 / 修改一个会话的美元额度（label 传 null 让 host 取会话标题）。 */
  quotaSet(sessionId: string, budgetUsd: number, label: string | null): Promise<OpResult>;
  /** 移除一个会话的额度分配。 */
  quotaRemove(sessionId: string): Promise<OpResult>;
  /** dsh-bench 跑分（按插件名；报告缺失时 found=false）。 */
  bench(packageName: string): Promise<{
    found: boolean;
    updatedAt: string | null;
    ecosystemAvg: number | null;
    entry: Record<string, unknown> | null;
  }>;
  /** 在 dsh 内立即跑分（Mock 零 token，调用 dsh-bench CLI）。 */
  benchRun(packageName: string, mode?: 'mock' | 'e2e'): Promise<{
    ok: boolean;
    message: string;
    detail: { found: boolean; updatedAt: string | null; ecosystemAvg: number | null; entry: Record<string, unknown> | null } | null;
  }>;
  /**
   * hub 内置扩展名册 + 实时状态（0.2：一个包、多个可开关的内部插件）。
   * `enabled` 是开关的生效值，`phase` 是扩展自己上报的运行阶段。
   */
  extensions(): Promise<ExtensionsSnapshot>;
  /** 开关一个内置扩展（写开关文件，重启 dsh 后生效）。 */
  extensionSet(id: string, enabled: boolean): Promise<OpResult>;
  /** 版本化价格表（旧 → 新）：UI 用它标注"当时价/现价"的口径来源。 */
  pricingTable(): Promise<PricingSnapshot>;
  /**
   * 导出诊断报告。`sessionId` 可选：带上会多一节「用量与花费」。
   * 报告写在 host 侧，返回路径与正文；UI 只展示摘要与路径。
   */
  diagnosticsExport(sessionId?: string | null): Promise<DiagnosticsReceipt>;
  /** 全部列表来源（kind=0 商店两区 / kind=1 整合包）。 */
  listSources(): Promise<{ items: ListSource[] }>;
  /** 添加来源：URL / 粘贴文本 / 上传文件（base64）三选一。 */
  addListSource(input: {
    url?: string | null; text?: string | null; base64?: string | null;
    label?: string | null; expect: number; certified?: boolean | null;
  }): Promise<ListMutation>;
  /** 自动爬取一个 GitHub 用户 / 组织 / 仓库 / topic。 */
  addCrawlSource(spec: string, label?: string | null): Promise<ListMutation>;
  removeListSource(id: string): Promise<OpResult>;
  /** 重新下载一份远程来源并原地覆盖；本地文件来源没有地址，会返回失败原因。 */
  refreshListSource(id: string): Promise<ListMutation>;
  /** 按资源清单（sources.json）一次注册多份来源。 */
  importSourceBundle(url: string): Promise<SourceBundleResult>;
  listSourceEntries(id: string, query?: string | null, limit?: number | null, offset?: number | null): Promise<{ source: ListSource; total: number; items: ListEntry[] }>;
  installFromSource(sourceId: string, name: string, actor: string): Promise<InstallReceipt>;
  /** 一键安装整合包：后台串行装，返回启动结果。 */
  installModpack(sourceId: string, actor: string): Promise<ModpackInstallStart>;
  /** 查询一键安装进度。 */
  modpackStatus(sourceId: string): Promise<ModpackStatus>;
  sourceMeta(sourceId: string): Promise<SourceMeta>;
}

export interface ModpackInstallStart {
  ok: boolean;
  message: string;
  detail: string | null;
  state: string;
  total: number;
  installed: number;
  skipped: number;
  failed: Array<{ name: string; message: string }>;
}

export interface ModpackStatus {
  state: 'idle' | 'running' | 'done' | 'error';
  total: number;
  installed: number;
  skipped: number;
  failed: Array<{ name: string; message: string }>;
  current: string;
  message: string;
}

/** 来源文件的署名元数据（展示用）。 */
export interface SourceMeta {
  name: string;
  publisher: string;
  description: string;
  intro: string;
  createdAt: string;
}

/** 一个内建插件的运行行。 */
export interface ExtensionRow {
  id: string;
  rowId: string;
  entry: string;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  /** 所属分组（foundation / safety / publish / insight / ops）。 */
  group: string;
  /** 硬依赖的插件 id。 */
  requires: string[];
  /** 依赖它的插件（关掉它时提示会牵连谁）。 */
  dependents: Array<{ id: string; name: string }>;
  /** 自己的开关值。 */
  enabled: boolean;
  /** 开关 + 依赖都满足（真的在跑）。 */
  runnable: boolean;
  /** 因依赖没开而让位时缺的那几个。 */
  blockedBy: Array<{ id: string; name: string }>;
  /** active / disabled / blocked / failed / idle（插件上报）。 */
  phase: string;
  detail: string;
  reportedAt: number;
  service: string | null;
  ui: string | null;
  order: number;
  /** loader 里的真实阶段：active/pending/failed/disabled/null。 */
  loaderPhase: string | null;
}

/** 一个内建插件分组。 */
export interface ExtensionGroup {
  id: string;
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  order: number;
}

export interface ExtensionsSnapshot {
  currentPriceVersion: string;
  /** 内建插件总数。 */
  pluginCount: number;
  /** 已装配的数量。 */
  activeCount: number;
  groups: ExtensionGroup[];
  rows: ExtensionRow[];
}

export interface PricingVersionRow {
  version: string;
  label: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  note: string;
  source: string;
  peakMultiplier: number | null;
  peakNote: string | null;
  models: string[];
}

export interface PricingSnapshot {
  current: string;
  versions: PricingVersionRow[];
}

/** 诊断导出结果：`body` 是给人复制的正文，UI 不要整段渲染。 */
export interface DiagnosticsReceipt {
  ok: boolean;
  path: string | null;
  summary: string;
  body: string;
}

export function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: { code: string; message: string } }): T {
  if (result.ok) return result.value;
  throw new Error(`${result.error.code}: ${result.error.message}`);
}

/** Wrap a raw remote namespace into the typed facade. */
export function makeApi(remote: Record<string, any>): RemoteApi {
  const r = remote.pluginStore;
  return {
    list: async (filters) => unwrap(await r.list(filters)),
    detail: async (packageName) => unwrap(await r.detail(packageName)),
    syncNow: async () => unwrap(await r.syncNow()),
    syncStatus: async () => unwrap(await r.syncStatus()),
    settings: async () => unwrap(await r.settings()),
    setGithubToken: async (token, actor) => unwrap(await r.setGithubToken(token, actor)),
    clearGithubToken: async (actor) => unwrap(await r.clearGithubToken(actor)),
    setSchedule: async (hours, actor) => unwrap(await r.setSchedule(hours, actor)),
    // ⚠️ `?? 'auto'` 不能省。宿主的 `assertExactArguments` 按 descriptor 逐个
    // 字段比对，只有 `acceptsUndefined === true` 或 codec 为 `src-json` 的参数
    // 才允许缺席；zod 的 `.optional()` **不会**传递到 wire 层。传 undefined 时
    // `JSON.stringify` 直接把键丢掉 → 网关判 `missing "source"` → 安装必现失败。
    // 详见 issue #12 / #15。
    install: async (packageName, actor, source) => unwrap(await r.installPlugin(packageName, actor, source ?? 'auto')),
    installProgress: async (packageName) => unwrap(await r.installProgress(packageName)),
    myPlugins: async () => unwrap(await r.myPlugins()),
    publish: async (payload, actor) => unwrap(await r.publish(payload, actor)),
    publishProgress: async (packageName) => unwrap(await r.publishProgress(packageName)),
    uninstall: async (packageName, actor) => unwrap(await r.uninstall(packageName, actor)),
    setEnabled: async (packageName, enabled, actor) => unwrap(await r.setEnabled(packageName, enabled, actor)),
    setCategoryEnabled: async (category, enabled, actor) => unwrap(await r.setCategoryEnabled(category, enabled, actor)),
    installed: async () => unwrap(await r.installed()),
    rate: async (packageName, score, comment, actor) => unwrap(await r.rate(packageName, score, comment, actor)),
    listReviews: async (packageName) => unwrap(await r.listReviews(packageName)),
    issues: async (packageName) => unwrap(await r.issues(packageName)),
    audit: async (query) => unwrap(await r.audit(query)),
    dependencyGraph: async (packageName) => unwrap(await r.dependencyGraph(packageName)),
    scaffold: async () => unwrap(await r.scaffold()),
    healthHub: async () => unwrap(await r.healthHub()),
    healthDetail: async (packageName) => unwrap(await r.healthDetail(packageName)),
    wikiHub: async (filters) => unwrap(await r.wikiHub(filters ?? {})),
    wiki: async (packageName) => unwrap(await r.wiki(packageName)),
    skillList: async (filters) => unwrap(await r.skillList(filters ?? {})),
    skillDetail: async (id) => unwrap(await r.skillDetail(id)),
    skillInstall: async (id, actor) => unwrap(await r.skillInstall(id, actor)),
    skillUninstall: async (name, actor) => unwrap(await r.skillUninstall(name, actor)),
    skillInstalled: async () => unwrap(await r.skillInstalled()),
    quotaList: async () => unwrap(await r.quotaList()),
    quotaSessionOptions: async () => unwrap(await r.quotaSessionOptions()),
    // wire 层 `label` 为必填字段（zod .nullish() 不生效）：显式传 null 让键留在 JSON 里。
    quotaSet: async (sessionId, budgetUsd, label) => unwrap(await r.quotaSet(sessionId, budgetUsd, label ?? null)),
    quotaRemove: async (sessionId) => unwrap(await r.quotaRemove(sessionId)),
    bench: async (packageName) => unwrap(await r.bench(packageName)),
    benchRun: async (packageName, mode) => unwrap(await r.benchRun(packageName, mode ?? 'mock')),
    extensions: async () => unwrap(await r.extensions()),
    extensionSet: async (id, enabled) => unwrap(await r.extensionSet(id, enabled)),
    pricingTable: async () => unwrap(await r.pricingTable()),
    diagnosticsExport: async (sessionId) => unwrap(await r.diagnosticsExport(sessionId ?? null)),
    listSources: async () => unwrap(await r.listSources()),
    addListSource: async (input) => unwrap(await r.addListSource(input)),
    // 同上：`label` 在 descriptor 里是 `.nullish()`，wire 层仍是必填字段。
    // 传 null（而不是省略）才能让键出现在 JSON 里。详见 issue #12。
    addCrawlSource: async (spec, label) => unwrap(await r.addCrawlSource(spec, label ?? null)),
    removeListSource: async (id) => unwrap(await r.removeListSource(id)),
    refreshListSource: async (id) => unwrap(await r.refreshListSource(id)),
    importSourceBundle: async (url) => unwrap(await r.importSourceBundle(url)),
    // query/limit/offset 同理：wire 层全是必填，传 null 才能让键留在 JSON 里。
    // host 端用 `query ?? ''` / `Number(x) || 默认值` 处理，null 与 undefined 语义一致。
    listSourceEntries: async (id, query, limit, offset) => unwrap(await r.listSourceEntries(id, query ?? null, limit ?? null, offset ?? null)),
    installFromSource: async (sourceId, name, actor) => unwrap(await r.installFromSource(sourceId, name, actor)),
    installModpack: async (sourceId, actor) => unwrap(await r.installModpack(sourceId, actor)),
    modpackStatus: async (sourceId) => unwrap(await r.modpackStatus(sourceId)),
    sourceMeta: async (sourceId) => unwrap(await r.sourceMeta(sourceId)),
  };
}

export { TYPERT_REMOTE };

// ---- tiny shared UI state (modal open + actor) ------------------------------

type Listener = () => void;

function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<Listener>();
  return {
    getSnapshot: () => value,
    subscribe: (listener: Listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set: (next: T) => {
      value = next;
      for (const l of listeners) l();
    },
  };
}

/** Selected view inside the store; detail navigation is local to the app. */
export type StoreViewKey = 'discover' | 'certified' | 'modpack' | 'wiki' | 'skill' | 'installed' | 'publish' | 'health' | 'scaffold' | 'audit' | 'extensions' | 'settings' | 'quota';
export const viewStore = createStore<StoreViewKey>('discover');
export const setView = (view: StoreViewKey) => viewStore.set(view);

const ACTOR_KEY = 'dsh.pluginStore.actor';

/** Operator display name used for audit attribution (persisted locally). */
export function getActor(): string {
  return (typeof localStorage !== 'undefined' ? localStorage.getItem(ACTOR_KEY) : null) ?? '';
}

export function setActor(name: string): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(ACTOR_KEY, name.trim().slice(0, 64));
}

/** Readable form used by the settings view. */
export function actorDisplay(): string {
  return getActor() || 'anonymous（未设置显示名，将以机器标识记录）';
}

// ---- formatting helpers -----------------------------------------------------

export function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${(n / 1000).toFixed(1)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(2)}k`;
  return String(n);
}

export function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString();
}
