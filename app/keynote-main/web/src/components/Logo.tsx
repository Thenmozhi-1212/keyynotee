import type { CSSProperties } from 'react';
import { WORDMARK_PATH } from './wordmark';

/** The yellow W2F logo tile. */
export function Logo({ style }: { style?: CSSProperties }) {
  return (
    <svg viewBox="0 0 301 299" aria-hidden="true" style={style}>
      <rect x="1" y="0" width="299" height="299" rx="32" fill="#FCD406" />
      <path fill="#fff" fillRule="evenodd" d={WORDMARK_PATH} />
    </svg>
  );
}
