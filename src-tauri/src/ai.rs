use crate::{commands, workspace::Workspace};
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{sync::Mutex, time::Duration};
use tauri::{ipc::Channel, AppHandle, State};
use tokio::sync::oneshot;

#[derive(Default)]
pub struct Active(Mutex<Option<(String, oneshot::Sender<()>)>>);

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Chat,
    Edit,
}

#[derive(Deserialize)]
pub struct Request {
    id: String,
    article: Option<i64>,
    discussion: Option<i64>,
    mode: Mode,
    prompt: String,
    context: String,
    #[serde(default, rename = "includeMemories")]
    include_memories: bool,
    #[serde(rename = "promptId")]
    prompt_id: Option<i64>,
}
#[derive(Serialize, Clone)]
#[serde(tag = "kind", content = "text", rename_all = "snake_case")]
pub enum Progress {
    Ready,
    Delta(String),
}
#[derive(Serialize)]
pub struct Reply {
    text: String,
    discussion: Option<i64>,
}

struct Decoder {
    line: Vec<u8>,
    fields: Vec<String>,
    cr: bool,
    done: bool,
    event_bytes: usize,
}
impl Decoder {
    fn new() -> Self {
        Self {
            line: Vec::new(),
            fields: Vec::new(),
            cr: false,
            done: false,
            event_bytes: 0,
        }
    }
    fn feed(
        &mut self,
        chunk: &[u8],
        mut emit: impl FnMut(&str) -> Result<(), String>,
    ) -> Result<(), String> {
        for &byte in chunk {
            if self.done {
                break;
            }
            if self.cr && byte == b'\n' {
                self.cr = false;
                continue;
            }
            self.cr = byte == b'\r';
            if byte != b'\n' && byte != b'\r' {
                self.line.push(byte);
                if self.line.len() > 2 * 1024 * 1024 {
                    return Err("模型事件行过大".into());
                }
                continue;
            }
            let line = std::str::from_utf8(&self.line)
                .map_err(|_| "响应不是有效 UTF-8")?
                .trim_start_matches('\u{feff}');
            if line.is_empty() {
                if !self.fields.is_empty() {
                    let data = self.fields.join("\n");
                    self.fields.clear();
                    self.event_bytes = 0;
                    if data.trim() == "[DONE]" {
                        self.done = true;
                    } else {
                        let packet: Value =
                            serde_json::from_str(&data).map_err(|_| "模型流包含无效 JSON")?;
                        if packet.get("error").is_some() {
                            return Err("模型服务在生成时返回错误".into());
                        }
                        let choices = packet["choices"].as_array().ok_or("模型响应缺少 choices")?;
                        if let Some(choice) = choices.first() {
                            if matches!(choice["finish_reason"].as_str(),Some(reason) if reason!="stop")
                            {
                                return Err("模型输出未正常完成".into());
                            }
                            if let Some(content) = choice["delta"]["content"].as_str() {
                                if !content.is_empty() {
                                    emit(content)?;
                                }
                            }
                        }
                    }
                }
            } else if let Some(value) = line.strip_prefix("data:") {
                self.event_bytes += value.len() + 1;
                if self.event_bytes > 2 * 1024 * 1024 {
                    return Err("模型事件过大".into());
                }
                self.fields
                    .push(value.strip_prefix(' ').unwrap_or(value).into());
            }
            self.line.clear();
        }
        Ok(())
    }
}

