import { Fault, sensitive } from './errors.js';

// 仅判断，不清洗。原字符串作为 Map 键、option.value 和请求字段。
export function invalidReason(value) {
    if (typeof value !== 'string') return '类型错误';
    if (value.length > 1024 || [...value].length > 512) return '超过512字符';
    if (/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(value)) return '控制字符';
    if (!/[^\s\p{Cf}\p{Mn}]/u.test(value)) return '空名称';
    if (sensitive(value) || /\b(?:gh[pousr]_|github_pat_|hf_)[\w-]{10,}/i.test(value)) return '疑似凭据';
    return '';
}
export const validId = (value) => !invalidReason(value);
export const matches = (id, term) => id.toLowerCase().includes(term.toLowerCase());

function lengths(row) {
    // 不把 max_tokens、输出限额、仅输入上限或名称中的 128K 当成总窗口。
    return [
        row.context_length,
        row.context_window,
        row.max_context_length,
        row.max_context_tokens,
        row.top_provider?.context_length,
    ].filter((n) => Number.isSafeInteger(n) && n > 0 && n <= 10000000);
}
const incomplete = '供应商可能还有其他分页，请核对列表或手填模型。';
function nextQuery(page, previous) {
    const cursor = page.next_cursor ?? page.pagination?.next_cursor;
    if (cursor != null && cursor !== '') {
        if (typeof cursor === 'string' && /^[a-zA-Z0-9._~+=/-]{1,512}$/.test(cursor) && !sensitive(cursor))
            return new URLSearchParams({ cursor }).toString();
        return null;
    }
    const p = page.pagination ?? page;
    if (
        Number.isSafeInteger(p.page) &&
        p.page >= 1 &&
        Number.isSafeInteger(p.total_pages) &&
        p.page < p.total_pages
    )
        return 'page=' + (p.page + 1);
    // 不跟随任意 next URL，也不向别的路径转发主机 Key。
    if (page.next || p.next || page.links?.next || page.next_page || page.next_page_token) return null;
    if (page.has_more === true) {
        if (!validId(page.last_id) || previous.startsWith('cursor=')) return null;
        return new URLSearchParams({ after: page.last_id }).toString();
    }
    return p.has_more || page.hasMore ? null : '';
}

export async function collectCatalog(load, signal) {
    const groups = new Map(),
        seen = new Set();
    const stats = { raw: 0, duplicate: 0, invalid: 0, available: 0, reasons: {}, pages: 0 };
    let query = '',
        warning = '',
        total = 0;
    while (true) {
        signal.throwIfAborted();
        seen.add(query);
        let page;
        try {
            page = await load(query);
            signal.throwIfAborted();
            if (!Array.isArray(page?.data)) throw new Fault('protocol', '模型列表格式未知，请手填模型名称。');
        } catch (err) {
            signal.throwIfAborted();
            if (!stats.pages) throw err;
            warning = '后续页面读取失败，当前列表不完整。';
            break;
        }
        stats.pages++;
        const reported = page.total ?? page.total_count ?? page.pagination?.total;
        if (Number.isSafeInteger(reported)) total = Math.max(total, reported);
        for (const row of page.data) {
            stats.raw++;
            const id = row?.id,
                reason = invalidReason(id);
            if (reason) {
                stats.invalid++;
                stats.reasons[reason] = (stats.reasons[reason] || 0) + 1;
                continue;
            }
            if (groups.has(id)) stats.duplicate++;
            else groups.set(id, new Set());
            for (const n of lengths(row)) groups.get(id).add(n);
        }
        query = nextQuery(page, query);
        if (query === '') {
            if (total > stats.raw) warning = incomplete;
            break;
        }
        if (!query || seen.has(query) || stats.pages >= 50 || !page.data.length) {
            warning = incomplete;
            break;
        }
    }
    stats.available = groups.size;
    const windows = new Map();
    for (const [id, set] of groups) if (set.size === 1) windows.set(id, set.values().next().value);
    return { ids: [...groups.keys()], windows, stats, warning };
}
export function summary({ stats: s, warning }) {
    const reasons = Object.entries(s.reasons)
        .map(([k, n]) => k + ' ' + n)
        .join('、');
    return [
        s.pages +
            ' 页 · 原始 ' +
            s.raw +
            ' · 重复 ' +
            s.duplicate +
            ' · 无效 ' +
            s.invalid +
            ' · 可选 ' +
            s.available,
        reasons,
        warning,
    ]
        .filter(Boolean)
        .join('。');
}
