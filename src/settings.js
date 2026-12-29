import { connection } from './provider.js';

const key = 'U-Actor:0.1';
export function readSettings(storage) {
    let saved;
    try {
        saved = JSON.parse(storage?.getItem(key) || '{}');
    } catch {
        /* 仅用默认值 */
    }
    return { actor: saved?.actor === 1 ? 1 : 0, bilingual: saved?.bilingual === true };
}
export function saveSettings(storage, settings) {
    storage?.setItem(key, JSON.stringify({ actor: settings.actor, bilingual: settings.bilingual }));
}

// 每组只保存经过校验的公开配置。模式、导演指令、聊天和凭据均不持久化。
const groupKey = (group) => 'U-Actor:0.1-B:group:' + group;
export function readGroup(storage, group) {
    try {
        const value = JSON.parse(storage?.getItem(groupKey(group)) || 'null');
        if (value?.group === group) return connection(value, { allowUnknown: true });
    } catch {
        /* 损坏的配置按空白组处理，不从主连接猜测。 */
    }
    return { group, base: '', model: '', maxTokens: 1000, timeoutSec: 180, context: '', merge: false };
}
export function saveGroup(storage, settings) {
    const group = connection(settings, { allowUnknown: true });
    if (!storage?.setItem) throw new Error('当前宿主无账号存储。');
    storage.setItem(groupKey(group.group), JSON.stringify(group));
    storage.setItem('U-Actor:active-group', String(group.group));
}

export function lastGroup(storage) {
    try {
        const n = Number(storage?.getItem('U-Actor:active-group'));
        return [1, 2, 3].includes(n) ? n : 1;
    } catch {
        return 1;
    }
}
