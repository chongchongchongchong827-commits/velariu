// 仅供全新、断开模型的测试酒馆使用。生产入口不会加载。
async () => {
    const st = await import('/script.js');
    const wi = await import('/scripts/world-info.js');
    const ai = await import('/scripts/openai.js');
    const { regex_placement: placement, getRegexedString } = await import('/scripts/extensions/regex/engine.js');
    const get = () => SillyTavern.getContext();
    st.changeMainAPI('openai');
    st.setUserName('夏苇', {toastPersonaNameChange:false});
    const card = {name:'陈舟', avatar:'studio.png', chat:'lab', description:'C_CARD', personality:'认真', scenario:'档案室', mes_example:'', first_mes:'开场', data:{extensions:{world:'角色书'}}};
    const id = get().characters.push(card)-1;
    st.setCharacterId(id);
    st.setCharacterName(card.name);
    const c = get();
    Object.assign(c.powerUserSettings,{persona_description:'U_PERSONA',persona_description_position:0,persona_description_lorebook:'人设书'});
    Object.assign(c.chatMetadata,{world_info:'聊天书',note_interval:1,note_position:1,note_depth:1,note_role:0});
    document.querySelector('#extension_floating_prompt').value='NOTE_SAMPLE';
    wi.selected_world_info.push('全局书');
    const o = c.chatCompletionSettings;
    Object.assign(o,{openai_max_context:4096, openai_max_tokens:600, stream_openai:false, squash_system_messages:false, impersonation_prompt:'ACT_AS_{{user}}'});
    const order = ai.promptManager.getPromptOrderForCharacter(ai.promptManager.activeCharacter);
    for(const [identifier,trigger] of [['A_FIRST',[]],['B_NORMAL',['normal']],['C_ACT',['impersonate']],['D_QUIET',['quiet']],['E_LAST',[]]]) {
        o.prompts.push({identifier, role:'system',content:identifier,name:identifier,system_prompt:false,injection_position:0,injection_trigger:trigger});
        order.push({identifier,enabled:true});
    }
    c.extensionSettings.regex = ['USER_INPUT','AI_OUTPUT','WORLD_INFO','USER_INPUT'].map((name,i)=>({
        id:'lab'+i,scriptName:name,findRegex:'/RAW'+i+'/g',replaceString:'DONE'+i,trimStrings:[],
        placement:[placement[name]],disabled:false,markdownOnly:i===3,promptOnly:i!==3,substituteRegex:0
    }));
    const msg = (mes,is_user=false,is_system=false)=>({name:is_user?c.name1:card.name,mes,is_user,is_system,extra:{},swipe_id:0});
    c.chat.splice(0,c.chat.length,msg('开场 {{user}}'),msg('HIDDEN_LINE',false,true),msg('RAW0 RAW3 纸船',true),msg('RAW1 {{user}}'));
    c.setExtensionPrompt('lab_inject','INJECT_{{char}}',1,2,false,0);
    c.setExtensionPrompt('baibai_book_memory_history','OLD_MEMORY',1,9999,false,0);
    c.setExtensionPrompt('baibai_book_memory_state','STATE_SAMPLE',1,1,false,0);
    c.setExtensionPrompt('baibai_book_time_tag','TIME_SAMPLE',1,0,false,0);
    globalThis.STBaiBaiBook={apiVersion:1,getSnapshot:()=>({coverage:{complete:false,missingAiFloors:[3]}})};
    st.setOnlineStatus('local-test');
    globalThis.lab={st,ai,wi,c,get,msg,log:[],async generate(type,dry) {
        const result={type,dry,events:[]};
        const hooks=[];
        for (const key of ['GENERATION_STARTED','GENERATION_AFTER_COMMANDS','WORLD_INFO_ACTIVATED','CHAT_COMPLETION_PROMPT_READY','GENERATE_AFTER_DATA','CHAT_COMPLETION_SETTINGS_READY']) {
            const fn = (data, eventDryRun) => {
                result.events.push(key);
                // 宿主可能在非试算期间穿插计数试算，保留事件轨迹但只比较同类消息。
                if(key==='GENERATE_AFTER_DATA' && eventDryRun===dry) result.prompt=structuredClone(data.prompt);
            };
            c.eventSource.on(c.eventTypes[key],fn);
            hooks.push(()=>c.eventSource.removeListener(c.eventTypes[key],fn));
        }
        try {
            st.setOnlineStatus('local-test');
            await c.generate(type,{automatic_trigger:true,quiet_prompt:type==='quiet'?'QUIET_CONTROL':''},dry);
            result.error=ai.promptManager.error || '';
        } finally {hooks.forEach(off=>off());}
        return result;
    }};
    return {display:getRegexedString('RAW0 RAW3',1,{isMarkdown:true}),template:wi.newWorldInfoEntryTemplate, order:order.map(x=>x.identifier)};
}
