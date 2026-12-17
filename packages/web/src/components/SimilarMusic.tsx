import { useEffect, useState } from 'react';
import type { SimilarAnswer, SimilarMusic as Similar } from '@ump/core';
import { backend } from '../backend';
import { Icon } from '../ui/icons';
import { ResultFold } from './ResultFold';

/** "Fans also like" artists and their popular songs (Deezer). Shows nothing until found; tapping searches. */
/** `folded` (Search): one closed "Similar artists" row like the streaming services' results. */
export function SimilarMusic({ artist, onSearch, title = 'Fans also like', folded = false }: { artist: string; onSearch: (q: string) => void; title?: string; folded?: boolean }) {
  const [data, setData] = useState<Similar | null>(null);
  useEffect(() => {
    let live = true;
    setData(null);
    const name = artist.trim();
    if (!name) return;
    backend.similarMusic(name)
      .then((a: SimilarAnswer) => { if (live && a.status === 'found' && a.info) setData(a.info); })
      .catch(() => { /* nothing to show */ });
    return () => { live = false; };
  }, [artist]);
  if (!data || (!data.artists.length && !data.songs.length)) return null;
  const body = (
    <section className="similar">
      {data.artists.length > 0 && (
        <>
          <div className="shelf-head"><h2>{title}</h2><span className="muted small">from Deezer</span></div>
          <div className="shelf-row">
            {data.artists.map((a) => (
              <button key={a.name} className="card artist-card similar-artist" onClick={() => onSearch(a.name)}>
                <div className="art art-fill round">
                  {a.picture ? <img src={a.picture} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Icon name="user" size={40} />}
                </div>
                <span className="card-title">{a.name}</span>
                <span className="card-sub">Search</span>
              </button>
            ))}
          </div>
        </>
      )}
      {data.songs.length > 0 && (
        <>
          <div className="shelf-head"><h2>Popular with their fans</h2></div>
          <ul className="similar-songs">
            {data.songs.map((s) => (
              <li key={`${s.artist}|${s.title}`}>
                <button className="similar-song" onClick={() => onSearch(`${s.artist} ${s.title}`)}>
                  <div className="art" style={{ width: 44, height: 44 }}>
                    {s.cover ? <img src={s.cover} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <Icon name="note" size={18} />}
                  </div>
                  <span className="similar-text"><span className="similar-title">{s.title}</span><span className="muted small">{s.artist}{s.durationSec ? ` · ${`${Math.floor(s.durationSec / 60)}:${String(Math.round(s.durationSec % 60)).padStart(2, '0')}`}` : ''}</span></span>
                  <Icon name="search" size={18} />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
  if (!folded) return body;
  return (
    <ResultFold name="Similar artists" query={artist} counts={[[data.artists.length, 'artist'], [data.songs.length, 'song']]}>
      {body}
    </ResultFold>
  );
}
