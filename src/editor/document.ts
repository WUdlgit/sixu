import { ChangeSet, EditorState, Text, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";

export interface Article { id: number; path: string; version: string; text: string }
// Count Unicode scalars in logical editor text, including spaces and line breaks.
export function countDocumentStats(text: string) {
  const body = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const chineseWords = body.match(/\p{Script=Han}/gu)?.length ?? 0;
  const englishWords = body.match(/\p{Script=Latin}[\p{Script=Latin}\p{M}]*(['’]\p{Script=Latin}[\p{Script=Latin}\p{M}]*)*/gu)?.length ?? 0;
  return {chineseWords, englishWords, words: chineseWords + englishWords, characters: Array.from(body).length};
}
export interface Citation {
  kind: "source" | "answer";
  origin: string;
}
export interface HeadingItem { pos: number; level: number; title: string }

// CodeMirror counts one UTF-16 position per line break. Disk text may use two.
export interface EditTarget {
  editor: SourceEditor;
  generation: number;
  version: string;
  from: number;
  to: number;
  original: string;
}

export class SourceEditor {
  readonly sessionId = crypto.randomUUID();
  generation = 0;
  readonly view: EditorView;
  private readonly original: Text;
  private readonly offsets: number[] = [0];
  private readonly bom: string;
  private readonly body: string;
  private readonly newline: string;
  private changes: ChangeSet;
  private saved: Text;
  private savedBytesAsText: string;
  version: string;

  constructor(
    parent: HTMLElement,
    readonly article: Article,
    refresh: (docChanged: boolean) => void,
    save: () => void,
    extraExtensions: Extension[] = [],
  ) {
    this.version = article.version;
    this.savedBytesAsText = article.text;
    this.bom = article.text.startsWith("\uFEFF") ? "\uFEFF" : "";
    this.body = article.text.slice(this.bom.length);
    this.newline = this.body.match(/\r\n|\r|\n/)?.[0] ?? "\n";
    for (const match of this.body.matchAll(/\r\n|\r|\n/g)) {
      this.offsets.push(match.index! + match[0].length);
    }
    this.original = Text.of(this.body.split(/\r\n|\r|\n/));
    this.saved = this.original;
    this.changes = ChangeSet.empty(this.original.length);
    this.view = new EditorView({parent, state: EditorState.create({
      doc: this.original,
      extensions: [
        markdown(), history(),
        EditorView.contentAttributes.of({"aria-label":"Markdown 正文",spellcheck:"false"}),
        keymap.of([{key:"Mod-s", run: view => { if (!view.composing) save(); return true; }},
          ...historyKeymap, ...defaultKeymap]),
        EditorView.updateListener.of(update => {
          if (update.docChanged) { this.generation++; this.changes = this.changes.compose(update.changes); }
          if (update.docChanged || update.selectionSet) refresh(update.docChanged);
        }),
        ...extraExtensions,
      ],
    })});
  }
  get dirty() { return !this.saved.eq(this.view.state.doc); }
  private rawOffset(pos: number) {
    const line = this.original.lineAt(pos);
    return this.offsets[line.number - 1] + pos - line.from;
  }
  serialize() {
    if (!this.dirty) return this.savedBytesAsText;
    if (this.original.eq(this.view.state.doc)) return this.article.text;
    let output = this.bom, previous = 0;
    this.changes.iterChanges((from,to,_fromB,_toB,insert) => {
      output += this.body.slice(previous, this.rawOffset(from)) + insert.sliceString(0,insert.length,this.newline);
      previous = this.rawOffset(to);
    });
    return output + this.body.slice(previous);
  }
  captureTarget(): EditTarget {
    const {from,to}=this.view.state.selection.main;
    return {editor:this, generation:this.generation,version:this.version,from,to,original:this.view.state.sliceDoc(from,to)};
  }
  insertAtCursor(text: string, target: EditTarget = this.captureTarget(), citation?: Citation): boolean {
    const {state} = this.view;
    const current = state.selection.main;
    if (!text || this.view.composing || state.readOnly || !state.facet(EditorView.editable) ||
        target.editor !== this || target.version !== this.version || target.generation !== this.generation ||
        state.selection.ranges.length !== 1 || !current.empty ||
        current.from !== target.from || current.to !== target.to) return false;
    let insertion = text.replace(/\r\n?/g, "\n");
    if (citation) {
      const origin = citation.origin.replace(/\s+/gu, " ").trim();
      if (!origin || !text.trim()) return false;
      const label = citation.kind === "source" ? "素材出处" : "AI 回答出处";
      const quote = insertion.split("\n").map(line => line ? "> " + line : ">").join("\n");
      const before = state.sliceDoc(Math.max(0, current.from - 2), current.from);
      const after = state.sliceDoc(current.from, Math.min(state.doc.length, current.from + 2));
      const prefix = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
      const suffix = !after || after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
      insertion = prefix + quote + "\n>\n> —— " + label + "：" + origin + suffix;
    }
    this.view.dispatch(state.replaceSelection(insertion), {userEvent: "input.paste"});
    return true;
  }
  replacementText(target: EditTarget, replacement: string) {
    const raw=this.serialize();
    const body=raw.slice(this.bom.length);
    const starts=[this.bom.length];
    for(const match of body.matchAll(/\r\n|\r|\n/g)) starts.push(this.bom.length+match.index!+match[0].length);
    const offset=(pos:number)=>{
      const line=this.view.state.doc.lineAt(pos);
      return starts[line.number-1]+pos-line.from;
    };
    return raw.slice(0,offset(target.from))+replacement.replace(/\n/g,this.newline)+raw.slice(offset(target.to));
  }
  markSaved(result: Article, doc: Text) { this.saved = doc; this.savedBytesAsText = result.text; this.version = result.version; }
  updatePath(nextPath: string) { this.article.path = nextPath; }
  undo() { undo(this.view); this.view.focus(); }
  headings(): HeadingItem[] {
    const source = this.view.state.doc.toString();
    const found: HeadingItem[] = [];
    markdownLanguage.parser.parse(source).iterate({enter(node) {
      const match = /^(?:ATX|Setext)Heading([1-6])$/.exec(node.name);
      if (match) {
        found.push({pos:node.from, level:Number(match[1]), title:source.slice(node.from,node.to).split("\n")[0]
          .replace(/^ {0,3}#{1,6}(?:\s+|$)/,"").replace(/\s+#+\s*$/,"")});
        return false;
      }
    }});
    return found;
  }
  jump(pos:number) {
    this.view.dispatch({selection:{anchor:pos},effects:EditorView.scrollIntoView(pos)});
    this.view.focus();
  }
}
