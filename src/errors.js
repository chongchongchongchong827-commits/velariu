export const lines = Object.freeze({
    funds: '因剧组资金不足，本次拍摄被迫中止。',
    timeout: '演员迟迟未抵达片场。',
    auth: '经纪公司拒绝承认该演员的身份。',
    rate: '演员档期已满，请稍后再来。',
    model: '该演员已退圈，请重新选角。',
    blank: '演员在镜头前沉默了整整一场戏。',
    refusal: '演员看完剧本后拒绝出演。',
    context: '剧本太厚，演员背不下来了。',
    preset: '编剧携剧本连夜跑路。',
    identity: '演员失忆了，甚至不知道自己是谁。',
    gap: '剧组遗失了部分往期录像。',
    busy: '导演别催，还在拍！',
    stop: '咔！导演叫停了本次拍摄。',
    changed: '片场已更换，上一剧组的镜头已作废。',
    ng: '该演员已连续NG十次，导演是否考虑更换演员？',
    recast: '原主演已被踢出剧组，新演员正在熟悉剧本。',
    unknown: '片场发生意外，本次拍摄中止。',
    conflict: '酒馆正在处理其他任务，请稍后重新试算。',
    unsafe: '这份候选包含命令或宏，请先改成纯正文。',
    draft: '输入框已有草稿，已保留原文。请先自行处理，再采用候选。',
    config: '请检查 U 位独立连接配置。',
    network: '演员与片场失去联系。',
    protocol: '收到的内容不符合聊天补全格式。',
    truncated: '镜头未拍完，候选已截断。没有自动续写。',
    pending: '请先处理待发附件或完成楼层编辑。',
    unsupported: '当前环境不支持安全试算，请查看能力检查。',
});
export class Fault extends Error {
    constructor(kind, reason = '') {
        super(reason);
        this.kind = kind;
    }
}
// 不序列化异常对象、请求头、响应体或堆栈。有凭据迹象则省略整段。
const privateText =
    /(?:bearer\s+|basic\s+[a-z\d+/=]{10}|sk-[\w-]{5}|eyJ[\w-]+\.[\w.-]+|https?:\/\/[^\s/]*@|(?:auth(?:orization)?|credential|cookie|api[ _-]?key|password|secret|token|pwd|passwd|access[_ -]?key|密钥|令牌|密码|认证信息)["']?\s*[:=]|\b[a-z\d+/]{40,}={0,2}\b)/i;
export const sensitive = (text) => privateText.test(text);
export function redact(text) {
    const s = String(text ?? '');
    if (sensitive(s)) return '含疑似敏感字段，已隐藏原始详情。';
    return s
        .replace(/https?:\/\/\S+/gi, '[地址已隐藏]')
        .replace(/\b[A-Za-z0-9_-]{24,}\b/g, '[已隐藏]')
        .slice(0, 350);
}
export function describe(error) {
    const reason = String(
        error?.error?.message ?? error?.message ?? (typeof error === 'string' ? error : ''),
    );
    const data = String(error?.error?.code ?? error?.code ?? '') + ' ' + reason;
    const status = Number(error?.status);
    let kind = error instanceof Fault ? error.kind : '';
    if (!kind && error?.name === 'AbortError') kind = 'stop';
    if (!kind && error?.name === 'TimeoutError') kind = 'timeout';
    if (!kind)
        kind =
            [
                [
                    /insufficient[_ ](balance|funds|credits)|billing_hard_limit|out of credits|余额不足|欠费/i,
                    'funds',
                ],
                [
                    /context_length_exceeded|token budget|maximum context|too many tokens|上下文过长/i,
                    'context',
                ],
                [/model_not_found|model .*(not found|does not exist)|模型不存在/i, 'model'],
                [/explicit_refusal|content_policy_violation|明确拒绝生成/i, 'refusal'],
                [/invalid[_ ]api[_ ]key|unauthorized|authentication failed|认证失败/i, 'auth'],
                [/time[d ]?out|timed out|超时/i, 'timeout'],
                [/rate.limit|insufficient_quota|too many requests|频率受限/i, 'rate'],
            ].find(([pattern]) => pattern.test(data))?.[1] ??
            ({ 401: 'auth', 429: 'rate', 408: 'timeout', 504: 'timeout' }[status] || 'unknown');
    const level = ['changed', 'stop', 'busy', 'recast', 'ng', 'conflict'].includes(kind)
        ? 'info'
        : ['draft', 'unsafe', 'gap', 'unsupported', 'config', 'truncated', 'pending'].includes(kind)
          ? 'warning'
          : 'error';
    return {
        kind,
        level,
        text: lines[kind] || lines.unknown,
        detail: [
            Number.isInteger(status) && status > 0 ? 'HTTP ' + status : '',
            redact(reason || String(error?.error?.code ?? error?.code ?? '')),
        ]
            .filter(Boolean)
            .join(' · '),
    };
}
