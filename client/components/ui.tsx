import { cloneElement, createContext, isValidElement, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactElement, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { createPortal } from 'react-dom';
import { useBlocker } from 'react-router';
import { CATEGORY_META, type RatingCategory } from '@shared/care';
import { cleanScoreTyping, fmtScore, parseScore, roundScore, SCORE_RANGE, type ScoreKind } from '@shared/score';
import type { EntrySource } from '@shared/types';
import { textShade } from '@/lib/color';
import { isTouch, useScrollCue } from '@/lib/page';
import { IconCheck, IconLock, IconMinus, IconPlus, IconUnlock, IconX } from './icons';

/* ---------- Button ---------- */
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold' | 'default';
type Size = 'sm' | 'md' | 'lg';
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  block?: boolean;
  icon?: boolean;
  loading?: boolean;
}
export function Button({ variant = 'default', size = 'md', block, icon, loading, className = '', children, disabled, ...rest }: ButtonProps) {
  const cls = ['btn', variant !== 'default' && `btn-${variant}`, size !== 'md' && `btn-${size}`, block && 'btn-block', icon && 'btn-icon', className].filter(Boolean).join(' ');
  return (
    <button type="button" className={cls} disabled={disabled || loading} {...rest}>
      {loading ? <span className="spinner" style={{ width: 14, height: 14, borderWidth: 2 }} /> : children}
    </button>
  );
}

/* ---------- Card ---------- */
export function Card({ children, className = '', pad = true, soft, ...rest }: { children: ReactNode; className?: string; pad?: boolean | 'sm'; soft?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={['card', pad === 'sm' ? 'card-pad-sm' : pad ? 'card-pad' : '', soft && 'card-soft', className].filter(Boolean).join(' ')} {...rest}>
      {children}
    </div>
  );
}
/** A card's title row. The title is an h2 (cards sit straight under the page's h1); pass level={3} for a card inside a titled section. */
export function CardHead({ title, sub, actions, level = 2 }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode; level?: 2 | 3 }) {
  const H = level === 3 ? 'h3' : 'h2';
  return (
    <div className="card-head">
      <div className="card-head-text">
        <H className="card-title">{title}</H>
        {sub && <div className="card-sub">{sub}</div>}
      </div>
      {actions && <div className="row card-head-actions">{actions}</div>}
    </div>
  );
}

/* ---------- Page header ---------- */
export function PageHeader({ eyebrow, title, lead, actions }: { eyebrow?: ReactNode; title: ReactNode; lead?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-header">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {lead && <p className="lead">{lead}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

/* ---------- Fields ---------- */
export function Field({ label, hint, error, children, htmlFor }: { label?: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="field">
      {label && <label htmlFor={htmlFor}>{label}</label>}
      {children}
      {hint && !error && <div className="hint">{hint}</div>}
      {error && <div className="error" role="alert">{error}</div>}
    </div>
  );
}
export function TextInput(props: InputHTMLAttributes<HTMLInputElement> & { ref?: React.Ref<HTMLInputElement> }) {
  return <input {...props} />;
}
export function TextArea({ autoGrow = true, ref: outerRef, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { autoGrow?: boolean; ref?: React.Ref<HTMLTextAreaElement> }) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    if (!autoGrow || !ref.current) return;
    const el = ref.current;
    el.style.height = 'auto';
    el.style.height = `${Math.min(480, el.scrollHeight + 2)}px`;
  }, [props.value, autoGrow]);
  const setRef = (el: HTMLTextAreaElement | null) => {
    ref.current = el;
    if (typeof outerRef === 'function') outerRef(el);
    else if (outerRef && typeof outerRef === 'object') (outerRef as React.MutableRefObject<HTMLTextAreaElement | null>).current = el;
  };
  return <textarea ref={setRef} rows={props.rows ?? 3} {...props} />;
}

/* ---------- Score input (one decimal) ---------- */
/**
 * The number box for a rating (0–10) or dream progress (0–100%), which take at most one decimal (owner
 * decision #174). A text field with a decimal keyboard rather than type="number", so "7." can wait for its
 * digit and a decimal comma ("7,5") reads as 7.5; a second digit after the point is not taken. Each complete
 * value in range is reported as it is typed; leaving the box shows the value as it stands. As a spin button,
 * ↑ and ↓ step by one.
 */
