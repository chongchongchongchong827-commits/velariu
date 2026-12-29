"""仅在本工程生成的临时 ST 副本中运行。禁止指向个人酒馆。"""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
import json, shutil, re
from live_host import allowed, verify_live
ROOT = Path(__file__).resolve().parents[1]
BASE = None
responses = []
def intercept(route):
    req = route.request
    path = urlsplit(req.url).path
    if not req.url.startswith(BASE + '/'):
        return route.abort()
    if path.startswith('/api/horde/'):
        return route.fulfill(json=[])
    if path == '/api/worldinfo/get':
        name = req.post_data_json['name']
        return route.fulfill(json={'entries':books.get(name, {})})
    if path == '/api/backends/chat-completions/generate':
        messages = req.post_data_json['messages']
        responses.append(messages)
        return route.fulfill(json={'choices':[{'message':{'role':'assistant','content':'隔离接收器的虚构回复。'},'finish_reason':'stop'}]})
    if path == "/api/provider-request/send" and req.post_data_json.get("url") in allowed:
        return route.continue_()
    if path.startswith(('/api/backends/', '/api/provider-request/', '/api/vectors/', '/api/openai/', '/api/transformers/', '/api/serpapi/', '/api/plugins/', '/api/translate/', '/proxy/')):
        return route.abort()
    if path.startswith(('/api/chats/save','/api/settings/save','/api/characters/edit','/api/stats/update','/api/worldinfo/edit')):
        return route.fulfill(json={'ok': True})
    return route.continue_()

