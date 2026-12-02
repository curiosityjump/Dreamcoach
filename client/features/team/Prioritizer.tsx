/**
 * The Prioritizer: puts a short list in order by asking "Which comes first?" for every pair, once. Ranking "these
 * seven" is hard; choosing between two is easy. The rules are in shared/prioritize.ts. Nothing changes until the
 * person presses the button on the result.
 */
import { useMemo, useState } from 'react';
import { Button, Modal, ModalCancel } from '@/components/ui';
import { IconArrowLeft } from '@/components/icons';
import { MAX_COMPARE, groupKey, pairKey, pairs, rank, type Picks, type Results } from '@shared/prioritize';

export interface PrioritizerItem { id: number; title: string; sub?: string }

const TIE_STEPS = [
  { q: 'Does one of these have to happen before the others?', none: 'None of these' },
  { q: 'Which one matters most?', none: 'None of these' },
  { q: 'Go with your gut: which one goes first?', none: '' },
];

export function Prioritizer({ items, title, doneLabel, keep, current, onClose, onDone }: {
  items: PrioritizerItem[]; title: string; doneLabel: string;
  /** How many of the result are used (the top 3 keeps three); the rest are listed under "Not this time". */
  keep?: number;
  /** What the list holds now (ids): any of these that is not kept is named on the result, before anything changes. */
  current?: number[];
  onClose: () => void; onDone: (orderedIds: number[]) => Promise<unknown>;
}) {
  const byId = useMemo(() => new Map(items.map((i) => [String(i.id), i])), [items]);
  const mustChoose = items.length > MAX_COMPARE;
  const [chosen, setChosen] = useState<string[]>(() => (mustChoose ? [] : items.map((i) => String(i.id))));
  const [choosing, setChoosing] = useState(mustChoose);
  const all = useMemo(() => pairs(chosen), [chosen]);
  const [results, setResults] = useState<Results>({});
  const [history, setHistory] = useState<string[]>([]); // pair keys answered, for Back
  const [picks, setPicks] = useState<Picks>({});
  const [pickOrder, setPickOrder] = useState<string[]>([]); // group keys settled, for Back
  const [tieStep, setTieStep] = useState(0);
  const [busy, setBusy] = useState(false);

  const asked = history.length;
  const pair = choosing ? undefined : all[asked];
  const ranking = !choosing && !pair ? rank(chosen, results, picks) : undefined;
  const item = (id: string) => byId.get(id)!;

  const choose = (a: string, b: string, winner: string) => {
    setResults((r) => ({ ...r, [pairKey(a, b)]: winner }));
    setHistory((h) => [...h, pairKey(a, b)]);
  };
  const back = () => {
    setTieStep(0);
    if (tieStep > 0) return;
    const lastPick = pickOrder[pickOrder.length - 1];
    if (lastPick) {
      setPickOrder((o) => o.slice(0, -1));
      setPicks((p) => { const n = { ...p }; delete n[lastPick]; return n; });
      return;
    }
    const last = history[history.length - 1];
    if (!last) { if (mustChoose) setChoosing(true); return; }
    setHistory((h) => h.slice(0, -1));
    setResults((r) => { const n = { ...r }; delete n[last]; return n; });
  };
  const pickFirst = (group: string[], id: string) => {
    setPicks((p) => ({ ...p, [groupKey(group)]: id }));
    setPickOrder((o) => [...o, groupKey(group)]);
    setTieStep(0);
  };
  const canBack = !choosing && (asked > 0 || pickOrder.length > 0 || tieStep > 0 || mustChoose);
  const finish = async (order: string[]) => {
    setBusy(true);
    try { await onDone(order.map(Number)); } finally { setBusy(false); }
  };

  const choice = (id: string, onClick: () => void) => (
    <button key={id} type="button" className="tm-pz-card" onClick={onClick} data-testid="pz-choice">
      <span className="tm-pz-card-title">{item(id).title}</span>
      {item(id).sub && <span className="tm-pz-card-sub">{item(id).sub}</span>}
    </button>
  );

  let body;
  let primary;
  if (choosing) {
    const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : c.length >= MAX_COMPARE ? c : [...c, id]));
    body = (
      <>
        <p className="tm-pz-lead">Choose up to {MAX_COMPARE} to compare. With {MAX_COMPARE} there are 21 short questions.</p>
        <p className="muted small tnum" role="status" data-testid="pz-count">{chosen.length} of {MAX_COMPARE} chosen</p>
        <div className="stack tm-choices">
          {items.map((i) => {
            const id = String(i.id);
            const on = chosen.includes(id);
            return (
              <label key={id} className="tm-choice tm-pz-pick" data-testid="pz-pick">
                <input type="checkbox" checked={on} disabled={!on && chosen.length >= MAX_COMPARE} onChange={() => toggle(id)} />
                <span className="tm-pz-pick-text"><span>{i.title}</span>{i.sub && <span className="muted small">{i.sub}</span>}</span>
              </label>
            );
          })}
        </div>
      </>
    );
    primary = <Button variant="primary" disabled={chosen.length < 2} onClick={() => { setResults({}); setHistory([]); setPicks({}); setPickOrder([]); setChoosing(false); }} data-testid="pz-start">Compare these</Button>;
  } else if (pair) {
    const [a, b] = pair;
    body = (
      <>
        <p className="muted small tnum" role="status" data-testid="pz-progress">{asked + 1} of {all.length}</p>
        <h3 className="tm-pz-q">Which comes first?</h3>
        <div className="tm-pz-choices">{[a, b].map((id) => choice(id, () => choose(a, b, id)))}</div>
        <ol className="tm-pz-guide">
          <li>Does one have to happen before the other?</li>
          <li>If not, which matters more?</li>
          <li>No clear winner? Go with your gut.</li>
        </ol>
      </>
    );
  } else if (ranking && 'tie' in ranking) {
    const group = ranking.tie;
    const step = TIE_STEPS[tieStep]!;
    body = (
      <>
        <p className="muted small" role="status">{group.length === 3 ? 'These came out even. Each one came first once.' : 'These came out even.'}</p>
        <h3 className="tm-pz-q">{step.q}</h3>
        <div className="tm-pz-choices is-stack">{group.map((id) => choice(id, () => pickFirst(group, id)))}</div>
        {step.none && <Button variant="ghost" onClick={() => setTieStep((s) => s + 1)} data-testid="pz-none">{step.none}</Button>}
      </>
    );
  } else if (ranking) {
    const order = ranking.order;
    const used = keep ? order.slice(0, keep) : order;
    const rest = keep ? order.slice(keep) : [];
    body = (
      <>
        <h3 className="tm-pz-q">{keep ? 'Here is how they came out' : 'Here is the order'}</h3>
        <ol className="tm-pz-result" data-testid="pz-result">
          {used.map((id) => <li key={id}><span>{item(id).title}</span>{item(id).sub && <span className="muted small">{item(id).sub}</span>}</li>)}
        </ol>
        {rest.length > 0 && (
          <div className="tm-pz-rest">
            <div className="tm-mygroup-title">Not this time</div>
            <ul>{rest.map((id) => <li key={id}>{item(id).title}</li>)}</ul>
          </div>
        )}
        {(() => {
          const off = (current ?? []).map(String).filter((id) => !used.includes(id) && byId.has(id));
          return off.length > 0 && <p className="tm-think-warn" data-testid="pz-comes-off">{off.map((id) => `“${item(id).title}”`).join(', ')} {off.length === 1 ? 'comes' : 'come'} off your top 3.</p>;
        })()}
        <p className="muted small">Nothing changes until you press “{doneLabel}”.</p>
      </>
    );
    primary = <Button variant="primary" loading={busy} onClick={() => void finish(used)} data-testid="pz-done">{doneLabel}</Button>;
  }

  return (
    <Modal open onClose={onClose} title={title} dirty={asked > 0 && !busy} discardTitle="Stop comparing?" discardBody="Your answers so far will not be kept. Nothing has been changed."
      footer={<>
        {canBack && <Button variant="ghost" onClick={back} disabled={busy} data-testid="pz-back"><IconArrowLeft /> Back</Button>}
        <span className="grow" />
        <ModalCancel disabled={busy} />
        {primary}
      </>}>
      <div className="tm-pz" data-testid="prioritizer">{body}</div>
    </Modal>
  );
}
