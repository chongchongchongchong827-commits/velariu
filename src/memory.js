const keys = { 历史摘要: 'history', 当前状态: 'state', 时间标签: 'time', 向量召回: 'vector' };
export function memoryReport(c, messages, api = globalThis.STBaiBaiBook) {
    const fields = {};
    for (const [name, slot] of Object.entries(keys)) {
        const key =
            'baibai_book_' + ({ time: 'time_tag', vector: 'vector_recall' }[slot] || 'memory_' + slot);
        const value = c.extensionPrompts?.[key]?.value?.trim();
        const at = value ? messages.flatMap((m, i) => (m.content.includes(value) ? [i + 1] : [])) : [];
        fields[name] = {
            key,
            状态: !value
                ? '未发现现有注入'
                : at.length
                  ? '原文匹配（推断），消息 ' + at.join('、')
                  : '槽位存在，入模未知',
        };
    }
    let coverage = null,
        state = '未检测到公开接口';
    if (api) {
        state = '公开接口版本不兼容';
        if (api.apiVersion === 1 && typeof api.getSnapshot === 'function') {
            try {
                const snapshot = api.getSnapshot();
                const cv = snapshot?.coverage;
                const id = snapshot?.chat?.id;
                if (id && id !== (c.getCurrentChatId?.() || c.chatId)) state = '快照所属聊天不一致，忽略';
                else if (typeof cv?.complete === 'boolean' && Array.isArray(cv.missingAiFloors)) {
                    coverage = {
                        complete: cv.complete,
                        missingAiFloors: cv.missingAiFloors.filter(Number.isInteger),
                    };
                    state = '只读接口 v1';
                } else state = '覆盖信息不可用';
            } catch {
                state = '读取失败，覆盖未知';
            }
        }
    }
    return { 接口: state, coverage, 槽位: fields, 注意: '不会再次注入。向量槽位存在不能证明本轮已刷新。' };
}
