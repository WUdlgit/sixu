import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";

import { EditorHost } from "./editor/host";

function Host() {
  const [path, setPath] = useState("");
  const [result, setResult] = useState("");
  useEffect(() => {
    invoke<string>("data_directory").then(setPath).catch(error => setResult(String(error)));
  }, []);
  async function save() {
    try {
      await invoke("save_probe_setting");
      setResult("验收设置已保存");
    } catch (error) {
      setResult(String(error));
    }
  }
  return <><section aria-label="桌面壳验收"><h2>桌面壳验收</h2><p>{path}</p><button onClick={save}>写入验收设置</button><p role="status">{result}</p></section><EditorHost/></>;
}
createRoot(document.getElementById("root")!).render(<Host />);
