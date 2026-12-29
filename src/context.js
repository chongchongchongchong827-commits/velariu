import { Fault, sensitive } from './errors.js';
import { validate, subscribe } from './host.js';
import { currentPreset, regexReport } from './presets.js';
import { memoryReport } from './memory.js';

function asText(messages) {
    if (!Array.isArray(messages) || !messages.length)
        throw new Fault('context', '试算未返回可用消息，请检查预算和提示词管理器。');
    return messages.map((m) => {
        if (
            !['assistant', 'user', 'system'].includes(m?.role) ||
            typeof m.content !== 'string' ||
            Object.keys(m).some((k) => !['role', 'content', 'name'].includes(k)) ||
            (m.name !== undefined && typeof m.name !== 'string')
        ) {
            throw new Fault('unsupported', '本版仅验证纯文本聊天补全，不截断或静默丢弃额外字段。');
        }
        if (sensitive(m.content) || sensitive(m.name || ''))
            throw new Fault('unsupported', '提示含疑似认证字段，已中止预览。');
        return Object.freeze({ ...m });
    });
}

function sourceIndex(c, raw, entries) {
    const trace = [];
    function locate(source, value, position = '') {
        if (!value || typeof value !== 'string') return;
        const hits = raw.flatMap((m, i) => (m.content.includes(value) ? [i + 1] : []));
        trace.push({
            来源: source,
            位置: position,
            匹配消息: hits.length ? hits : '未知（可能经过变换或被裁剪）',
        });
    }
    locate('当前 Persona', c.powerUserSettings.persona_description);
    locate('角色描述', c.characters[c.characterId].description);
    for (const item of entries.values())
        locate('世界书 ' + item.world + ' #' + item.uid, item.content, item.position);
    for (const [key, x] of Object.entries(c.extensionPrompts || {})) {
        locate('扩展 ' + key, x.value, '位置 ' + x.position + '，深度 ' + x.depth + '，角色 ' + x.role);
    }
    for (const p of c.chatCompletionSettings.prompts || [])
        locate('预设 ' + p.identifier, p.content, p.injection_position);
    // 未匹配的楼层不导出原文，不把同文命中当作身份凭证。
    c.chat.forEach((m, i) => {
        if (!m.is_system && m.mes?.trim() && raw.some((r) => r.content.includes(m.mes)))
            locate('历史楼 #' + i, m.mes);
    });
    return trace;
}

export async function trial(c, signal, { engine, manager } = {}) {
    validate(c);
    const preset = currentPreset(c),
        disposers = [],
        entries = new Map();
    let phase = 0,
        conflict = false,
        ready,
        data;
    const on = (key, fn) => disposers.push(subscribe(c, key, fn));
    const step = (index, ok) => {
        if (phase !== index || !ok) conflict = true;
        phase++;
    };
    on('GENERATION_STARTED', (type, opts, dry) =>
        step(0, type === 'impersonate' && dry === true && opts?.signal === signal),
    );
    on('GENERATION_AFTER_COMMANDS', (type, opts, dry) =>
        step(1, type === 'impersonate' && dry === true && opts?.signal === signal),
    );
    on('WORLDINFO_SCAN_DONE', (event) => {
        if (phase !== 2 || conflict) return;
        for (const e of event.activated?.entries?.values?.() || []) {
            entries.set(JSON.stringify([e.world, e.uid]), {
                world: e.world,
                uid: e.uid,
                position: e.position,
                content: e.content,
            });
        }
    });
    on('CHAT_COMPLETION_PROMPT_READY', (event) => {
        step(2, event.dryRun === true);
        ready = event.chat;
    });
    on('GENERATE_AFTER_DATA', (payload, dry) => {
        step(3, dry === true && payload?.prompt === ready);
        data = payload;
    });
    try {
        // 第三个参数必须为 true。只观察事件，不重放生成拦截器。
        await c.generate('impersonate', { signal }, true);
        signal.throwIfAborted();
        if (conflict || c.isGenerating())
            throw new Fault('conflict', '捕获到交错事件或试算标识不匹配，已丢弃结果。');
        if (manager?.error)
            throw new Fault(
                /token|context|上下文/i.test(manager.error) ? 'context' : 'unknown',
                manager.error,
            );
        if (phase !== 4 || data?.prompt !== ready)
            throw new Fault('unsupported', '未捕获完整且唯一的试算，无法验证最终消息来源。');
        const raw = Object.freeze(asText(ready));
        const o = c.chatCompletionSettings;
        return {
            raw,
            preset,
            trace: sourceIndex(c, raw, entries),
            memory: memoryReport(c, raw),
            regex: regexReport(engine),
            budget: {
                宿主窗口: o.openai_max_context,
                预留输出: o.openai_max_tokens,
                已合并系统消息: false,
                真实生成配置合并: !!o.squash_system_messages,
                说明: '此处为宿主试算预算，真实模式另计定稿及输出预留。',
            },
        };
    } finally {
        disposers.forEach((off) => off());
    }
}
