'use client';

import { useMemo } from 'react';
import { useVaultStore } from '@/stores/vault-store';
import { parseWikiLink } from '@/lib/wiki-link';
import { resolveWikiLink } from '@/lib/wiki-links';

interface MarkdownPreviewProps {
  content: string;
  editorLightMode: boolean;
}

type WikiResolver = (target: string) => boolean;

function matchFenceOpen(line: string): { char: '`' | '~'; length: number } | null {
  const m = /^[ ]{0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
  if (!m) return null;
  const char = m[1][0] as '`' | '~';
  // Backtick fences cannot contain backticks in the info string (keeps ```code``` inline).
  if (char === '`' && m[2].includes('`')) return null;
  return { char, length: m[1].length };
}

function isFenceClose(line: string, fence: { char: '`' | '~'; length: number }): boolean {
  const m = /^[ ]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  return Boolean(m && m[1][0] === fence.char && m[1].length >= fence.length);
}

export function renderMarkdown(source: string, resolve: WikiResolver): string {
  const applyInline = (text: string) => applyInlineWith(text, resolve);
  // Normalize CRLF/CR to LF and escape HTML entities to prevent injection.
  const escaped = source
    .replace(/\r\n?/g, '\n')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  const lines = escaped.split('\n');
  const rendered: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed === '') {
      i++;
      continue;
    }

    // Fenced code blocks (``` or ~~~) with arbitrary info string (e.g. c++, ts-node)
    const openedFence = matchFenceOpen(line);
    if (openedFence) {
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !isFenceClose(lines[i], openedFence)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing fence
      rendered.push(
        `<pre class="md-code-block overflow-x-auto"><code>${codeLines.join('\n').trimEnd()}</code></pre>`
      );
      continue;
    }

    // Headings (# to ####) — single line so following lists/text stay separate blocks
    const headingMatch = /^(#{1,4}) (.*)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2].trim();
      if (text) {
        rendered.push(`<h${level} class="md-h${level}">${applyInline(headingMatch[2])}</h${level}>`);
      }
      i++;
      continue;
    }

    // Block quotes (escaped to &gt; because we HTML-escape before parsing)
    if (/^&gt;(?:\s|$)/.test(trimmed)) {
      const quoted: string[] = [];
      while (i < lines.length && /^&gt;(?:\s|$)/.test(lines[i].trim())) {
        quoted.push(applyInline(lines[i].trim().replace(/^&gt;\s?/, '')));
        i++;
      }
      rendered.push(`<blockquote class="md-quote">${quoted.join('<br />')}</blockquote>`);
      continue;
    }

    // Bullet lists ("- " or "* ") without requiring a preceding blank line
    if (/^[-*] /.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*] /.test(lines[i].trim())) {
        items.push(`<li>${applyInline(lines[i].trim().slice(2))}</li>`);
        i++;
      }
      rendered.push(`<ul class="md-list">${items.join('')}</ul>`);
      continue;
    }

    // Numbered lists ("1. item") without requiring a preceding blank line
    if (/^\d+\. /.test(trimmed)) {
      const start = Number.parseInt(trimmed, 10);
      const items: string[] = [];
      while (i < lines.length && /^\d+\. /.test(lines[i].trim())) {
        items.push(`<li>${applyInline(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`);
        i++;
      }
      rendered.push(`<ol class="md-list"${start === 1 ? '' : ` start="${start}"`}>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph: accumulate until blank line or next block-level construct
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrimmed = cur.trim();
      if (
        curTrimmed === '' ||
        matchFenceOpen(cur) !== null ||
        /^#{1,4} /.test(cur) ||
        /^&gt;(?:\s|$)/.test(curTrimmed) ||
        /^[-*] /.test(curTrimmed) ||
        /^\d+\. /.test(curTrimmed)
      ) {
        break;
      }
      paraLines.push(cur);
      i++;
    }
    if (paraLines.length === 0) {
      // Defensive fallback: always consume the line so the parser can never loop indefinitely.
      paraLines.push(lines[i]);
      i++;
    }
    rendered.push(`<p class="md-p">${applyInline(paraLines.join('<br />'))}</p>`);
  }

  return rendered.join('');
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

/** Undo the entity escaping done at the top of renderMarkdown so link targets match file names. */
function unescapeEntities(value: string): string {
  return value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function formatRichText(text: string, resolve: WikiResolver): string {
  // Parse wiki-links BEFORE bold/italic so targets/labels containing `*` are never
  // corrupted into <em> tags, while still allowing **[[Note]]** to render bold.
  const linkTokens: string[] = [];
  let result = text.replace(/\[\[([^\]<]+)\]\]/g, (_match, raw: string) => {
    const { target, display } = parseWikiLink(unescapeEntities(raw));
    const safeTarget = escapeAttr(target);
    const label = escapeAttr(display);
    const isResolved = resolve(target);
    const cls = isResolved ? 'md-wiki-link' : 'md-wiki-link is-unresolved';
    const title = isResolved ? '' : ` title="Note does not exist yet — click to create it"`;
    const idx = linkTokens.length;
    linkTokens.push(`<a class="${cls}" data-wiki-target="${safeTarget}" href="#"${title}>${label}</a>`);
    // `<` and `>` were already escaped above, so `<wl-N>` cannot collide with user text.
    return `<wl-${idx}>`;
  });

  result = result.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  result = result.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  result = result.replace(/<wl-(\d+)>/g, (_match, idx: string) => linkTokens[Number(idx)] ?? '');
  return result;
}

function applyInlineWith(text: string, resolve: WikiResolver): string {
  // Swap code spans for tokens so their text is left alone (no links or emphasis inside
  // code) while emphasis around them, like **`code`**, still renders.
  const codeTokens: string[] = [];
  const withTokens = text.replace(/`([^`]+)`/g, (_match, code: string) => {
    codeTokens.push(`<code class="md-inline-code">${code}</code>`);
    return `<code-${codeTokens.length - 1}>`;
  });
  return formatRichText(withTokens, resolve).replace(
    /<code-(\d+)>/g,
    (_match, idx: string) => codeTokens[Number(idx)] ?? '',
  );
}

export function MarkdownPreview({ content, editorLightMode }: MarkdownPreviewProps) {
  const files = useVaultStore((state) => state.files);
  const html = useMemo(
    () => renderMarkdown(content, (target) => resolveWikiLink(files, target) !== null),
    [content, files]
  );

  const handleClick = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (target.classList.contains('md-wiki-link')) {
      e.preventDefault();
      const wikiTarget = target.getAttribute('data-wiki-target');
      if (wikiTarget) {
        window.dispatchEvent(
          new CustomEvent('traces:open-note', { detail: { target: wikiTarget } })
        );
      }
    }
  };

  const textColor = editorLightMode ? '#09090b' : '#e4e4e7';
  const mutedColor = editorLightMode ? '#71717a' : '#a1a1aa';
  const codeBg = editorLightMode ? '#f4f4f5' : 'rgba(255,255,255,0.06)';
  const codeBorder = editorLightMode ? '#e4e4e7' : 'rgba(255,255,255,0.1)';
  const linkColor = editorLightMode ? '#2383e2' : '#7cb3f0';

  return (
    <div
      className="h-full overflow-auto"
      onClick={handleClick}
      style={{ padding: '20px 28px' }}
    >
      <style>{`
        .md-preview h1.md-h1 {
          font-size: 1.75em;
          font-weight: 700;
          margin: 0.8em 0 0.4em;
          color: ${textColor};
          line-height: 1.3;
        }
        .md-preview h2.md-h2 {
          font-size: 1.4em;
          font-weight: 600;
          margin: 0.7em 0 0.35em;
          color: ${textColor};
          line-height: 1.3;
        }
        .md-preview h3.md-h3 {
          font-size: 1.15em;
          font-weight: 600;
          margin: 0.6em 0 0.3em;
          color: ${textColor};
          line-height: 1.3;
        }
        .md-preview h4.md-h4 {
          font-size: 1.05em;
          font-weight: 600;
          margin: 0.5em 0 0.25em;
          color: ${textColor};
          line-height: 1.3;
        }
        .md-preview p.md-p {
          margin: 0.5em 0;
          line-height: 1.7;
          color: ${textColor};
        }
        .md-preview ul.md-list,
        .md-preview ol.md-list {
          margin: 0.5em 0;
          padding-left: 1.5em;
          color: ${textColor};
          line-height: 1.7;
        }
        .md-preview ul.md-list {
          list-style-type: disc;
        }
        .md-preview ol.md-list {
          list-style-type: decimal;
        }
        .md-preview .md-quote {
          margin: 0.5em 0;
          padding: 0.4em 0.9em;
          border-left: 3px solid ${linkColor};
          color: ${mutedColor};
        }
        .md-preview ul.md-list li {
          margin: 0.2em 0;
        }
        .md-preview code.md-inline-code {
          background: ${codeBg};
          border: 1px solid ${codeBorder};
          border-radius: 4px;
          padding: 0.15em 0.4em;
          font-size: 0.88em;
          font-family: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace;
        }
        .md-preview pre.md-code-block {
          background: ${codeBg};
          border: 1px solid ${codeBorder};
          border-radius: 8px;
          padding: 12px 16px;
          margin: 0.6em 0;
          max-width: 100%;
          overflow-x: auto;
          font-size: 0.88em;
          font-family: 'SF Mono', 'Fira Code', 'Cascadia Code', monospace;
          line-height: 1.5;
          color: ${textColor};
        }
        .md-preview pre.md-code-block code {
          background: none;
          border: none;
          padding: 0;
          font-size: inherit;
        }
        .md-preview a.md-wiki-link {
          color: ${linkColor};
          text-decoration: underline;
          text-decoration-style: dotted;
          text-underline-offset: 3px;
          cursor: pointer;
          transition: opacity 0.15s;
        }
        .md-preview a.md-wiki-link:hover {
          opacity: 0.8;
        }
        .md-preview a.md-wiki-link.is-unresolved {
          color: ${mutedColor};
          text-decoration-style: dashed;
        }
        .md-preview strong {
          font-weight: 700;
        }
        .md-preview em {
          font-style: italic;
          color: ${mutedColor};
        }
      `}</style>
      <div
        className="md-preview"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
