import { Fragment, type ReactNode } from 'react';

/**
 * A small Markdown reader for the bundled setup guides: headings, paragraphs, numbered and bulleted lists (one level
 * of sub-bullets), quotes, **bold**, `code` and [links](...). It builds React elements, never HTML strings.
 * Code (things to type, like a Redirect URI) copies on tap; bold text that's a web address opens it.
 */
export type MdOptions = { link: (href: string) => string | null; onCopy?: (text: string) => void };

type Item = { text: string; subs: string[] };
type Block =
  | { t: 'h'; level: number; text: string }
  | { t: 'p'; text: string }
  | { t: 'quote'; text: string }
  | { t: 'ol'; start: number; items: Item[] }
  | { t: 'ul'; items: Item[] };

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = src.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) { blocks.push({ t: 'h', level: h[1].length, text: h[2] }); continue; }
    if (line.startsWith('>')) {
      const parts = [line.replace(/^>\s?/, '')];
      while (i + 1 < lines.length && lines[i + 1].startsWith('>')) parts.push(lines[++i].replace(/^>\s?/, ''));
      blocks.push({ t: 'quote', text: parts.join(' ').trim() });
      continue;
    }
    const ol = /^(\d+)\.\s+(.*)$/.exec(line);
    const ul = /^[-*]\s+(.*)$/.exec(line);
    if (ol || ul) {
      const items: Item[] = [];
      const start = ol ? Number(ol[1]) : 1;
      let cur: Item = { text: (ol ? ol[2] : ul![1]), subs: [] };
      for (;;) {
        const next = lines[i + 1];
        if (next === undefined) break;
        const sub = /^\s{2,}[-*]\s+(.*)$/.exec(next);
        const same = ol ? /^(\d+)\.\s+(.*)$/.exec(next) : /^[-*]\s+(.*)$/.exec(next);
        if (sub) { cur.subs.push(sub[1]); i++; }
        else if (same) { items.push(cur); cur = { text: ol ? same[2] : same[1], subs: [] }; i++; }
        else if (/^\s{2,}\S/.test(next) && !/^\s{2,}[-*]/.test(next)) {
          // A wrapped line of the same item.
          if (cur.subs.length) cur.subs[cur.subs.length - 1] += ' ' + next.trim(); else cur.text += ' ' + next.trim();
          i++;
        } else break;
      }
      items.push(cur);
      blocks.push(ol ? { t: 'ol', start, items } : { t: 'ul', items });
      continue;
    }
    const parts = [line.trim()];
    while (i + 1 < lines.length && lines[i + 1].trim() && !/^(#{1,3}\s|>|\d+\.\s|[-*]\s)/.test(lines[i + 1])) parts.push(lines[++i].trim());
    blocks.push({ t: 'p', text: parts.join(' ') });
  }
  return blocks;
}

const WEB_ADDRESS = /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[\w./-]*)?$/i;

export function inline(text: string, o: MdOptions): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0; let m: RegExpExecArray | null; let k = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[1] !== undefined) {
      const code = m[1];
      out.push(o.onCopy
        ? <button key={k++} type="button" className="md-code" onClick={() => o.onCopy!(code)} aria-label={`Copy ${code}`}>{code}</button>
        : <code key={k++}>{code}</code>);
    } else if (m[2] !== undefined) {
      const b = m[2];
      out.push(WEB_ADDRESS.test(b) ? <a key={k++} href={`https://${b}`} target="_blank" rel="noopener noreferrer"><b>{b}</b></a> : <b key={k++}>{b}</b>);
    } else {
      const to = o.link(m[4]);
      out.push(to ? <a key={k++} href={to} {...(/^https:/.test(to) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{m[3]}</a> : <Fragment key={k++}>{m[3]}</Fragment>);
    }
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

export function Markdown({ source, options, skipTitle }: { source: string; options: MdOptions; skipTitle?: boolean }) {
  const blocks = parseMarkdown(source);
  const li = (it: Item, i: number) => (
    <li key={i}>{inline(it.text, options)}{it.subs.length > 0 && <ul>{it.subs.map((s, j) => <li key={j}>{inline(s, options)}</li>)}</ul>}</li>
  );
  return (
    <div className="md">
      {blocks.map((b, i) => {
        switch (b.t) {
          case 'h': return b.level === 1 ? (skipTitle ? null : <h1 key={i}>{inline(b.text, options)}</h1>) : b.level === 2 ? <h2 key={i}>{inline(b.text, options)}</h2> : <h3 key={i}>{inline(b.text, options)}</h3>;
          case 'p': return <p key={i}>{inline(b.text, options)}</p>;
          case 'quote': return <div key={i} className="md-note">{inline(b.text, options)}</div>;
          case 'ol': return <ol key={i} start={b.start}>{b.items.map(li)}</ol>;
          case 'ul': return <ul key={i}>{b.items.map(li)}</ul>;
        }
      })}
    </div>
  );
}
