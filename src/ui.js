import { capabilities } from './host.js';
import { listPresets } from './presets.js';
import { Fault, redact, sensitive } from './errors.js';
import { readSettings, saveSettings, readGroup, saveGroup } from './settings.js';
import { endpoint, service, models } from './provider.js';
import { Session } from './session.js';

const json = (x) => JSON.stringify(x, null, 2);
const safeJson = (x) => (sensitive(json(x)) ? '含疑似敏感字段，已隐藏。' : json(x));
export function createPanel(options) {
    const { get, version } = options;
    const dialog = document.createElement('dialog');
    dialog.id = 'uactor-panel';
    dialog.setAttribute('aria-label', '正文代演');
    // 静态模板；宿主、候选、错误内容只写入 textContent 或 value。
    dialog.innerHTML = `
      <header><strong>正文代演</strong><span data-id="badge">本地模拟 · 0.1-B</span><button data-id="close">关闭</button></header>
      <div class="ua-scroll">
        <div class="ua-line">
          <label>模式 <select data-id="mode"><option value="mock">本地模拟</option><option value="live">真实请求 · 可能计费</option></select></label>
          <span>跟随当前聊天补全预设</span>
        </div>
        <p data-id="mock">只用固定样文核对流程，不请求 U 位模型。</p>
        <section data-id="live" hidden>
          <label>U 位专用连接 <select data-id="group"><option value="1">第 1 组</option><option value="2">第 2 组</option><option value="3">第 3 组</option></select></label>
          <label>接口根地址（含版本路径，严禁填密钥）<input type="url" data-id="base" placeholder="https://example.org/v1" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
          <p data-id="hostName"></p>
          <div class="ua-line"><div data-id="keys"></div><button data-id="refresh">检查连接并刷新模型</button></div>
          <p>密钥交由酒馆管理。同主机和端口共用当前凭据，路径不能隔离。检查只请求模型列表，不带正文，失败可手填。</p>
          <label>模型标识（可手填）<input type="text" data-id="model" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
          <select data-id="list" aria-label="可用模型" hidden></select>
          <div class="ua-params">
            <label>最大输出<input type="number" inputmode="numeric" min="1" data-id="maxTokens"></label>
            <label>完整窗口<input type="number" inputmode="numeric" min="1" placeholder="必填" data-id="context"></label>
            <label>超时（秒）<input type="number" inputmode="numeric" min="1" max="300" data-id="timeoutSec"></label>
          </div>
          <p>请按模型说明填写词元数。窗口未知时不能发送。只支持允许多处系统消息的非流式聊天补全。</p>
          <label><input type="checkbox" data-id="merge"> 合并相邻无名系统消息，保留位置</label>
          <button data-id="save">保存本组公开配置</button>
          <p>换组或关闭会放弃未保存的连接设置。每次打开默认为模拟。</p>
        </section>
        <details><summary>宿主能力与预设</summary><pre data-id="host"></pre></details>
        <div class="ua-line">
          <label data-id="actorLabel">演员 <select data-id="actor"><option>本地模拟一</option><option>本地模拟二</option></select></label>
          <label><input type="checkbox" data-id="lang"> 日语台词附中文翻译</label>
        </div>
        <label>单次导演指令（选填，重演保留）<input type="text" data-id="directive" maxlength="500" autocomplete="off" placeholder="例如，先写动作，再说一句话。"></label>
        <p>试算会调用酒馆的宏、分词和扩展监听器，可能改变状态或触发外部服务。请仅在隔离的虚构聊天中测试。</p>
        <label><input type="checkbox" data-id="allow"> 已确认测试环境安全，允许本次试算</label>
        <div class="ua-line"><button data-id="trial">原生试算</button><button data-id="stop">停止</button></div>
        <div data-id="notice" role="status" aria-live="polite"></div>
        <details data-id="debug" hidden><summary>技术详情（已脱敏）</summary><pre data-id="detail"></pre></details>
        <section data-id="preview" hidden>
          <details><summary>宿主试算 · 代演</summary><pre data-id="raw"></pre></details>
          <details><summary>来源、正则与预算</summary>
            <p>消息从 1 起，楼号从 0 起。来源按原文匹配推断，合并、裁剪或变换后的来源可能未知。</p>
            <pre data-id="trace"></pre></details>
          <details><summary>柏宝书 · 只读检查</summary><pre data-id="memory"></pre></details>
          <details><summary>U 位请求前最终消息</summary><pre data-id="final"></pre></details>
          <p>在末尾追加演绎规则后按所选方式合并。宿主试算跳过生成拦截器及系统合并，记忆可能未刷新。服务端处理不可观测。</p>
          <section data-id="billing" hidden>
            <strong data-id="target"></strong>
            <p data-id="estimate"></p>
            <p>将发送以上定稿，可能包含人物资料、历史、世界书和已有记忆。每次生成或重演都可能计费，停止无法保证停止扣费。</p>
            <label><input data-id="confirm" type="checkbox"> 已核对定稿和目标，确认本次发送</label>
          </section>
        </section>
        <div class="ua-line"><button class="ua-go" data-id="generate">生成模拟候选</button><button data-id="reroll">重演</button></div>
        <div class="ua-line"><select data-id="history" aria-label="最近五条候选" hidden></select><strong data-id="partial" hidden>已截断 · 不完整</strong></div>
        <label>候选草稿 <span data-id="count"></span>
          <textarea data-id="draft" rows="6" placeholder="在这里编辑。采用只回填，不会发送。"></textarea></label>
        <div class="ua-line"><button class="ua-go" data-id="adopt">采用并回填</button><button data-id="clear">清空本次</button></div>
        <p>关闭面板会清除临时候选和预览。</p>
      </div>`;
    document.body.append(dialog);
    const el = (key) => dialog.querySelector('[data-id="' + key + '"]');
    const settings = readSettings(get().accountStorage);
    const session = new Session({ ...options, settings, notify: update });
    let last, checking;
    const live = () => settings.mode === 'live';
    const groupFields = ['base', 'model', 'maxTokens', 'context', 'timeoutSec', 'merge'];
    function bindKeyButton() {
        const mount = el('keys');
        mount.replaceChildren();
        if (!live()) return;
        try {
            const base = endpoint(settings.base);
            const api = service(get().providerRequests, base, false);
            el('hostName').textContent =
                '目标主机 ' + new URL(base).host + (api.hasKey(base) ? ' · 宿主已有凭据' : ' · 需设置密钥');
            if (typeof api.createKeyButton === 'function') {
                const button = api.createKeyButton(base, { label: '在酒馆管理密钥' });
                button.title = '管理此主机的服务凭据';
                button.setAttribute('role', 'button');
                button.tabIndex = 0;
                button.onkeydown = (e) => {
                    if (['Enter', ' '].includes(e.key)) {
                        e.preventDefault();
                        button.click();
                    }
                };
                mount.append(button);
            }
        } catch {
            el('hostName').textContent = '请确认接口根地址与酒馆提供商接口第 1 版均可用。';
        }
    }
    let keyState;
    function update(status) {
        // 密钥管理器属于宿主，只同步是否可用的布尔标志。
        if (live()) {
            let current;
            try {
                const base = endpoint(settings.base);
                current = base + ':' + service(get().providerRequests, base, false).hasKey(base);
            } catch {
                current = '';
            }
            if (keyState !== current) {
                keyState = current;
                bindKeyButton();
            }
        }
        if (status) {
            el('notice').textContent = status.text;
            el('notice').dataset.level = status.level;
            el('detail').textContent = status.detail || '';
            el('debug').hidden = !status.detail;
            el('debug').open = false;
        }
        const { preview, candidate, task } = session;
        if (last !== preview) {
            last = preview;
            el('confirm').checked = false;
            const target = preview?.packet.target;
            el('billing').hidden = !target;
            el('target').textContent = target
                ? '第 ' + target.group + ' 组 · ' + target.model + ' → ' + target.base + '/chat/completions'
                : '';
            const budget = preview?.packet.budget;
            el('estimate').textContent = target
                ? '输入粗估 ' +
                  budget.输入估算 +
                  ' + 输出预留 ' +
                  target.maxTokens +
                  ' / 窗口 ' +
                  target.context +
                  ' · ' +
                  target.timeoutSec +
                  ' 秒 · ' +
                  (target.merge ? '合并相邻系统消息' : '保持顺序和分条') +
                  '。' +
                  budget.说明
                : '';
            el('preview').hidden = !preview;
            const fields = preview
                ? {
                      raw: json(preview.raw),
                      trace: safeJson({
                          当前预设: preview.preset,
                          '已授权正则配置数（实际命中未知）': preview.regex,
                          宿主预算: preview.budget,
                          目标预算: preview.packet.budget,
                          有序映射含末条演绎规则: preview.packet.order,
                          来源推断: preview.trace,
                      }),
                      memory: json(preview.memory),
                      final: json(preview.packet.messages),
                  }
                : {};
            for (const key of ['raw', 'trace', 'memory', 'final']) el(key).textContent = fields[key] || '';
        }
        const busy = !!task || !!checking;
        el('directive').value = settings.directive || '';
        el('badge').textContent = live() ? '真实请求 · 可能计费' : '本地模拟 · 0.1-B';
        el('mock').hidden = el('actorLabel').hidden = live();
        el('live').hidden = !live();
        el('generate').textContent = live() ? '确认生成 · 可能计费' : '生成模拟候选';
        el('reroll').textContent = live() ? '重演 · 可能计费' : '重演';
        el('keys').inert = busy;
        el('partial').hidden = !candidate.truncated;
        el('history').hidden = candidate.history.length < 2;
        el('history').replaceChildren(
            ...candidate.history.map(
                (item, i) =>
                    new Option(
                        '候选 ' +
                            (candidate.takes + 2 - candidate.history.length + i) +
                            (item.truncated ? ' · 已截断' : ''),
                        String(i),
                    ),
            ),
        );
        el('history').selectedIndex = candidate.index;
        if (el('draft').value !== candidate.text) el('draft').value = candidate.text;
        el('count').textContent =
            '· ' + [...candidate.text].length + ' 字符 · 已重演 ' + candidate.takes + ' 次';
        el('draft').readOnly = busy || !preview || !session.hasCandidate;
        el('stop').disabled = !checking && (!task || task.controller.signal.aborted);
        for (const key of [
            'actor',
            'lang',
            'allow',
            'mode',
            'group',
            'save',
            'directive',
            'refresh',
            'list',
            'history',
            'confirm',
            ...groupFields,
        ])
            el(key).disabled = busy;
        el('trial').disabled = busy || !el('allow').checked;
        const blocked =
            busy || !preview || (live() && (!el('confirm').checked || preview.packet.budget.余量 < 0));
        el('generate').disabled = blocked || session.hasCandidate;
        el('reroll').disabled = blocked || !session.hasCandidate;
        el('adopt').disabled = busy || !candidate.text.trim();
    }
    const discard = () => !session.hasCandidate || window.confirm('这会放弃本轮全部候选及编辑，是否继续？');
    function reset() {
        checking?.abort(new Fault('stop'));
        session.invalidate('stop', true);
        el('allow').checked = false;
        el('confirm').checked = false;
    }
    function clear() {
        settings.directive = '';
        reset();
        update({ text: '本次内容已清除。' });
    }
    function close() {
        if (discard()) {
            clear();
            dialog.close();
        }
    }
    function config() {
        el('actor').selectedIndex = settings.actor;
        el('lang').checked = settings.bilingual;
        for (const key of ['mode', 'group', 'directive', ...groupFields]) {
            if (key === 'merge') el(key).checked = settings.merge;
            else el(key).value = settings[key];
        }
        el('list').hidden = true;
        bindKeyButton();
    }
    function change(e) {
        if (!discard()) {
            config();
            return false;
        }
        const key = e.target.dataset.id;
        reset();
        if (key === 'group') {
            Object.assign(settings, readGroup(get().accountStorage, Number(el(key).value)));
            config();
        } else if (key === 'actor' || key === 'lang') {
            settings.actor = el('actor').selectedIndex;
            settings.bilingual = el('lang').checked;
            try {
                saveSettings(get().accountStorage, settings);
            } catch {
                return session.show('当前选项仅在本次页面有效。');
            }
        } else {
            const field = el(key);
            settings[key] =
                field.type === 'checkbox'
                    ? field.checked
                    : field.type === 'number'
                      ? Number(field.value)
                      : field.value;
            if (key === 'base' || key === 'mode') {
                el('list').hidden = true;
                bindKeyButton();
            }
        }
        if (['actor', 'group', 'mode'].includes(key)) session.show(new Fault('recast'));
        else session.show('设置已更改，请重新试算。');
    }
    for (const key of ['mode', 'group', 'actor', 'lang', 'merge']) el(key).onchange = change;
    for (const key of ['directive', ...groupFields.filter((k) => k !== 'merge')]) el(key).oninput = change;
    el('model').onchange = () => {
        if (settings.model) session.show(new Fault('recast'));
    };
    el('list').onchange = () => {
        if (!el('list').value) return;
        el('model').value = el('list').value;
        if (change({ target: el('model') }) === false) return;
        el('list').selectedIndex = 0;
        session.show(new Fault('recast'));
    };
    el('save').onclick = () => {
        try {
            saveGroup(get().accountStorage, settings);
            session.show('已保存第 ' + settings.group + ' 组公开配置。');
        } catch (err) {
            session.show(err);
        }
    };
    el('refresh').onclick = async () => {
        if (checking || session.task || !live()) return;
        checking = new AbortController();
        const controller = checking;
        const timer = setTimeout(
            () => controller.abort(new Fault('timeout', '查询模型列表超时，可手填。')),
            15000,
        );
        el('list').hidden = true;
        el('confirm').checked = false;
        session.show('正在查询模型列表，不发送剧情。');
        try {
            const ids = await models(get().providerRequests, settings.base, controller.signal);
            controller.signal.throwIfAborted();
            el('list').replaceChildren(
                new Option('选择模型（可选）', ''),
                ...ids.map((id) => new Option(id, id)),
            );
            el('list').hidden = !ids.length;
            session.show('已连接，读取到 ' + ids.length + ' 个可选模型。仍可手填，尚未试生成。');
        } catch (err) {
            session.show(err);
        } finally {
            clearTimeout(timer);
            checking = null;
            if (!session.closed) {
                bindKeyButton();
                update();
            }
        }
    };
    el('history').onchange = () => {
        session.candidate.select(el('history').selectedIndex);
        update();
    };
    // 不让酒馆的全局快捷键在弹窗内关闭楼层编辑、停止主模型或触发输入操作。
    dialog.addEventListener('keydown', (e) => e.stopPropagation());
    dialog.oncancel = (e) => {
        e.preventDefault();
        close();
    };
    el('close').onclick = close;
    el('stop').onclick = () => (checking ? checking.abort(new Fault('stop')) : session.stop());
    el('clear').onclick = () => {
        if (discard()) clear();
    };
    el('confirm').onchange = () => update();
    el('allow').onchange = () => update();
    el('trial').onclick = () => {
        if (!el('allow').checked || !discard()) return;
        el('allow').checked = false;
        void session.run('trial');
    };
    function send(op) {
        if (live() && !el('confirm').checked) return;
        el('confirm').checked = false;
        void session.run(op, last?.packet);
    }
    el('generate').onclick = () => send('generate');
    el('reroll').onclick = () => send('retake');
    el('draft').oninput = (e) => {
        if (!el('draft').readOnly) session.candidate.edit(e.target.value);
        update();
    };
    el('adopt').onclick = () => {
        if (session.adopt()) {
            dialog.close();
            document.querySelector('#send_textarea')?.focus();
        }
    };
    return {
        open() {
            if (dialog.open) return;
            Object.assign(settings, readSettings(get().accountStorage), readGroup(get().accountStorage, 1), {
                mode: 'mock',
                directive: '',
            });
            el('allow').checked = el('confirm').checked = false;
            config();
            const c = get(),
                flags = capabilities(c);
            try {
                el('host').textContent =
                    redact(version()) +
                    '\n' +
                    safeJson({
                        ...Object.fromEntries(
                            Object.entries(flags.checks).map(([k, v]) => [k, v ? '可用' : '缺失']),
                        ),
                        独立请求接口:
                            c.providerRequests?.apiVersion === 1 &&
                            typeof c.providerRequests.send === 'function' &&
                            typeof c.providerRequests.hasKey === 'function'
                                ? '可用（需另设主机凭据）'
                                : '缺失，仅可模拟',
                        原生输入按钮: flags.action ? '可用' : '使用备用入口',
                        预设: listPresets(c).map(({ name, active, ...info }) => ({
                            名称: name,
                            当前: active ? '是' : '否',
                            ...info,
                        })),
                    });
                update(
                    flags.ok
                        ? { text: '准备就绪，请先进行原生试算。' }
                        : { text: '当前环境不支持试算，请检查上方能力列表。' },
                );
            } catch (err) {
                session.show(err);
            }
            dialog.showModal();
        },
        dispose() {
            checking?.abort(new Fault('stop'));
            session.close();
            dialog.remove();
        },
    };
}
