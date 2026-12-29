"""两个仅绑定回环的假服务，供一次性空白 ST 的浏览器集成测试使用。"""
import json
import secrets
import threading
from contextlib import ExitStack, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# 浏览器路由只放行本轮创建的确切地址。
allowed = set()
mixed = [f'{prefix} {i:03d}' for i in range(159) for prefix in [
    ['plain-v1','【中文】星河','[test] Mini (fast)','（日本語）雨','🎬 组/A+B','<b>纯文本</b>','👩‍🚀/a:b@c'][i%7]]]
mixed.append(' 【特别组】[JP] 月の船 (MiXeD) 👩‍🚀 +/V2  ')
rows = [{'id':item} for item in mixed]
rows[-1]['context_length']=65536
rows += [{'id':mixed[0]}, {'id':None}, {'id':'  '}, {'id':'a\nb'}, {'id':'x'*513}, {'id':'Bearer fixture'}]



@contextmanager
def provider(index):
    model = mixed[-1] if index==1 else '【手填】夜空 [Test] (試作) 🌙'
    dummy = secrets.token_hex(12)
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def respond(self, value, status=200):
            data = json.dumps(value).encode()
            self.send_response(status)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def receive(self, body):
            # 仅断言本次随机生成的测试标识与端口对应，不记录头或标识。
            correct = self.headers.get('Authorization') == 'Bearer ' + dummy
            requests.append((self.path, correct, body))
            if not correct:
                self.respond({'error': {'code': 'invalid_api_key'}}, 401)
            return correct

        def do_GET(self):
            if self.receive(None):
                if index == 2:
                    return self.respond({'error': {'message': 'no listing'}}, 403)
                if self.path.endswith('?cursor=page2'):
                    self.respond({'data':rows[80:],'total':len(rows)})
                else:
                    self.respond({'data':rows[:80],'next_cursor':'page2','total':len(rows)})

        def do_POST(self):
            data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            if self.receive(data):
                self.respond({'choices': [{'message': {'role': 'assistant', 'content': f'第{index}组的虚构回复。'},
                                            'finish_reason': 'stop' if index == 1 else 'length'}]})

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as httpd:
        url = f'http://127.0.0.1:{httpd.server_port}/test{index}/v1'
        routes = {url + '/chat/completions', url + '/models', url + '/models?cursor=page2'}
        allowed.update(routes)
        worker = threading.Thread(target=httpd.serve_forever, daemon=True)
        worker.start()
        try:
            yield url, dummy, model, requests
        finally:
            allowed.difference_update(routes)
            httpd.shutdown()
            worker.join()


