const title = 'Sweeping the Oscars and kicking the Emmys for Best Actor';
const repo = /^https:\/\/github\.com\/chongchongchongchong827-commits\/velariu(?:\.git)?\/?$/i;
const hash = /^[a-f\d]{40}$/i;
export const version = '0.1.0-b.1';
class UpdateError extends Error {}
function requireState(ok, reason) {
    if (!ok) throw new UpdateError(reason);
}

export function identify(entry, registry) {
    const path = new URL(entry).pathname;
    const name = path.match(
        /^\/scripts\/extensions\/third-party\/([a-zA-Z0-9_-][a-zA-Z0-9_.-]*)\/index\.js$/,
    )?.[1];
    requireState(name && !name.endsWith('.'), '无法识别安装目录。');
    const id = 'third-party/' + name;
    const type = registry?.extensionTypes?.[id];
    const manifest = registry?.getExtensionManifest?.(id);
    requireState(
        ['global', 'local'].includes(type) &&
            registry?.findExtension?.(id)?.name === id &&
            manifest?.display_name === title &&
            manifest.author === 'U-Actor' &&
            manifest.js === 'index.js' &&
            manifest.version === version,
        '安装身份或版本不匹配，请刷新后检查。',
    );
    return { extensionName: name, global: type === 'global' };
}

export async function checkVersion(options, send = fetch) {
    const identity = identify(options.entry, options.registry);
    const listing = await send('/api/extensions/discover', { cache: 'no-store' });
    const paths = listing.ok && (await listing.json());
    const matches =
        Array.isArray(paths) && paths.filter((x) => x.name === 'third-party/' + identity.extensionName);
    requireState(
        matches?.length === 1 && matches[0].type === (identity.global ? 'global' : 'local'),
        '安装位置有变化，请先刷新。',
    );
    const info = await post('version', identity, options, send);
    requireState(info.currentCommitHash, '未找到 Git 记录，请使用仓库地址安装。');
    requireState(
        hash.test(info.currentCommitHash) &&
            repo.test(info.remoteUrl) &&
            info.currentBranchName === 'main' &&
            typeof info.isUpToDate === 'boolean',
        '仅支持官方仓库的 main 分支。',
    );
    return { identity, commit: info.currentCommitHash, latest: info.isUpToDate };
}
async function post(action, identity, options, send) {
    const response = await send('/api/extensions/' + action, {
        method: 'POST',
        headers: options.get().getRequestHeaders(),
        body: JSON.stringify(identity),
    });
    requireState(
        response.ok,
        'HTTP ' +
            response.status +
            ' · ' +
            (response.status === 403 ? '没有操作权限，请联系管理员。' : '请检查网络、Git 安装及本地修改。'),
    );
    return response.json();
}
export async function installUpdate(options, previous, busy, send = fetch) {
    requireState(!busy() && previous?.latest === false, '请在空闲时重新检查。');
    const now = await checkVersion(options, send);
    requireState(JSON.stringify(now) === JSON.stringify(previous) && !busy(), '状态已改变，请重新检查。');
    const result = await post('update', now.identity, options, send);
    const after = await checkVersion(options, send);
    requireState(
        repo.test(result.remoteUrl) &&
            /^[a-f\d]{7}$/i.test(result.shortCommitHash) &&
            after.latest &&
            after.commit !== now.commit &&
            after.commit.startsWith(result.shortCommitHash) &&
            JSON.stringify(after.identity) === JSON.stringify(now.identity),
        '无法确认更新结果，请重新检查。',
    );
    return after;
}

export function updater(el, options, { busy, dirty, change, leave }) {
    let found,
        running = false,
        refresh = false;
    const status = el('updateStatus');
    el('version').textContent = 'v' + version;
    function sync() {
        const locked = running || busy();
        el('check').disabled = locked || refresh;
        el('install').disabled = el('reload').disabled = el('manage').disabled = locked;
        el('install').hidden = !found;
        el('reload').hidden = !refresh;
    }
    async function execute(install) {
        if (running || refresh || busy() || (install && !found)) return;
        running = true;
        status.closest('.ua-scroll').scrollTop = 0;
        el('manage').hidden = true;
        el('updateDebug').hidden = true;
        el('updateDebug').open = false;
        status.textContent = install ? '正在更新…' : '正在检查更新…';
        change();
        try {
            const data = install ? await installUpdate(options, found, busy) : await checkVersion(options);
            found = data.latest ? null : data;
            refresh = install;
            status.textContent = install
                ? '剧组设备升级完毕，请刷新页面重新开机！'
                : found
                  ? '剧组有新版本啦！'
                  : '已经是最新版本，导演安心拍戏吧！';
            el('updateDetail').textContent =
                (data.identity.global ? '全局' : '个人') +
                '安装 · main · 当前提交 ' +
                data.commit.slice(0, 7);
            el('later').hidden = !install;
        } catch (e) {
            found = null;
            status.textContent = install ? '设备升级失败，剧组正在排查原因。' : '检查失败';
            el('updateDetail').textContent =
                e instanceof UpdateError ? e.message : '网络或酒馆接口异常，请稍后重试。';
            el('manage').hidden = false;
        } finally {
            el('updateDebug').hidden = false;
            running = false;
            change();
        }
    }
    el('check').onclick = () => execute(false);
    el('install').onclick = () => execute(true);
    el('later').onclick = () => {
        el('later').hidden = true;
        status.textContent = '更新已安装，稍后刷新生效。';
    };
    el('reload').onclick = () => {
        if (!refresh || busy() || running) return;
        if (
            dirty() &&
            !window.confirm('刷新将丢失未保存的配置、API Key 输入、导演指令、候选或草稿。确认立即刷新？')
        )
            return;
        location.reload();
    };
    el('manage').onclick = () => {
        if (busy() || running) return;
        const button = document.getElementById('extensions_details');
        if (!button) {
            status.textContent = '请打开酒馆扩展管理页面。';
            return;
        }
        if (dirty() && !window.confirm('离开会丢失本轮未保存内容，仍要打开扩展管理吗？')) return;
        leave();
        button.click();
    };
    return {
        sync,
        get running() {
            return running;
        },
    };
}
