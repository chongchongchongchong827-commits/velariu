import { capabilities, subscribe } from './host.js';
import { listPresets } from './presets.js';
import { Fault, redact, sensitive } from './errors.js';
import { lastGroup, readSettings, saveSettings, readGroup, saveGroup } from './settings.js';
import { updater } from './updater.js';
import { storeKey } from './key.js';
import { matches, summary, validId } from './catalog.js';
import { connection, endpoint, modelCatalog } from './provider.js';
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
      <header><strong>正文代演</strong><span data-id="version"></span><button data-id="check">检查更新</button><button data-id="close">关闭</button></header>
      <div class="ua-scroll">
        <div aria-live="polite" data-id="updateStatus"></div>
        <button data-id="install" hidden>立即更新</button>
        <button data-id="reload" hidden>立即刷新</button>
        <button data-id="later" hidden>稍后刷新</button>
        <button data-id="manage" hidden>打开酒馆扩展管理</button>
        <details data-id="updateDebug" hidden><summary>更新详情</summary><pre data-id="updateDetail"></pre></details>
        <div class="ua-line">
          <label>模式 <select data-id="mode"><option value="mock">本地模拟</option><option value="live">真实请求 · 可能计费</option></select></label>
          <span>跟随当前聊天补全预设</span>
        </div>
        <p data-id="mock">只用固定样文核对流程，不请求 U 位模型。</p>
        <span data-id="badge"></span>
        <details data-id="live" open hidden>
          <summary data-id="summary">API 配置</summary>
          <label>配置组 <select data-id="group"><option value="1">第 1 组</option><option value="2">第 2 组</option><option value="3">第 3 组</option></select></label>
          <label>API 地址<input type="url" data-id="base" placeholder="https://example.org/v1" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
          <label for="ua-key">API Key</label>
          <div class="ua-key"><input id="ua-key" type="password" data-id="key" placeholder="输入或粘贴 API Key" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false"><button data-id="reveal" aria-pressed="false">显示</button></div>
          <p data-id="hostName"></p>
          <button data-id="refresh">连接并获取模型列表</button>
          <p data-id="connectionNote" aria-live="polite"></p>
          <label data-id="searchBox" hidden>搜索模型<input type="text" data-id="search" placeholder="输入关键词，清空显示全部" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
          <label>模型名称<select data-id="list"><option value="">请先连接 API</option></select></label>
          <details data-id="manual"><summary>手动输入模型名称</summary>
            <input aria-label="模型名称" type="text" data-id="model" placeholder="模型 ID" autocomplete="off" autocapitalize="off" spellcheck="false">
          </details>
          <label>最大回复长度（Tokens）<input type="number" inputmode="numeric" min="1" data-id="maxTokens"></label>
          <label>上下文长度（Tokens）
            <select data-id="size"><option value="">选择常用长度</option></select>
          </label>
          <input type="number" aria-label="上下文长度（Tokens）" inputmode="numeric" min="1" placeholder="可先留空保存" data-id="context">
          <p data-id="hint"></p>
          <details data-id="advanced"><summary>高级设置</summary>
            <label>超时（秒）<input type="number" inputmode="numeric" min="1" max="300" data-id="timeoutSec"></label>
            <label><input type="checkbox" data-id="merge"> 合并相邻无名系统消息</label>
            <p>地址包含版本路径，不填密钥。连接或保存时由酒馆保存新 Key，同主机和端口共用。查询模型不发送剧情，失败可手填。只支持允许多处系统消息的非流式聊天补全。</p>
          </details>
          <button data-id="save">保存配置</button>
          <span data-id="saved" aria-live="polite"></span>
        </details>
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
    let dirty = false,
        saving = false;
    const hasWork = () => !!(session.task || checking || get().isGenerating?.());
    const updates = updater(el, options, {
        busy: hasWork,
        change: update,
        dirty: () =>
            !!(
                dirty ||
                el('key').value ||
                settings.directive ||
                session.hasCandidate ||
                document.querySelector('#send_textarea')?.value ||
                document.querySelector('#file_form_input')?.files.length ||
                document.querySelector('#curEditTextarea')
            ),
        leave: () => {
            clear();
            dialog.close();
        },
    });
    const listeners = ['GENERATION_STARTED', 'GENERATION_ENDED', 'GENERATION_STOPPED'].map((event) =>
        subscribe(get(), event, () => {
            if (dialog.open) requestAnimationFrame(updates.sync);
        }),
    );
    // 在移动浏览器的可视区域变化时将当前输入框移回可见区域。
    const viewport = window.visualViewport;
    function fit() {
        if (!dialog.open || !viewport) return;
        dialog.style.maxHeight = Math.floor(viewport.height * 0.94) + 'px';
        dialog.style.top = viewport.offsetTop + 'px';
        dialog.style.bottom = Math.max(0, innerHeight - viewport.height - viewport.offsetTop) + 'px';
        const input = document.activeElement;
        if (dialog.contains(input) && input.matches('input,textarea'))
            input.scrollIntoView({ block: 'nearest' });
    }
    viewport?.addEventListener('resize', fit);
    function hideKey() {
        el('key').type = 'password';
        el('reveal').textContent = '显示';
        el('reveal').setAttribute('aria-pressed', 'false');
    }
    function wipe() {
        el('key').value = '';
        hideKey();
    }
    let catalog;
    const sizes = [8, 16, 32, 64, 128, 200, 256, 512, 1024];
    for (const k of sizes)
        el('size').add(new Option((k === 1024 ? '1M' : k + 'K') + ' · ' + k * 1024, String(k * 1024)));
    el('size').add(new Option('自定义', 'custom'));
    function showWindow(hint = '') {
        el('context').value = settings.context;
        el('size').value =
            settings.context === ''
                ? ''
                : sizes.includes(settings.context / 1024)
                  ? String(settings.context)
                  : 'custom';
        el('hint').textContent =
            hint || (settings.context === '' ? '可先保存，试算前请按模型说明选择或填写。' : '');
    }
    function selectWindow() {
        const n = catalog?.windows.get(settings.model);
        settings.context = n ?? '';
        showWindow(n ? '已按供应商数据填写，可手动修改。' : '');
    }
    function filterList() {
        if (!catalog) return;
        const term = el('search').value;
        const ids = catalog.ids.filter((id) => matches(id, term));
        const label = term
            ? '匹配 ' + ids.length + ' 个，请选择'
            : ids.length
              ? '请选择模型'
              : '请手动输入模型名称';
        el('list').replaceChildren(new Option(label, ''), ...ids.map((id) => new Option(id, id)));
        if (ids.includes(settings.model)) el('list').value = settings.model;
        el('list').disabled = !ids.length;
        el('connectionNote').textContent = summary(catalog) + (term ? ' · 匹配 ' + ids.length : '');
    }
    el('search').oninput = filterList;
    function clearErrors() {
        for (const item of dialog.querySelectorAll('.ua-error')) item.remove();
        for (const item of dialog.querySelectorAll('[aria-invalid]')) item.removeAttribute('aria-invalid');
    }
    function fieldError(err) {
        const key = err.field;
        if (!key) return;
        el('live').open = true;
        if (key === 'timeoutSec') el('advanced').open = true;
        if (key === 'model') el('manual').open = true;
        const input = el(key);
        input.setAttribute('aria-invalid', 'true');
        const error = document.createElement('p');
        error.className = 'ua-error';
        error.setAttribute('role', 'alert');
        error.textContent = err.message;
        input.after(error);
        input.scrollIntoView({ block: 'center' });
    }
    function resetList() {
        catalog = null;
        el('search').value = '';
        el('searchBox').hidden = true;
        el('list').replaceChildren(new Option('请先连接 API', ''));
        el('list').disabled = true;
        el('connectionNote').textContent = '';
    }
    function keyStatus() {
        let base,
            known = false;
        try {
            base = endpoint(settings.base);
            known = get().providerRequests?.hasKey?.(base);
        } catch {}
        el('key').placeholder = known ? '已保存，留空不修改' : '输入或粘贴 API Key';
        el('hostName').textContent = base
            ? new URL(base).host + (known ? ' · API Key 已保存' : ' · 连接时保存 API Key')
            : '';
        const state =
            dirty || el('key').value
                ? '未保存'
                : !known
                  ? '待设置 API Key'
                  : settings.model
                    ? settings.context === ''
                        ? '已保存 · 待填上下文'
                        : '已保存'
                    : '待配置';
        el('summary').textContent =
            'API 配置 · 第 ' +
            settings.group +
            ' 组 · ' +
            (validId(settings.model) ? settings.model : '待选模型') +
            ' · ' +
            state;
    }
    function update(status) {
        updates.sync();
        if (live()) keyStatus();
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
        const busy = !!task || !!checking || updates.running;
        el('directive').value = settings.directive || '';
        el('badge').textContent = live() ? '真实请求 · 可能计费' : '';
        el('mock').hidden = el('actorLabel').hidden = live();
        el('live').hidden = !live();
        el('generate').textContent = live() ? '确认生成 · 可能计费' : '生成模拟候选';
        el('reroll').textContent = live() ? '重演 · 可能计费' : '重演';
        el('key').disabled = el('reveal').disabled = busy;
        el('close').disabled = el('clear').disabled = saving || updates.running;
        el('stop').disabled = saving || (!checking && (!task || task.controller.signal.aborted));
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
            'size',
            'search',
            'history',
            'confirm',
            ...groupFields,
        ])
            el(key).disabled = busy;
        el('list').disabled = busy || el('list').options.length <= 1;
        el('trial').disabled = busy || !el('allow').checked || !!el('key').value;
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
        wipe();
        settings.directive = '';
        reset();
        update({ text: '本次内容已清除。' });
    }
    function close() {
        if (saving || updates.running) return;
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
        resetList();
        clearErrors();
        showWindow();
        el('manual').open = !!settings.model;
        el('advanced').open = false;
    }
    function change(e) {
        if (!discard()) {
            config();
            return false;
        }
        clearErrors();
        const key = e.target.dataset.id;
        const oldModel = settings.model;
        el('saved').textContent = '';
        if (['group', 'mode', 'base'].includes(key)) wipe();
        if (groupFields.includes(key)) dirty = true;
        reset();
        if (key === 'group') {
            Object.assign(settings, readGroup(get().accountStorage, Number(el(key).value)));
            dirty = false;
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
                      ? field.value === '' && !field.validity.badInput
                          ? ''
                          : field.valueAsNumber
                      : field.value;
            if (key === 'context') showWindow();
            if (key === 'model' && oldModel !== settings.model) selectWindow();
            if (key === 'base' || key === 'mode') {
                resetList();
                if (key === 'base') {
                    settings.model = '';
                    el('model').value = '';
                    selectWindow();
                }
            }
        }
        if (['actor', 'group', 'mode'].includes(key)) session.show(new Fault('recast'));
        else session.show('设置已更改，请重新试算。');
    }
    for (const key of ['mode', 'group', 'actor', 'lang', 'merge']) el(key).onchange = change;
    for (const key of ['directive', ...groupFields.filter((k) => k !== 'merge')]) el(key).oninput = change;
    el('size').onchange = () => {
        const value = el('size').value;
        el('context').value = value === 'custom' ? '' : value;
        if (change({ target: el('context') }) === false) return;
        if (value === 'custom') {
            el('size').value = value;
            el('context').focus();
        }
    };
    el('model').onchange = () => {
        if (settings.model) session.show(new Fault('recast'));
    };
    el('list').onchange = () => {
        if (!el('list').value) {
            if (settings.model) el('list').value = settings.model;
            return;
        }
        el('model').value = el('list').value;
        if (change({ target: el('model') }) === false) return;
        el('manual').open = false;
        session.show(new Fault('recast'));
    };
    el('model').addEventListener('input', () => {
        el('list').value = settings.model;
        if (el('list').selectedIndex < 0) el('list').selectedIndex = 0;
    });
    el('reveal').onclick = () => {
        if (el('key').type === 'text') return hideKey();
        el('key').type = 'text';
        el('reveal').textContent = '隐藏';
        el('reveal').setAttribute('aria-pressed', 'true');
    };
    el('key').oninput = () => {
        if (!discard()) {
            wipe();
            return;
        }
        reset();
        resetList();
        el('saved').textContent = '';
        session.show('连接或保存时将保存新 API Key。');
    };
    el('live').ontoggle = () => {
        if (!el('live').open) hideKey();
    };
    async function configure(save) {
        if (hasWork() || updates.running || !live()) return;
        const controller = (checking = new AbortController());
        const api = get().providerRequests;
        const note = el(save ? 'saved' : 'connectionNote');
        let timer;
        try {
            clearErrors();
            if (save) connection(settings, { allowUnknown: true });
            if (!save) resetList();
            el('confirm').checked = false;
            hideKey();
            saving = !!el('key').value;
            note.textContent = saving ? '正在保存 API Key…' : '正在连接…';
            update();
            await storeKey(
                api,
                options.secrets,
                settings.base,
                el('key'),
                controller.signal,
                window.confirm.bind(window),
            );
            controller.signal.throwIfAborted();
            wipe();
            saving = false;
            if (save) {
                saveGroup(get().accountStorage, settings);
                dirty = false;
                note.textContent =
                    settings.context === '' ? '已保存，试算前请填写上下文长度。' : '已保存，可收起配置。';
                session.show('已保存第 ' + settings.group + ' 组配置。');
                return;
            }
            note.textContent = '正在获取模型列表…';
            update();
            timer = setTimeout(() => controller.abort(new Fault('timeout', '查询超时，可手填。')), 15000);
            const result = await modelCatalog(api, settings.base, controller.signal);
            controller.signal.throwIfAborted();
            catalog = result;
            el('searchBox').hidden = !catalog.ids.length;
            filterList();
            if (settings.context === '' && catalog.windows.has(settings.model)) {
                session.invalidate('changed', true);
                selectWindow();
                dirty = true;
            }
            el('manual').open =
                !catalog.ids.length || (!!settings.model && !catalog.ids.includes(settings.model));
            session.show(note.textContent);
        } catch (err) {
            const safe = err instanceof Fault ? err : new Fault('config', '无法保存，请检查酒馆设置。');
            if (!save && !saving && safe.kind !== 'config') {
                el('manual').open = true;
            }
            note.textContent = redact(safe.message || '连接失败，可手填模型。');
            fieldError(safe);
            session.show(safe);
        } finally {
            clearTimeout(timer);
            saving = false;
            checking = null;
            hideKey();
            if (!session.closed) update();
        }
    }
    el('refresh').onclick = () => configure(false);
    el('save').onclick = () => configure(true);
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
        clearErrors();
        if (live()) {
            try {
                connection(settings);
            } catch (err) {
                fieldError(err);
                session.show(err);
                return;
            }
        }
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
            wipe();
            dialog.close();
            document.querySelector('#send_textarea')?.focus();
        }
    };
    return {
        open() {
            if (dialog.open) return;
            Object.assign(
                settings,
                readSettings(get().accountStorage),
                readGroup(get().accountStorage, lastGroup(get().accountStorage)),
                {
                    mode: 'mock',
                    directive: '',
                },
            );
            el('allow').checked = el('confirm').checked = false;
            dirty = false;
            wipe();
            el('saved').textContent = '';
            el('live').open = true;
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
                                ? '可用（需设置 API Key）'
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
            dialog.querySelector('.ua-scroll').scrollTop = 0;
            fit();
        },
        dispose() {
            wipe();
            checking?.abort(new Fault('stop'));
            listeners.forEach((off) => off());
            viewport?.removeEventListener('resize', fit);
            session.close();
            dialog.remove();
        },
    };
}
