import { useEffect, useRef, useState } from 'react';
import { activeLyricLineAt, lyricsQuery, parseLyrics, type LyricsAnswer, type LyricsCandidate, type Track } from '@ump/core';
import { backend } from '../backend';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { useAppData } from '../AppData';
import { Sheet } from '../ui/Sheet';
import { useBackLayer } from '../ui/layers';
import { pickTextFile } from '../ui/shareFile';
import { logError } from '../log/errorLog';
import { loadLyrics, setLyrics } from './lyricsCache';

const SOURCE_NOTE = {
  lrclib: 'Lyrics from LRCLIB', file: 'Lyrics from the song file', lrc: 'Lyrics from the .lrc file', mine: 'Lyrics you added',
} as const;

export const LYRICS_THEMES = [
  { id: 'look', name: 'Default' }, { id: 'karaoke', name: 'Karaoke' }, { id: 'paper', name: 'Paper' },
  { id: 'neon', name: 'Neon' }, { id: 'sunset', name: 'Sunset' },
] as const;
type LyricsTheme = (typeof LYRICS_THEMES)[number]['id'];
const THEME_KEY = 'ump.lyricsTheme.v1';

function loadTheme(): LyricsTheme {
  const v = localStorage.getItem(THEME_KEY);
  return LYRICS_THEMES.some((t) => t.id === v) ? v as LyricsTheme : 'look';
}

const fmtLen = (s: number | null) => s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/**
 * The current song's lyrics in Now Playing. Synced lyrics highlight the line being sung and keep it in view
 * (unless you've just scrolled yourself); tapping a line jumps there. Plain lyrics just scroll.
 * "Wrong lyrics?" searches LRCLIB to pick others; "Add lyrics" takes your own (and can share them on LRCLIB).
 */