export function ScoreInput({ kind, value, onChange, label, disabled, id, className, placeholder = '—', testId }: {
  kind: ScoreKind;
  value: number | null;
  onChange: (v: number) => void;
  label: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  placeholder?: string;
  testId?: string;
}) {
  const { min, max } = SCORE_RANGE[kind];
  const show = (v: number | null) => (v == null ? '' : fmtScore(v));
  const [text, setText] = useState(show(value));
  const focused = useRef(false);
  // Follow a value set elsewhere (the slider, the scale), but never rewrite what is being typed into the same value.
  useEffect(() => {
    const p = parseScore(text, kind);
    if (p.ok && p.value === value) return;
    if (focused.current && value == null) return;
    setText(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const parsed = parseScore(text, kind);
  const invalid = !parsed.ok;
  return (
    <input
      id={id}
      type="text"
      role="spinbutton"
      inputMode="decimal"
      autoComplete="off"
      className={className}
      value={text}
      placeholder={placeholder}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value ?? undefined}
      aria-invalid={invalid || undefined}
      title={invalid ? parsed.error : undefined}
      disabled={disabled}
      data-testid={testId}
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; setText(show(value)); }}
      onChange={(e) => {
        const t = cleanScoreTyping(e.target.value);
        setText(t);
        const p = parseScore(t, kind);
        if (p.ok && p.value != null && p.value !== value) onChange(p.value);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const next = roundScore(Math.max(min, Math.min(max, (value ?? min) + (e.key === 'ArrowUp' ? 1 : -1))));
        setText(show(next));
        if (next !== value) onChange(next);
      }}
    />
  );
}

/* ---------- Rating input 0–10 ---------- */
export function RatingInput({
  value,
  onChange,
  category,
  compact,
  label,
  allowClear,
  disabled,
  labelledBy,
  lowLabel,
  highLabel,
  decimals,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  /**
   * Dreamer ratings take one decimal (owner decision #174): a small box under the scale takes a value in
   * between ("7.5"), and the scale fills up to it. Group session wrap-up ratings and scale polls take one too (#178).
   */
  decimals?: boolean;
  category?: RatingCategory;
  compact?: boolean;
  label?: string;
  allowClear?: boolean;
  disabled?: boolean;
  /** id of the visible question or label, used instead of `label`. */
  labelledBy?: string;
  /** Words for the two ends of the scale ("Not at all", "Completely"), shown under it. */
  lowLabel?: ReactNode;
  highLabel?: ReactNode;
}) {
  const meta = category ? CATEGORY_META[category] : null;
  const style = meta ? ({ '--rating-color': meta.color, '--rating-tint': meta.tint, '--rating-ink': textShade(meta.color) } as React.CSSProperties) : undefined;
  // A radio group: one tab stop (the chosen number, or 0 before anything is chosen); arrow keys move
  // focus and the choice together, stopping at 0 and 10 rather than wrapping round.
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = Math.min(10, Math.max(0, i + step));
    if (next === i) return;
    (e.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
    onChange(next);
  };
  const scale = (
    <div className={`rating-input${compact ? ' compact' : ''}`} role="radiogroup" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label ?? (meta ? `${meta.label} rating` : 'Rating')} aria-busy={disabled || undefined} style={style}>
      {Array.from({ length: 11 }, (_, i) => (
        <button
          key={i}
          type="button"
          role="radio"
          disabled={disabled}
          aria-checked={value === i}
          tabIndex={i === Math.floor(value ?? 0) ? 0 : -1}
          className={value != null && i < value ? 'below' : ''}
          onClick={() => onChange(allowClear && value === i ? null : i)}
          onKeyDown={(e) => onKeyDown(e, i)}
        >
          {i}
          {(i === 0 && lowLabel) || (i === 10 && highLabel) ? <span className="sr-only">, {i === 0 ? lowLabel : highLabel}</span> : null}
        </button>
      ))}
    </div>
  );
  const name = label ?? (meta ? `${meta.label} rating` : 'Rating');
  const exact = decimals ? (
    <div className="rating-exact">
      <span className="muted small" aria-hidden>In between?</span>
      <ScoreInput kind="rating" value={value} onChange={onChange} label={`${name}, exact value`} disabled={disabled} className="rating-exact-input tnum" placeholder="7.5" testId="rating-exact" />
    </div>
  ) : null;
  if (!lowLabel && !highLabel && !exact) return scale;
  return (
    <div className="rating-scale">
      {scale}
      {(lowLabel || highLabel) && <div className="rating-ends" aria-hidden><span>0 = {lowLabel}</span><span>10 = {highLabel}</span></div>}
      {exact}
    </div>
  );
}

