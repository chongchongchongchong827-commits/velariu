import { Fault } from './errors.js';

export function guardComposer(doc = globalThis.document) {
    if (
        doc?.getElementById?.('file_form_input')?.files?.length ||
        doc?.querySelector?.(
            '#curEditTextarea, #chat textarea.edit_textarea, #chat .reasoning_edit_textarea, #file_form:not(.displayNone)',
        )
    )
        throw new Fault('pending', '附件和编辑内容均未改动。处理后请重试。');
}

export function fillDraft(text, field = document.getElementById('send_textarea')) {
    if (!field || field.disabled || field.readOnly || !field.isConnected)
        throw new Fault('unsupported', '原生输入框不可写。');
    guardComposer(field.ownerDocument);
    if (field.value !== '') throw new Fault('draft', '已有内容未作改动，包括空白字符。');
    if (!text.trim()) throw new Fault('blank', '请先编辑候选。');
    if (/(^|[\r\n|])\s*[\/／]|\{\{|\}\}/u.test(text))
        throw new Fault('unsafe', '为防止酒馆执行命令或宏，请移除相关片段。');
    field.value = text;
    field.dispatchEvent(new field.ownerDocument.defaultView.Event('input', { bubbles: true }));
}

export class Candidate {
    text = '';
    takes = 0;
    history = [];
    index = -1;
    get truncated() {
        return this.history[this.index]?.truncated || false;
    }
    select(index) {
        if (!this.history[index]) return;
        this.index = index;
        this.text = this.history[index].text;
    }
    edit(text) {
        if (this.history[this.index]) this.history[this.index].text = text;
        this.text = text;
    }
    update(text, retake, truncated = false) {
        if (!retake) this.history = [];
        this.history.push({ text, truncated });
        if (this.history.length > 5) this.history.shift();
        this.index = this.history.length - 1;
        this.text = text;
        this.takes = retake ? this.takes + 1 : 0;
        return this.takes === 10;
    }
    clear() {
        this.history = [];
        this.index = -1;
        this.text = '';
        this.takes = 0;
    }
}
