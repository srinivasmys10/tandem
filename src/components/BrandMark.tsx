export function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      aria-hidden="true"
      focusable="false"
      className="brand-mark"
    >
      <rect width="36" height="36" rx="8" fill="#F1E9D4" />
      <path d="M8.5 16.5A3.5 3.5 0 0 1 12 13a3.5 3.5 0 0 1 3.5 3.5V36h-7Z" fill="#161D17" />
      <path d="M20.5 11.5A3.5 3.5 0 0 1 24 8a3.5 3.5 0 0 1 3.5 3.5V36h-7Z" fill="#EE5A32" />
    </svg>
  );
}
