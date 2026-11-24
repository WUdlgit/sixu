"""Windows/WebView2 integration check. Only opens generated profiles and texts."""
import ctypes
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

import win32api
import win32gui
import win32process
from websockets.sync.client import connect


def wait(read):
    end = time.monotonic() + 15
    while time.monotonic() < end:
        try:
            value = read()
            if value:
                return value
        except OSError:
            pass
        time.sleep(.12)
    raise AssertionError(f"Timed out at {read.__code__.co_firstlineno}")


class WebView:
    def __init__(self, ws):
        self.ws = ws
        self.sequence = 0

    def call(self, method, **params):
        self.sequence += 1
        self.ws.send(json.dumps(dict(id=self.sequence, method=method, params=params)))
        while True:
            msg=json.loads(self.ws.recv(timeout=8))
            if msg.get("id")==self.sequence:
                if "error" in msg: raise RuntimeError(msg["error"])
                return msg["result"]

    def js(self, expression):
        result=self.call("Runtime.evaluate",expression=expression,returnByValue=True,awaitPromise=True)
        if "exceptionDetails" in result: raise RuntimeError(result["exceptionDetails"])
        return result["result"].get("value")

    def button(self, title):
        selector=f"[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==={json.dumps(title)} && !b.disabled)"
        wait(lambda:self.js(f"Boolean({selector})"))
        self.js(f"{selector}.click()")

    def open_article(self, rel_path):
        self.js("(()=>{const t=[...document.querySelectorAll('button[role=tab]')].find(b=>b.textContent.trim()==='文稿');if(t && t.getAttribute('aria-selected')!=='true')t.click();})()")
        selector=f"[...document.querySelectorAll('.article-item')].find(b=>b.querySelector('.article-item-path')?.textContent==={json.dumps(rel_path)} && !b.disabled)"
        wait(lambda:self.js(f"Boolean({selector})"))
        self.js(f"{selector}.click()")

    def create_article(self, rel_path):
        self.js("(()=>{const t=[...document.querySelectorAll('button[role=tab]')].find(b=>b.textContent.trim()==='文稿');if(t && t.getAttribute('aria-selected')!=='true')t.click();})()")
        if not self.js("Boolean(document.querySelector('input[aria-label=\"新文稿路径\"]'))"):
            wait(lambda:self.js("Boolean(document.querySelector('button[aria-label=\"新建文稿\"]:not(:disabled)'))"))
            self.js("document.querySelector('button[aria-label=\"新建文稿\"]').click()")
        wait(lambda:self.js("Boolean(document.querySelector('input[aria-label=\"新文稿路径\"]'))"))
        self.js("(()=>{const e=document.querySelector('input[aria-label=\"新文稿路径\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,"+json.dumps(rel_path)+");e.dispatchEvent(new Event('input',{bubbles:true}))})()")
        self.button("新建")

    def open_outline_tab(self):
        self.button("大纲")
        wait(lambda:self.js("Boolean(document.querySelector('.outline-list'))"))

    def click_heading(self, title):
        selector=f"[...document.querySelectorAll('.outline-item')].find(b=>b.querySelector('.outline-title')?.textContent==={json.dumps(title)})"
        wait(lambda:self.js(f"Boolean({selector})"))
        self.js(f"{selector}.click()")

    def key(self, key, code, vk, modifiers=0):
        for typ in ("rawKeyDown","keyUp"):
            self.call("Input.dispatchKeyEvent",type=typ,key=key,code=code,windowsVirtualKeyCode=vk,modifiers=modifiers)


def handles(pid):
    found=[]
    def add(hwnd,_):
        if win32process.GetWindowThreadProcessId(hwnd)[1]==pid: found.append(hwnd)
        return True
    win32gui.EnumWindows(add,None)
    return found


def tray_quit(pid):
    tray=wait(lambda:next((h for h in handles(pid) if win32gui.GetClassName(h)=="tray_icon_app"),None))
    win32gui.PostMessage(tray,6002,0,0x205)
    popup=wait(lambda:next((h for h in handles(pid) if win32gui.GetClassName(h)=="#32768" and win32gui.IsWindowVisible(h)),None))
    menu=win32gui.SendMessage(popup,0x1e1,0,0)
    for index in range(win32gui.GetMenuItemCount(menu)):
        text=ctypes.create_unicode_buffer(256)
        ctypes.windll.user32.GetMenuStringW(menu,index,text,256,0x400)
        if text.value=="退出思序写作":
            command=win32gui.GetMenuItemID(menu,index)
            win32gui.PostMessage(tray,0x1f,0,0)
            win32gui.PostMessage(tray,0x111,command,0)
            return
    raise AssertionError("missing quit menu")