books={}
def verify(base):
    global BASE
    BASE = base
    books.clear()
    responses.clear()
    with sync_playwright() as playwright:
        browser=playwright.chromium.launch(executable_path=shutil.which('chromium'),args=['--no-sandbox'])
        page=browser.new_page(has_touch=True,viewport={'width': 1024, 'height': 850}, service_workers='block')
        page.route('**/*', intercept)
        page.on('response',lambda r:print(r.status,urlsplit(r.url).path) if r.status>=500 else None)
        page.on('pageerror',lambda e:print('页面异常',str(e)[:100]))
        page.goto(BASE,wait_until='domcontentloaded',timeout=60000)
        page.wait_for_function('!!window.SillyTavern?.getContext')
        page.wait_for_function("""() => document.querySelector("dialog[open] .onboarding") || SillyTavern.getContext().eventSource.autoFireLastArgs.has('app_ready')""",timeout=50000)
        if page.locator('dialog[open] .onboarding').count():
            page.locator('dialog[open]:has(.onboarding) .popup-button-ok').first.click(timeout=3000)
        page.wait_for_function("SillyTavern.getContext().eventSource.autoFireLastArgs.has('app_ready')",timeout=20000)
        page.wait_for_timeout(1200)
        print('宿主就绪')
        f=page.evaluate((ROOT/'tests/fixture.js').read_text())
        print(f['display'],f['order'][-5:])
        for idx, (name,mark) in enumerate(zip(['全局书','聊天书','人设书','角色书'],['GLOBAL','CHAT','PERSONA','CHAR'])):
            books[name]={'0':{**f['template'],'uid':0,'constant':True,'content':'BOOK_'+mark,'position':0,'order':100+idx}}
        books['全局书']['1']={**f['template'],'uid':1,'constant':False,'key':['纸船'],'content':'FOUND_RAW2','position':1,'order':110}
        books['全局书']['2']={**f['template'],'uid':2,'constant':False,'key':['不应命中'],'content':'MISS_BOOK'}
        books['全局书']['3']={**f['template'],'uid':3,'constant':True,'triggers':['impersonate'],'content':'ONLY_U'}
        page.wait_for_timeout(1200)
        print(page.evaluate("()=>[lab.c.getPresetManager('openai').getSelectedPresetName(),!!document.querySelector('#uactor-panel'),lab.c.name1,lab.c.name2]"))
        def ui(key):
            return page.locator('#uactor-panel [data-id="'+key+'"]')
        action=page.locator('[data-action-id="U-Actor:open"]')
        action.click(timeout=5000)
        assert ui('version').text_content()=='v0.1.0-b.1'
        ui('check').tap()
        page.wait_for_function("!document.querySelector('#uactor-panel [data-id=check]').disabled")
        assert 'Git' in ui('updateDetail').text_content(),ui('updateDetail').text_content()
        assert ui('install').is_hidden()
        print('非 Git 安装检查通过')
        def trial():
            ui('allow').check()
            ui('trial').click()
            page.wait_for_function("document.querySelector('#uactor-panel [data-id=stop]').disabled")
            print(ui('notice').text_content(),ui('detail').text_content())
        assert f['display']=='RAW0 DONE3'
        before=page.evaluate("()=>lab.c.chat[0].mes")
        trial()
        assert before=='开场 {{user}}' and page.evaluate("()=>lab.c.chat[0].mes")=='开场 夏苇'
        assert ui('generate').is_disabled(), '首楼改写必须阻止使用旧快照'
        trial()
        raw=json.loads(ui('raw').text_content())
        final=json.loads(ui('final').text_content())
        assert len(final)==len(raw)+1 and final[:-1]==raw and '夏苇' in final[-1]['content']
        assert not responses
        assert json.loads(ui('memory').text_content())['coverage']=={'complete':False,'missingAiFloors':[3]}
        assert '剧组遗失' in ui('notice').text_content()
        assert 'BOOK_GLOBAL' in json.dumps(raw)
        print('宿主改写首楼，第一次安全失效。第二次取得',len(raw),'条，定稿',len(final),'条')
        for width,height in [(375,667),(390,844),(820,1180)]:
            page.set_viewport_size({'width':width,'height':height})
            page.wait_for_timeout(220)
            rect=page.locator('#uactor-panel').bounding_box()
            assert rect and rect['width']<=width and rect['height']<=height,rect
            assert page.locator('#uactor-panel .ua-scroll').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            print('布局',width,height,'通过')
        page.set_viewport_size({'width':1024,'height':850})
        page.evaluate("""()=>{document.querySelector('#uactor-panel [data-id=generate]').click();setTimeout(()=>document.querySelector('#uactor-panel [data-id=stop]').click(),50)}""")
        page.wait_for_timeout(940)
        print('停止结果',ui('notice').text_content())
        assert '导演叫停' in ui('notice').text_content() and not ui('draft').input_value()
        ui('generate').click()
        page.wait_for_function("document.querySelector('#uactor-panel textarea').value.length>0")
        assert '一致' in ui('notice').text_content()
        page.on('dialog',lambda dialog:dialog.accept())
        ui('reroll').click()
        page.wait_for_function("document.querySelector('#uactor-panel [data-id=count]').innerText.includes('重演 1')")
        ui('draft').fill('这是虚构的测试草稿。')
        page.evaluate("()=>document.querySelector('#send_textarea').value='原文'")
        ui('adopt').click()
        assert page.locator('#send_textarea').input_value()=='原文'
        page.evaluate("()=>document.querySelector('#send_textarea').value=''")
        ui('adopt').click()
        assert page.locator('#send_textarea').input_value()=='这是虚构的测试草稿。'
        assert not responses and page.evaluate("()=>lab.c.chat.length")==4
        print('停止、重演、编辑、保护已有草稿及仅回填通过')
        assert page.evaluate("()=>lab.c.getPresetManager('openai').getSelectedPresetName()")== 'Default'
        page.evaluate("""()=>{lab.base=structuredClone(lab.c.chat);
            lab.reset=()=>{lab.c.chat.splice(0,lab.c.chat.length,...structuredClone(lab.base));
            document.querySelector('#send_textarea').value=''; lab.st.setOnlineStatus('local-test')};
            lab.reset()}""")
        # 每次从相同的虚构楼层开始，非试算分支只到浏览器里的拦截路由。
        captured={}
        for mode,dry in [('impersonate',True),('normal',False),('impersonate',False),('quiet',False)]:
            page.evaluate("()=>lab.reset()")
            n=len(responses)
            result=page.evaluate("([type,dry])=>lab.generate(type,dry)",[mode,dry])
            messages=result['prompt']
            captured[mode,dry]=messages
            text='\n'.join(m['content'] for m in messages)
            print(mode,dry,len(messages),result['events'],len(responses)-n)
            assert not result['error']
            assert ('WORLD_INFO_ACTIVATED' in result['events'])== (not dry)
            assert ('CHAT_COMPLETION_SETTINGS_READY' in result['events'])== (not dry)
            assert len(responses)==n+int(not dry)
            if not dry: assert messages==responses[-1]
            for needle in ['BOOK_GLOBAL','BOOK_CHAT','BOOK_PERSONA','BOOK_CHAR','FOUND_DONE2','U_PERSONA','C_CARD','NOTE_SAMPLE','INJECT_陈舟','DONE0 RAW3','DONE1 夏苇','OLD_MEMORY','STATE_SAMPLE','TIME_SAMPLE']:
                assert text.count(needle)==1, (mode,needle)
            for needle in ['RAW0','RAW1','RAW2','DONE3','HIDDEN_LINE','MISS_BOOK']:
                assert needle not in text, (mode,needle)
            for target,needle in [('normal','B_NORMAL'),('impersonate','C_ACT'),('quiet','D_QUIET')]:
                assert (needle in text)==(mode==target)
                if mode==target: assert text.index('A_FIRST') < text.index(needle) < text.index('E_LAST')
            assert ('ACT_AS_夏苇' in text)==(mode=='impersonate')
            assert ('ONLY_U' in text)==(mode=='impersonate')
        assert raw==captured['impersonate',True]==captured['impersonate',False]
        print('固定配置下插件试算与宿主代演消息相等')
        page.evaluate("""()=>{lab.reset();lab.c.chatCompletionSettings.openai_max_context=1400;
          lab.c.chat.splice(1,0,lab.msg('OLD_CUT '+'很长的旧档。'.repeat(800),true));}""")
        cut=page.evaluate("()=>lab.generate('impersonate',true)")
        assert 'OLD_CUT' not in str(cut['prompt']) and 'DONE1' in str(cut['prompt'])
        print('历史预算裁剪通过')
        page.evaluate("""()=>{lab.reset();lab.c.chatCompletionSettings.openai_max_context=4096;
           lab.c.chatCompletionSettings.squash_system_messages=true;}""")
        dry=page.evaluate("()=>lab.generate('impersonate',true)")
        real=page.evaluate("()=>lab.generate('impersonate',false)")
        print('合并开关下试算、非试算消息条数',len(dry['prompt']),len(real['prompt']))
        assert dry['prompt']!=real['prompt']
        markers = re.compile(r'A_FIRST|C_ACT|E_LAST|BOOK_(?:GLOBAL|CHAT|PERSONA|CHAR)|FOUND_DONE2|ONLY_U|U_PERSONA|C_CARD|NOTE_SAMPLE|INJECT_陈舟|DONE0 RAW3|DONE1 夏苇|OLD_MEMORY|STATE_SAMPLE|TIME_SAMPLE|ACT_AS_夏苇')
        def ordered(result):
            return [(m['role'], marker) for m in result['prompt'] for marker in markers.findall(m['content'])]
        assert ordered(dry) == ordered(real) and len(ordered(dry)) == 19
        print('原生系统合并前后标记与角色顺序一致', [mark for _,mark in ordered(dry)])
        page.evaluate("""()=>{lab.reset();lab.c.chatCompletionSettings.squash_system_messages=false;}""")
        verify_live(page,ui,action,trial,responses)
        action.click()
        trial()
        ui('generate').click()
        page.wait_for_function("document.querySelector('#uactor-panel textarea').value.length>0")
        ui('draft').fill('这是一条隔离环境虚构台词。')
        ui('adopt').click()
        assert page.locator('#send_textarea').input_value()=='这是一条隔离环境虚构台词。'
        assert page.evaluate('lab.c.chat.length')==4
        page.locator('#send_but').click()
        page.wait_for_function("lab.c.chat.some(m=>m.is_user && m.mes==='这是一条隔离环境虚构台词。')")
        page.wait_for_function("!lab.c.isGenerating()")
        assert page.evaluate("lab.c.chat.filter(m=>m.is_user && !m.is_system && m.mes==='这是一条隔离环境虚构台词。').length===1")
        print('隔离原生发送按钮确认产生真实 user 数据结构')
        page.evaluate("""async()=>{const ext=await import('/scripts/extensions/third-party/U-Actor/index.js');ext.disable();}""")
        assert not action.count() and not page.locator('#uactor-panel').count()
        print('清理通过')
        browser.close()
