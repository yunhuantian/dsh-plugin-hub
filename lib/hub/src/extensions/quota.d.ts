export declare const name = "dsh-plugin-hub/extensions/quota";
export declare const provide: never[];
/**
 * ⚠️ 只声明**本模块真的会读**的服务（cordis 硬依赖，多写一个不存在的 → 整条
 * 装配失败）。`systemPrompt` / `tools` 是 dsh-base 的 core 行。
 */
export declare const inject: string[];
export declare function apply(ctx: any): void;
declare const _default: {
    name: string;
    provide: never[];
    inject: string[];
    apply: typeof apply;
};
export default _default;