/* ---------- Percent input 0–100 ---------- */
/** A slider for the rough value, with minus/plus buttons (steps of 5) and a number box for the exact one (one decimal at most, like 62.5). */
export function PercentInput({ value, onChange, color, label, disabled }: { value: number | null; onChange: (v: number) => void; color?: string; label?: string; disabled?: boolean }) {
  const id = useId();
  const v = value ?? 0;
  const name = label ?? 'Progress';
  // Minus and plus land on the next multiple of five, so 62 goes to 60 or 65.
  const step = (dir: 1 | -1) => onChange(Math.max(0, Math.min(100, dir > 0 ? Math.floor(v / 5) * 5 + 5 : Math.ceil(v / 5) * 5 - 5)));
  return (
    <div className="pct-input" style={color ? ({ '--pct-color': color } as React.CSSProperties) : undefined}>
      <input id={id} type="range" min={0} max={100} step={1} value={v} aria-label={name} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
      <div className="pct-stepper">
        <button type="button" className="btn btn-secondary btn-icon pct-step" aria-label={`${name}: 5% less`} disabled={disabled || v <= 0} onClick={() => step(-1)}><IconMinus /></button>
        <span className="pct-num">
          <ScoreInput kind="progress" value={value} onChange={onChange} label={`${name} percent`} disabled={disabled} className="pct-box tnum" />
          <span className="pct-unit">%</span>
        </span>
        <button type="button" className="btn btn-secondary btn-icon pct-step" aria-label={`${name}: 5% more`} disabled={disabled || v >= 100} onClick={() => step(1)}><IconPlus /></button>
      </div>
    </div>
  );
}

/* ---------- Privacy toggle ---------- */
/**
 * Who can see one entry. It is one switch (a button with aria-pressed: pressed = private) drawn as two options
 * side by side, so the choice and its alternative are both in view; a tap anywhere flips it.
 * `labels` name the two states for screen readers and tooltips ("Rating shared with coach", "Rating private").
 * `explain` puts one plain sentence underneath ("Maya can read this." / "Only you will see this.").
 */
export function PrivacyToggle({ value, onChange, size, labels, coachName, explain, disabled }: { value: boolean; onChange: (v: boolean) => void; size?: 'sm'; labels?: [string, string]; coachName?: string; explain?: ReactNode | ((isPrivate: boolean) => ReactNode); disabled?: boolean }) {
  const [shared, priv] = labels ?? ['Shared with coach', 'Private'];
  const who = coachName ?? 'Coach';
  const line = typeof explain === 'function' ? explain(value) : explain;
  const button = (
    <button type="button" className={`privacy-toggle${size === 'sm' ? ' privacy-toggle-sm' : ''}`} aria-pressed={value} disabled={disabled} onClick={() => onChange(!value)}
      aria-label={`${value ? priv : shared}. ${value ? 'Only you can see this. Tap to share with your coach.' : 'Your coach can see this. Tap to make it private.'}`}
      title={value ? 'Only you can see this. Click to share with your coach.' : 'Your coach can see this. Click to make it private.'}>
      <span className={`privacy-opt${value ? '' : ' on'}`} aria-hidden><IconUnlock />{who} can see</span>
      <span className={`privacy-opt privacy-opt-private${value ? ' on' : ''}`} aria-hidden><IconLock />Only me</span>
    </button>
  );
  if (!line) return button;
  return <span className="privacy-field">{button}<span className="privacy-explain">{line}</span></span>;
}

