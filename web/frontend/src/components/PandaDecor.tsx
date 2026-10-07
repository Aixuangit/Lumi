import type { HTMLAttributes } from 'react';

export function BambooSprig() {
  return <svg className="bamboo-sprig" viewBox="0 0 52 52" aria-hidden="true" fill="none">
    <path d="M13 43C26 33 30 18 39 8" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
    <path d="M26 28C10 28 9 17 9 17c13-2 19 3 17 11ZM31 21C31 8 22 5 22 5c-5 10-1 17 9 16ZM25 31c15 4 22-4 22-4-10-8-18-7-22 4ZM36 15c13 1 15-7 15-7-9-3-15-1-15 7Z" fill="currentColor" />
  </svg>;
}

export function PandaSticker({ large = false }: {large?: boolean}) {
  return <span className={`panda-sticker ${large ? 'panda-sticker-large' : ''}`} aria-hidden="true">
    <BambooSprig /><img src="./static/lumi-panda.png" alt="" /><span className="panda-spark">✦</span>
  </span>;
}

export default function PageTitle({ children, className = '', ...props }: HTMLAttributes<HTMLHeadingElement>) {
  return <h1 {...props} className={`page-title panda-page-title ${className}`}>
    <span className="panda-title-text">{children}</span><PandaSticker />
  </h1>;
}
