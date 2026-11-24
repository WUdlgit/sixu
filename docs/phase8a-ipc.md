# 阶段 8a · Eden 前端接口契约

适用于 sixu-desktop 的 Tauri v2 Release。前端通过 `invoke(command, args)` 调用。下表使用 TypeScript 记法描述 JSON。`?` 表示可省略，除 includeMemories 外，可选参数也接受 null。标识符为数据库整数，前端应使用安全整数。无返回内容的成功结果为 null。失败会 reject，业务错误字符串见各节，文件、SQLite 及 Tauri 参数反序列化错误沿用宿主错误文本。

## 检索

`search_workspace({query: string, scope?: Kind}) → Hit[]`。省略 scope 搜全部五类。按字面区分大小写，不去除首尾空白，接受引号、反斜杠、方括号、百分号、下划线。空串或不支持的范围返回 `INVALID_ARGUMENT`。每个非重叠匹配单独返回。搜索读取磁盘已保存正文，包括尚未登记的 Markdown 文件；首次登记前 articleId 为 null。库表搜索范围为素材正文、高亮引文、构思正文、讨论消息正文。

```ts
type Kind = "article" | "source" | "highlight" | "idea" | "message";
type Hit = {
  snippet: string;        // 命中前后各最多 32 个 Unicode 标量
  startChar: number; endChar: number;
  startUtf16: number; endUtf16: number;
} & (
  | { kind: "article"; articleId: number | null; path: string }
  | { kind: "source"; id: number; sourceId: number }
  | { kind: "highlight"; id: number; sourceId: number }
  | { kind: "idea"; id: number; articleId: number }
  | { kind: "message"; id: number; discussionId: number }
);
```

偏移从 0 开始，左闭右开，相对整条被搜字段。高亮命中的坐标相对 quote，定位素材时加上高亮自身的 startUtf16。正文坐标包含原文件 BOM 和原始换行；跳转 CodeMirror 时，取原文 `raw.slice(0, hit.startUtf16).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").length`。编辑器有未保存更改时，先核对当前文本。

## 素材库

| 命令 | 参数对象 | 成功返回 |
|---|---|---|
| list_all_sources | `{filter?: string, sort?: "time" | "origin"}` | `SourceRow[]` |
| batch_link_sources | `{articleId: number, sourceIds: number[]}` | 本次实际新增的关联数，完全重复或空数组为 0 |
| source_highlights_all | `{sourceId: number}` | `SourceHighlights` |

```ts
type SourceRow = {
  id: number; content: string; origin: string | null; createdMs: number | null;
  articleCount: number; highlightCount: number;
};
type SourceHighlights = {
  sourceId: number;
  articleIds: number[]; // 与这份素材有关联的文章
  highlights: {id: number; startUtf16: number; endUtf16: number; quote: string}[];
  ideaUses: {ideaId: number; articleId: number; highlightId: number}[];
};
```

filter 在正文、出处中做区分大小写的子串匹配。time 默认，按创建时间降序；旧库没有记录创建时间的素材返回 null，排在有时间的素材之后。时间单位为 Unix 毫秒。origin 按 SQLite NOCASE 升序，空值最后。高亮按素材中的起点再按 ID 排序。批量关联在同一个事务内，任意未知 ID 导致整批回滚。无效排序返回 `INVALID_ARGUMENT`，未知文章或素材返回 `ARTICLE_NOT_FOUND`、`SOURCE_NOT_FOUND`。

## Memory、Prompts 和 AI

| 命令 | 参数对象 | 成功返回 |
|---|---|---|
| list_memories | `{}` | `{id:number,body:string,enabled:boolean}[]` |
| save_memory | `{id?:number,body:string,enabled:boolean}` | 新增或更新后的 ID |
| delete_memory | `{id:number}` | null |
| list_prompts | `{}` | `{id:number,name:string,body:string,scene:"chat" | "edit"}[]` |
| save_prompt | `{id?:number,name:string,body:string,scene:"chat" | "edit"}` | 新增或更新后的 ID |
| delete_prompt | `{id:number}` | null |

列表按 ID 升序。省略 id 新建，提供 id 全量更新。空白正文、空白模板名和无效场景返回 `INVALID_ARGUMENT`。更新或删除未知记录返回 `NOT_FOUND`。

`stream_ai({ request, progress })` 保留阶段 6 的回包与 Channel。新字段放在 **request 内**。

```ts
type Request = {
  id: string; article: number; discussion?: number | null;
  mode: "chat" | "edit"; prompt: string; context: string;
  includeMemories?: boolean; // 可省略，默认 false；显式传布尔值
  promptId?: number | null;
};
type Progress = {kind:"ready"} | {kind:"delta", text:string};
type Reply = {text:string, discussion:number | null};
```

