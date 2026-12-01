import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { strings } from '../strings.ts';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'quiet';
  icon?: ReactNode;
};

// The app's button: a pill. Primary is the one action colour; secondary is white; quiet is text only.
export function Button({ variant = 'secondary', icon, children, className = '', ...rest }: ButtonProps) {
  return (
    <button className={`btn btn-${variant} ${className}`} {...rest}>
      {icon}
      <span>{children}</span>
    </button>
  );
}

// A full-area message for loading, error, and empty states.
export function StateMessage({
  title,
  children,
  action,
  tone = 'neutral',
}: {
  title?: string;
  children: ReactNode;
  action?: ReactNode;
  tone?: 'neutral' | 'error';
}) {
  return (
    <div className={`state state-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {title && <h2 className="state-title">{title}</h2>}
      <p>{children}</p>
      {action}
    </div>
  );
}

export function RetryButton({ onClick }: { onClick: () => void }) {
  return <Button onClick={onClick}>{strings.errors.retry}</Button>;
}

// A soft white card. The heading is a small chip with a line icon that names what the card is for.
export function Card({
  icon,
  title,
  headingId,
  className = '',
  children,
}: {
  icon?: ReactNode;
  title?: string;
  headingId?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`card ${className}`} aria-labelledby={title ? headingId : undefined}>
      {title && (
        <h2 id={headingId} className="chip">
          {icon}
          {title}
        </h2>
      )}
      {children}
    </section>
  );
}
