const WINDOW_PATH =
  'M256 148 C270 148 275 154 278 166 L330 348 C336 369 324 379 304 379 H208 C188 379 176 369 182 348 L234 166 C237 154 242 148 256 148 Z';

export function BrandMark({ size = 40 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      aria-hidden="true"
      focusable="false"
      className="brand-mark"
    >
      <defs>
        <clipPath id="tandem-tempo-window">
          <path d={WINDOW_PATH} />
        </clipPath>
      </defs>
      <rect width="512" height="512" rx="114" fill="#1D2820" />
      <path
        d="M256 86 C292 86 307 93 318 122 L410 390 C420 415 402 424 374 424 H138 C110 424 92 415 102 390 L194 122 C205 93 220 86 256 86 Z"
        fill="#F1E9D4"
      />
      <path d={WINDOW_PATH} fill="#101612" />
      <g clipPath="url(#tandem-tempo-window)">
        <line x1="256" y1="157" x2="214" y2="354" stroke="#EE5A32" strokeWidth="21" strokeLinecap="round" />
        <circle cx="234" cy="258" r="21" fill="#F0C15B" />
      </g>
    </svg>
  );
}