includeMemories 为 true 时，已启用条目按 ID 顺序追加到原 system 消息；指定模板随后追加。未选用时，原 system 文本、历史消息与用户消息拼装保持原样。模板缺失或场景不匹配在发出模型请求前返回 `PROMPT_UNAVAILABLE`。Chat 仍记录讨论，Edit 仍返回待确认文本。

## 续写状态与编辑器

| 命令 | 参数对象 | 成功返回 |
|---|---|---|
| save_resume_state | `{path:string,cursorUtf16:number,scrollTop:number}` | null |
| get_resume_state | `{path?:string}` | `{path:string,cursorUtf16:number,scrollTop:number} | null` |

path 相对活动工作区 articles，子目录用 / 分隔，沿用正文路径校验。cursorUtf16 是 CodeMirror 文档位置（非负 32 位整数），scrollTop 是非负有限像素数。非法滚动值返回 `INVALID_ARGUMENT`。每次成功保存都将该篇移到最近位置；分别为每个工作区保留 100 篇。省略 path 读取最近一篇，指定 path 查单篇，无记录为 null。恢复时前端应将旧光标和滚动值裁剪到当前文稿范围。

`countDocumentStats(text)` 返回 `{chineseWords, englishWords, words, characters}`。每个汉字计一个中文字，连续拉丁字母（含组合音标、词内撇号）计一个英文词，words 为两者之和。characters 按 Unicode 标量计数，含空白、数字和标点，跳过开头 BOM，CRLF 与 CR 各折算一个换行。输入为 Markdown 源码。

`editor.insertAtCursor(text, target?) → boolean` 同步执行。普通调用插入当前单光标；如需异步选取素材，先保存 `editor.captureTarget()`，再传作第二个参数。版本、编辑代次、文稿实例或选区变化时返回 false。空输入、非空选区、多选区、只读及 IME 组合期间均返回 false。成功时经过 CodeMirror 历史事务，Ctrl+Z 可撤销。持久化仍由现有保存命令处理磁盘版本冲突。

## 存储兼容

写作库从版本 1、2 事务升级至 3，为新素材登记创建时间。已经存在的旧素材不推算日期。备份容器沿用阶段 4 格式，本版识别写作库 1 至 3。升级后的工作区应使用本版或支持版本 3 的程序打开。记忆、模板与续写状态存入 settings.sqlite3；旧设置键保留。导入工作区沿用应用设置目录，恢复工作区沿用恢复目录中的设置库。

## 引用与素材采集补充

带出处插入可调用 `editor.insertAtCursor(text, target, {kind:"source", origin:"书名，第 12 页"})`。AI 回答使用 `kind:"answer"`，origin 可写讨论标题与消息编号。同步操作可将 target 传作 undefined；异步采集应先 captureTarget。引用正文、出处、段落边界合为一次可撤销事务。出处中的换行折叠为空格。空出处或空白引文返回 false。省略第三个参数沿用普通文本插入。

| IPC 命令 | 参数 | 成功结果 |
|---|---|---|
| fetch_url_text | `{url:string}`，公网 HTTP(S) 地址 | `{text:string, origin:string}`，origin 为最终网址 |
| extract_file_text | `{path:string}`，本机盘符绝对路径，扩展名 .md、.markdown、.txt 或 .pdf | `{text:string, origin:string}`，origin 为输入路径 |

命令只返回提取结果。调用方可预填素材草稿，再沿用现有素材保存接口。失败时保留原链接或文件出处及已有草稿，允许手动粘贴。将结果作为普通文本处理。HTML 经 Windows HtmlUtilities 转为可见文本，页面导航等也可能出现；依赖脚本加载的文章可能只有页面提示语。Markdown 返回可编辑源文本。网页及文本文件支持 UTF-8（可带 BOM）或带 BOM 的 UTF-16。抓取使用直连，每次重定向重新校验公网地址。整次请求限时 25 秒，输入网页、文本与提取结果各限 4 MiB。

PDF 输入最多 32 MiB，调用本机 Program Files 下 Poppler 或 Git for Windows 自带的 pdftotext（查找 poppler/Library/bin、poppler/bin、Git/mingw64/bin）。仅提取已有文字层，转换器执行限时 10 秒。应用安装包未捆绑转换器。

错误为 IPC reject 的字符串。INVALID_URL / PUBLIC_URL_REQUIRED / TOO_MANY_REDIRECTS 表示网址格式、目的地址或跳转次数不符合要求；INVALID_PATH / READ_FAILED 表示本地路径或读取失败；FETCH_FAILED 表示网络或 HTTP 失败；UNSUPPORTED_TYPE / UNSUPPORTED_ENCODING 表示格式或编码不支持；TOO_LARGE / TIMEOUT 表示超过资源限制；NO_TEXT 表示没有非空白文本；CONVERTER_UNAVAILABLE / EXTRACTION_FAILED 表示转换器缺失或转换失败。
