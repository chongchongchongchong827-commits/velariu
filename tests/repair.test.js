import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { storeKey } from '../src/key.js';
import { checkVersion, installUpdate, version } from '../src/updater.js';
const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
const base = 'https://example.invalid/v1';
const fake = {
    apiVersion: 1,
    send() {},
    hasKey: () => true,
    getKeyName: () => 'api_key_host_example.invalid',
};
const signal = new AbortController().signal;
test('已有 Key 留空不改，取消不写，明确许可后只新增对应主机项', async () => {
    let count = 0;
    const secrets = {
        readSecretState: async () => {},
        writeSecret: async (slot, value, _, opts) => {
            count++;
            assert.equal(slot, fake.getKeyName());
            assert.equal(value, 'fiction');
            assert(opts.activate);
            return 'id';
        },
    };
    await storeKey(fake, secrets, base, { value: '' }, signal, () => assert.fail());
    await assert.rejects(
        storeKey(fake, secrets, base, { value: 'fiction' }, signal, () => false),
        { kind: 'stop' },
    );
    assert.equal(count, 0);
    await storeKey(fake, secrets, base, { value: 'fiction' }, signal, () => true);
    assert.equal(count, 1);
});
test('拒绝主模型槽和缺失接口，不把宿主异常内容传给用户', async () => {
    const secrets = {
        readSecretState: async () => {},
        writeSecret: async () => {
            throw Error('fiction');
        },
    };
    for (const obj of [
        fake,
        { ...fake, getKeyName: () => 'api_key_custom' },
        { ...fake, getKeyName: undefined },
    ]) {
        await assert.rejects(
            storeKey(obj, secrets, base, { value: 'fiction' }, signal, () => true),
            (e) => e.kind === 'config' && !e.message.includes('fiction'),
        );
    }
});
function rig(type = 'local') {
    const name = 'third-party/renamed-addon';
    const options = {
        entry: 'https://example.invalid/scripts/extensions/' + name + '/index.js',
        get: () => ({ getRequestHeaders: () => ({}) }),
        registry: {
            findExtension: () => ({ name }),
            getExtensionManifest: () => manifest,
            extensionTypes: { [name]: type },
        },
    };
    const calls = [];
    const info = {
        currentCommitHash: 'a'.repeat(40),
        currentBranchName: 'main',
        remoteUrl: 'https://github.com/chongchongchongchong827-commits/velariu.git',
        isUpToDate: false,
    };
    const send = async (path, init) => {
        calls.push(path);
        if (path.endsWith('discover')) return Response.json([{ name, type }]);
        assert.deepEqual(JSON.parse(init.body), {
            extensionName: 'renamed-addon',
            global: type === 'global',
        });
        if (path.endsWith('version')) return Response.json(info);
        assert(path.endsWith('/update'));
        info.currentCommitHash = 'b'.repeat(40);
        info.isUpToDate = true;
        return Response.json({ shortCommitHash: 'bbbbbbb', remoteUrl: info.remoteUrl });
    };
    return { options, calls, info, send };
}
for (const type of ['global', 'local'])
    test(type + ' 按 Git 状态更新同版本号，复查新提交', async () => {
        assert.equal(version, manifest.version);
        const { options, calls, send } = rig(type);
        const before = await checkVersion(options, send);
        assert(!before.latest);
        assert(!calls.some((x) => x.endsWith('/update')));
        const after = await installUpdate(options, before, () => false, send);
        assert(after.latest);
        assert.equal(after.commit, 'b'.repeat(40));
        assert.equal(calls.filter((x) => x.endsWith('/update')).length, 1);
        await assert.rejects(installUpdate(options, after, () => false, send));
    });
test('忙碌、安装身份变化、非 Git、伪造地址和非 main 不更新', async () => {
    for (const change of [
        { currentBranchName: 'dev' },
        { remoteUrl: '' },
        { currentCommitHash: '' },
        { remoteUrl: 'https://github.com/chongchongchongchong827-commits/velariu.git/other' },
        { currentCommitHash: 'c'.repeat(40) },
    ]) {
        const { options, calls, info, send } = rig();
        const before = await checkVersion(options, send);
        await assert.rejects(installUpdate(options, before, () => true, send));
        Object.assign(info, change);
        await assert.rejects(installUpdate(options, before, () => false, send));
        assert(!calls.some((x) => x.endsWith('/update')));
    }
    const { options, send } = rig();
    options.registry.getExtensionManifest = () => ({ ...manifest, author: 'other' });
    await assert.rejects(checkVersion(options, send));
});
test('网络断开、权限不足、返回旧提交不得误报成功', async () => {
    const { options, send } = rig('global');
    const before = await checkVersion(options, send);
    await assert.rejects(checkVersion(options, () => Promise.reject(Error('offline'))));
    for (const response of [
        new Response(null, { status: 403 }),
        Response.json({ shortCommitHash: 'aaaaaaa' }),
    ]) {
        await assert.rejects(
            installUpdate(
                options,
                before,
                () => false,
                (p, i) => (p.endsWith('/update') ? response : send(p, i)),
            ),
        );
    }
});
