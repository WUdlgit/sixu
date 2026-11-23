import { ChangeSet, EditorState, Text } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";

export interface Article { id: number; path: string; version: string; text: string }

// CodeMirror counts one UTF-16 position per line break. Disk text may use two.
export class SourceEditor {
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

  constructor(parent: HTMLElement, readonly article: Article, refresh: (docChanged: boolean) => void, save: () => void) {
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
          if (update.docChanged) this.changes = this.changes.compose(update.changes);
          if (update.docChanged || update.selectionSet) refresh(update.docChanged);
        }),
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
  markSaved(result: Article, doc: Text) { this.saved = doc; this.savedBytesAsText = result.text; this.version = result.version; }
  undo() { undo(this.view); this.view.focus(); }
  headings() {
    const source = this.view.state.doc.toString();
    const found: {pos:number; title:string}[] = [];
    markdownLanguage.parser.parse(source).iterate({enter(node) {
      if (/^(ATX|Setext)Heading[1-6]$/.test(node.name)) {
        found.push({pos:node.from,title:source.slice(node.from,node.to).split("\n")[0]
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
