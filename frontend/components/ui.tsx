import React from 'react';

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** Shared input/label/textarea class strings for a consistent modern form look. */
export const inputCls =
  'w-full rounded-xl border border-slate-200 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] px-3.5 py-2.5 text-slate-900 dark:text-white placeholder:text-slate-400 shadow-sm outline-none transition focus:border-brand-400 focus:ring-4 focus:ring-brand-500/15';
export const labelCls = 'block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1.5';

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'lg';
};

export const Button: React.FC<ButtonProps> = ({ variant = 'primary', size = 'md', className, ...props }) => {
  const sizes = {
    sm: 'px-3.5 py-1.5 text-sm rounded-lg',
    md: 'px-5 py-2.5 text-sm rounded-xl',
    lg: 'px-6 py-3 text-base rounded-2xl',
  }[size];
  const variants = {
    primary:
      'text-white bg-gradient-to-r from-brand-600 to-violet-600 hover:from-brand-500 hover:to-violet-500 shadow-lg shadow-brand-600/25 hover:shadow-brand-600/40',
    secondary:
      'text-slate-700 dark:text-slate-200 bg-white/80 dark:bg-white/[0.06] border border-slate-200 dark:border-white/10 hover:bg-white dark:hover:bg-white/[0.1] shadow-sm',
    ghost: 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/[0.06]',
    danger: 'text-white bg-gradient-to-r from-rose-500 to-red-500 hover:from-rose-400 hover:to-red-400 shadow-lg shadow-red-500/25',
    success: 'text-white bg-gradient-to-r from-emerald-500 to-green-500 hover:from-emerald-400 hover:to-green-400 shadow-lg shadow-emerald-500/25',
  }[variant];
  return (
    <button
      {...props}
      className={cn(
        'inline-flex items-center justify-center gap-2 font-semibold transition-all duration-200 active:scale-[.98] disabled:opacity-50 disabled:cursor-not-allowed disabled:active:scale-100',
        sizes, variants, className,
      )}
    />
  );
};

export const Card: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className, ...props }) => (
  <div
    {...props}
    className={cn(
      'rounded-2xl border border-slate-200/70 dark:border-white/10 bg-white/80 dark:bg-white/[0.04] backdrop-blur-xl shadow-card',
      className,
    )}
  />
);

export const Badge: React.FC<{ tone?: 'brand' | 'green' | 'red' | 'amber' | 'slate'; className?: string; children: React.ReactNode }> = ({ tone = 'slate', className, children }) => {
  const tones = {
    brand: 'bg-brand-50 text-brand-700 dark:bg-brand-500/10 dark:text-brand-300 ring-1 ring-brand-500/20',
    green: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300 ring-1 ring-emerald-500/20',
    red: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300 ring-1 ring-rose-500/20',
    amber: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-300 ring-1 ring-amber-500/20',
    slate: 'bg-slate-100 text-slate-600 dark:bg-white/10 dark:text-slate-300',
  }[tone];
  return <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold', tones, className)}>{children}</span>;
};

export const GradientText: React.FC<{ className?: string; children: React.ReactNode }> = ({ className, children }) => (
  <span className={cn('bg-gradient-to-r from-brand-600 via-violet-600 to-fuchsia-500 bg-clip-text text-transparent dark:from-brand-300 dark:via-violet-300 dark:to-fuchsia-300', className)}>
    {children}
  </span>
);

export const Spinner: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={cn('animate-spin h-5 w-5', className)} viewBox="0 0 24 24" fill="none">
    <circle className="opacity-20" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
    <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
  </svg>
);

/** App logo mark (gradient tile with the owner's avatar). */
export const Logo: React.FC<{ className?: string }> = ({ className }) => (
  <div className={cn('relative h-9 w-9 rounded-xl overflow-hidden ring-1 ring-black/5 shadow-md', className)}>
    <div className="absolute inset-0 bg-gradient-to-br from-brand-500 to-violet-600" />
    <img src="/defaults/avatar.jpg" alt="" className="absolute inset-0 w-full h-full object-cover mix-blend-luminosity opacity-90" />
  </div>
);

/** Sticky translucent app header for interviewer screens. */
export const AppHeader: React.FC<{ left?: React.ReactNode; right?: React.ReactNode }> = ({ left, right }) => (
  <header className="sticky top-0 z-30 border-b border-slate-200/60 dark:border-white/10 bg-white/70 dark:bg-slate-950/60 backdrop-blur-xl">
    <div className="max-w-6xl mx-auto px-5 sm:px-6 h-16 flex items-center justify-between gap-4">
      <div className="flex items-center gap-3 min-w-0">{left}</div>
      <div className="flex items-center gap-2 shrink-0">{right}</div>
    </div>
  </header>
);
