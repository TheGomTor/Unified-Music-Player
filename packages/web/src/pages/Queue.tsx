import { playOrder } from '@ump/core';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { useTrackMenu } from '../ui/TrackMenu';
import { QueueList } from '../components/QueueList';
import { Icon } from '../ui/icons';
import { PageHead, plural } from './shared';

export function QueuePage() {
  const player = usePlayer();
  const openMenu = useTrackMenu();
  const { queue } = usePlayerState();
  const items = playOrder(queue);
  return (
    <div className="page">
      <PageHead back="#/" title="Queue" sub={<span className="muted small">{plural(items.length, 'song')}{queue.shuffle ? ' · shuffled' : ''}{queue.repeat !== 'off' ? ` · repeat ${queue.repeat}` : ''}</span>} actions={<>
        <button className="pill small" disabled={!items.length} onClick={() => openMenu({ tracks: items.map((i) => i.track), title: 'Queue', subtitle: plural(items.length, 'song'), allowRemove: false })}><Icon name="listPlus" size={16} /> Save</button>
        <button className="pill small" disabled={!items.length} onClick={() => player.clear()}>Clear</button>
      </>} />
      <QueueList />
    </div>
  );
}
