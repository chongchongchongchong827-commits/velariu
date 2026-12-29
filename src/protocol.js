import { Fault } from './errors.js';
import { connection } from './provider.js';

// 支持任意位置的 system。绝不越过 user、assistant 或具名消息合并。
export function prepareChat(input, settings) {
    const target = connection(settings);
    const final = [],
        order = [];
    for (const [index, m] of input.entries()) {
        const last = final.at(-1);
        if (
            target.merge &&
            m.role === 'system' &&
            last?.role === 'system' &&
            m.name === undefined &&
            last.name === undefined
        ) {
            last.content += '\n' + m.content;
        } else final.push({ ...m });
        order.push({
            原序: index + 1,
            角色: m.role,
            定稿序: final.length,
            内容开头: m.content.slice(0, 20),
            字符数: [...m.content].length,
        });
    }
    // 逐段比对含换行的完整文本，同时保留原消息到最终位置的映射。
    let pos = 0;
    for (const [i, message] of final.entries()) {
        const parts = [];
        while (order[pos]?.定稿序 === i + 1) parts.push(input[pos++].content);
        if (message.content !== parts.join('\n')) throw new Fault('changed', '系统消息合并校验失败。');
    }
    if (pos !== input.length) throw new Fault('changed', '定稿顺序不完整。');
    const messages = Object.freeze(final.map((x) => Object.freeze(x)));
    // 兼容服务未提供统一分词器。按序列化后 UTF-8 字节数加报文余量粗估，不使用主模型分词。
    const estimate = new TextEncoder().encode(JSON.stringify(messages)).length + 12 * messages.length + 32;
    const budget = Object.freeze({
        输入估算: estimate,
        预留输出: target.maxTokens,
        目标窗口: target.context,
        余量: target.context - estimate - target.maxTokens,
        说明: '按消息的 UTF-8 字节数及封装余量保守估算，包含演绎规则与导演指令，非精确分词。',
    });
    const body = JSON.stringify({
        model: target.model,
        messages,
        max_tokens: target.maxTokens,
        stream: false,
    });
    return Object.freeze({ target, messages, order, budget, body });
}
