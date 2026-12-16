import { useEffect, useState } from 'react';
import { SMART_OPS, cleanSmartInput, type SmartField, type SmartOp, type SmartPlaylist, type SmartRule, type SmartSort } from '@ump/core';
import { backend } from '../backend';
import { Sheet } from '../ui/Sheet';
import { Icon } from '../ui/icons';
import { ErrorNotice } from './ErrorNotice';

const FIELDS: { field: SmartField; label: string }[] = [
  { field: 'plays', label: 'Times played' },
  { field: 'rating', label: 'Rating (stars)' },
  { field: 'skips', label: 'Times skipped' },
  { field: 'lastPlayed', label: 'Last played' },
  { field: 'added', label: 'Added to library' },
  { field: 'genre', label: 'Genre' },
  { field: 'artist', label: 'Artist' },
  { field: 'album', label: 'Album' },
  { field: 'year', label: 'Year' },
];
const OP_LABEL: Record<SmartOp, string> = {
  atLeast: 'at least', atMost: 'at most', within: 'in the last', notWithin: 'not in the last', never: 'never',
  is: 'is', contains: 'contains', not: "isn't", between: 'from',
};
const SORTS: { sort: SmartSort; label: string }[] = [
  { sort: 'plays', label: 'Most played' },
  { sort: 'rating', label: 'Highest rated' },
  { sort: 'recent', label: 'Recently played' },
  { sort: 'added', label: 'Recently added' },
  { sort: 'random', label: 'Shuffled (new order each day)' },
  { sort: 'default', label: 'Artist & album' },
];
const LIMITS = [25, 50, 100, 250, 500];
const TEXT: SmartField[] = ['genre', 'artist', 'album'];

/** A rule being edited: numbers as text so a field can be empty while typing. */
interface Draft { field: SmartField; op: SmartOp; value: string; value2: string; text: string }
const toDraft = (r: SmartRule): Draft => ({ field: r.field, op: r.op, value: r.value == null ? '' : String(r.value), value2: r.value2 == null ? '' : String(r.value2), text: r.text ?? '' });
const newDraft = (field: SmartField = 'plays'): Draft => ({
  field, op: SMART_OPS[field][0], text: '', value2: '',
  value: field === 'rating' ? '4' : field === 'plays' || field === 'skips' ? '1' : field === 'added' || field === 'lastPlayed' ? '30' : '',
});
const fromDraft = (d: Draft) => ({ field: d.field, op: d.op, value: d.value === '' ? null : Number(d.value), value2: d.value2 === '' ? null : Number(d.value2), text: d.text });