/* ---------- Chips ---------- */
export function Chip({ children, className = '', color, tint, ...rest }: { children: ReactNode; className?: string; color?: string; tint?: string } & ButtonHTMLAttributes<HTMLSpanElement>) {
  const style = { ...(color ? { '--chip-color': color } : {}), ...(tint ? { '--chip-tint': tint } : {}) } as React.CSSProperties;
  return (
    <span className={`chip ${className}`} style={style} {...(rest as React.HTMLAttributes<HTMLSpanElement>)}>
      {children}
    </span>
  );
}
export function CategoryChip({ category, short }: { category: RatingCategory; short?: boolean }) {
  const m = CATEGORY_META[category];
  return (
    <Chip className="chip-cat" color={m.color} tint={m.tint}>
      <span className="chip-dot" />
      {/* A single letter means nothing read aloud (and "S" is also "session"): the full name goes to screen readers and the tooltip. */}
      {short ? <><span aria-hidden title={m.label}>{m.short}</span><span className="sr-only">{m.label}</span></> : m.label}
    </Chip>
  );
}
/** Where an entry came from. `reflection`: a journal entry written on its own, which is a "Reflection", not a check-in. */
export function SourceChip({ source, coachName, reflection, label }: { source: EntrySource; coachName?: string; reflection?: boolean; label?: string }) {
  const text = label ?? (source === 'session' ? (coachName ? `Session · ${coachName}` : 'Coaching session') : reflection ? 'Reflection' : 'Self check-in');
  return <Chip className={source === 'session' ? 'chip-session' : 'chip-self'}>{text}</Chip>;
}
/** One line that spells CARE out, for under a "CARE" heading. `program` adds the three programme ratings. */
export function CareKey({ program, className = '' }: { program?: boolean; className?: string }) {
  return (
    <p className={`care-key ${className}`}>
      <b>C</b>ontribution, <b>A</b>lignment, <b>R</b>elationships, <b>E</b>nergy{program ? ', plus Commitment, Follow Through and Satisfaction' : ''} — each rated 0 to 10.
    </p>
  );
}
export function PrivateChip({ compact }: { compact?: boolean }) {
  return (
    <Chip className="chip-private" title="Only you can see this">
      <IconLock />
      {!compact && 'Private'}
    </Chip>
  );
}

/* ---------- Avatar ---------- */
export function Avatar({ initials, size, tone }: { initials: string; size?: 'sm' | 'lg'; tone?: 'gold' | 'plum' }) {
  return <span className={['avatar', size && `avatar-${size}`, tone && `avatar-${tone}`].filter(Boolean).join(' ')} aria-hidden>{initials}</span>;
}

