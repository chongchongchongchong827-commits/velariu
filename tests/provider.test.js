import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once, EventEmitter } from 'node:events';
import { Session } from '../src/session.js';
import { connection, endpoint, models, complete } from '../src/provider.js';
import { prepareChat } from '../src/protocol.js';
import { describe } from '../src/errors.js';
import { readGroup, saveGroup } from '../src/settings.js';
import { fillDraft } from '../src/draft.js';

const answer = (content = '虚构回复', finish_reason = 'stop') => ({
    choices: [{ message: { content }, finish_reason }],
});
const apiStub = (send) => ({ apiVersion: 1, hasKey: () => true, send });
const httpApi = apiStub(({ url, method, body, signal }) =>
    fetch(url, {
        method,
        signal,
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
    }),
);
const config = (base = 'https://example.invalid/v1') => ({
    mode: 'live',
    base,
    model: 'cast-1',
    maxTokens: 801,
    context: 8000,
    timeoutSec: 180,
    merge: true,
    group: 1,
    directive: '折好纸船。',
    bilingual: true,
});
async function server(t) {
    const calls = [];
    const pending = new EventEmitter();
    const site = createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        calls.push([req.method, req.url, body ? JSON.parse(body) : null]);
        const mode = req.url.split('/')[1];
        if (mode === 'drop') return res.destroy();
        if (mode === 'pause' && calls.length === 2) {
            res.once('close', () => pending.emit('closed'));
            pending.emit('arrived');
            return;
        }
        if (mode === 'wait') return;
        if (mode === 'bad') return res.end('<html>意外返回</html>');
        if (mode === 'blank') return res.end();
        if (/^\d+$/.test(mode)) {
            res.statusCode = Number(mode);
            return res.end(
                JSON.stringify({
                    error: {
                        code: res.statusCode === 402 ? 'insufficient_balance' : 'unexpected',
                        message: '禁止回显的示例',
                    },
                }),
            );
        }
        return res.end(
            JSON.stringify(
                req.method === 'GET'
                    ? { data: [{ id: 'cast-1' }] }
                    : answer('虚构回复', mode === 'cut' ? 'length' : 'stop'),
            ),
        );
    });
    site.listen(0, '127.0.0.1');
    await once(site, 'listening');
    t.after(() => {
        site.closeAllConnections();
        site.close();
    });
    return { base: 'http://127.0.0.1:' + site.address().port, calls, pending };
}
const history = [
    { role: 'system', content: 'A' },
    { role: 'system', content: 'B' },
    { role: 'system', name: 'keeper', content: 'C' },
    { role: 'user', content: '虚构对话' },
    { role: 'assistant', content: '虚构下文' },
    { role: 'system', content: 'D' },
    { role: 'system', content: 'E' },
];
function rig(settings, api = httpApi) {
    const bus = new EventEmitter(),
        status = [];
    const c = {
        mainApi: 'openai',
        eventSource: bus,
        eventTypes: new Proxy({}, { get: (_, key) => key }),
        characterId: 0,
        characters: [{ avatar: '虚构.png' }],
        name1: '甲',
        name2: '乙',
        chatId: '虚构档案',
        powerUserSettings: { persona_description: '虚构配角' },
        chat: [{ mes: '虚构楼层' }],
        chatCompletionSettings: { openai_model: 'main', openai_max_tokens: 300 },
        extensionPrompts: {},
        getPresetManager: () => ({ getSelectedPresetName: () => '预设甲', getAllPresets: () => ['预设甲'] }),
        substituteParams: (x) => x.replace('{{user}}', '甲').replace('{{char}}', '乙'),
        isGenerating: () => false,
        providerRequests: api,
        async generate(type, opts, dry) {
            assert.equal(dry, true);
            assert.equal(type, 'impersonate');
            bus.emit('GENERATION_STARTED', type, opts, dry);
            bus.emit('GENERATION_AFTER_COMMANDS', type, opts, dry);
            const chat = structuredClone(history);
            chat[3].content += c.chatId;
            bus.emit('CHAT_COMPLETION_PROMPT_READY', { chat, dryRun: true });
            bus.emit('GENERATE_AFTER_DATA', { prompt: chat }, true);
        },
    };
    const s = new Session({
        get: () => c,
        settings,
        notify: (v) => v && status.push(v),
        receiver: () => {
            throw Error('禁止回落模拟');
        },
    });
    const submit = () => s.run(s.hasCandidate ? 'retake' : 'generate', s.preview?.packet);
    return { s, c, bus, status, submit };
}
test('两处回环服务、两份虚构聊天，明确确认一次只发一份定稿，无回显也可生成', async (t) => {
    for (const group of [1, 2]) {
        const { base, calls } = await server(t);
        const settings = {
            ...config(base + '/v1'),
            group,
            model: 'cast-' + group,
            maxTokens: 700 + group,
            merge: group === 1,
        };
        const { s, c, submit } = rig(settings);
        c.chatId = '场景' + group;
        const before = structuredClone(c.chatCompletionSettings);
        await s.run('trial');
        const packet = s.preview.packet;
        await s.run('generate');
        await s.run('generate', { ...packet });
        assert.equal(calls.length, 0);
        await submit();
        assert.deepEqual(calls, [
            [
                'POST',
                '/v1/chat/completions',
                {
                    model: settings.model,
                    messages: packet.messages,
                    max_tokens: settings.maxTokens,
                    stream: false,
                },
            ],
        ]);
        assert.equal(s.candidate.text, '虚构回复');
        assert.deepEqual(c.chatCompletionSettings, before);
        assert.match(packet.messages.at(-1).content, /折好纸船。/);
        assert(packet.messages.some((x) => x.content.includes(c.chatId)));
        assert.deepEqual(
            packet.messages.slice(0, group === 1 ? 2 : 3).map((x) => x.content),
            group === 1 ? ['A\nB', 'C'] : ['A', 'B', 'C'],
        );
        assert.deepEqual(
            packet.order.map((x) => x.定稿序),
            group === 1 ? [1, 1, 2, 3, 4, 5, 5, 5] : [1, 2, 3, 4, 5, 6, 7, 8],
        );
        assert.equal(c.chat.length, 1);
        s.close();
    }
});
test('只查模型列表，失败仍可手填', async (t) => {
    const { base, calls } = await server(t);
    const signal = new AbortController().signal;
    assert.deepEqual(await models(httpApi, base + '/v1', signal), ['cast-1']);
    await assert.rejects(models(httpApi, base + '/403', signal), { status: 403 });
    assert.deepEqual(calls, [
        ['GET', '/v1/models', null],
        ['GET', '/403/models', null],
    ]);
    assert.equal(connection(config(base + '/403')).model, 'cast-1');
});
for (const [path, kind] of Object.entries({
    401: 'auth',
    403: 'unknown',
    429: 'rate',
    502: 'unknown',
    402: 'funds',
    bad: 'protocol',
    blank: 'blank',
    drop: 'network',
})) {
    test('本地 HTTP ' + path + ' 只请求一次，错误详情隐藏响应', async (t) => {
        const { base, calls } = await server(t);
        const { s, status, submit } = rig(config(base + '/' + path));
        await s.run('trial');
        await submit();
        assert.equal(calls.length, 1);
        assert.equal(status.at(-1).kind, kind);
        if (+path) assert.match(status.at(-1).detail, new RegExp('HTTP ' + path));
        assert(!JSON.stringify(status).includes('禁止回显'));
        assert.equal(s.hasCandidate, false);
        s.close();
    });
}
test('长度截断只保留不完整候选，不自动续费', async (t) => {
    const { base, calls } = await server(t);
    const { s, status, submit } = rig(config(base + '/cut'));
    await s.run('trial');
    await submit();
    assert.equal(calls.length, 1);
    assert(s.candidate.truncated);
    assert.equal(s.candidate.text, '虚构回复');
    assert.equal(status.at(-1).kind, 'truncated');
    s.close();
});
test('试算与生成的超时独立，HTTP 未响应会中断', async (t) => {
    const { base, calls } = await server(t);
    const { s, status, submit } = rig({ ...config(base + '/wait'), timeoutSec: 1 });
    assert.equal(s.timeout, 30000);
    await s.run('trial');
    await submit();
    assert.equal(status.at(-1).kind, 'timeout');
    assert.equal(calls.length, 1);
    assert.equal(s.task, null);
    s.close();
});
test('停止传递给实际 fetch，保留上条编辑，并可再次开拍', async (t) => {
    const { base, calls, pending } = await server(t);
    const { s, submit } = rig(config(base + '/pause'));
    await s.run('trial');
    await submit();
    s.candidate.edit('手改原稿');
    const timeout = { signal: AbortSignal.timeout(4000) };
    const arrived = once(pending, 'arrived', timeout);
    const closed = once(pending, 'closed', timeout);
    const job = submit();
    await arrived;
    s.stop();
    await job;
    await closed;
    assert.equal(s.candidate.text, '手改原稿');
    await submit();
    assert.equal(s.candidate.takes, 1);
    assert.equal(calls.length, 3);
    assert(calls.every((x) => x[1] === '/pause/chat/completions'));
    s.close();
});
test('不响应取消的宿主也会释放任务，迟到响应不改下一条', async () => {
    let release;
    const { s, c, submit } = rig(
        config(),
        apiStub(() => new Promise((r) => (release = r))),
    );
    await s.run('trial');
    const job = submit();
    s.stop();
    await job;
    c.providerRequests = apiStub(async () => Response.json(answer('下一条')));
    await submit();
    release(Response.json(answer('迟到')));
    await new Promise((r) => setImmediate(r));
    assert.equal(s.candidate.text, '下一条');
    s.close();
});
for (const why of ['切档回切', '换模型', '换凭据', '改扩展注入']) {
    test(why + '使进行中的真实路径失效', async () => {
        let release;
        const { s, c, bus, submit } = rig(
            config(),
            apiStub(() => new Promise((r) => (release = r))),
        );
        await s.run('trial');
        const job = submit();
        if (why === '切档回切') {
            const id = c.chatId;
            c.chatId = '另一档';
            bus.emit('CHAT_CHANGED');
            c.chatId = id;
            bus.emit('CHAT_CHANGED');
            assert.equal(s.settings.directive, '');
        }
        if (why === '换模型') s.settings.model = 'new';
        if (why === '换凭据') bus.emit('SECRET_ROTATED');
        if (why === '改扩展注入') c.extensionPrompts.slot = { value: '新内容' };
        release(Response.json(answer()));
        await job;
        assert.equal(s.preview, null);
        assert.equal(s.candidate.history.length, 0);
        s.close();
    });
}
test('错误配置或无宿主接口绝不使用主连接或模拟器', async () => {
    for (const api of [null, {}, { ...httpApi, hasKey: () => false }]) {
        const { s, status } = rig(config(), api);
        await s.run('trial');
        assert.equal(status.at(-1).kind, 'config');
        assert.equal(s.preview, null);
        s.close();
    }
    for (const url of [
        '',
        'https://user@example.invalid/v1',
        'https://example.invalid/v1?x=y',
        'https://example.invalid/v1#value',
        'https://example.invalid/secret/key',
        'http://example.invalid/v1',
        'https://example.invalid/v1/chat/completions',
    ]) {
        assert.throws(() => endpoint(url), { kind: 'config' });
    }
});
test('配置白名单、未知窗口、导演指令与目标变化、预算门禁', async () => {
    const store = new Map(),
        storage = { setItem: (k, v) => store.set(k, v), getItem: (k) => store.get(k) };
    saveGroup(storage, { ...config(), credential: '不能保存', candidate: '不能保存' });
    assert(!JSON.stringify([...store]).match(/不能保存|纸船|live/));
    assert.deepEqual(readGroup(storage, 1), connection(config()));
    assert.equal(readGroup(storage, 2).timeoutSec, 180);
    assert.throws(() => connection({ ...config(), context: 0 }));
    let count = 0;
    const api = apiStub(async () => {
        count++;
        return Response.json(answer());
    });
    const { s, submit, status } = rig({ ...config(), context: 950 }, api);
    await s.run('trial');
    assert(s.preview.packet.budget.余量 < 0);
    assert.equal(s.preview.raw.length, history.length);
    await submit();
    assert.equal(status.at(-1).kind, 'context');
    for (const key of [
        'directive',
        'group',
        'base',
        'maxTokens',
        'merge',
        'model',
        'bilingual',
        'context',
        'timeoutSec',
    ]) {
        Object.assign(s.settings, config());
        await s.run('trial');
        s.settings[key] = '变化';
        await submit();
        assert.equal(s.preview, null);
    }
    assert.equal(count, 0);
    s.close();
});
test('伪造载荷、非文本、敏感内容和明确拒绝均不能作候选', async () => {
    const p = prepareChat(history, config()),
        signal = new AbortController().signal;
    let called = false;
    await assert.rejects(
        complete(
            apiStub(() => {
                called = true;
            }),
            { ...p, body: '{}' },
            signal,
        ),
        { kind: 'changed' },
    );
    assert(!called);
    for (const [value, kind] of [
        [answer(' ', 'stop'), 'blank'],
        [answer('片段', 'content_filter'), 'refusal'],
        [{ choices: [{ message: { refusal: '明确拒绝' } }] }, 'refusal'],
        [answer('cookie: FAKE'), 'unsafe'],
        [answer([]), 'protocol'],
        [{ choices: [{ message: { content: '测试', tool_calls: [{}] } }] }, 'protocol'],
        [{ error: { code: 'context_length_exceeded' } }, 'context'],
    ]) {
        await assert.rejects(
            complete(
                apiStub(async () => Response.json(value)),
                p,
                signal,
            ),
            { kind },
        );
    }
    assert.equal(describe({ status: 403 }).kind, 'unknown');
});
test('只保留最近五个候选及编辑，失败不丢稿，采用清空导演指令', async () => {
    let n = 0;
    const { s, c, submit } = rig(
        config(),
        apiStub(async () => Response.json(answer('稿' + ++n))),
    );
    await s.run('trial');
    for (let i = 0; i < 6; i++) await submit();
    assert.deepEqual(
        s.candidate.history.map((x) => x.text),
        ['稿2', '稿3', '稿4', '稿5', '稿6'],
    );
    s.candidate.select(0);
    s.candidate.edit('修订稿');
    s.candidate.select(1);
    s.candidate.select(0);
    c.providerRequests = apiStub(async () => new Response('', { status: 429 }));
    await submit();
    assert.equal(s.candidate.text, '修订稿');
    const field = {
        value: '',
        isConnected: true,
        ownerDocument: { defaultView: { Event } },
        dispatchEvent() {},
    };
    assert(s.adopt(field));
    assert.equal(field.value, '修订稿');
    assert.equal(s.settings.directive, '');
    assert.equal(s.candidate.history.length, 0);
    for (const doc of [{ querySelector: () => ({}) }, { getElementById: () => ({ files: [{}] }) }]) {
        field.value = '';
        field.ownerDocument = doc;
        assert.throws(() => fillDraft('测试', field), { kind: 'pending' });
        assert.equal(field.value, '');
    }
    s.close();
});
