import { EditorState } from "@codemirror/state";
import { countDocumentStats, SourceEditor } from "../src/editor/document";

function check(ok: boolean, message: string) {
  if (!ok) throw new Error(message);
}
const raw = "\uFEFF一😀\r\nlast line\n尾";
const article = {id: 1, path: "test.md", version: "original", text: raw};
const stats = countDocumentStats(raw);
check(stats.chineseWords === 2 && stats.englishWords === 2 && stats.characters === 14, "统计口径");
const editor = new SourceEditor(document.createElement("div"), article, () => {}, () => {});
const readonly = new SourceEditor(document.createElement("div"), article, () => {}, () => {}, [EditorState.readOnly.of(true)]);
try {
  check(!readonly.insertAtCursor("拒绝"), "只读保护");
  editor.view.dispatch({selection: {anchor: 1}});
  const stale = editor.captureTarget();
  editor.view.dispatch({selection: {anchor: 3}});
  check(!editor.insertAtCursor("拒绝", stale), "光标已移动");
  check(editor.insertAtCursor("引\r\n文"), "有效插入");
  check(editor.serialize() === raw.replace("😀", "😀引\r\n文"), "BOM 与混合换行");
  editor.undo();
  check(editor.serialize() === raw, "撤销逐字节还原");
  for (const kind of ["source", "answer"] as const) {
    editor.view.dispatch({selection: {anchor: 1}});
    check(editor.insertAtCursor("甲\n乙", editor.captureTarget(), {kind, origin: "来源\n示例"}), "引用插入");
    const label = kind === "source" ? "素材出处" : "AI 回答出处";
    check(editor.serialize() === raw.replace("一", "一\r\n\r\n> 甲\r\n> 乙\r\n>\r\n> —— " + label + "：来源 示例\r\n\r\n"), "引用块与出处");
    editor.undo();
    check(editor.serialize() === raw, "整块撤销");
  }
  editor.view.dispatch({selection: {anchor: 0, head: 1}});
  check(!editor.insertAtCursor("拒绝"), "禁止覆盖选区");
} finally {
  readonly.view.destroy();
  editor.view.destroy();
}