async fn complete(
    config: crate::settings::Config,
    messages: Vec<Value>,
    progress: &Channel<Progress>,
) -> Result<String, String> {
    let base = config.base_url;
    let mut url = Url::parse(base.trim()).map_err(|_| "模型地址无效")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (url.scheme() == "http" && local))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("模型地址应为 HTTPS 或回环 HTTP 服务的基础路径".into());
    }
    let endpoint = format!("{}/chat/completions", url.path().trim_end_matches('/'));
    url.set_path(&endpoint);
    let model = config.model;
    if model.trim().is_empty() {
        return Err("尚未设置 SIXU_AI_MODEL".into());
    }
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|_| "无法初始化模型连接")?;
    let mut request = client
        .post(url)
        .header("Accept", "text/event-stream")
        .json(&json!({"model":model,"stream":true,"messages":messages}));
    if !config.key.is_empty() {
        request = request.bearer_auth(config.key);
    }
    let mut res = request.send().await.map_err(|_| "模型连接失败或超时")?;
    if !res.status().is_success() {
        return Err(format!("模型服务 HTTP {}", res.status().as_u16()));
    }
    let mut decoder = Decoder::new();
    let mut text = String::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| "模型响应中断")? {
        decoder.feed(&chunk, |delta| {
            if text.len() + delta.len() > 4 * 1024 * 1024 {
                return Err("模型回复超过长度限制".into());
            }
            text.push_str(delta);
            progress
                .send(Progress::Delta(delta.into()))
                .map_err(|_| "接收窗口已关闭".into())
        })?;
        if decoder.done {
            break;
        }
    }
    if !decoder.done {
        return Err("连接在流结束标记之前断开".into());
    }
    if text.trim().is_empty() {
        return Err("模型没有返回正文".into());
    }
    Ok(text)
}

