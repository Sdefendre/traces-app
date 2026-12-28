import {
  ViewPlugin,
  Decoration,
  DecorationSet,
  EditorView,
  WidgetType,
} from '@codemirror/view';
import { RangeSetBuilder } from '@codemirror/state';
import { useVaultStore } from '@/stores/vault-store';
import { parseWikiLink } from '@/lib/wiki-link';
import { resolveWikiLink } from '@/lib/wiki-links';

const WIKI_LINK_RE = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;

function matchFenceOpen(line: string): { char: '`' | '~'; length: number } | null {
  const m = /^[ ]{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m) return null;
  const char = m[1][0] as '`' | '~';
  // CommonMark: backtick fence info strings cannot contain backticks (keeps ```code``` inline).
  if (char === '`' && m[2].includes('`')) return null;
  return { char, length: m[1].length };
}

function isFenceClose(line: string, fence: { char: '`' | '~'; length: number }): boolean {
  const m = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  return Boolean(m && m[1][0] === fence.char && m[1].length >= fence.length);
}

/** Return [start, end) character offsets of CommonMark inline backtick code spans on a line. */
function getInlineCodeRanges(text: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      i++;
      continue;
    }
    let ticks = 0;
    while (i + ticks < text.length && text[i + ticks] === '`') ticks++;

    // Scan forward for a matching run of the exact same length.
    let j = i + ticks;
    let closedAt = -1;
    while (j < text.length) {
      if (text[j] !== '`') {
        j++;
        continue;
      }
      let run = 0;
      while (j + run < text.length && text[j + run] === '`') run++;
      if (run === ticks) {
        closedAt = j + run;
        break;
      }
      j += run;
    }

    if (closedAt !== -1) {
      ranges.push([i, closedAt]);
      i = closedAt;
    } else {
      i += ticks;
    }
  }
  return ranges;
}

class WikiLinkWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly display: string,
    readonly resolved: boolean
  ) {
    super();
  }

  eq(other: WikiLinkWidget) {
    return (
      other.target === this.target &&
      other.display === this.display &&
      other.resolved === this.resolved
    );
  }

  toDOM() {
    const span = document.createElement('span');
    span.className = this.resolved ? 'cm-wiki-link' : 'cm-wiki-link is-unresolved';
    span.textContent = this.display;
    span.title = this.resolved
      ? `Open "${this.target}"`
      : `"${this.target}" does not exist yet — click to create it`;
    span.addEventListener('click', () => {
      window.dispatchEvent(
        new CustomEvent('traces:open-note', { detail: { target: this.target } })
      );
    });
    return span;
  }

  ignoreEvent() {
    return false;
  }
}

function buildDecorations(view: EditorView): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  const files = useVaultStore.getState().files;
  let activeFence: { char: '`' | '~'; length: number } | null = null;

  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const text = line.text;

    if (activeFence) {
      if (isFenceClose(text, activeFence)) {
        activeFence = null;
      }
      continue;
    }

    const opened = matchFenceOpen(text);
    if (opened) {
      activeFence = opened;
      continue;
    }

    const codeRanges = text.includes('`') ? getInlineCodeRanges(text) : [];
    let match: RegExpExecArray | null;
    const regex = new RegExp(WIKI_LINK_RE.source, WIKI_LINK_RE.flags);

    while ((match = regex.exec(text)) !== null) {
      const matchStart = match.index;
      const matchEnd = matchStart + match[0].length;
      if (codeRanges.some(([start, end]) => start < matchEnd && matchStart < end)) {
        continue;
      }

      const from = line.from + matchStart;
      const to = line.from + matchEnd;
      const { target, display } = parseWikiLink(match[0].slice(2, -2));

      // Don't replace if cursor is inside the link
      const sel = view.state.selection.main;
      if (sel.from >= from && sel.from <= to) continue;

      builder.add(
        from,
        to,
        Decoration.replace({
          widget: new WikiLinkWidget(target, display, resolveWikiLink(files, target) !== null),
        })
      );
    }
  }

  return builder.finish();
}

export const wikiLinkPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    private unsubscribe: () => void;
    private destroyed = false;

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view);
      // Re-evaluate resolved/unresolved when notes are created or deleted.
      this.unsubscribe = useVaultStore.subscribe((state, prev) => {
        if (state.files === prev.files || this.destroyed) return;
        // Defer so we never dispatch from inside another CodeMirror update.
        queueMicrotask(() => {
          if (this.destroyed) return;
          this.decorations = buildDecorations(view);
          view.dispatch({});
        });
      });
    }

    update(update: { docChanged: boolean; selectionSet: boolean; view: EditorView }) {
      if (update.docChanged || update.selectionSet) {
        this.decorations = buildDecorations(update.view);
      }
    }

    destroy() {
      this.destroyed = true;
      this.unsubscribe();
    }
  },
  {
    decorations: (v) => v.decorations,
  }
);