/* ---------- Segmented control ---------- */
export function Segmented<T extends string>({ value, onChange, options, ariaLabel }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; ariaLabel?: string }) {
  return (
    <div className="segmented" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- Empty state ---------- */
export function EmptyState({ icon, title, children, action }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon">{icon}</div>}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

/* ---------- Loading ---------- */
export function Spinner() {
  return <span className="spinner" aria-label="Loading" />;
}
export function LoadingPage({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="loading-page">
      <Spinner /> <span>{label}</span>
    </div>
  );
}
export function Skeleton({ h = 16, w = '100%', className = '' }: { h?: number; w?: number | string; className?: string }) {
  return <div className={`skeleton ${className}`} style={{ height: h, width: w }} aria-hidden />;
}

/* ---------- Stat tile ---------- */
export function Stat({ label, value, sub, delta }: { label: ReactNode; value: ReactNode; sub?: ReactNode; delta?: number | null }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value tnum">{value}</div>
      {(sub || delta != null) && (
        <div className="stat-sub row">
          {delta != null && <Delta value={delta} />}
          {sub && <span>{sub}</span>}
        </div>
      )}
    </div>
  );
}
/**
 * A change, rounded to one decimal and shown with one only when it has one ("▲ 0.5", "▲ 2.5 points", "▲ 1 point"):
 * ratings and progress take one decimal (owner decision #174), so a change does too.
 */
export function Delta({ value, suffix = '' }: { value: number | null | undefined; suffix?: string }) {
  if (value == null) return null;
  const r = roundScore(value);
  const cls = r > 0 ? 'delta-up' : r < 0 ? 'delta-down' : 'delta-flat';
  const s = fmtScore(Math.abs(r));
  // Unit suffixes are written plural (" pts"); one point reads singular.
  const unit = s === '1' && suffix.endsWith('s') ? suffix.slice(0, -1) : suffix;
  // The arrow is for the eye; screen readers hear "up" or "down" instead of "black up-pointing triangle".
  return (
    <span className={`delta ${cls} tnum`}>
      <span aria-hidden>{r > 0 ? '▲' : r < 0 ? '▼' : '•'} </span>
      {r !== 0 && <span className="sr-only">{r > 0 ? 'up ' : 'down '}</span>}
      {r === 0 ? 'no change' : `${s}${unit}`}
    </span>
  );
}

/* ---------- Progress bar ---------- */
export function Bar({ value, color, large, label }: { value: number | null; color?: string; large?: boolean; label?: string }) {
  return (
    <div className={`bar${large ? ' bar-lg' : ''}`} role="progressbar" aria-valuenow={value ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label={label} style={color ? ({ '--bar-color': color } as React.CSSProperties) : undefined}>
      <span style={{ width: `${value ?? 0}%` }} />
    </div>
  );
}

/* ---------- Checkbox (round) ---------- */
export function Check({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" className="check" role="checkbox" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}>
      {checked && <IconCheck />}
    </button>
  );
}

/* ---------- Modal ---------- */
const focusables = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')].filter((el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length > 0);

// Open dialogs, innermost last: only the top one answers Escape and keeps Tab inside it.
const openDialogs: HTMLElement[] = [];

/** The guarded "close" of the dialog we are inside: asks before discarding when the dialog is `dirty`. */
const ModalCloseCtx = createContext<(() => void) | null>(null);
export const useModalClose = () => useContext(ModalCloseCtx);

/**
 * `footer`: buttons that stay pinned under the scrolling body. (A button row at the end of a form inside the body
 * can get the same treatment with className="modal-actions".)
 * `dirty`: there is unsaved writing. A tap on the backdrop is then ignored, and the X, Escape and <ModalCancel>
 * ask "Discard what you wrote?" first.
 */
export function Modal({ open, onClose, title, children, footer, size, dirty, discardTitle = 'Discard what you wrote?', discardBody = 'It hasn’t been saved.' }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'lg'; dirty?: boolean; discardTitle?: string; discardBody?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [asking, setAsking] = useState(false);
  // Callers often pass a new onClose on every render; the effect below must not re-run for that,
  // or it would pull focus back to the first field while someone types in another.
  const onCloseRef = useRef(onClose);
  const dirtyRef = useRef(dirty);
  useEffect(() => { onCloseRef.current = onClose; dirtyRef.current = dirty; });
  const requestClose = useCallback(() => { if (dirtyRef.current) setAsking(true); else onCloseRef.current(); }, []);
  useEffect(() => { if (!open) setAsking(false); }, [open]);
  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const opener = document.activeElement instanceof HTMLElement && !dialog.contains(document.activeElement) ? document.activeElement : null;
    openDialogs.push(dialog);
    const onKey = (e: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== dialog) return;
      if (e.key === 'Escape') requestClose();
      if (e.key !== 'Tab') return;
      // Keep Tab inside the dialog.
      const els = focusables(dialog);
      const inside = dialog.contains(document.activeElement) && document.activeElement !== dialog;
      if (!els.length) return;
      if (e.shiftKey && (!inside || document.activeElement === els[0])) { e.preventDefault(); els[els.length - 1].focus(); }
      else if (!e.shiftKey && (!inside || document.activeElement === els[els.length - 1])) { e.preventDefault(); els[0].focus(); }
    };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // With a keyboard, start in the first field. On a touch screen that would raise the on-screen keyboard over
    // half the sheet before it has been read, so focus goes to the dialog itself (its title is announced).
    const first = isTouch() ? null : focusables(dialog).find((el) => el.matches('input, textarea, select, button:not(.modal-close)'));
    (first ?? dialog).focus({ preventScroll: !first });
    return () => {
      const i = openDialogs.indexOf(dialog);
      if (i >= 0) openDialogs.splice(i, 1);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
      // Give focus back to whatever opened the dialog, unless that is gone or focus has already moved on.
      const active = document.activeElement;
      if (opener?.isConnected && (!active || active === document.body || dialog.contains(active))) opener.focus();
    };
  }, [open, requestClose]);
  if (!open) return null;
  return createPortal(
    // The dialog is portaled, but React still bubbles its events through the component tree: a form submitted in
    // here must never also submit a form the dialog happens to be rendered inside.
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !dirty) onClose(); }} onSubmit={(e) => e.stopPropagation()}>
      <div className={`modal${size === 'lg' ? ' modal-lg' : ''}`} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} ref={ref}>
        <div className="modal-head">
          <h2 id={titleId} className="modal-title">{title}</h2>
          <Button variant="ghost" icon className="modal-close" aria-label="Close" onClick={requestClose}><IconX /></Button>
        </div>
        <ModalCloseCtx.Provider value={requestClose}>
          <div className="modal-body">{children}</div>
          {footer && <div className="modal-foot">{footer}</div>}
        </ModalCloseCtx.Provider>
      </div>
      {asking && (
        <ConfirmDialog open onClose={() => setAsking(false)} onConfirm={() => { setAsking(false); onClose(); }} title={discardTitle} body={discardBody} confirmLabel="Discard" cancelLabel="Keep editing" danger />
      )}
    </div>,
    document.body,
  );
}

