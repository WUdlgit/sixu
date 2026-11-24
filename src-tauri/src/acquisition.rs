use reqwest::{header, redirect::Policy, Client, Url};
use serde::Serialize;
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    net::{IpAddr, ToSocketAddrs},
    os::windows::process::CommandExt,
    path::{Component, Path, PathBuf, Prefix},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const LIMIT: usize = 4 * 1024 * 1024;
const PDF_LIMIT: u64 = 32 * 1024 * 1024;
type Result<T> = std::result::Result<T, &'static str>;

#[derive(Serialize)]
pub struct Extracted {
    text: String,
    origin: String,
}

fn decode(bytes: &[u8]) -> Result<String> {
    let text = if bytes.starts_with(&[0xff, 0xfe]) || bytes.starts_with(&[0xfe, 0xff]) {
        let le = bytes[0] == 0xff;
        if bytes.len() % 2 != 0 {
            return Err("UNSUPPORTED_ENCODING");
        }
        let units = bytes[2..]
            .chunks_exact(2)
            .map(|p| {
                if le {
                    u16::from_le_bytes([p[0], p[1]])
                } else {
                    u16::from_be_bytes([p[0], p[1]])
                }
            })
            .collect::<Vec<_>>();
        String::from_utf16(&units).map_err(|_| "UNSUPPORTED_ENCODING")?
    } else {
        std::str::from_utf8(bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes))
            .map_err(|_| "UNSUPPORTED_ENCODING")?
            .to_owned()
    };
    if text.contains('\0') {
        return Err("UNSUPPORTED_ENCODING");
    }
    if text.trim().is_empty() {
        return Err("NO_TEXT");
    }
    Ok(text)
}

// Use private temporary handles. Never interpolate a URL, path or page text into shell code.
fn convert(mut command: Command, input: File) -> Result<String> {
    let mut output = tempfile::tempfile().map_err(|_| "EXTRACTION_FAILED")?;
    let mut child = command
        .creation_flags(0x08000000)
        .stdin(input)
        .stdout(output.try_clone().map_err(|_| "EXTRACTION_FAILED")?)
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "CONVERTER_UNAVAILABLE")?;
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        let too_large = output
            .metadata()
            .map(|m| m.len() > LIMIT as u64)
            .unwrap_or(true);
        if too_large || Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(if too_large { "TOO_LARGE" } else { "TIMEOUT" });
        }
        match child.try_wait() {
            Ok(Some(s)) if s.success() => break,
            Ok(Some(_)) => return Err("EXTRACTION_FAILED"),
            Ok(None) => std::thread::sleep(Duration::from_millis(25)),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("EXTRACTION_FAILED");
            }
        }
    }
    output
        .seek(SeekFrom::Start(0))
        .map_err(|_| "EXTRACTION_FAILED")?;
    read_text(output)
}

fn read_text(file: File) -> Result<String> {
    let mut bytes = Vec::new();
    file.take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "READ_FAILED")?;
    if bytes.len() > LIMIT {
        return Err("TOO_LARGE");
    }
    decode(&bytes)
}

fn html_text(html: String) -> Result<String> {
    use std::io::Write;
    let mut input = tempfile::tempfile().map_err(|_| "EXTRACTION_FAILED")?;
    input
        .write_all(html.as_bytes())
        .and_then(|_| input.seek(SeekFrom::Start(0)))
        .map_err(|_| "EXTRACTION_FAILED")?;
    let root = std::env::var_os("SystemRoot").ok_or("CONVERTER_UNAVAILABLE")?;
    let mut cmd =
        Command::new(PathBuf::from(root).join("System32/WindowsPowerShell/v1.0/powershell.exe"));
    cmd.args(["-NoProfile","-NonInteractive","-Command",
        "$ErrorActionPreference='Stop'; [Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); [Console]::Write([Windows.Data.Html.HtmlUtilities,Windows.Data.Html,ContentType=WindowsRuntime]::ConvertToText([Console]::In.ReadToEnd()))"]);
    convert(cmd, input)
}