fn history(
    w: &mut Workspace,
    article: Option<i64>,
    discussion: Option<i64>,
) -> Result<Vec<(i64, String, String)>, String> {
    let tx = w.transaction().map_err(|e| e.to_string())?;
    if let Some(article_id) = article {
        tx.query_row("SELECT id FROM article WHERE id=?", [article_id], |_| Ok(()))
            .map_err(|_| "文章不存在")?;
    }
    let Some(d) = discussion else {
        return Ok(vec![]);
    };
    if let Some(article_id) = article {
        tx.query_row(
            "SELECT 1 FROM article_discussion WHERE article=? AND discussion=?",
            [article_id, d],
            |_| Ok(()),
        )
        .map_err(|_| "讨论未关联本文")?;
    } else {
        tx.query_row("SELECT id FROM discussion WHERE id=?", [d], |_| Ok(()))
            .map_err(|_| "讨论不存在")?;
    }
    let mut q = tx
        .prepare("SELECT id,role,body FROM message WHERE discussion=? ORDER BY id")
        .map_err(|e| e.to_string())?;
    let rows = q
        .query_map([d], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
        .map_err(|e| e.to_string())?;
    rows.collect::<rusqlite::Result<_>>()
        .map_err(|e| e.to_string())
}

fn record(
    w: &mut Workspace,
    req: &Request,
    prior: Option<i64>,
    answer: &str,
) -> Result<i64, String> {
    let tx = w.transaction().map_err(|e| e.to_string())?;
    let write = || -> rusqlite::Result<i64> {
        let id = if let Some(id) = req.discussion {
            if let Some(article_id) = req.article {
                tx.query_row(
                    "SELECT 1 FROM article_discussion WHERE article=? AND discussion=?",
                    [article_id, id],
                    |_| Ok(()),
                )?;
            } else {
                tx.query_row("SELECT id FROM discussion WHERE id=?", [id], |_| Ok(()))?;
            }
            let last: Option<i64> = tx.query_row(
                "SELECT max(id) FROM message WHERE discussion=?",
                [id],
                |r| r.get(0),
            )?;
            if last != prior {
                return Err(rusqlite::Error::QueryReturnedNoRows);
            }
            id
        } else {
            let title: String = req.prompt.chars().take(40).collect();
            tx.execute("INSERT INTO discussion(title) VALUES(?)", [title])?;
            let id = tx.last_insert_rowid();
            if let Some(article_id) = req.article {
                tx.execute(
                    "INSERT INTO article_discussion VALUES(?,?)",
                    [article_id, id],
                )?;
            }
            id
        };
        for (role, body) in [("user", req.prompt.as_str()), ("assistant", answer)] {
            tx.execute(
                "INSERT INTO message(discussion,role,body) VALUES(?,?,?)",
                rusqlite::params![id, role, body],
            )?;
        }
        Ok(id)
    };
    let id = write().map_err(|e| format!("讨论已变化或无法写入：{e}"))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(id)
}

#[tauri::command]
pub fn cancel_ai(active: State<'_, Active>, id: String) -> Result<(), String> {
    let mut slot = active.0.lock().map_err(|_| "请求状态不可用")?;
    if slot.as_ref().is_some_and(|(key, _)| key == &id) {
        if let Some((_, stop)) = slot.take() {
            let _ = stop.send(());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn stream_ai(
    app: AppHandle,
    active: State<'_, Active>,
    request: Request,
    progress: Channel<Progress>,
) -> Result<Reply, String> {
    if request.prompt.trim().is_empty() {
        return Err("请填写问题或修改要求".into());
    }
    let root = commands::writing_root(&app);
    let rows = history(
        &mut Workspace::load(&root).map_err(|e| e.to_string())?,
        request.article,
        request.discussion,
    )?;
    let prior = rows.last().map(|r| r.0);
    let system = match request.mode {
        Mode::Chat if request.context.trim().is_empty() => {
            "你是中文写作助手，协助用户构思、探讨与打磨想法。"
        }
        Mode::Chat => "你是中文写作助手，结合用户提供的正文或参考资料回答问题。",
        Mode::Edit => {
            "根据要求改写选区。仅输出替换原文的 Markdown 文本，不添加解释或外层代码围栏。"
        }
    };
    let scene = if request.mode == Mode::Chat { "chat" } else { "edit" };
    let system = crate::preferences::system_text(&crate::settings::directory(&app),system,scene,request.include_memories,request.prompt_id)
        .map_err(|e| e.to_string())?;
    let mut messages = vec![json!({"role":"system","content":system})];
    if request.mode == Mode::Chat {
        for (_, role, body) in rows {
            let role = match role.as_str() {
                "system" | "assistant" => "assistant",
                "user" => "user",
                _ => continue,
            };
            messages.push(json!({"role":role,"content":body}));
        }
    }
    let user_content = if request.context.trim().is_empty() {
        request.prompt.clone()
    } else {
        format!("{}\n\n参考文本：\n{}", request.prompt, request.context)
    };
    messages.push(json!({"role":"user","content":user_content}));
    let config = crate::settings::effective(&app)?;
    let (stop, cancel) = oneshot::channel();
    {
        let mut slot = active.0.lock().map_err(|_| "请求状态不可用")?;
        if slot.is_some() {
            return Err("已有模型请求正在运行".into());
        }
        *slot = Some((request.id.clone(), stop));
    }
    let result=async{
 progress.send(Progress::Ready).map_err(|_|"接收窗口已关闭")?;
 tokio::select!{biased; _=cancel=>Err("已停止生成".into()), result=complete(config,messages,&progress)=>result}
 }.await;
    let mut slot = active.0.lock().map_err(|_| "请求状态不可用")?;
    if !slot.as_ref().is_some_and(|(key, _)| key == &request.id) {
        return Err("已停止生成".into());
    }
    slot.take();
    let text = result?;
    let discussion = if request.mode == Mode::Chat {
        Some(record(
            &mut Workspace::load(&root).map_err(|e| e.to_string())?,
            &request,
            prior,
            &text,
        )?)
    } else {
        None
    };
    Ok(Reply { text, discussion })
}

#[cfg(test)]
mod tests {
    use super::Decoder;

    #[test]
    fn parses_fragmented_unicode_and_event_boundaries() {
        let mut parser = Decoder::new();
        let wire="\u{feff}: keepalive\r\n\r\ndata: {\"choices\":\r\ndata: [{\"delta\":{\"content\":\"河😀\"}}]}\r\n\r\ndata: [DONE]\r\n\r\n";
        let mut received = String::new();
        for byte in wire.as_bytes().chunks(1) {
            parser
                .feed(byte, |text| {
                    received.push_str(text);
                    Ok(())
                })
                .unwrap();
        }
        assert_eq!(received, "河😀");
        assert!(parser.done);
    }

    #[test]
    fn malformed_events_and_partial_completions_do_not_succeed() {
        for wire in [
            "data: invalid\n\n",
            "data: {\"error\":{}}\n\n",
            "data: {\"choices\":[{\"finish_reason\":\"length\"}]}\n\n",
        ] {
            let mut parser = Decoder::new();
            assert!(parser.feed(wire.as_bytes(), |_| Ok(())).is_err());
            assert!(!parser.done);
        }
        let mut parser = Decoder::new();
        parser.feed(b"data: [DONE]\r", |_| Ok(())).unwrap();
        assert!(!parser.done);
    }
}
