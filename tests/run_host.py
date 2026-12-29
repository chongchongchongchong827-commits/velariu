"""用固定上游提交构建一次性宿主。只接收源码仓库路径，不接受酒馆 URL。"""
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.request import ProxyHandler, build_opener

REF = "ee4bd4fd7bcafc58e35bbad0df2af8b8498859e4"
ROOT = Path(__file__).resolve().parents[1]


def prepare(folder, repo, port):
    archive = folder / 'host.tar'
    subprocess.run(['git', '-C', str(repo), 'archive', '--format=tar', '-o', str(archive), REF], check=True)
    subprocess.run(['tar','-xf',str(archive)], cwd=folder, check=True)
    subprocess.run(['npm','ci','--no-audit','--no-fund'],cwd=folder,check=True)
    config=(folder/'default/config.yaml').read_text()
    for key in ('autoDownload','autoUpdate'):
        config=config.replace(key+': true', key+': false')
    config=config.replace('browserLaunch:\n  # Open the browser automatically on server startup.\n  enabled: true',
                          'browserLaunch:\n  enabled: false')
    config=config.replace('\nport: 8000\n', f'\nport: {port}\n')
    if f'\nport: {port}\n' not in config or 'browserLaunch:\n  enabled: false' not in config:
        raise RuntimeError('宿主模板与固定版本不符，停止启动')
    (folder/'config.yaml').write_text(config)
    ext=folder/'public/scripts/extensions/third-party/U-Actor'
    ext.mkdir(parents=True)
    for name in ('manifest.json','index.js','style.css'):
        shutil.copy(ROOT/name,ext/name)
    shutil.copytree(ROOT/'src',ext/'src')


def main():
    if len(sys.argv)!=2:
        raise SystemExit('请提供包含固定提交的 SillyTavern 源码仓库路径。')
    with tempfile.TemporaryDirectory(prefix='uactor-lab-',dir=ROOT.parent) as tmp:
        folder=Path(tmp)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=sock.getsockname()[1]
        prepare(folder, Path(sys.argv[1]).resolve(), port)
        base=f'http://127.0.0.1:{port}'
        # 确认本次全新目录与临时服务器一一对应，不复用已有服务。
        marker=folder.name+'.txt'
        (folder/'public'/marker).write_text('隔离测试')
        http=build_opener(ProxyHandler({}))
        with (folder/'server.log').open('w') as log:
            server=subprocess.Popen(['node','server.js'],cwd=folder,stdout=log,stderr=log)
            try:
                for _ in range(240):
                    if server.poll() is not None:
                        raise RuntimeError('隔离服务器退出')
                    try:
                        with http.open(base+'/'+marker, timeout=2) as response:
                            if response.read().decode()=='隔离测试':
                                break
                    except OSError:
                        time.sleep(1)
                else:
                    raise RuntimeError('未能验证临时宿主')
                from host import verify
                verify(base)
            finally:
                server.terminate()
                try:
                    server.wait(timeout=6)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait()


if __name__=='__main__':
    main()
