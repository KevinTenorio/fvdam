// Barra de etapas e console do workbench.
import { useEffect, useRef, useState } from 'react';
import { ConsoleMessage } from '/src/app/App.context';

export type StepState = 'ok' | 'stale' | 'error' | 'pending' | 'running';

export interface Step {
  id: string;
  label: string;
  state: StepState;
  detail: string;
  // etapa cuja área está aberta (Solve/Results abrem a área de análise)
  current?: boolean;
  onClick?: () => void;
}

const STATE_TEXT: Record<StepState, string> = {
  ok: 'done',
  stale: 'out of date',
  error: 'needs attention',
  pending: 'to do',
  running: 'running'
};

function StepIcon({ state }: { state: StepState }) {
  switch (state) {
    case 'ok':
      return (
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="7" cy="7" r="7" fill="var(--ok)" />
          <path d="M3.8 7.2l2.1 2.1 4.3-4.6" stroke="#fff" strokeWidth="1.6" fill="none" />
        </svg>
      );
    case 'stale':
      return (
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="7" cy="7" r="7" fill="#b7791f" />
          <path d="M10 5.2A3.3 3.3 0 1 0 10.3 8" stroke="#fff" strokeWidth="1.5" fill="none" />
          <path d="M10.8 3.2v2.6H8.2z" fill="#fff" />
        </svg>
      );
    case 'error':
      return (
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="7" cy="7" r="7" fill="var(--danger)" />
          <path d="M7 3.4v4.4" stroke="#fff" strokeWidth="1.7" />
          <circle cx="7" cy="10.2" r="1" fill="#fff" />
        </svg>
      );
    case 'running':
      return (
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" className="wb-spin">
          <circle cx="7" cy="7" r="5.5" stroke="var(--accent-soft)" strokeWidth="2" fill="none" />
          <path
            d="M7 1.5A5.5 5.5 0 0 1 12.5 7"
            stroke="var(--accent)"
            strokeWidth="2"
            fill="none"
          />
        </svg>
      );
    default:
      return (
        <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
          <circle cx="7" cy="7" r="6" stroke="var(--border-strong)" strokeWidth="1.5" fill="none" />
        </svg>
      );
  }
}

export function StepBar({ steps }: { steps: Step[] }) {
  return (
    <nav className="wb-steps" aria-label="Workflow">
      <ol>
        {steps.map((step, index) => (
          <li key={step.id}>
            {index > 0 && <span className="wb-step-sep" aria-hidden="true" />}
            <button
              type="button"
              className="wb-step"
              data-state={step.state}
              aria-current={step.current ? 'step' : undefined}
              onClick={step.onClick}
              title={`${step.label}: ${step.detail}`}
            >
              <StepIcon state={step.state} />
              <span className="wb-step-label">{step.label}</span>
              <span className="wb-step-detail">{step.detail}</span>
              <span className="sr-only">({STATE_TEXT[step.state]})</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

function time(ms: number) {
  return new Date(ms).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

export function ConsolePanel({
  messages,
  onClear
}: {
  messages: ConsoleMessage[];
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const last = messages[messages.length - 1];
  const errors = messages.filter((m) => m.level === 'error').length;
  useEffect(() => {
    if (open && listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [open, messages.length]);
  return (
    <section className="wb-console" data-open={open} aria-label="Messages">
      <div className="wb-console-head">
        <button
          type="button"
          className="wb-console-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="mg-chevron" data-open={open} aria-hidden="true">
            ▸
          </span>
          Messages
          <span className="mono wb-console-count">{messages.length}</span>
          {errors > 0 && (
            <span className="wb-console-errors">
              {errors} error{errors > 1 ? 's' : ''}
            </span>
          )}
        </button>
        {!open && last && (
          <span className="wb-console-last" data-level={last.level} title={last.text}>
            {last.text}
          </span>
        )}
        <span style={{ flex: 1 }} />
        {open && messages.length > 0 && (
          <button type="button" className="btn btn-dark" onClick={onClear}>
            Clear
          </button>
        )}
      </div>
      {open && (
        <ol ref={listRef} className="wb-console-list" aria-live="polite">
          {messages.length === 0 && <li className="wb-console-empty">No messages yet.</li>}
          {messages.map((message) => (
            <li key={message.id} data-level={message.level}>
              <span className="mono wb-console-time">{time(message.time)}</span>
              <span className="wb-console-level">{message.level}</span>
              <span className="wb-console-text">{message.text}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