/** A Cancel button for inside a Modal: closes it, asking first when the dialog is `dirty`. */
export function ModalCancel({ children = 'Cancel', ...rest }: ButtonProps) {
  const close = useModalClose();
  return <Button variant="secondary" {...rest} onClick={(e) => { rest.onClick?.(e); if (!e.defaultPrevented) close?.(); }}>{children}</Button>;
}

export function ConfirmDialog({ open, onClose, onConfirm, title, body, confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger, loading }: { open: boolean; onClose: () => void; onConfirm: () => void; title: ReactNode; body?: ReactNode; confirmLabel?: string; cancelLabel?: string; danger?: boolean; loading?: boolean }) {
  return (
    <Modal open={open} onClose={onClose} title={title} footer={<><Button variant="secondary" onClick={onClose}>{cancelLabel}</Button><Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} loading={loading}>{confirmLabel}</Button></>}>
      {body && <p style={{ color: 'var(--ink-2)' }}>{body}</p>}
    </Modal>
  );
}

/* ---------- Menu (simple dropdown) ---------- */
export function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOutside: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onOutside(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOutside, active]);
}

/**
 * A button that opens a short list of choices. The list is drawn on top of everything (portaled, position: fixed)
 * and kept inside the screen, so it is never clipped by a scrolling column or pushed off the edge; it opens upwards
 * when there is more room above. Items are plain <button className="menu-item"> / <Link className="menu-item">;
 * add "menu-item-danger" to a destructive one (it gets a divider and a gap above it).
 * The trigger gets aria-expanded and aria-controls here: do not set aria-haspopup on it.
 */
