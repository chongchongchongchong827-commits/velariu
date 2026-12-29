import { Fault } from './errors.js';
import { endpoint, service } from './provider.js';

// 不读取已存密钥。ST 写入时新增记录，并把该主机的活动项切到新记录。
export async function storeKey(api, secrets, base, input, signal, confirmChange) {
    base = endpoint(base);
    service(api, base, false);
    if (!input.value) return service(api, base);
    const host = new URL(base).host;
    const slot = api.getKeyName?.(base);
    if (slot !== 'api_key_host_' + host || !secrets?.writeSecret || !secrets?.readSecretState)
        throw new Fault('config', '此酒馆不支持安全保存 API Key，请更新酒馆。');
    if (!input.value.trim() || /[\r\n]/.test(input.value)) throw new Fault('config', '请检查 API Key。');
    try {
        const before = secrets.secret_state;
        await secrets.readSecretState();
        // 1.20.2 刷新失败会吞掉异常，状态引用未换时禁止写入。
        if (before && before === secrets.secret_state) throw new Error();
        signal.throwIfAborted();
        if (
            api.hasKey(base) &&
            !confirmChange(
                host +
                    ' 已有 API Key。是否新增并启用本次输入？旧 Key 保留，同主机和端口的其他连接也会改用新 Key。',
            )
        )
            throw new Fault('stop', '已取消，未更改 API Key。');
        signal.throwIfAborted();
        const id = await secrets.writeSecret(slot, input.value.trim(), 'U-Actor', { activate: true });
        signal.throwIfAborted();
        if (!id || !api.hasKey(base)) throw new Error();
        return api;
    } catch (err) {
        signal.throwIfAborted();
        if (err instanceof Fault && err.kind === 'stop') throw err;
        throw new Fault('config', '无法确认 API Key 已保存，请检查酒馆连接。');
    }
}
