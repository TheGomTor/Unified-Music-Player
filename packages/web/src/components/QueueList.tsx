import { formatDuration, playOrder } from '@ump/core';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { ReorderList } from './Reorder';
import { Artwork } from './common';
import { Eq } from './TrackList';

/** The current song plus everything after it, reorderable. Shared by the Queue page and the player.
 *  `compact` (Now Playing's Up next) leaves out the current song, which Now Playing already shows. */
export function QueueList({ compact = false }: { compact?: boolean }) {
  const player = usePlayer();
  const { queue, engine } = usePlayerState();
  const items = playOrder(queue);
  const pos = queue.position;
  const cur = items[pos];
  const after = items.slice(pos + 1);
  const playing = engine.status === 'playing' || engine.status === 'loading';
  if (!cur) return <div className="empty">Nothing is queued. Play a song, album or playlist.</div>;
  const row = (t: typeof cur.track, extra?: React.ReactNode) => (
    <div className="qrow">
      <Artwork track={t} size={compact ? 40 : 48} />
      <span className="trow-text"><span className="trow-title">{t.title}</span><span className="trow-sub">{t.artist}</span></span>
      {extra ?? <span className="trow-dur">{formatDuration(t.durationSec)}</span>}
    </div>
  );
  return (
    <div className="queue-list">
      {!compact && <h3 className="list-head">Now playing</h3>}
      {!compact && <div className="qrow-current">{row(cur.track, playing ? <Eq /> : undefined)}</div>}
      {!compact && <h3 className="list-head">Up next {after.length > 0 && <span className="muted">· {after.length}</span>}</h3>}
      {after.length === 0 ? <div className="muted small pad">Nothing after this song{queue.repeat === 'all' ? ' — repeat is on, so the queue starts over.' : '.'}</div> : (
        <ReorderList
          items={after}
          keyOf={(i) => i.uid}
          onMove={(from, to) => player.move(pos + 1 + from, pos + 1 + to)}
          onRemove={(i) => player.remove(after[i].uid)}
          removeLabel="Remove from queue"
          render={(it) => <div className="qrow-tap" onClick={() => player.jump(it.uid)}>{row(it.track)}</div>}
        />
      )}
    </div>
  );
}
