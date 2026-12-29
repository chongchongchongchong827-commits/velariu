import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { collectCatalog, invalidReason, matches, summary, validId } from '../src/catalog.js';
import { connection, modelCatalog, complete } from '../src/provider.js';
import { prepareChat } from '../src/protocol.js';
import { readGroup, saveGroup } from '../src/settings.js';

const signal = new AbortController().signal;
const cfg = {
    base: 'https://example.invalid/v1',
    model: '中文',
    group: 2,
    maxTokens: 500,
    context: 16384,
    timeoutSec: 180,
    merge: false,
};
const store = () => {
    const map = new Map();
    return { setItem: (k, v) => map.set(k, v), getItem: (k) => map.get(k) };
};
const load = (pages) => collectCatalog(async () => pages.shift(), signal);

test('160 个混合 ID 经过 HTTP 分页、保存、重载和逐个请求后完全一致', async (t) => {
    const ids = Array.from(
        { length: 160 },
        (_, i) =>
            [
                '【日本語】水星',
                '🪐 组名 (test)',
                '[Beta] 模型-α',
                '<i>标记</i>',
                '  leading / MiXeD + ',
                'й:ي / #',
                '🌙️👩‍💻',
                'が/が',
            ][i % 8] +
            ' ' +
            i +
            '  ',
    );
    const sent = [],
        gets = [];
    const server = createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        if (req.method === 'GET') {
            gets.push([req.url, body]);
            const first = gets.length === 1;
            const data = ids.slice(first ? 0 : 80, first ? 80 : 160).map((id) => ({ id }));
            res.end(JSON.stringify({ data, has_more: first, last_id: data.at(-1).id }));
        } else {
            sent.push(JSON.parse(body).model);
            res.end(JSON.stringify({ choices: [{ message: { content: '虚构正文' } }] }));
        }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => {
        server.closeAllConnections();
        server.close();
    });
    const base = 'http://127.0.0.1:' + server.address().port + '/v1';
    const api = {
        apiVersion: 1,
        hasKey: () => true,
        send: ({ url, method, body, signal }) => fetch(url, { method, signal, body: JSON.stringify(body) }),
    };
    const catalog = await modelCatalog(api, base, signal);
    assert.deepEqual(catalog.ids, ids);
    assert.deepEqual(gets, [
        ['/v1/models', ''],
        ['/v1/models?' + new URLSearchParams({ after: ids[79] }), ''],
    ]);
    const storage = store();
    for (const model of catalog.ids) {
        saveGroup(storage, { ...cfg, base, model });
        const group = readGroup(storage, 2);
        assert.equal(group.model, model);
        await complete(api, prepareChat([{ role: 'user', content: '虚构场景' }], group), signal);
    }
    assert.deepEqual(sent, ids);
});
test('精确去重，关键词不改大小写、空格或 Unicode 组合，统计不泄露原文', async () => {
    const ids = [
        'A',
        'a',
        'a ',
        'é',
        'e\u0301',
        'a',
        null,
        54,
        '  ',
        '\u200b',
        'a\n',
        '\u202e',
        '\ud800',
        '字'.repeat(513),
        'Bearer fixture',
        'api_key=fixture',
    ];
    const result = await load([{ data: ids.map((id) => ({ id })) }]);
    assert.deepEqual(result.ids, ids.slice(0, 5));
    assert.deepEqual(result.stats, {
        raw: 16,
        available: 5,
        duplicate: 1,
        invalid: 10,
        pages: 1,
        reasons: { 类型错误: 2, 空名称: 2, 控制字符: 3, 超过512字符: 1, 疑似凭据: 2 },
    });
    assert(!summary(result).includes('fixture'));
    assert(matches('【你好】MIXED 01', 'mixed'));
    assert(validId('🌈'.repeat(512)));
    for (const model of ids.slice(6)) {
        assert(invalidReason(model));
        assert.throws(() => saveGroup(store(), { ...cfg, model }));
    }
});
test('仅采信明确且一致的整数总窗口，不采用输出上限、冲突值或猜测', async () => {
    const { windows } = await load([
        {
            data: [
                { id: 'A', context_length: 8192 },
                { id: 'B', context_window: 32768 },
                { id: 'C', max_context_length: 65536 },
                { id: 'D', max_tokens: 8000 },
                { id: '128K', context_length: '128K' },
                { id: 'A', context_length: 1024 },
                { id: 'E', top_provider: { context_length: 200000 } },
                { id: 'F', context_length: -1 },
                { id: 'G', max_input_tokens: 123 },
            ],
        },
    ]);
    assert.deepEqual(
        [...windows],
        [
            ['B', 32768],
            ['C', 65536],
            ['E', 200000],
        ],
    );
});
test('未知窗口允许存取，不允许构造请求，显式非法数值不能保存', () => {
    const storage = store();
    saveGroup(storage, { ...cfg, context: '' });
    const loaded = readGroup(storage, 2);
    assert.equal(loaded.context, '');
    assert.equal(loaded.model, cfg.model);
    assert.throws(() => connection(loaded), { field: 'context' });
    assert.throws(() => prepareChat([], loaded), { field: 'context' });
    for (const context of [0, -1, 0.2, NaN, 10000001])
        assert.throws(() => saveGroup(storage, { ...cfg, context }), { field: 'context' });
});
test('拒绝外链、循环游标、不明分页和异常后页，保留已取结果并提示', async () => {
    const data = [{ id: '甲' }];
    for (const fields of [
        { next: 'https://invalid.example/other' },
        { has_more: true },
        { total: 123 },
        { next_cursor: 'token=value' },
    ]) {
        const result = await load([{ data, ...fields }]);
        assert(result.warning);
        assert.equal(result.stats.pages, 1);
    }
    const page = { data, next_cursor: 'again' };
    for (const pages of [
        [page, page],
        [page, {}],
    ]) {
        const result = await load(pages);
        assert(result.warning);
        assert.deepEqual(result.ids, ['甲']);
    }
    const queries = [];
    const r = await collectCatalog(async (q) => {
        queries.push(q);
        return { page: queries.length, total_pages: 3, data };
    }, signal);
    assert.deepEqual(queries, ['', 'page=2', 'page=3']);
    assert.equal(r.warning, '');
});