def native_pinyin(page, hwnd):
    # Send ordinary virtual keys through Windows, with a foreground check before every key.
    # Windows IME generates the composition events and commits its own candidate.
    win32gui.ShowWindow(hwnd,9)
    if win32gui.GetForegroundWindow()!=hwnd:
        page.call("Page.bringToFront")
        # A click on this window's caption counts as user input for Windows foreground rules.
        previous=win32api.GetCursorPos()
        win32gui.SetWindowPos(hwnd,-1,0,0,0,0,0x13)
        try:
            left,top,right,_=win32gui.GetWindowRect(hwnd)
            point=((left+right)//2,top+15)
            hit=win32gui.WindowFromPoint(point)
            if ctypes.windll.user32.GetAncestor(hit,2)!=hwnd:
                raise RuntimeError("测试窗口被遮挡，未发送鼠标输入")
            win32api.SetCursorPos(point)
            win32api.mouse_event(2,0,0)
            win32api.mouse_event(4,0,0)
        finally:
            win32api.SetCursorPos(previous)
            win32gui.SetWindowPos(hwnd,-2,0,0,0,0,0x13)
        wait(lambda:win32gui.GetForegroundWindow()==hwnd)
    page.js("document.querySelector('.cm-content').focus()")
    def type_key(vk):
        if win32gui.GetForegroundWindow()!=hwnd: raise RuntimeError("测试窗口失去前台焦点，停止键入")
        win32api.keybd_event(vk,0,0,0)
        win32api.keybd_event(vk,0,2,0)
        time.sleep(.10)
    for trial in range(2):
        page.js("window.testImeLog=[]")
        for key in "NIHAO": type_key(ord(key))
        type_key(32)
        time.sleep(.3)
        events=page.js("window.testImeLog")
        if any(kind=="compositionend" and any(ord(c)>127 for c in data) for kind,data in events):
            committed=next(data for kind,data in reversed(events) if kind=="compositionend" and data)
            wait(lambda:page.js("document.querySelector('.cm-content').innerText").count(committed)==1)
            print("Windows IME committed",committed,flush=True)
            if trial: type_key(16)
            return
        if trial==0: type_key(16)
    type_key(16)
    raise AssertionError("Windows did not commit a Chinese candidate")


def verify(exe, native):
    # The test copy inherits normal user install-directory permissions for WebView2.
    with tempfile.TemporaryDirectory(prefix="sixu-editor-",ignore_cleanup_errors=True) as td:
        base=Path(td)
        local=base/"sixu-writer.exe"
        shutil.copyfile(exe,local)
        profile=base/"profile"
        files=profile/"articles"
        files.mkdir(parents=True)
        (profile/"writing.sqlite3").touch()
        (profile/"import-report.json").write_text('{"format":1,"verified":true}')
        source=files/"旧稿.md"
        raw="\ufeff# 第一章\r\n正文😀\n```md\r\n# 假标题\r\n```\n小结\r\n===\r\n".encode()
        source.write_bytes(raw)
        with socket.socket() as s:
            s.bind(("127.0.0.1",0))
            port=s.getsockname()[1]
        env=dict(os.environ,WEBVIEW2_USER_DATA_FOLDER=str(base/"webview"),
                 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port}")
        proc=subprocess.Popen([local,"--imported-workspace",profile],env=env)
        try:
            opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
            def target():
                if proc.poll() is not None: raise RuntimeError(f"应用提前退出 {proc.returncode}")
                tabs=json.load(opener.open(f"http://127.0.0.1:{port}/json/list",timeout=2))
                return next((t["webSocketDebuggerUrl"] for t in tabs if t["type"]=="page" and "tauri.localhost" in t["url"]),None)
            with connect(wait(target),proxy=None) as ws:
                p=WebView(ws)
                repo = Path(__file__).resolve().parents[1]
                kernel_test = subprocess.check_output(
                    [repo / "node_modules/@esbuild/win32-x64/esbuild.exe",
                     "tests/phase8_editor_kernel.ts", "--bundle", "--format=iife"],
                    cwd=repo, encoding="utf-8")
                p.js(kernel_test)
                p.open_article("旧稿.md")
                wait(lambda:p.js("!!document.querySelector('.cm-content')"))
                p.button("保存正文")
                wait(lambda:p.js("document.querySelector('section[aria-label=\"正文编辑\"] [role=status]').textContent==='已保存'"))
                assert source.read_bytes()==raw
                p.open_outline_tab()
                assert p.js("[...document.querySelectorAll('.outline-title')].some(e=>e.textContent==='第一章')")
                assert not p.js("[...document.querySelectorAll('.outline-title')].some(e=>e.textContent==='假标题')")
                p.click_heading("小结")
                p.key("End","End",35,8)
                wait(lambda:p.js("getSelection().toString()")== "小结")
                hwnd=wait(lambda:next((h for h in handles(proc.pid) if win32gui.GetWindowText(h)=="思序写作"),None))
                p.js("window.testImeLog=[];for(const k of ['compositionstart','compositionupdate','compositionend'])document.addEventListener(k,e=>window.testImeLog.push([k,e.data||'']),true)")
                if native:
                    native_pinyin(p,hwnd)
                    p.open_article("旧稿.md")
                    p.button("放弃修改")
                    wait(lambda:p.js("!document.querySelector('dialog').open"))
                p.js("document.querySelector('.cm-content').focus()")
                p.key("End","End",35,2)
                p.call("Input.imeSetComposition",text="temporary",selectionStart=9,selectionEnd=9)
                p.call("Input.imeSetComposition",text="",selectionStart=0,selectionEnd=0)
                wait(lambda:not p.js("document.querySelector('.cm-content').innerText.includes('temporary')"))
                p.call("Input.imeSetComposition",text="zhong",selectionStart=5,selectionEnd=5)
                p.call("Input.imeSetComposition",text="中文",selectionStart=2,selectionEnd=2)
                p.call("Input.insertText",text="中文")
                wait(lambda:p.js("document.querySelector('.cm-content').innerText.includes('中文')"))
                p.button("撤销")
                wait(lambda:not p.js("document.querySelector('.cm-content').innerText.includes('中文')"))
                p.call("Input.insertText",text="定稿")
                p.button("保存正文")
                wait(lambda:source.read_bytes()==raw+"定稿".encode())
                p.js("void(window.previousContent=document.querySelector('.cm-content'))")
                p.open_article("旧稿.md")
                wait(lambda:p.js("document.querySelector('.cm-content')!==window.previousContent && document.querySelector('.cm-content').innerText.includes('定稿') && !document.querySelector('.cm-content').closest('[inert]')"))
                p.js("document.querySelector('.cm-content').focus()")
                p.call("Input.insertText",text="待处理")
                wait(lambda:p.js("document.querySelector('.cm-content').innerText.includes('待处理') && document.querySelector('section[aria-label=\"正文编辑\"]').innerText.includes('未保存')"))
                win32gui.PostMessage(hwnd,0x10,0,0)
                wait(lambda:p.js("document.querySelector('dialog').open"))
                p.button("继续编辑")
                assert proc.poll() is None
                tray_quit(proc.pid)
                wait(lambda:p.js("document.querySelector('dialog').open"))
                p.key("Escape","Escape",27)
                wait(lambda:not p.js("document.querySelector('dialog').open"))
                assert p.js("document.querySelector('.cm-content').innerText.includes('待处理')")
                source.write_bytes("外部版本".encode())
                win32gui.PostMessage(hwnd,0x10,0,0)
                wait(lambda:p.js("document.querySelector('dialog').open"))
                p.button("保存并继续")
                wait(lambda:p.js("document.querySelector('section[aria-label=\"正文编辑\"] [role=status]').textContent.includes('修改')"))
                assert source.read_bytes()=="外部版本".encode() and proc.poll() is None
                p.create_article("新稿.md")
                p.button("放弃修改")
                wait(lambda:(files/"新稿.md").exists() and not p.js("document.querySelector('dialog').open"))
                p.js("document.querySelector('.cm-content').focus()")
                p.call("Input.insertText",text="关闭前保存")
                win32gui.PostMessage(hwnd,0x10,0,0)
                wait(lambda:p.js("document.querySelector('dialog').open"))
                p.button("保存并继续")
            assert proc.wait(timeout=10)==0
            assert (files/"新稿.md").read_text(encoding="utf8")=="关闭前保存"
            print("Passed byte roundtrip, headings, selection, IME composition, undo, reopen, close protection and conflicts")
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=10)
            time.sleep(1)


if __name__=="__main__":
    verify(Path(sys.argv[1]).resolve(), "--native-ime" in sys.argv[2:])
