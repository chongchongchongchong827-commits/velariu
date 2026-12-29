import { Fault, describe } from './errors.js';
import { validate, revision, subscribe } from './host.js';
import { trial } from './context.js';
import { plan, request } from './request.js';
import { Candidate, fillDraft, guardComposer } from './draft.js';
import { complete, service, connection } from './provider.js';

const changes = [
    'CHAT_CHANGED',
    'CHAT_LOADED',
    'CHAT_DELETED',
    'CHAT_CREATED',
    'CHAT_RENAMED',
    'PERSONA_CHANGED',
    'PERSONA_UPDATED',
    'CHARACTER_EDITED',
    'CHARACTER_DELETED',
    'CHARACTER_RENAMED',
    'MESSAGE_SWIPED',
    'MESSAGE_SWIPE_DELETED',
    'MESSAGE_EDITED',
    'MESSAGE_UPDATED',
    'MESSAGE_DELETED',
    'MESSAGE_SENT',
    'MESSAGE_RECEIVED',
    'WORLDINFO_UPDATED',
    'WORLDINFO_SETTINGS_UPDATED',
    'OAI_PRESET_CHANGED_AFTER',
    'OAI_PRESET_SAVED',
    'CHATCOMPLETION_MODEL_CHANGED',
    'CHATCOMPLETION_SOURCE_CHANGED',
    'CONNECTION_PROFILE_LOADED',
    'SECRET_WRITTEN',
    'SECRET_DELETED',
    'SECRET_ROTATED',
    'SECRET_EDITED',
];

