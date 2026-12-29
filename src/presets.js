import { Fault } from './errors.js';
export function listPresets(c) {
    const mgr = c.getPresetManager?.('openai');
    if (!mgr) return [];
    const current = mgr.getSelectedPresetName?.();
    const names = mgr.getAllPresets?.() || [];
    return [...new Set(names)].map((name) => {
        const stored = mgr.getCompletionPresetByName?.(name);
        const active = name === current,
            params =
                stored &&
                ['temperature', 'top_p', 'frequency_penalty', 'presence_penalty'].filter((k) =>
                    Number.isFinite(stored[k]),
                );
        const layout = stored?.prompts?.length && stored?.prompt_order?.length;
        const scripts = stored?.extensions?.regex_scripts;
        return {
            name,
            active,
            参数: params?.length ? '可读取 ' + params.join('、') + '，U 请求不继承采样参数' : '无可识别参数',
            排列: active ? '跟随宿主当前排列（含未保存编辑）' : '仅列出，未启用独立排列',
            关联正则: Array.isArray(scripts) ? scripts.length + ' 条，授权由宿主决定' : '未检出',
            缺失: !stored
                ? '保存副本不可读'
                : !layout
                  ? '保存版缺提示定义或顺序'
                  : '完整独立排列与独立正则未验证',
        };
    });
}
export function currentPreset(c) {
    const item = listPresets(c).find((x) => x.active);
    if (!item) throw new Fault('preset', '未找到已选聊天补全预设。');
    return item.name;
}
export function regexReport(engine) {
    if (!engine?.getRegexScripts) return '正则模块不可用，实际替换未知。';
    try {
        const scripts = engine.getRegexScripts({ allowedOnly: true }).filter((x) => !x.disabled);
        return Object.fromEntries(
            ['USER_INPUT', 'AI_OUTPUT', 'WORLD_INFO'].map((type) => {
                const subset = scripts.filter((x) => x.placement?.includes(engine.regex_placement[type]));
                return [
                    type,
                    {
                        提示词: subset.filter((x) => x.promptOnly).length,
                        展示: subset.filter((x) => x.markdownOnly).length,
                        普通: subset.filter((x) => !x.markdownOnly && !x.promptOnly).length,
                    },
                ];
            }),
        );
    } catch {
        return '无法读取已授权正则，处理结果未知。';
    }
}
