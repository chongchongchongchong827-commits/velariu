import { Fault } from './errors.js';

export function capabilities(c) {
    const hasEvents =
        c?.eventSource?.on &&
        c.eventSource.removeListener &&
        [
            'GENERATION_STARTED',
            'GENERATION_AFTER_COMMANDS',
            'CHAT_COMPLETION_PROMPT_READY',
            'GENERATE_AFTER_DATA',
            'CHAT_CHANGED',
        ].every((key) => c.eventTypes?.[key]);
    const checks = {
        聊天补全: c?.mainApi === 'openai',
        原生生成与忙碌检测: typeof c?.generate === 'function' && typeof c.isGenerating === 'function',
        试算与切档事件: !!hasEvents,
        预设管理: typeof c?.getPresetManager === 'function',
        身份宏: typeof c?.substituteParams === 'function',
    };
    return { checks, ok: Object.values(checks).every(Boolean), action: !!c?.actions?.register };
}
export function validate(c) {
    if (!capabilities(c).ok) throw new Fault('unsupported', '需要聊天补全、生成事件、宏及预设管理器。');
    if (c.groupId != null && c.groupId !== '') throw new Fault('unsupported', '本阶段仅支持单人聊天。');
    if (c.isGenerating()) throw new Fault('conflict', '宿主正在生成。');
    if (
        !c.name1?.trim() ||
        !c.name2?.trim() ||
        !c.characters?.[c.characterId] ||
        !c.powerUserSettings?.persona_description?.trim() ||
        !(c.getCurrentChatId?.() || c.chatId)
    )
        throw new Fault('identity', '请选择单人聊天，并填写当前人物身份、角色及 Persona 描述。');
}
// 保留在当前候选生命周期内的内存比较值。不写入存储、日志或网络。
export function revision(c, avatar = '') {
    const card = c.characters?.[c.characterId],
        meta = c.chatMetadata || {},
        p = c.powerUserSettings || {},
        o = c.chatCompletionSettings || {};
    const slot = Object.entries(c.extensionPrompts || {})
        .filter(([k]) => k.startsWith('baibai_book_'))
        .map(([k, s]) => [k, s.value, s.role, s.position, s.depth]);
    return JSON.stringify([
        c.mainApi,
        c.groupId,
        c.getCurrentChatId?.() || c.chatId,
        meta.integrity,
        meta.main_chat,
        meta.world_info,
        meta.note_prompt,
        meta.note_role,
        meta.note_depth,
        meta.note_interval,
        meta.note_position,
        c.characterId,
        card?.avatar,
        card?.chat,
        card?.description,
        card?.personality,
        card?.scenario,
        card?.data?.extensions?.world,
        card?.mes_example,
        card?.data?.system_prompt,
        card?.data?.post_history_instructions,
        c.name1,
        c.name2,
        avatar,
        p.persona_description,
        p.persona_description_lorebook,
        p.persona_description_position,
        p.persona_description_depth,
        p.persona_description_role,
        p.pin_examples,
        c.getPresetManager?.('openai')?.getSelectedPresetName?.(),
        o.chat_completion_source,
        o.openai_model,
        o.names_behavior,
        o.openai_max_context,
        o.openai_max_tokens,
        o.squash_system_messages,
        o.impersonation_prompt,
        o.prompt_order,
        o.prompts?.map((x) => [
            x.identifier,
            x.content,
            x.role,
            x.injection_trigger,
            x.injection_position,
            x.injection_depth,
            x.injection_order,
        ]),
        slot,
        c.chat?.map((m) => [
            m.name,
            m.is_user,
            m.is_system,
            m.swipe_id,
            m.swipes?.length,
            m.send_date,
            m.mes,
            m.extra?.bbs_omit,
        ]),
    ]);
}
export function subscribe(c, key, fn) {
    const event = c.eventTypes?.[key];
    if (!event) return () => {};
    c.eventSource.on(event, fn);
    return () => c.eventSource.removeListener(event, fn);
}
export function registerButton(c, open) {
    if (c.actions?.register) {
        const handle = c.actions.register('U-Actor:open', {
            place: 'input',
            label: '正文代演',
            icon: 'fa-clapperboard',
            run: open,
        });
        return () => handle.unregister();
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '代演';
    button.className = 'menu_button';
    button.title = '正文代演';
    button.addEventListener('click', open);
    (document.querySelector('#leftSendForm') || document.querySelector('#send_form') || document.body).append(
        button,
    );
    return () => button.remove();
}
