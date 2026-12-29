import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Session } from '../src/session.js';
import { fillDraft } from '../src/draft.js';
import { trial } from '../src/context.js';
import { Fault, describe, redact, lines } from '../src/errors.js';
import { memoryReport } from '../src/memory.js';
import { listPresets } from '../src/presets.js';
import { readSettings, saveSettings } from '../src/settings.js';
import { localReceiver, request } from '../src/request.js';

const makeField = (v = '') => ({
    value: v,
    isConnected: true,
    events: [],
    ownerDocument: { defaultView: { Event } },
    dispatchEvent(e) {
        this.events.push(e);
    },
});
const echo = (body) => ({ text: '场记', received: JSON.stringify(JSON.parse(body).messages) });
function rig(extra = {}) {
    const bus = new EventEmitter(),
        status = [];
    const mgr = {
        getSelectedPresetName: () => '甲',
        getAllPresets: () => ['甲', '乙'],
        getCompletionPresetByName: () => ({ prompts: [{}], prompt_order: [{}], temperature: 0.8 }),
    };
    const c = {
        mainApi: 'openai',
        eventSource: bus,
        eventTypes: new Proxy({}, { get: (_, key) => key }),
        characters: [{ avatar: '角色.png', description: '虚构人物' }],
        characterId: 0,
        chatId: 'A',
        chatMetadata: {},
        name1: '甲',
        name2: '乙',
        chat: [{ mes: '乙的台词', swipe_id: 0 }],
        powerUserSettings: { persona_description: '配角' },
        chatCompletionSettings: { prompts: [] },
        getPresetManager: () => mgr,
        isGenerating: () => false,
        substituteParams: (s) => s.replace('{{user}}', '甲').replace('{{char}}', '乙'),
        extensionPrompts: {},
        async generate(type, opts, dry) {
            assert.equal(type, 'impersonate');
            assert.equal(dry, true);
            bus.emit('GENERATION_STARTED', type, opts, dry);
            bus.emit('GENERATION_AFTER_COMMANDS', type, opts, dry);
            const chat = [{ role: 'assistant', content: '乙的台词' }];
            bus.emit('CHAT_COMPLETION_PROMPT_READY', { chat, dryRun: true });
            bus.emit('GENERATE_AFTER_DATA', { prompt: chat }, true);
        },
    };
    const session = new Session({
        get: () => c,
        settings: { actor: 0, bilingual: true },
        notify: (v) => v && status.push(v),
        receiver: echo,
        ...extra,
    });
    return { session, c, bus, status, mgr };
}
test('跟随当前预设，不激活第二份，捕获后无残留监听', async () => {
    const { session: s, c, bus } = rig();
    assert.deepEqual(
        listPresets(c).map((x) => x.active),
        [true, false],
    );
    await s.run('trial');
    assert.equal(s.preview.raw.length, 1);
    assert.match(s.preview.packet.messages[1].content, /仅扮演 甲，对方是 乙.*[\s\S]*日语/);
    assert.deepEqual(JSON.parse(s.preview.packet.body).messages, s.preview.packet.messages);
    assert.throws(() => {
        s.preview.packet.messages[0].content = '改写';
    });
    assert.equal(bus.listenerCount('GENERATE_AFTER_DATA'), 0);
    s.close();
    assert.equal(bus.eventNames().length, 0);
});
test('拒绝交错试算、丢失事件和非文本消息', async () => {
    const { session: s, c, bus } = rig(),
        original = c.generate;
    c.generate = async (...params) => {
        await original(...params);
        bus.emit('GENERATE_AFTER_DATA', {}, true);
    };
    await s.run('trial');
    assert.equal(s.preview, null);
    c.generate = async () => {};
    await assert.rejects(trial(c, new AbortController().signal), { kind: 'unsupported' });
    c.generate = original;
    bus.on('CHAT_COMPLETION_PROMPT_READY', (event) => (event.chat[0].content = []));
    await assert.rejects(trial(c, new AbortController().signal), { kind: 'unsupported' });
});
test('忙碌、缺预设、群聊、缺身份均不得开始', async () => {
    const { session: s, c, status, mgr } = rig();
    c.generate = async () => assert.fail('不应试算');
    c.groupId = '组';
    await s.run('trial');
    assert.equal(status.at(-1).kind, 'unsupported');
    c.groupId = null;
    c.name1 = '';
    await s.run('trial');
    assert.equal(status.at(-1).kind, 'identity');
    c.name1 = '甲';
    c.isGenerating = () => true;
    await s.run('trial');
    assert.equal(status.at(-1).kind, 'conflict');
    c.isGenerating = () => false;
    mgr.getAllPresets = () => [];
    await s.run('trial');
    assert.equal(status.at(-1).kind, 'preset');
});
for (const action of ['切档再回切', '切卡', '换分支', '编辑', '停止', '宿主开始生成', '卸载']) {
    test(action + '后忽略不配合取消的接收器', async () => {
        let release;
        const {
            session: s,
            bus,
            c,
            status,
        } = rig({
            receiver: (body) =>
                new Promise((resolve) => {
                    release = () => resolve(echo(body));
                }),
        });
        await s.run('trial');
        const job = s.run('generate');
        await s.run('generate');
        assert.equal(status.at(-1).kind, 'busy');
        if (action === '切档再回切') {
            c.chatId = 'B';
            bus.emit('CHAT_CHANGED');
            c.chatId = 'A';
        }
        if (action === '切卡') c.characters[0].avatar = '新.png';
        if (action === '换分支') c.chat[0].swipe_id++;
        if (action === '编辑') c.chat[0].mes = '已编辑';
        if (action === '停止') s.stop();
        if (action === '宿主开始生成') bus.emit('GENERATION_STARTED', 'normal', {}, false);
        if (action === '卸载') s.close();
        release();
        await job;
        assert.equal(s.candidate.text, '');
        assert.equal(s.task, null);
    });
}
test('采用前还要检查分支；非空输入保留；只派发一次 input', async () => {
    const { session: s, c } = rig(),
        f = makeField(' ');
    await s.run('trial');
    await s.run('generate');
    assert.equal(s.adopt(f), false);
    assert.equal(f.value, ' ');
    f.value = '';
    s.candidate.edit('编辑后');
    assert(s.adopt(f));
    assert.equal(f.value, '编辑后');
    assert.deepEqual(
        f.events.map((x) => [x.type, x.bubbles]),
        [['input', true]],
    );
    await s.run('trial');
    await s.run('generate');
    c.chat[0].swipe_id++;
    f.value = '';
    assert.equal(s.adopt(f), false);
    assert.equal(f.value, '');
    for (const text of [' /send 甲', '\n/命令', '{{setvar::x::y}}'])
        assert.throws(() => fillDraft(text, f), { kind: 'unsafe' });
});
test('NG 十次仅提示一次，仍允许重演', async () => {
    const { session: s, status } = rig();
    await s.run('trial');
    await s.run('generate');
    for (let i = 0; i < 11; i++) await s.run('retake');
    assert.equal(status.filter((x) => x.kind === 'ng').length, 1);
    assert.equal(s.candidate.takes, 11);
});
test('柏宝书槽位与覆盖只读，不重复注入，不访问其他接口', () => {
    const { c } = rig();
    c.extensionPrompts.baibai_book_vector_recall = { value: '召回片段' };
    const api = {
        apiVersion: 1,
        getSnapshot: () => ({ chat: { id: 'A' }, coverage: { complete: false, missingAiFloors: [2] } }),
    };
    const messages = [{ content: '召回片段' }];
    const m = memoryReport(c, messages, api);
    assert.deepEqual(m.coverage.missingAiFloors, [2]);
    assert.match(m.槽位.向量召回.状态, /消息 1/);
    assert.equal(messages.length, 1);
    c.chatId = 'B';
    assert.equal(memoryReport(c, messages, api).coverage, null);
    assert.equal(memoryReport(c, messages, null).coverage, null);
});
test('技术详情脱敏；状态码不足以判定余额或拒绝', () => {
    for (const status of [402, 403]) assert.equal(describe({ status }).kind, 'unknown');
    for (const [code, kind] of Object.entries({
        insufficient_balance: 'funds',
        model_not_found: 'model',
        invalid_api_key: 'auth',
        timeout: 'timeout',
        rate_limit: 'rate',
        context_length_exceeded: 'context',
    }))
        assert.equal(describe({ code }).kind, kind);
    for (const text of ['Bearer FAKE', 'api_key=FAKE', 'Authorization: FAKE', 'cookie: FAKE', '密码: FAKE'])
        assert(!redact(text).includes('FAKE'));
    for (const kind of ['changed', 'stop']) assert.equal(describe(new Fault(kind)).level, 'info');
    assert.equal(lines.funds, '因剧组资金不足，本次拍摄被迫中止。');
});
test('明确拒绝、空白和预览不一致均阻止写入', async () => {
    const controller = new AbortController();
    for (const [reply, kind] of [
        [{ refusal: true }, 'refusal'],
        [{ text: ' ' }, 'blank'],
        [{ text: '甲', received: '其他内容' }, 'unknown'],
    ])
        await assert.rejects(
            request({ messages: [] }, controller.signal, 0, () => reply),
            { kind },
        );
});
test('本地接收器超时可取消，设置仅存模拟角色及语言', async () => {
    const { session: s, status } = rig({ receiver: localReceiver, timeout: 15 });
    await s.run('trial');
    await s.run('generate');
    assert.equal(status.at(-1).kind, 'timeout');
    assert.equal(s.candidate.text, '');
    let value;
    const store = { getItem: () => value, setItem: (_, v) => (value = v) };
    saveSettings(store, { actor: 1, bilingual: true, extra: '忽略' });
    assert.deepEqual(readSettings(store), { actor: 1, bilingual: true });
    assert(!value.includes('忽略'));
});