export function Dropdown({ trigger, children, align = 'right', menuClassName = '' }: { trigger: (open: boolean) => ReactNode; children: ReactNode; align?: 'left' | 'right'; menuClassName?: string }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const triggerEl = () => ref.current?.querySelector<HTMLElement>('button, a[href]') ?? null;

  const place = useCallback(() => {
    const menu = menuRef.current;
    const wrap = ref.current;
    if (!menu || !wrap) return;
    const edge = 12;
    const t = (triggerEl() ?? wrap).getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    // The phone's bottom nav is a floor: the menu never runs under it.
    const nav = document.querySelector<HTMLElement>('.mobile-nav');
    const floor = (nav && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect().top : window.innerHeight) - edge;
    const w = menu.offsetWidth;
    const h = menu.scrollHeight + 2;
    const below = floor - (t.bottom + 6);
    const above = t.top - 6 - edge;
    const up = h > below && above > below;
    const maxHeight = Math.max(120, up ? above : below);
    const left = Math.max(edge, Math.min(vw - w - edge, align === 'left' ? t.left : t.right - w));
    const top = up ? Math.max(edge, t.top - 6 - Math.min(h, maxHeight)) : t.bottom + 6;
    setPos((p) => (p && p.top === top && p.left === left && p.maxHeight === maxHeight ? p : { top, left, maxHeight }));
  }, [align]);

  useLayoutEffect(() => { if (open) place(); else setPos(null); }, [open, place]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (ref.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);
  // The list lives at the end of the page, so focus is carried into it (and back to the trigger on leaving).
  const placed = pos !== null;
  useEffect(() => { if (open && placed) menuRef.current?.focus({ preventScroll: true }); }, [open, placed]);

  // Choosing an item hands focus back to the trigger, so a dialog the item opens can return it there.
  const choose = () => { triggerEl()?.focus(); setOpen(false); };
  const items = () => [...(menuRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]') ?? [])];
  // Escape closes (back to the trigger), the arrow keys move through the items, and tabbing past either end closes.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target === triggerEl()) { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'Escape') { e.stopPropagation(); choose(); return; }
    const els = items();
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Tab') {
      if (!menuRef.current?.contains(document.activeElement)) return;
      if ((e.shiftKey && i <= 0) || (!e.shiftKey && i === els.length - 1)) { e.preventDefault(); choose(); }
      return;
    }
    const next = e.key === 'ArrowDown' ? (i + 1) % els.length : e.key === 'ArrowUp' ? (i <= 0 ? els.length - 1 : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? els.length - 1 : null;
    if (next == null || !els.length) return;
    e.preventDefault();
    els[next]!.focus();
  };
  // Only a move to another element counts: a click elsewhere (which may focus nothing) is the mousedown handler's.
  const onBlur = (e: React.FocusEvent) => {
    const to = e.relatedTarget;
    if (to instanceof Node && !ref.current?.contains(to) && !menuRef.current?.contains(to)) setOpen(false);
  };
  const node = trigger(open);
  const button = isValidElement(node)
    ? cloneElement(node as ReactElement<Record<string, unknown>>, { 'aria-expanded': open, 'aria-controls': open ? menuId : undefined, 'aria-haspopup': undefined })
    : node;
  return (
    <div className="user-menu" ref={ref} onKeyDown={onKeyDown} onBlur={open ? onBlur : undefined}>
      <div onClick={() => setOpen((o) => !o)}>{button}</div>
      {open && createPortal(
        <div
          ref={menuRef}
          id={menuId}
          tabIndex={-1}
          className={`menu menu-floating ${menuClassName}`}
          style={pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight } : { top: 0, left: 0, visibility: 'hidden' }}
          onClick={choose}
        >
          {children}
        </div>,
        document.body,
      )}
    </div>
  );
}

/* ---------- Leaving with unsaved writing ---------- */
/**
 * Render <DiscardGuard when={dirty && !save.isPending} /> in a page with a form. While `when` is true, leaving the
 * page (a link, Back, the nav) asks first, and closing the tab gets the browser's own warning.
 * To leave on purpose after saving, navigate once `when` is false, or pass state: { skipGuard: true }.
 */
export function DiscardGuard({ when, title = 'Leave without saving?', body = 'What you wrote on this page hasn’t been saved.', confirmLabel = 'Leave' }: { when: boolean; title?: string; body?: ReactNode; confirmLabel?: string }) {
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    when && currentLocation.pathname !== nextLocation.pathname && !(nextLocation.state as { skipGuard?: boolean } | null)?.skipGuard);
  useEffect(() => {
    if (!when) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [when]);
  // Saved (or emptied) while the question was up: carry on to where they were going.
  useEffect(() => { if (blocker.state === 'blocked' && !when) blocker.proceed(); }, [blocker, when]);
  return (
    <ConfirmDialog open={blocker.state === 'blocked'} onClose={() => blocker.reset?.()} onConfirm={() => blocker.proceed?.()} title={title} body={body} confirmLabel={confirmLabel} cancelLabel="Keep editing" danger />
  );
}

/* ---------- Sideways scroller with a cue ---------- */
/**
 * A strip that scrolls sideways (chips, steps, a wide table) and shows that it does: the edge that hides more
 * fades out. `label` names it for screen readers and makes it reachable by keyboard.
 */
export function ScrollX({ children, className = '', label, current, ...rest }: { children: ReactNode; label?: string; /** Selector of the item to keep in view, e.g. '.active'. */ current?: string } & HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null);
  useScrollCue(ref, undefined, current);
  return (
    <div ref={ref} className={`scroll-x scroll-cue ${className}`} role={label ? 'group' : undefined} aria-label={label} tabIndex={label ? 0 : undefined} {...rest}>
      {children}
    </div>
  );
}
