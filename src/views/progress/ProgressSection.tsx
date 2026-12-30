import type { ReactNode } from 'react';

export interface ProgressSectionProps {
  id?: string;
  className: string;
  titleId: string;
  title: string;
  description: string;
  count?: string;
  open: boolean;
  onToggle(open: boolean): void;
  children: ReactNode;
}

export function ProgressSection({
  id,
  className,
  titleId,
  title,
  description,
  count,
  open,
  onToggle,
  children,
}: ProgressSectionProps) {
  return (
    <details
      id={id}
      className={`progress-card progress-section ${className}`}
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary className="progress-card-head progress-summary">
        <h2 id={titleId}>{title}</h2>
        <span className="progress-count">{count ?? ''}</span>
        <span className="progress-summary-desc">{description}</span>
      </summary>
      <div className="progress-card-body">{children}</div>
    </details>
  );
}