export class Session {
    task = null;
    preview = null;
    binding = null;
    candidate = new Candidate();
    hasCandidate = false;
    epoch = 0;
    closed = false;
    constructor({
        get,
        avatar = () => '',
        settings,
        modules = {},
        notify = () => {},
        receiver,
        timeout = 30000,
    }) {
        Object.assign(this, { get, avatar, settings, modules, notify, receiver, timeout });
        const c = get();
        this.off = changes.map((key) =>
            subscribe(c, key, () => {
                if (key.startsWith('SECRET_') && this.settings.mode !== 'live') return;
                if (/^(CHAT_|CHARACTER_|PERSONA_|MESSAGE_)/.test(key)) this.settings.directive = '';
                this.invalidate();
            }),
        );
        this.off.push(
            subscribe(c, 'GENERATION_STARTED', (_type, opts, dry) => {
                if (dry === true && opts?.signal === this.task?.controller.signal && this.task) return;
                if (!dry || this.task) this.invalidate('conflict');
            }),
        );
    }
    show(status, detail = '') {
        if (!this.closed)
            this.notify(
                typeof status === 'string' ? { text: status, detail, level: 'info' } : describe(status),
            );
    }
    signature() {
        const s = this.settings;
        const scripts = this.modules.engine?.getRegexScripts?.({ allowedOnly: true });
        return JSON.stringify([
            scripts?.map((x) => [
                x.id,
                x.disabled,
                x.placement,
                x.promptOnly,
                x.markdownOnly,
                x.findRegex,
                x.replaceString,
                x.trimStrings,
                x.substituteRegex,
                x.minDepth,
                x.maxDepth,
            ]),
            revision(this.get(), this.avatar()),
            s.mode,
            s.actor,
            s.bilingual,
            s.directive,
            s.group,
            s.base,
            s.model,
            s.context,
            s.maxTokens,
            s.timeoutSec,
            s.merge,
        ]);
    }
    injections() {
        return JSON.stringify(
            Object.entries(this.get().extensionPrompts || {}).map(([id, s]) => [
                id,
                s.value,
                s.role,
                s.position,
                s.depth,
                s.scan,
            ]),
        );
    }
    reset() {
        this.binding = null;
        this.preview = null;
        this.candidate.clear();
        this.hasCandidate = false;
    }
    invalidate(kind = 'changed', silent = false) {
        if (!this.task && !this.binding && !this.preview && !this.candidate.text) {
            if (!this.closed && !silent) this.notify(null);
            return;
        }
        this.epoch++;
        this.reset();
        this.task?.controller.abort(new Fault(kind));
        if (!silent) this.show(new Fault(kind));
    }
    stop() {
        if (!this.task) return;
        this.task.controller.abort(new Fault('stop'));
        this.show(new Fault('stop', '已作废结果。原生试算可能仍在运行，已发出的请求可能计费。'));
    }
    check(job) {
        job?.controller.signal.throwIfAborted();
        if (
            this.closed ||
            !this.binding ||
            (job && (job.epoch !== this.epoch || this.task !== job)) ||
            this.signature() !== this.binding ||
            (this.preview && this.preview.injections !== this.injections()) ||
            this.get().isGenerating()
        )
            throw new Fault('changed', '身份、原生首楼宏或上下文发生变化，请检查后重新试算。');
    }
    async run(op, confirmedPacket) {
        if (this.closed) return;
        if (this.task) return this.show(new Fault('busy'));
        const preparing = op === 'trial';
        const live = this.settings.mode === 'live';
        const deadline =
            live && !preparing ? (this.preview?.packet.target?.timeoutSec ?? 180) * 1000 : this.timeout;
        const job = { epoch: this.epoch, controller: new AbortController() };
        this.task = job;
        const signal = job.controller.signal;
        const timer = setTimeout(() => {
            if (!signal.aborted) {
                job.controller.abort(new Fault('timeout', '任务已过期，迟到的结果将被丢弃。'));
                this.show(signal.reason);
            }
        }, deadline);
        try {
            const c = this.get();
            validate(c);
            guardComposer();
            if (preparing) {
                if (live) service(c.providerRequests, connection(this.settings).base);
                this.preview = null;
                this.candidate.clear();
                this.hasCandidate = false;
                this.binding = this.signature();
                this.show('正在等待酒馆试算…');
                const capture = await trial(c, signal, this.modules);
                this.check(job);
                const packet = plan(c, capture.raw, this.settings);
                this.check(job);
                this.preview = Object.freeze({ ...capture, packet, injections: this.injections() });
                if (packet.budget?.余量 < 0)
                    return this.show(
                        new Fault(
                            'context',
                            '预计超出 ' + -packet.budget.余量 + ' 个词元。已保留预览并禁止发送，未删减剧情。',
                        ),
                    );
                const cv = capture.memory.coverage;
                this.show(
                    cv && (!cv.complete || cv.missingAiFloors.length)
                        ? new Fault('gap', '缺少摘要的楼号：' + (cv.missingAiFloors.join('、') || '未知'))
                        : '试算完成，请核对最终消息。',
                );
            } else {
                this.check(job);
                if (!this.preview)
                    throw new Fault('changed', '身份、原生首楼宏或上下文发生变化，请检查后重新试算。');
                const retake = op === 'retake';
                const packet = this.preview.packet;
                if (retake !== this.hasCandidate)
                    throw new Fault('config', '请使用当前候选对应的生成或重演操作。');
                if (live && (packet !== confirmedPacket || !packet.target))
                    throw new Fault('config', '请先核对目标和本次定稿，再确认发送。');
                if (packet.budget?.余量 < 0)
                    throw new Fault('context', '定稿和预留输出超过目标窗口，未发出。');
                this.show(
                    live ? '正在请求 U 位模型，停止后服务商仍可能计费。' : '本地模拟接收器正在核对消息…',
                );
                this.check(job);
                const result = live
                    ? await complete(c.providerRequests, packet, signal)
                    : {
                          text: await request(
                              packet,
                              signal,
                              retake ? this.candidate.takes + 1 : 0,
                              this.receiver,
                          ),
                      };
                this.check(job);
                this.hasCandidate = true;
                const ng = this.candidate.update(result.text, retake, result.truncated);
                this.show(
                    ng
                        ? new Fault('ng')
                        : result.truncated
                          ? new Fault('truncated')
                          : live
                            ? '已收到 U 位模型候选，可编辑后回填。'
                            : '模拟消息逐项一致，候选可编辑。',
                );
            }
        } catch (err) {
            if (this.epoch !== job.epoch) return;
            if (preparing || err?.kind === 'changed') {
                this.reset();
            }
            this.show(signal.aborted ? signal.reason : err);
        } finally {
            clearTimeout(timer);
            if (this.task === job) this.task = null;
            if (!this.closed) this.notify(null);
        }
    }
    adopt(field) {
        if (this.closed) return;
        if (this.task) return this.show(new Fault('busy'));
        try {
            this.check();
            fillDraft(this.candidate.text, field);
            this.settings.directive = '';
            this.invalidate('changed', true);
            this.show('已填入原生输入框，请检查后自行发送。');
            return true;
        } catch (err) {
            if (err.kind === 'changed') this.invalidate('changed', true);
            this.show(err);
            return false;
        }
    }
    close() {
        this.closed = true;
        this.invalidate('stop', true);
        this.off.splice(0).forEach((off) => off());
    }
}
