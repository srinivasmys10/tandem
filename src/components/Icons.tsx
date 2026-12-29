import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

function baseProps(size: number): IconProps {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    focusable: false,
  };
}

export function PlayIcon({ size = 22, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <path d="M8.5 5.8c0-.8.9-1.3 1.6-.9l8.2 5.3c.7.4.7 1.4 0 1.8l-8.2 5.3c-.7.4-1.6-.1-1.6-.9V5.8Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function StopIcon({ size = 22, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <rect x="6.5" y="6.5" width="11" height="11" rx="2.2" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function MinusIcon({ size = 18, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <path d="M6 12h12" />
    </svg>
  );
}

export function PlusIcon({ size = 18, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <path d="M12 6v12M6 12h12" />
    </svg>
  );
}

export function WaveIcon({ size = 20, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <path d="M4 10v4M8 6.5v11M12 9v6M16 4.5v15M20 10v4" />
    </svg>
  );
}

export function SpeakerIcon({ size = 18, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <path d="M4 9.5h3l4.2-3.3v11.6L7 14.5H4a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1Z" />
      <path d="M15 9.2a4 4 0 0 1 0 5.6M17.8 6.6a7.6 7.6 0 0 1 0 10.8" />
    </svg>
  );
}

export function PedalIcon({ size = 18, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <path d="M12 4v8.5" />
      <path d="M7.5 16.8 5.2 12.6a1.6 1.6 0 0 1 2.7-1.7l2 2.9h4.2l2-2.9a1.6 1.6 0 0 1 2.7 1.7l-2.3 4.2a3 3 0 0 1-2.6 1.6h-3.8a3 3 0 0 1-2.6-1.6Z" />
    </svg>
  );
}

export function KeyboardIcon({ size = 28, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <rect x="2.5" y="5.5" width="19" height="13" rx="2.5" />
      <path d="M7 5.5v7.5M12 5.5v7.5M17 5.5v7.5M2.5 13h19" />
      <path d="M5.4 10h3.2M10.4 10h3.2M15.4 10h3.2" strokeWidth="2.4" />
    </svg>
  );
}

export function CheckIcon({ size = 16, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <path d="m5 12.5 4.3 4.2L19 7" />
    </svg>
  );
}

/** Focus session — a clock face. */
export function FocusIcon({ size = 22, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <circle cx="12" cy="13" r="8" />
      <path d="M12 9v4l2.6 1.7M9.5 3h5" />
    </svg>
  );
}

/** Progress — rising bars. */
export function ChartIcon({ size = 22, ...rest }: IconProps & { size?: number }) {
  return (
    <svg {...baseProps(size)} {...rest}>
      <path d="M4 20h16" />
      <path d="M7 20v-6M12 20V8M17 20V4" />
    </svg>
  );
}
