import { playOrder } from '@ump/core';
import { usePlayer, usePlayerState } from '../player/PlayerContext';
import { QueueList } from '../components/QueueList';
import { Icon } from '../ui/icons';
import { PageHead, plural } from './shared';
import { EndlessSwitch, useSaveQueue } from '../components/QueueTools';

export function QueuePage() {
  const player = usePlayer();
  const saveQueue = useSaveQueue();
  const { queue } = usePlayerState();
  const items = playOrder(queue);
  return (
    <div className="page">
      <PageHead back="#/" title="Queue" sub={<span className="muted small">{plural(items.length, 'song')}{queue.shuffle ? ' · shuffled' : ''}{queue.repeat !== 'off' ? ` · repeat ${queue.repeat}` : ''}</span>} actions={<>
        <button className="pill small" disabled={saveQueue.disabled} onClick={() => void saveQueue.save()}><Icon name="listPlus" size={16} /> Save as playlist</button>
        <button className="pill small" disabled={!items.length} onClick={() => player.clear()}>Clear</button>
      </>} />
      <EndlessSwitch />
      <QueueList />
    </div>
  );
}
