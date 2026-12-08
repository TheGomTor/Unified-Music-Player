import { playOrder } from '@ump/core';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { TrackTable } from './TrackTable';
import { TrackActions } from './TrackActions';

export function QueueView() {
  const player = usePlayer();
  const { queue } = usePlayerState();
  const items = playOrder(queue);
  const cur = items[queue.position];
  const local = items.filter((i) => i.track.kind === 'local').length;
  return (
    <section className="view">
      <header className="view-head">
        <h1>Queue</h1>
        <p className="muted">
          {items.length} tracks · {local} local · {items.length - local} streaming
          {queue.shuffle && ' · shuffled'}{queue.repeat !== 'off' && ` · repeat ${queue.repeat}`}
        </p>
        <div className="actions-row">
          <TrackActions tracks={items.map((i) => i.track)} label="Save as playlist…" />
          <button className="btn" disabled={!items.length} onClick={() => player.clear()}>Clear queue</button>
        </div>
      </header>
      <TrackTable
        rows={items.map((i) => ({ key: i.uid, track: i.track }))}
        highlightKey={cur?.uid ?? null}
        onPlay={(i) => player.jump(items[i].uid)}
        onReorder={(from, to) => player.move(from, to)}
        rowExtra={(row) => <button className="icon-btn" title="Remove from queue" aria-label="Remove from queue" onClick={() => player.remove(row.key)}>✕</button>}
        empty="The queue is empty. Play something from the Library or a playlist."
      />
    </section>
  );
}