fn extract_file(path: &Path) -> Result<Extracted> {
    if !path.is_absolute()
        || !matches!(path.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),Prefix::Disk(_)))
    {
        return Err("INVALID_PATH");
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "pdf" | "md" | "markdown" | "txt") {
        return Err("UNSUPPORTED_TYPE");
    }
    let file = File::open(path).map_err(|_| "READ_FAILED")?;
    let meta = file.metadata().map_err(|_| "READ_FAILED")?;
    if !meta.is_file() {
        return Err("INVALID_PATH");
    }
    let text = if ext == "pdf" {
        if meta.len() > PDF_LIMIT {
            return Err("TOO_LARGE");
        }
        let programs =
            PathBuf::from(std::env::var_os("ProgramFiles").ok_or("CONVERTER_UNAVAILABLE")?);
        let exe = [
            "poppler/Library/bin/pdftotext.exe",
            "poppler/bin/pdftotext.exe",
            "Git/mingw64/bin/pdftotext.exe",
        ]
        .iter()
        .map(|p| programs.join(p))
        .find(|p| p.is_file())
        .ok_or("CONVERTER_UNAVAILABLE")?;
        let mut cmd = Command::new(exe);
        cmd.args(["-enc", "UTF-8", "-nopgbrk"]).arg(path).arg("-");
        convert(cmd, file)?
    } else {
        read_text(file)?
    };
    Ok(Extracted {
        text,
        origin: path.to_string_lossy().into_owned(),
    })
}
#[tauri::command]
pub async fn extract_file_text(path: PathBuf) -> Result<Extracted> {
    tauri::async_runtime::spawn_blocking(move || extract_file(&path))
        .await
        .map_err(|_| "EXTRACTION_FAILED")?
}

fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let [a, b, c, _] = v.octets();
            !(v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_documentation()
                || a == 0
                || a >= 224
                || (a == 100 && (64..128).contains(&b))
                || (a == 198 && matches!(b, 18 | 19))
                || (a == 192 && ((b == 0 && c == 0) || (b == 88 && c == 99))))
        }
        IpAddr::V6(v) => {
            let s = v.segments();
            (s[0] & 0xe000) == 0x2000
                && s[0] != 0x2002
                && !(s[0] == 0x2001 && (s[1] < 0x200 || s[1] == 0xdb8))
                && s[0] != 0x3fff
        }
    }
}
async fn fetch(raw: &str, allowed: fn(IpAddr) -> bool) -> Result<Extracted> {
    let mut url = Url::parse(raw).map_err(|_| "INVALID_URL")?;
    for _ in 0..6 {
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err("INVALID_URL");
        }
        let host = url
            .host_str()
            .ok_or("INVALID_URL")?
            .trim_matches(['[', ']'])
            .to_owned();
        let dns = host.clone();
        let port = url.port_or_known_default().ok_or("INVALID_URL")?;
        let addresses = tauri::async_runtime::spawn_blocking(move || {
            (dns.as_str(), port)
                .to_socket_addrs()
                .map(|a| a.collect::<Vec<_>>())
        })
        .await
        .map_err(|_| "FETCH_FAILED")?
        .map_err(|_| "FETCH_FAILED")?;
        if addresses.is_empty() || addresses.iter().any(|a| !allowed(a.ip())) {
            return Err("PUBLIC_URL_REQUIRED");
        }
        let client = Client::builder()
            .no_proxy()
            .redirect(Policy::none())
            .resolve_to_addrs(&host, &addresses)
            .timeout(Duration::from_secs(12))
            .build()
            .map_err(|_| "FETCH_FAILED")?;
        let mut res = client
            .get(url.clone())
            .header(header::ACCEPT, "text/html, text/plain, text/markdown")
            .send()
            .await
            .map_err(|_| "FETCH_FAILED")?;
        if res.status().is_redirection() {
            url = url
                .join(
                    res.headers()
                        .get(header::LOCATION)
                        .and_then(|v| v.to_str().ok())
                        .ok_or("FETCH_FAILED")?,
                )
                .map_err(|_| "INVALID_URL")?;
            continue;
        }
        if !res.status().is_success() {
            return Err("FETCH_FAILED");
        }
        let mime = res
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .split(';')
            .next()
            .unwrap_or("")
            .trim()
            .to_ascii_lowercase();
        let html = matches!(mime.as_str(), "text/html" | "application/xhtml+xml");
        if !html && !matches!(mime.as_str(), "text/plain" | "text/markdown") {
            return Err("UNSUPPORTED_TYPE");
        }
        if res.content_length().is_some_and(|n| n > LIMIT as u64) {
            return Err("TOO_LARGE");
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = res.chunk().await.map_err(|_| "FETCH_FAILED")? {
            if bytes.len() + chunk.len() > LIMIT {
                return Err("TOO_LARGE");
            }
            bytes.extend_from_slice(&chunk);
        }
        let mut text = decode(&bytes)?;
        if html {
            text = tauri::async_runtime::spawn_blocking(move || html_text(text))
                .await
                .map_err(|_| "EXTRACTION_FAILED")??;
        }
        return Ok(Extracted {
            text,
            origin: url.to_string(),
        });
    }
    Err("TOO_MANY_REDIRECTS")
}
#[tauri::command]
pub async fn fetch_url_text(url: String) -> Result<Extracted> {
    tokio::time::timeout(Duration::from_secs(25), fetch(&url, public))
        .await
        .map_err(|_| "TIMEOUT")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn html_is_inert_visible_unicode_text() {
        let text=html_text("<head><title>hide</title></head><script>hide()</script><article><p>中文 &amp; 😀</p><p>下一段</p></article>".into()).unwrap();
        assert!(text.contains("中文 & 😀") && text.contains("下一段") && !text.contains("hide"));
    }
    #[test]
    fn local_formats_and_manual_fallback() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("草稿.md");
        std::fs::write(&p, b"\xef\xbb\xbf# title\r\n").unwrap();
        assert_eq!(extract_file(&p).unwrap().text, "# title\r\n");
        assert_eq!(decode(&[0xff, 0xfe, 0x2d, 0x4e]).unwrap(), "中");
        assert_eq!(decode(&[0xff]).unwrap_err(), "UNSUPPORTED_ENCODING");
        assert!(matches!(
            extract_file(&dir.path().join("file.exe")),
            Err("UNSUPPORTED_TYPE")
        ));
    }
    #[test]
    fn redirected_http_response_returns_visible_text_and_final_origin() {
        use std::io::Write;
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", server.local_addr().unwrap());
        std::thread::spawn(move || {
            for reply in ["HTTP/1.1 302 Found\r\nLocation: /story\r\nConnection: close\r\n\r\n",
                "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nConnection: close\r\n\r\n<p>中文 &amp; text</p>"] {
                let (mut stream,_) = server.accept().unwrap();
                let mut request=[0;2048];
                stream.read(&mut request).unwrap();
                stream.write_all(reply.as_bytes()).unwrap();
            }
        });
        let extracted = tauri::async_runtime::block_on(fetch(&url, |ip| ip.is_loopback())).unwrap();
        assert_eq!(extracted.origin, format!("{url}/story"));
        assert_eq!(extracted.text.trim(), "中文 & text");
    }
    #[test]
    fn rejects_private_destinations() {
        for ip in [
            "127.0.0.1",
            "::1",
            "::ffff:127.0.0.1",
            "169.254.169.254",
            "192.168.1.1",
            "100.64.0.1",
        ] {
            assert!(!public(ip.parse().unwrap()));
        }
        assert!(public("1.1.1.1".parse().unwrap()));
    }
}
