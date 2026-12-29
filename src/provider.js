import { Fault, describe, sensitive } from './errors.js';

// 只接受不带认证参数的 API 根路径。密钥由 ST 服务端按 URL.host 查找。
export function endpoint(value) {
    const invalid = () =>
        new Fault(
            'config',
            '请填写安全的接口根地址（含版本路径）。仅允许 HTTPS 或回环 HTTP，不要填写凭据、查询参数、片段或具体操作路径。',
        );
    const input = String(value ?? '').trim();
    if (
        !/^https?:\/\//i.test(input) ||
        /[?#@%\\\s]/.test(input) ||
        sensitive(input) ||
        /(?:^|\/)[a-z0-9_-]{32,}(?:\/|$)/i.test(input) ||
        /(?:^|\/)\.{1,2}(?:\/|$)/.test(input)
    )
        throw invalid();
    let url;
    try {
        url = new URL(input);
    } catch {
        throw invalid();
    }
    const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) throw invalid();
    if (
        !url.hostname ||
        url.username ||
        url.password ||
        !/^(?:\/[a-z\d._~-]{1,48})*\/?$/i.test(url.pathname) ||
        /\/(?:chat\/completions|models)\/?$/i.test(url.pathname) ||
        /(?:^|\/)(?:key|token|auth|secret|password|api[-_]?key)(?:\/|$)/i.test(url.pathname)
    )
        throw invalid();
    return url.href.replace(/\/$/, '');
}

export function validId(value) {
    return (
        typeof value === 'string' &&
        /^[a-z\d][a-z\d._:/+-]{0,159}$/i.test(value) &&
        !sensitive(value) &&
        !value.includes('://')
    );
}

function integer(value, min, max, label) {
    if (!Number.isSafeInteger(value) || value < min || value > max)
        throw new Fault('config', label + '须为 ' + min + ' 至 ' + max + ' 的整数。');
    return value;
}
export function connection(settings) {
    const base = endpoint(settings.base);
    if (!validId(settings.model)) throw new Fault('config', '请手填有效的模型标识或从列表选择。');
    if (typeof settings.merge !== 'boolean') throw new Fault('config', '请选择系统消息处理方式。');
    return Object.freeze({
        group: integer(settings.group, 1, 3, '连接组'),
        base,
        model: settings.model,
        maxTokens: integer(settings.maxTokens, 1, 1000000, '最大输出'),
        context: integer(settings.context, 1, 10000000, '模型窗口未知，请按服务商说明填写。上下文窗口'),
        timeoutSec: integer(settings.timeoutSec, 1, 300, '生成超时秒数'),
        merge: settings.merge,
    });
}
export function service(api, base, requireKey = true) {
    if (api?.apiVersion !== 1 || typeof api.send !== 'function' || typeof api.hasKey !== 'function')
        throw new Fault('config', '需要酒馆的提供商请求接口第 1 版。请检查酒馆版本。');
    if (requireKey && !api.hasKey(base))
        throw new Fault('config', '宿主未检测到此主机的凭据。请通过酒馆管理密钥。');
    return api;
}

// 不转发第三方错误原文，避免将认证回显或用户正文带到界面。
function remoteError(status, error) {
    const { kind } = describe({
        status,
        code: error?.code || error?.type,
        message: typeof error === 'string' ? error : error?.message,
    });
    const details = {
        auth: '身份验证失败',
        rate: '请求频率或配额受限',
        funds: '余额不足',
        context: '超出模型窗口',
        refusal: '服务明确拒绝',
        model: '未找到模型',
        timeout: '服务等待超时',
    };
    const reason =
        details[kind] ||
        (status === 403 ? '服务禁止访问，请检查权限' : status >= 500 ? '提供商或网关出错' : '服务返回错误');
    return Object.assign(new Fault(kind, reason + '，原始响应已隐藏。'), { status });
}

// 同时保护浏览器 fetch、读响应体和不配合取消的旧宿主。
function abortable(work, signal) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        work()
            .then(resolve, reject)
            .finally(() => signal.removeEventListener('abort', abort));
    });
}

async function exchange(api, base, signal, body) {
    signal.throwIfAborted();
    service(api, base);
    const request =
        body === undefined
            ? { url: base + '/models', method: 'GET', signal }
            : { url: base + '/chat/completions', method: 'POST', body, signal };
    try {
        return await abortable(async () => {
            const response = await api.send(request);
            signal.throwIfAborted();
            const text = await response.text();
            signal.throwIfAborted();
            let data;
            try {
                data = JSON.parse(text);
            } catch {
                if (!response.ok) throw remoteError(response.status);
                if (!text.trim()) throw new Fault('blank', '服务返回空响应。');
                throw new Fault('protocol', '服务未返回有效的非流式 JSON。请检查根地址。');
            }
            if (!response.ok || data?.error) throw remoteError(response.status, data?.error);
            return data;
        }, signal);
    } catch (error) {
        signal.throwIfAborted();
        if (error instanceof Fault) throw error;
        if (/no key is saved/i.test(error?.message)) throw new Fault('config', '此主机没有可用的宿主凭据。');
        if (describe(error).kind === 'timeout') throw new Fault('timeout', '宿主或服务等待超时。');
        throw new Fault('network', '宿主未取得有效响应。请检查网络、地址和酒馆出站限制。未重试。');
    }
}
export async function models(api, value, signal) {
    const result = await exchange(api, endpoint(value), signal);
    if (!Array.isArray(result?.data)) throw new Fault('protocol', '模型列表格式未知，请手填模型标识。');
    return [...new Set(result.data.map((x) => x?.id).filter(validId))];
}
export async function complete(api, snapshot, signal) {
    const { target, messages, body } = snapshot;
    const base = connection(target).base;
    if (!(snapshot.budget?.余量 >= 0)) throw new Fault('context', '目标预算不足或未经检查。');
    if (
        JSON.stringify({ model: target.model, messages, max_tokens: target.maxTokens, stream: false }) !==
        body
    )
        throw new Fault('changed', '请求与定稿不一致，已阻止发出。');
    const result = await exchange(api, base, signal, JSON.parse(body));
    signal.throwIfAborted();
    const choice = result?.choices?.[0];
    if (choice?.message?.refusal || choice?.finish_reason === 'content_filter')
        throw new Fault('refusal', '服务返回拒绝或内容过滤标志。');
    const truncated = choice?.finish_reason === 'length';
    const content = choice?.message?.content;
    if (
        (content != null && typeof content !== 'string') ||
        choice?.message?.tool_calls ||
        choice?.message?.function_call
    )
        throw new Fault('protocol', '只接收纯文本回复，未执行工具调用。');
    if (!content?.trim())
        throw new Fault('blank', truncated ? '输出达到上限且没有正文，未续写。' : '回复没有可用的首选正文。');
    if (sensitive(content)) throw new Fault('unsafe', '返回内容疑似含认证信息，已丢弃。');
    return { text: content.trim(), truncated };
}
