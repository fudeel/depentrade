import type { SVGProps } from "react";

/** Minimal stroke icon set (16px grid). */

type IconProps = SVGProps<SVGSVGElement>;

function Icon({ children, className = "size-4", ...props }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className} {...props}>
      {children}
    </svg>
  );
}

export const CloseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m4 4 8 8M12 4l-8 8" />
  </Icon>
);

export const ArrowRightIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 8h10M9 4l4 4-4 4" />
  </Icon>
);

export const BookIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2.5 3.5c2-.8 3.8-.6 5.5.6 1.7-1.2 3.5-1.4 5.5-.6v9c-2-.8-3.8-.6-5.5.6-1.7-1.2-3.5-1.4-5.5-.6z" />
    <path d="M8 4.1v9" />
  </Icon>
);

export const NetworkIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="3.5" cy="8" r="1.8" />
    <circle cx="12.5" cy="3.5" r="1.8" />
    <circle cx="12.5" cy="12.5" r="1.8" />
    <path d="M5.2 7.2 10.8 4.3M5.2 8.8l5.6 2.9" />
  </Icon>
);

export const PulseIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M1.5 8.5h3l1.5-4 3 8 1.8-5.5 1 1.5h2.7" />
  </Icon>
);

export const TagIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M2 2.5h5.3l6.2 6.2-4.8 4.8L2.5 7.3z" />
    <circle cx="5" cy="5.5" r="1" />
  </Icon>
);

export const CursorIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m3 2.5 9.5 4-4 1.2-1.2 4z" />
  </Icon>
);

export const ChevronIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="m6 4 4 4-4 4" />
  </Icon>
);

/** Brand mark: three nodes feeding one. */
export function BrandMark({ className = "size-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <rect x="1" y="1" width="22" height="22" rx="7" fill="var(--ink)" />
      <path d="M7 6.5c4 0 4 5.5 9 5.5M7 12h9M7 17.5c4 0 4-5.5 9-5.5" stroke="var(--bg)" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <circle cx="17" cy="12" r="2.4" fill="var(--brand)" />
    </svg>
  );
}
