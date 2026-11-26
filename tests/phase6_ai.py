"""End-to-end AI acceptance against the release EXE. Real mode uses process environment only."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from websockets.sync.client import connect
from phase5_editor import WebView, wait

OLD = "小河上有雾。"
NEW = "河面起雾了。"
RAW = ("\ufeff# 小记\r\n"+OLD+"\n"+OLD+"\r\n尾声😀\n").encode()
EXPECTED = RAW[:RAW.rindex(OLD.encode())]+RAW[RAW.rindex(OLD.encode()):].replace(OLD.encode(),NEW.encode(),1)


class Model(BaseHTTPRequestHandler):
    def log_message(self,*_):
        pass

    def do_POST(self):
        body=json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        assert self.path=="/v1/chat/completions" and body["stream"]
        self.server.requests.append(body)
        prompt=body["messages"][-1]["content"].split("\n",1)[0]
        if prompt=="http-error":
            self.send_error(503)
            return
        self.send_response(200)
        self.send_header("Content-Type","text/event-stream")
        self.end_headers()
        def delta(s):
            data=json.dumps({"choices":[{"delta":{"content":s}}]},ensure_ascii=False)
            # Split inside a Chinese character as well as across SSE events.
            for value in ("data: "+data+"\r\n\r\n").encode():
                self.wfile.write(bytes([value]))
            self.wfile.flush()
        try:
            if prompt in ("hold","hold edit","cancel","disconnect"):
                delta("片段")
                if prompt=="disconnect": return
                self.server.release.wait(timeout=12)
                delta("完成")
            else:
                delta(NEW[:2]);delta(NEW[2:])
            self.wfile.write(b"data: [DONE]\n\n")
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):
            pass


def run(exe, real):
    server=ThreadingHTTPServer(("127.0.0.1",0),Model)
    server.requests=[]
    server.release=threading.Event()
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        with tempfile.TemporaryDirectory(prefix="sixu-ai-",ignore_cleanup_errors=True) as td:
            root=Path(td);profile=root/"profile";files=profile/"articles";files.mkdir(parents=True)
            (profile/"writing.sqlite3").touch()
            (profile/"restore-report.json").write_text('{"format":1,"verified":true}')
            path=files/"短句.md";path.write_bytes(RAW)
            installed=root/"sixu-writer.exe";shutil.copyfile(exe,installed)
            with socket.socket() as sock:
                sock.bind(("127.0.0.1",0));port=sock.getsockname()[1]
            env=dict(os.environ,WEBVIEW2_USER_DATA_FOLDER=str(root/"webview"),
                     WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=f"--remote-debugging-port={port}")
            if not real:
                env.update(SIXU_AI_BASE_URL=f"http://127.0.0.1:{server.server_port}/v1",
                           SIXU_AI_MODEL="fixture",SIXU_AI_API_KEY="fixture")
            proc=subprocess.Popen([installed,"--restored-workspace",profile],env=env)
            try:
                opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
                def endpoint():
                    tabs=json.load(opener.open(f"http://127.0.0.1:{port}/json/list",timeout=1))
                    return next((t["webSocketDebuggerUrl"] for t in tabs if t.get("type")=="page" and "tauri.localhost" in t["url"]),None)
                with connect(wait(endpoint),proxy=None) as ws:
                    p=WebView(ws)
                    p.open_article("短句.md")
                    wait(lambda:p.js("!!document.querySelector('.cm-content')"))
                    if not p.js("Boolean(document.querySelector('section[aria-label=\"讨论窗格内容\"]'))"):
                        p.js("document.querySelector('button[aria-label=\"添加并排窗格\"]').click()")
                        wait(lambda:p.js("document.querySelectorAll('.pane-add-item').length > 0"))
                        p.js("[...document.querySelectorAll('.pane-add-item')].find(b=>b.textContent.includes('讨论')).click()")
                    wait(lambda:p.js("!!document.querySelector('section[aria-label=\"讨论窗格内容\"] textarea')"))
                    status="document.querySelector('section[aria-label=\"讨论窗格内容\"] [role=status]').textContent"
                    def until(text,timeout=20):
                        end=time.monotonic()+timeout
                        while time.monotonic()<end:
                            value=p.js(status)
                            if text in value:return
                            if value not in ("","正在连接","生成中","修改待确认","正在应用"):raise AssertionError(value)
                            time.sleep(.1)
                        raise AssertionError(f"timeout: {p.js(status)}")
                    def send(prompt,edit=False):
                        p.js("(()=>{const e=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,"+json.dumps(prompt)+");e.dispatchEvent(new Event('input',{bubbles:true}))})()")
                        p.button("生成选区修改" if edit else "发送问题（附当前正文）")
                    def select():
                        p.js("document.querySelector('.cm-content').focus()")
                        p.key("Home","Home",36,2)
                        p.key("ArrowDown","ArrowDown",40);p.key("ArrowDown","ArrowDown",40)
                        p.key("Home","Home",36);p.key("End","End",35,8)
                        assert p.js("getSelection().toString()")==OLD
                    def counts():
                        with closing(sqlite3.connect(profile/"writing.sqlite3")) as db:
                            return db.execute("select count(*) from message").fetchone()[0]
                    if not real:
                        # Exercise the public desktop IPC against this disposable restored workspace.
                        def invoke(command, **args):
                            return p.js(f"window.__TAURI_INTERNALS__.invoke({json.dumps(command)}, {json.dumps(args)})")
                        text_file = root / "示例.txt"
                        text_file.write_text("引用素材😀", encoding="utf-16")
                        assert invoke("extract_file_text", path=str(text_file)) == {
                            "text":"引用素材😀", "origin":str(text_file)}
                        if (Path(os.environ["ProgramFiles"]) / "Git/mingw64/bin/pdftotext.exe").is_file():
                            pdf = root / "示例.pdf"
                            # Build a one-page text-layer PDF with valid cross-reference offsets.
                            stream = b"BT /F1 12 Tf 20 50 Td (Citation fixture) Tj ET"
                            objects = [
                                b"<< /Type /Catalog /Pages 2 0 R >>",
                                b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
                                b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
                                b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
                            ]
                            data = bytearray(b"%PDF-1.4\n")
                            offsets = []
                            for index, obj in enumerate(objects, 1):
                                offsets.append(len(data))
                                data.extend(b"%d 0 obj\n" % index + obj + b"\nendobj\n")
                            start = len(data)
                            data.extend(b"xref\n0 6\n0000000000 65535 f \n")
                            for offset in offsets:
                                data.extend(b"%010d 00000 n \n" % offset)
                            data.extend(b"trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n%d\n%%%%EOF\n" % start)
                            pdf.write_bytes(data)
                            assert invoke("extract_file_text", path=str(pdf))["text"].strip() == "Citation fixture"
                        if os.environ.get("SIXU_QA_PUBLIC_WEB") == "1":
                            assert "Example Domain" in invoke("fetch_url_text", url="https://example.com/")["text"]
                        try:
                            invoke("fetch_url_text", url="http://127.0.0.1")
                        except RuntimeError as error:
                            assert "PUBLIC_URL_REQUIRED" in str(error)
                        else:
                            raise AssertionError("本机地址应返回可回退的错误")
                        article = invoke("list_articles")[0]["id"]
                        memory = invoke("save_memory", body="简短", enabled=True)
                        template = invoke("save_prompt", name="校订", body="保留引文", scene="edit")
                        assert invoke("list_memories") == [{"id":memory,"body":"简短","enabled":True}]
                        assert invoke("list_prompts")[0]["id"] == template
                        request = dict(id="test-template", article=article, mode="edit", prompt="test", context=OLD,
                                       includeMemories=True, promptId=template)
                        callback = p.js("window.__TAURI_INTERNALS__.transformCallback(()=>{})")
                        reply = invoke("stream_ai", request=request, progress=f"__CHANNEL__:{callback}")
                        assert reply["text"] == NEW and reply["discussion"] is None
                        system = server.requests[-1]["messages"][0]["content"]
                        assert "简短" in system and "保留引文" in system
                        invoke("save_resume_state", path="独立续写.md", cursorUtf16=3, scrollTop=24.5)
                        assert invoke("get_resume_state",path="独立续写.md") == {"path":"独立续写.md","cursorUtf16":3,"scrollTop":24.5}
                        assert len(invoke("search_workspace",query=OLD,scope="article")) == 2
                        assert invoke("list_all_sources") == []
                        assert invoke("batch_link_sources",articleId=article,sourceIds=[]) == 0
                        invoke("delete_memory",id=memory)
                        invoke("delete_prompt",id=template)
                        send("hold")
                        wait(lambda:p.js("document.querySelector('pre[aria-label=\"流式回复\"]')?.textContent")== "片段")
                        server.release.set();until("讨论已保存")
                        send("second");until("讨论已保存")
                        assert counts()==4
                        history=server.requests[-1]["messages"]
                        assert any(m["role"]=="assistant" and m["content"]=="片段完成" for m in history)
                        server.release.clear();send("cancel")
                        wait(lambda:p.js("document.querySelector('pre[aria-label=\"流式回复\"]')?.textContent")=="片段")
                        p.button("停止生成");until("已停止");server.release.set()
                        for prompt,error in [("disconnect","断开"),("http-error","503")]:
                            send(prompt);until(error)
                        assert counts()==4
                        select();before=hashlib.sha256(path.read_bytes()).digest()
                        send("reject",True);until("修改待确认")
                        p.button("拒绝修改")
                        assert hashlib.sha256(path.read_bytes()).digest()==before
                        select();server.release.clear();send("hold edit",True)
                        wait(lambda:p.js("document.querySelector('pre[aria-label=\"流式回复\"]')?.textContent")=="片段")
                        p.js("document.querySelector('.cm-content').focus()")
                        p.call("Input.insertText",text="手改")
                        server.release.set();until("修改待确认")
                        p.button("接受修改");until("原文已变化")
                        assert path.read_bytes()==RAW and p.js("document.querySelector('.cm-content').innerText.includes('手改')")
                        p.open_article("短句.md");p.button("放弃修改")
                        wait(lambda:not p.js("document.querySelector('.cm-content').innerText.includes('手改')"))
                        select();send("stale disk",True);until("修改待确认")
                        path.write_bytes(b"external");p.button("接受修改")
                        until("请重新打开");assert path.read_bytes()==b"external"
                        path.write_bytes(RAW)
                    select()
                    send("把选区替换为“河面起雾了。”，只返回这句话，不加引号或说明。",True)
                    until("修改待确认",120)
                    candidate=p.js("[...document.querySelectorAll('section[aria-label=\"修改预览\"] pre')].at(-1).textContent")
                    assert candidate==NEW,repr(candidate)
                    p.button("接受修改");until("已应用并保存")
                    assert path.read_bytes()==EXPECTED
                    if not real:
                        # Keep this walk-through on the real shell and the isolated model.
                        send("摘录测试");until("讨论已保存")
                        for begin,end in [(0,2),(2,4)]:
                            p.js(f"""(()=>{{
                              const el=[...document.querySelectorAll('[data-role=assistant] .idea-text')].at(-1);
                              const r=document.createRange();r.setStart(el.firstChild,{begin});r.setEnd(el.firstChild,{end});
                              const s=getSelection();s.removeAllRanges();s.addRange(r);
                              el.dispatchEvent(new MouseEvent('mouseup',{{bubbles:true}}));
                            }})()""")
                            p.button("存为素材")
                            wait(lambda:len(invoke("list_all_sources"))==1+begin//2)
                            wait(lambda:p.js(status)=="已保存为素材")
                        p.js("document.querySelector('.discussion-composer summary').click()")
                        wait(lambda:p.js("document.querySelectorAll('.discussion-composer fieldset input').length===2"))
                        p.js("document.querySelectorAll('.discussion-composer fieldset input').forEach(e=>e.click())")
                        send("对照两份资料");until("讨论已保存")
                        assert server.requests[-1]["messages"][-1]["content"].count("参考素材 #")==2
                        p.js("document.querySelector('button[aria-label=搜索]').click()")
                        p.js(f"""(()=>{{const el=document.querySelector('section[aria-label=全局搜索] input');
                          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,{json.dumps(NEW)});
                          el.dispatchEvent(new Event('input',{{bubbles:true}}));}})()""")
                        wait(lambda:p.js("!!document.querySelector('section[aria-label=全局搜索] button')"))
                        p.js("document.querySelector('section[aria-label=全局搜索] button').click()")
                        wait(lambda:p.js("document.querySelector('[aria-label=状态栏]').textContent.includes('字')"))
                        if not p.js("!!document.querySelector('[aria-label=素材窗格内容]')"):
                            p.js("document.querySelector('button[aria-label=添加并排窗格]').click()")
                            wait(lambda:p.js("!!document.querySelector('.pane-add-item')"))
                            p.js("[...document.querySelectorAll('.pane-add-item')].find(b=>b.textContent.includes('素材')).click()")
                        p.button("+ 新增素材")
                        def fill(selector,value):
                            p.js(f"""(()=>{{const el=document.querySelector({json.dumps(selector)});
                              Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,{json.dumps(value)});
                              el.dispatchEvent(new Event('input',{{bubbles:true}}));}})()""")
                        fill('input[aria-label=素材来源]',str(text_file))
                        p.button("从链接或本地文件路径提取")
                        wait(lambda:p.js("document.querySelector('textarea[aria-label=素材正文]').value")=="引用素材😀")
                        p.button("保存素材")
                        wait(lambda:len(invoke("list_all_sources"))==3)
                        p.button("全部素材")
                        wait(lambda:p.js("document.querySelectorAll('[data-pane-kind=materials] input[type=checkbox]').length===3"))
                        p.js("document.querySelectorAll('[data-pane-kind=materials] input[type=checkbox]').forEach(e=>e.click())")
                        p.button("将所选 3 项关联到本文")
                        wait(lambda:p.js("document.querySelector('[data-pane-kind=materials]').innerText.includes('新增 0 个关联')"))
                        p.js("document.querySelector('button[aria-label=设置]').click()")
                        p.js("document.querySelector('dialog[open] details summary').click()")
                        fill("dialog[open] details textarea","每句话尽量简短")
                        p.button("保存条目")
                        wait(lambda:len(invoke("list_memories"))==1)
                        p.js("document.querySelector('dialog[open] button[aria-label=关闭]').click()")
                        p.js("document.querySelector('.cm-content').focus()")
                        p.key("End","End",35,2)
                        wait(lambda:invoke("get_resume_state")["path"]=="短句.md" and invoke("get_resume_state")["cursorUtf16"]>0)
                        cursor=invoke("get_resume_state")["cursorUtf16"]
                        p.call("Page.reload")
                        wait(lambda:p.js("!!document.querySelector('.cm-content')"))
                        wait(lambda:p.js("document.querySelector('.cm-content').innerText.includes('河面起雾')"))
                        assert invoke("get_resume_state")["cursorUtf16"]==cursor
                        print("Passed material extraction, batch linking, memory management and reopening")
                        print("Passed reply excerpt capture, multi-source chat payload and workspace search")
                    print(("Real" if real else "Simulated")+" model: accepted only the second occurrence; surrounding bytes match.")
            finally:
                if proc.poll() is None:
                    proc.terminate();proc.wait(timeout=10)
                time.sleep(.5)
    finally:
        server.release.set();server.shutdown();server.server_close()


if __name__=="__main__":
    run(Path(sys.argv[1]).resolve(),"--real" in sys.argv[2:])