/** Make or edit a smart playlist: name, rules (all/any), how many songs and their order. */
export function SmartEditor({ open, onClose, onSaved, initial }: {
  open: boolean; onClose: () => void; onSaved: (p: SmartPlaylist) => void; initial?: SmartPlaylist | null;
}) {
  const [name, setName] = useState('');
  const [match, setMatch] = useState<'all' | 'any'>('all');
  const [rules, setRules] = useState<Draft[]>([]);
  const [limit, setLimit] = useState<number | null>(50);
  const [sort, setSort] = useState<SmartSort>('plays');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(initial?.name ?? '');
    setMatch(initial?.match ?? 'all');
    setRules(initial ? initial.rules.map(toDraft) : [newDraft()]);
    setLimit(initial ? initial.limit : 50);
    setSort(initial?.sort ?? 'plays');
    setError(null);
  }, [open, initial]);

  const setRule = (i: number, patch: Partial<Draft>) => setRules((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const changeField = (i: number, field: SmartField) => setRules((rs) => rs.map((r, j) => (j === i ? newDraft(field) : r)));

  const save = async () => {
    const input = { name, match, limit, sort, rules: rules.map(fromDraft) };
    let clean;
    try { clean = cleanSmartInput(input); } catch (e) { setError((e as Error).message); return; }
    if (clean.rules.length < rules.length) { setError('Fill in every rule, or remove the ones you don\'t need.'); return; }
    setBusy(true);
    try { onSaved(initial ? await backend.updateSmartPlaylist(initial.id, clean) : await backend.createSmartPlaylist(clean)); }
    catch (e) { setError(`Couldn't save: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };

  return (
    <Sheet open={open} onDismiss={() => { if (!busy) onClose(); }} label={initial ? 'Edit smart playlist' : 'New smart playlist'}>
      <div className="smart-editor">
        <h2 className="sheet-title">{initial ? 'Edit smart playlist' : 'New smart playlist'}</h2>
        <label className="smart-label">Name
          <input className="smart-input" value={name} placeholder="e.g. Rock favourites" maxLength={200} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="smart-match">
          Songs that match
          <select className="select" value={match} onChange={(e) => setMatch(e.target.value as 'all' | 'any')} aria-label="Match">
            <option value="all">all</option>
            <option value="any">any</option>
          </select>
          of these rules:
        </div>
        {rules.length === 0 && <p className="muted small">No rules: every song in your library.</p>}
        {rules.map((r, i) => (
          <div key={i} className="smart-rule">
            <select className="select" value={r.field} aria-label="What" onChange={(e) => changeField(i, e.target.value as SmartField)}>
              {FIELDS.map((f) => <option key={f.field} value={f.field}>{f.label}</option>)}
            </select>
            {SMART_OPS[r.field].length > 1 && (
              <select className="select" value={r.op} aria-label="How" onChange={(e) => setRule(i, { op: e.target.value as SmartOp })}>
                {SMART_OPS[r.field].map((op) => <option key={op} value={op}>{OP_LABEL[op]}</option>)}
              </select>
            )}
            {TEXT.includes(r.field) ? (
              <input className="smart-input" value={r.text} placeholder={r.field === 'genre' ? 'e.g. Rock' : 'Name'} onChange={(e) => setRule(i, { text: e.target.value })} />
            ) : r.field === 'year' ? (
              <span className="smart-years">
                from <input className="smart-input num" inputMode="numeric" value={r.value} placeholder="any" onChange={(e) => setRule(i, { value: e.target.value.replace(/\D/g, '') })} />
                to <input className="smart-input num" inputMode="numeric" value={r.value2} placeholder="any" onChange={(e) => setRule(i, { value2: e.target.value.replace(/\D/g, '') })} />
              </span>
            ) : r.op !== 'never' && (
              <span className="smart-years">
                <input className="smart-input num" inputMode="numeric" value={r.value} onChange={(e) => setRule(i, { value: e.target.value.replace(/\D/g, '') })} aria-label="Number" />
                {r.field === 'rating' ? 'stars' : r.field === 'plays' || r.field === 'skips' ? 'times' : 'days'}
              </span>
            )}
            <button className="icon-btn" aria-label="Remove rule" onClick={() => setRules((rs) => rs.filter((_, j) => j !== i))}><Icon name="close" size={18} /></button>
          </div>
        ))}
        <button className="pill small" onClick={() => setRules((rs) => [...rs, newDraft('genre')])}><Icon name="plus" size={16} /> Add rule</button>
        <div className="smart-row">
          <label className="smart-label">Order
            <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SmartSort)}>
              {SORTS.map((s) => <option key={s.sort} value={s.sort}>{s.label}</option>)}
            </select>
          </label>
          <label className="smart-label">How many
            <select className="select" value={limit ?? ''} onChange={(e) => setLimit(e.target.value ? Number(e.target.value) : null)}>
              {[...new Set([...LIMITS, ...(limit && !LIMITS.includes(limit) ? [limit] : [])])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} songs</option>)}
              <option value="">All songs</option>
            </select>
          </label>
        </div>
        {error && <ErrorNotice message={error} />}
        <div className="row-gap smart-actions">
          <button className="pill" disabled={busy} onClick={onClose}>Cancel</button>
          <button className="pill accent" disabled={busy} onClick={() => void save()}><Icon name="check" size={16} /> Save</button>
        </div>
      </div>
    </Sheet>
  );
}