def verify_live(page, ui, action, trial, main_requests):
    before = len(main_requests)
    main = """()=>{const c=lab.get(),o=c.chatCompletionSettings;
        return [c.mainApi,o.chat_completion_source,o.openai_model,o.openai_max_context,
          o.openai_max_tokens,o.squash_system_messages,c.getPresetManager('openai').getSelectedPresetName()]}"""
    original = page.evaluate(main)
    with ExitStack() as stack:
        providers = [stack.enter_context(provider(i)) for i in (1, 2)]
        action.click()
        assert ui('mode').input_value() == 'mock'
        ui('mode').select_option('live')
        for i, (url, dummy, model, requests) in enumerate(providers, 1):
            ui('group').select_option(str(i))
            ui('base').fill(url)
            page.set_viewport_size({'width':375,'height':667})
            assert ui('list').is_visible() and ui('list').is_disabled()
            assert not ui('advanced').evaluate('x=>x.open')
            if i==1:
                ui('refresh').tap()
                assert not requests and len(main_requests)==before
                assert 'API Key' in ui('detail').text_content()
                print('缺 Key 已阻断，无回落')
            ui('key').tap()
            assert ui('key').evaluate('e=>e===document.activeElement && e.type==="password"')
            page.keyboard.insert_text(dummy)
            assert ui('key').input_value()==dummy
            ui('reveal').tap()
            assert ui('key').get_attribute('type')=='text'
            ui('reveal').tap()
            assert ui('key').get_attribute('type')=='password'
            assert not ui('context').input_value() and not ui('model').input_value()
            page.set_viewport_size({'width':375,'height':380})
            ui('key').tap()
            assert ui('key').evaluate('e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight}')
            assert page.locator('dialog[open]').count()==1
            page.set_viewport_size({'width':375,'height':667})
            ui('refresh').tap()
            page.wait_for_function("!document.querySelector('#uactor-panel [data-id=refresh]').disabled")
            expected_gets = [(f'/test{i}/v1/models', True, None)]
            if i==1: expected_gets.append(('/test1/v1/models?cursor=page2',True,None))
            assert requests==expected_gets
            assert not ui('key').input_value()
            assert '已保存' in ui('key').get_attribute('placeholder')
            if i == 1:
                assert ui('list').evaluate('e=>Array.from(e.options).slice(1).map(o=>o.value)') == mixed
                assert not ui('list').locator('b').count()
                note=ui('connectionNote').text_content()
                for label in ['原始 166','重复 1','无效 5','可选 160','控制字符','疑似凭据']:
                    assert label in note,note
                assert 'fixture' not in note
                ui('search').fill('mixed')
                assert ui('list').locator('option').count()==2
                ui('list').select_option(model)
                assert ui('context').input_value()=='65536'
                ui('search').fill('')
                ui('list').select_option(mixed[1])
                assert ui('context').input_value()==''
                ui('size').select_option('131072')
                assert ui('context').input_value()=='131072'
                ui('list').select_option(model)
                assert ui('context').input_value()=='65536'
                print('两页模型列表、逐项原值、搜索、元数据、快捷选项与换模型通过',note)
                assert ui('list').input_value()==model
            else:
                assert '403' in ui('detail').text_content()
                ui('model').fill(model)
                assert ui("model").input_value() == model
                ui('save').tap()
                assert '已保存' in ui('saved').text_content()
                ui('close').tap()
                action.tap()
                ui('mode').select_option('live')
                assert ui('model').input_value()==model and ui('context').input_value()==''
                ui('allow').check()
                ui('trial').tap()
                assert '请填写该模型支持的上下文长度' in page.locator('#uactor-panel .ua-error').text_content()
                assert ui('generate').is_disabled() and requests==expected_gets
                print('未知窗口保存重开、就地提示和发送阻断通过')
                page.evaluate("()=>{lab.c.chat[2].mes='另一个虚构场景 RAW0 RAW3 纸船'}")
            ui('context').fill('32000')
            ui('maxTokens').fill(str(780+i))
            ui('advanced').locator('summary').tap()
            ui('timeoutSec').fill('120')
            if i==1: ui('merge').check()
            ui('save').tap()
            assert '已保存' in ui('notice').text_content()
            ui('summary').tap()
            assert model in ui('summary').text_content() and '已保存' in ui('summary').text_content()
            ui('close').tap()
            action.tap()
            ui('mode').select_option('live')
            assert ui('group').input_value()==str(i)
            assert ui('model').input_value()==model and ui('context').input_value()=='32000'
            assert ui('maxTokens').input_value()==str(780+i) and ui('timeoutSec').input_value()=='120'
            assert not ui('key').input_value() and '已保存' in ui('key').get_attribute('placeholder')
            assert not page.evaluate('v=>JSON.stringify(localStorage).includes(v)',dummy)
            print('触摸输入、保存、重开及配置回读通过',i)
            ui('directive').fill(f'舞台指令{i}')
            trial()
            assert requests == expected_gets and ui('generate').is_disabled()
            assert model in ui('target').text_content() and url in ui('target').text_content()
            if i == 1:
                ui('confirm').check()
                ui('maxTokens').fill('792')
                assert ui('generate').is_disabled() and ui('preview').is_hidden()
                ui('maxTokens').fill('781')
                trial()
                page.set_viewport_size({'width': 375, 'height': 667})
                assert page.locator('#uactor-panel .ua-scroll').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
                page.set_viewport_size({'width': 1024, 'height': 850})
            raw = json.loads(ui('raw').text_content())
            final = json.loads(ui('final').text_content())
            # 按原位置逐一复原合并结果，在正文层验证每段顺序和边界。
            source = raw + [{'role':'system','content':final[-1]['content'].split('仅扮演 夏苇')[-1]}]
            source[-1]['content'] = '仅扮演 夏苇' + source[-1]['content']
            expected = []
            for m in source:
                if i == 1 and expected and m['role'] == expected[-1]['role'] == 'system' and 'name' not in m and 'name' not in expected[-1]:
                    expected[-1]['content'] += '\n' + m['content']
                else:
                    expected.append(dict(m))
            assert final == expected
            assert ('另一个虚构场景' in str(final)) == (i == 2)
            assert f'舞台指令{i}' in final[-1]['content']
            assert dummy not in page.locator('#uactor-panel').text_content()
            ui('confirm').check()
            ui('generate').click()
            page.wait_for_function("document.querySelector('#uactor-panel [data-id=stop]').disabled")
            assert len(requests) == len(expected_gets)+1
            assert requests[-1] == (f'/test{i}/v1/chat/completions', True,
                                   dict(model=model, messages=final, max_tokens=780+i, stream=False))
            assert ui('draft').input_value() == f'第{i}组的虚构回复。'
            assert ui('partial').is_visible() == (i == 2)
            assert ui('reroll').is_disabled() and not ui('confirm').is_checked()
            assert page.evaluate(main) == original and len(main_requests) == before
            print(f'组 {i} 宿主→假服务，试算 {len(raw)} 条，定稿 {len(final)} 条。凭据归属、全文顺序、参数及单次请求通过')
        ui('draft').fill('虚构的手改候选')
        page.evaluate("""()=>{const input=document.querySelector('#file_form_input');
            const files=new DataTransfer();files.items.add(new File(['虚构'],'example.txt'));input.files=files.files;}""")
        ui('adopt').click()
        assert '附件' in ui('notice').text_content() and not page.locator('#send_textarea').input_value()
        page.evaluate("""()=>{document.querySelector('#file_form_input').value='';
          const area=document.createElement('textarea');area.id='curEditTextarea';document.body.append(area)}""")
        ui('adopt').click()
        assert '编辑' in ui('notice').text_content() and not page.locator('#send_textarea').input_value()
        page.evaluate("()=>document.querySelector('#curEditTextarea').remove()")
        ui('adopt').click()
        assert page.locator('#send_textarea').input_value() == '虚构的手改候选'
        assert len(main_requests) == before and page.evaluate('lab.c.chat.length') == 4
        page.evaluate("()=>lab.reset()")
        action.click()
        assert ui('mode').input_value() == 'mock' and not ui('directive').input_value()
        ui('mode').select_option('live')
        ui('group').select_option('1')
        assert ui('model').input_value() == mixed[-1]
        ui('group').select_option('2')
        assert ui('model').input_value() == providers[1][2]
        assert [len(item[-1]) for item in providers]==[3,2]
        ui('key').fill('discard-me')
        ui('group').select_option('3')
        assert not ui('key').input_value()
        ui('key').fill('discard-me')
        ui('close').click()
        assert not ui('key').input_value()
        print('回填保护、仅手动采用、组配置回读和重新打开默认模拟通过')