export function LyricsPanel({ track }: { track: Track }) {
  const player = usePlayer();
  const s = usePlayerState();
  const [answer, setAnswer] = useState<LyricsAnswer | null>(null);
  const [theme, setTheme] = useState<LyricsTheme>(loadTheme);
  const [sheet, setSheet] = useState<'search' | 'add' | 'theme' | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const userScrolledAt = useRef(0);

  useEffect(() => {
    let live = true;
    setAnswer(null);
    void loadLyrics(track).then((a) => { if (live) setAnswer(a); });
    return () => { live = false; };
  }, [track.id]);

  const lyrics = answer?.lyrics ?? null;
  const time = s.engine.trackId === track.id ? s.engine.currentTime : 0;
  const active = lyrics?.synced ? activeLyricLineAt(lyrics.lines, time, answer?.offset ?? 0) : -1;

  useEffect(() => {
    if (active < 0 || Date.now() - userScrolledAt.current < 4000) return;
    const el = list.current?.querySelector<HTMLElement>(`[data-line="${active}"]`);
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [active]);

  const chooseTheme = (t: LyricsTheme) => { setTheme(t); localStorage.setItem(THEME_KEY, t); };
  const changed = (a: LyricsAnswer) => { setLyrics(track.id, a); setAnswer(a); setSheet(null); };

  let body;
  if (!answer) body = <div className="lyrics-empty muted">Looking for lyrics…</div>;
  else if (!lyrics) {
    const msg = answer.status === 'none' ? 'No lyrics found for this song.'
      : answer.status === 'off' ? answer.message ?? 'Looking up lyrics online is off.'
      : `Couldn't look up lyrics${answer.message ? `: ${answer.message}` : ''}. Try again later.`;
    body = (
      <div className="lyrics-empty muted">
        <div>
          <p>{msg}</p>
          <div className="lyrics-empty-actions">
            <button type="button" className="pill" onClick={() => setSheet('search')}>Search lyrics</button>
            <button type="button" className="pill" onClick={() => setSheet('add')}>Add lyrics</button>
          </div>
        </div>
      </div>
    );
  } else if (lyrics.instrumental) body = <div className="lyrics-empty muted">♪ Instrumental ♪</div>;
  else {
    const markScroll = () => { userScrolledAt.current = Date.now(); };
    body = (
      <div className={`lyrics${lyrics.synced ? ' synced' : ''}`} ref={list} onWheel={markScroll} onTouchMove={markScroll}>
        {lyrics.lines.map((l, i) => lyrics.synced ? (
          <button key={i} type="button" data-line={i} className={`lyric-line${i === active ? ' on' : i < active ? ' past' : ''}`}
            onClick={() => { player.seek(Math.max(0, (l.time ?? 0) - (answer.offset ?? 0))); if (s.engine.status !== 'playing') player.play(); userScrolledAt.current = 0; }}>
            {l.text || '♪'}
          </button>
        ) : (
          <p key={i} className="lyric-line plain">{l.text || ' '}</p>
        ))}
        <p className="lyrics-source muted small">{answer.picked && lyrics.source === 'lrclib' ? 'Lyrics you picked from LRCLIB' : SOURCE_NOTE[lyrics.source]}</p>
      </div>
    );
  }

  return (
    <div className={`lyrics-wrap lyr-${theme}`}>
      {body}
      {answer && (
        <div className="lyrics-bar">
          <button type="button" className="lyrics-bar-btn" onClick={() => setSheet('theme')} aria-label="Lyrics colours">Aa</button>
          <span className="spacer" />
          <button type="button" className="lyrics-bar-btn" onClick={() => setSheet('add')}>Add lyrics</button>
          <button type="button" className="lyrics-bar-btn" onClick={() => setSheet('search')}>{lyrics ? 'Wrong lyrics?' : 'Search'}</button>
        </div>
      )}
      <ThemeSheet open={sheet === 'theme'} theme={theme} onPick={chooseTheme} onClose={() => setSheet(null)} />
      <SearchSheet open={sheet === 'search'} track={track} picked={!!answer?.picked} onDone={changed} onClose={() => setSheet(null)} />
      <AddSheet open={sheet === 'add'} track={track} onDone={changed} onClose={() => setSheet(null)} />
    </div>
  );
}

function ThemeSheet({ open, theme, onPick, onClose }: { open: boolean; theme: LyricsTheme; onPick: (t: LyricsTheme) => void; onClose: () => void }) {
  useBackLayer(open, onClose);
  return (
    <Sheet open={open} onDismiss={onClose} label="Lyrics colours">
      <h3 className="sheet-title">Lyrics colours</h3>
      <div className="lyr-theme-grid">
        {LYRICS_THEMES.map((t) => (
          <button key={t.id} type="button" className={`lyr-theme-tile lyr-${t.id}${t.id === theme ? ' on' : ''}`} onClick={() => onPick(t.id)}>
            <span className="lyr-sample past">and the past line</span>
            <span className="lyr-sample on">the line being sung</span>
            <span className="lyr-theme-name">{t.name}{t.id === 'look' ? ' (follows the look)' : ''}</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

function SearchSheet({ open, track, picked, onDone, onClose }: {
  open: boolean; track: Track; picked: boolean; onDone: (a: LyricsAnswer) => void; onClose: () => void;
}) {
  useBackLayer(open, onClose);
  const { toast } = useAppData();
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');
  const [results, setResults] = useState<LyricsCandidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [preview, setPreview] = useState<number | null>(null);

  const run = async (t: string, a: string) => {
    if (!t.trim()) return;
    setBusy(true); setErr(null); setResults(null); setPreview(null);
    try { setResults(await backend.searchLyrics({ title: t.trim(), artist: a.trim(), durationSec: track.durationSec })); }
    catch (e) { const m = e instanceof Error ? e.message : String(e); setErr(m); logError('lyrics', `Couldn't search lyrics: ${m}`); }
    finally { setBusy(false); }
  };

  useEffect(() => {
    if (!open) return;
    const q = lyricsQuery(track);
    setTitle(q.title); setArtist(q.artist);
    void run(q.title, q.artist);
  }, [open, track.id]);

  const choose = async (c: LyricsCandidate | null) => {
    setBusy(true);
    try {
      const a = await backend.pickLyrics(track, c ? { source: 'lrclib', text: c.text, lrclibId: c.id, instrumental: c.instrumental || undefined } : null);
      onDone(a);
      toast(c ? 'These lyrics are kept for this song' : 'Back to the automatic lyrics');
    } catch (e) { toast(`Couldn't keep these lyrics: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setBusy(false); }
  };

  return (
    <Sheet open={open} onDismiss={onClose} label="Search lyrics">
      <h3 className="sheet-title">Pick the right lyrics</h3>
      <form className="lyr-search" onSubmit={(e) => { e.preventDefault(); void run(title, artist); }}>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Song" aria-label="Song" />
        <input value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Artist" aria-label="Artist" />
        <button type="submit" className="pill accent" disabled={busy || !title.trim()}>Search</button>
      </form>
      {picked && <button type="button" className="pill lyr-auto" disabled={busy} onClick={() => void choose(null)}>Back to automatic lyrics</button>}
      {busy && !results && <p className="muted small">Searching LRCLIB…</p>}
      {err && <p className="muted small">Couldn't search: {err}</p>}
      {results && results.length === 0 && <p className="muted small">Nothing found. Try a shorter song name, or leave the artist out.</p>}
      {results && results.length > 0 && (
        <ul className="lyr-results">
          {results.map((c, i) => (
            <li key={c.id}>
              <button type="button" className="lyr-result" onClick={() => setPreview(preview === i ? null : i)}>
                <span className="lyr-result-title">{c.title} – {c.artist}</span>
                <span className="muted small">
                  {[c.album, fmtLen(c.durationSec), c.instrumental ? 'Instrumental' : c.synced ? 'Synced' : 'Plain'].filter(Boolean).join(' · ')}
                  {track.durationSec && c.durationSec && Math.abs(track.durationSec - c.durationSec) > 3 ? ' · different length' : ''}
                </span>
              </button>
              {preview === i && (
                <div className="lyr-preview">
                  <pre>{(parseLyrics(c.text, 'lrclib')?.lines ?? []).slice(0, 8).map((l) => l.text).join('\n') || '♪ Instrumental ♪'}</pre>
                  <button type="button" className="pill accent" disabled={busy} onClick={() => void choose(c)}>Use these</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}

function AddSheet({ open, track, onDone, onClose }: {
  open: boolean; track: Track; onDone: (a: LyricsAnswer) => void; onClose: () => void;
}) {
  const [publishing, setPublishing] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useBackLayer(open, () => { abort.current?.abort(); onClose(); });
  const { toast } = useAppData();
  const [text, setText] = useState('');
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const canShare = !!backend.publishLyrics && !!track.durationSec && !!track.title.trim() && !!track.artist.trim();

  useEffect(() => { if (open) { setText(''); setShare(false); setPublishing(null); } }, [open, track.id]);

  const fromFile = async () => {
    const f = await pickTextFile('.lrc,.txt,text/plain');
    if (f) setText(f.text);
  };

  const save = async () => {
    const parsed = parseLyrics(text, 'mine');
    if (!parsed) { toast('There are no lyrics in that'); return; }
    if (share && !confirm('Share these lyrics on LRCLIB? Everyone will be able to see them. Only the song name, artist, album, length and the lyrics are sent.')) return;
    setBusy(true);
    try {
      const a = await backend.pickLyrics(track, { source: 'mine', text });
      setLyrics(track.id, a);
      if (share && backend.publishLyrics) {
        abort.current = new AbortController();
        setPublishing('Getting ready to share…');
        try {
          await backend.publishLyrics(track, parsed, {
            signal: abort.current.signal,
            onProgress: (n) => setPublishing(`Getting ready to share… (${Math.round(n / 1000)}k tries)`),
          });
          toast('Lyrics shared on LRCLIB. Thank you!');
        } catch (e) {
          const m = e instanceof Error ? e.message : String(e);
          if (m !== 'Cancelled') { toast(`Couldn't share the lyrics: ${m}`); logError('lyrics', `Couldn't share lyrics on LRCLIB for ${track.title} – ${track.artist}: ${m}`, track.id); }
        }
      } else toast('Lyrics kept for this song');
      onDone(a);
    } catch (e) { toast(`Couldn't keep these lyrics: ${e instanceof Error ? e.message : String(e)}`); }
    finally { setBusy(false); setPublishing(null); abort.current = null; }
  };

  return (
    <Sheet open={open} onDismiss={() => { if (!busy) onClose(); }} label="Add lyrics">
      <h3 className="sheet-title">Add lyrics</h3>
      <p className="muted small">Paste the words, or open a .lrc file for lyrics that follow the song. They're kept in the app; the music file isn't changed.</p>
      <textarea className="lyr-text" value={text} onChange={(e) => setText(e.target.value)} rows={10}
        placeholder={'[00:12.30] First line\n[00:15.80] Second line\n\nor just the words'} />
      <div className="lyr-add-row">
        <button type="button" className="pill" onClick={() => void fromFile()} disabled={busy}>Open a file</button>
      </div>
      {canShare && (
        <label className="lyr-share">
          <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} disabled={busy} />
          <span>Also share them on LRCLIB for everyone</span>
        </label>
      )}
      {publishing && <p className="muted small">{publishing} This can take a minute.</p>}
      <div className="lyr-add-row">
        {publishing
          ? <button type="button" className="pill" onClick={() => abort.current?.abort()}>Stop sharing</button>
          : <button type="button" className="pill" onClick={onClose} disabled={busy}>Cancel</button>}
        <button type="button" className="pill accent" disabled={busy || !text.trim()} onClick={() => void save()}>Save</button>
      </div>
    </Sheet>
  );
}
