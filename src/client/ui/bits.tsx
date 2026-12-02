import { useEffect, useRef, useState, type ReactNode } from 'react';

/** The logo: "One Cut", sliced on a diagonal with the lower half nudged. */
export const Wordmark = ({ size = 'md' }: { size?: 'sm' | 'md' }) => (
  <span className={`wordmark wordmark-${size}`} role="img" aria-label="One Cut">
    <span className="wm-top" aria-hidden="true">
      One Cut
    </span>
    <span className="wm-bottom" aria-hidden="true">
      One Cut
    </span>
  </span>
);

export const Chip = ({ children, tone = 'paper' }: { children: ReactNode; tone?: 'paper' | 'accent' | 'ghost' }) => (
  <span className={`chip chip-${tone}`}>{children}</span>
);

/** Five squares, filled by grade: the same meter as the shared comment. */
export const Meter = ({ stars }: { stars: number }) => (
  <span className="meter" role="img" aria-label={`${stars} out of 5`}>
    {Array.from({ length: 5 }, (_, i) => (
      <span key={i} className={i < stars ? 'meter-on' : 'meter-off'} />
    ))}
  </span>
);

/** Avatar from a Snoovatar URL, falling back to a paper badge with an initial. */
export const Avatar = ({ src, name }: { src: string | null; name: string }) => {
  // Remember which image failed, so a different player's image in the same slot still gets a try.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const safeSrc = src && /^https?:\/\//i.test(src) ? src : null;
  if (safeSrc && failedSrc !== safeSrc) {
    return <img className="avatar" src={safeSrc} alt="" onError={() => setFailedSrc(safeSrc)} loading="lazy" />;
  }
  return (
    <span className="avatar avatar-fallback" aria-hidden="true">
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
};

export const Spinner = () => <span className="spinner" aria-hidden="true" />;

type ConfirmProps = {
  readonly open: boolean;
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly focusCancel?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
};

/**
 * A modal sheet: focus moves in, Tab stays inside, Escape cancels, and focus
 * returns to where it was when the sheet closes. The confirm button ignores
 * repeat presses (a double click or held Enter).
 */
export const ConfirmSheet = (props: ConfirmProps) => {
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const confirmed = useRef(false);
  const { open, onCancel, onConfirm, focusCancel } = props;
  const onCancelRef = useRef(onCancel);
  useEffect(() => {
    onCancelRef.current = onCancel;
  }, [onCancel]);

  useEffect(() => {
    if (!open) return;
    confirmed.current = false;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (focusCancel ? cancelRef.current : confirmRef.current)?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        onCancelRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusable = [...(sheetRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;
      const inside = sheetRef.current?.contains(document.activeElement) ?? false;
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (before?.isConnected) before.focus();
    };
  }, [open, focusCancel]);
  if (!open) return null;
  const confirm = (): void => {
    if (confirmed.current) return;
    confirmed.current = true;
    onConfirm();
  };
  return (
    <div className="sheet-backdrop" onClick={onCancel}>
      <div
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-title"
        aria-describedby="sheet-body"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="tape" aria-hidden="true" />
        <h2 id="sheet-title">{props.title}</h2>
        <p id="sheet-body">{props.body}</p>
        <div className="sheet-actions">
          <button type="button" className="btn btn-ghost" ref={cancelRef} onClick={onCancel}>
            {props.cancelLabel}
          </button>
          <button type="button" className="btn btn-primary" ref={confirmRef} onClick={confirm}>
            {props.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export const ScissorsIcon = () => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="6" cy="6" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
    <circle cx="6" cy="18" r="3" fill="none" stroke="currentColor" strokeWidth="2" />
    <path d="M8.6 7.6 20 18M8.6 16.4 20 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

export const CommentIcon = () => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path
      d="M4 5h16v10H9l-5 4z"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </svg>
);

export const CopyIcon = () => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <rect x="8" y="8" width="12" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
    <path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" fill="none" stroke="currentColor" strokeWidth="2" />
  </svg>
);

export const RefreshIcon = () => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
  </svg>
);

export const MuteIcon = ({ muted }: { muted: boolean }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 9h4l5-4v14l-5-4H4z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
    {muted ? (
      <path d="M17 9l5 6M22 9l-5 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    ) : (
      <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    )}
  </svg>
);

export const ArrowIcon = ({ dir }: { dir: 'left' | 'right' | 'up' | 'down' }) => {
  const rot = { up: 0, right: 90, down: 180, left: 270 }[dir];
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" style={{ transform: `rotate(${rot}deg)` }}>
      <path d="M12 19V5M6 11l6-6 6 6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
};

export const RotateIcon = ({ dir }: { dir: 'ccw' | 'cw' }) => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true" style={dir === 'cw' ? { transform: 'scaleX(-1)' } : undefined}>
    <path d="M5 12a7 7 0 1 0 2.1-5M5 4v4h4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const PlayIcon = () => (
  <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M8 5l11 7-11 7z" fill="currentColor" />
  </svg>
);

/** A stat on a paper card: big number, small label. */
export const Stat = ({ value, label }: { value: ReactNode; label: string }) => (
  <div className="stat">
    <strong>{value}</strong>
    <span>{label}</span>
  </div>
);

/** A switch that reads like a checkbox to assistive tech. */
export const Switch = (p: { checked: boolean; label: string; disabled?: boolean; onChange: (v: boolean) => void }) => (
  <label className={`switch${p.disabled ? ' is-disabled' : ''}`}>
    <input type="checkbox" checked={p.checked} disabled={p.disabled} onChange={(e) => p.onChange(e.target.checked)} />
    <span className="switch-track" aria-hidden="true">
      <span className="switch-thumb" />
    </span>
    <span>{p.label}</span>
  </label>
);

/** Loading, error and empty states shared by every tab. */
export const Pane = (p: {
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  retryLabel?: string;
  children?: ReactNode;
}) => {
  if (p.loading) {
    return (
      <div className="pane-state" aria-busy="true">
        <Spinner />
      </div>
    );
  }
  if (p.error) {
    return (
      <div className="pane-state" role="alert">
        <p>{p.error}</p>
        {p.onRetry && (
          <button type="button" className="btn btn-paper btn-small" onClick={p.onRetry}>
            {p.retryLabel ?? 'Try again'}
          </button>
        )}
      </div>
    );
  }
  return <>{p.children}</>;
};
