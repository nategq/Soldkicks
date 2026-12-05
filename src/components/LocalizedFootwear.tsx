'use client'

import { useSyncExternalStore } from 'react'
import { localizedFootwear, type LocalizedFootwearItem } from '@/lib/localized-footwear'

function subscribe(onChange: () => void) {
  window.addEventListener('languagechange', onChange)
  return () => window.removeEventListener('languagechange', onChange)
}

function browserLocales() {
  return (navigator.languages?.length ? navigator.languages : [navigator.language]).join(',')
}

/** Locale is used locally for presentation only; nothing is sent or stored. */
export function useFootwearLocales() {
  return useSyncExternalStore(subscribe, browserLocales, () => '').split(',').filter(Boolean)
}

export default function LocalizedFootwear({ item, interactive = true, showCategory = true, showSize = true }: {
  item: LocalizedFootwearItem
  interactive?: boolean
  showCategory?: boolean
  showSize?: boolean
}) {
  const locales = useFootwearLocales()
  const fit = localizedFootwear(item, locales)
  const equivalents = Object.values(fit.equivalents)
  const title = equivalents.length > 1 ? equivalents.join(' · ') : undefined
  const guide = showSize && interactive && (title || fit.guideUrl)

  const Wrapper = guide ? 'div' : 'span'
  return (
    <Wrapper className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-1">
      {showCategory && fit.categoryLabel && <span className="rounded-full bg-blue-500/10 px-1.5 py-0.5 text-[0.67rem] leading-tight text-blue-200">{fit.categoryLabel}</span>}
      {showSize && <span title={title}>{fit.label}</span>}
      {guide && (
        <details className="relative inline-block">
          <summary className="cursor-pointer list-none text-[0.7rem] text-blue-300 underline underline-offset-2 focus-visible:outline focus-visible:outline-2 [&::-webkit-details-marker]:hidden">Size Guide</summary>
          <div className="absolute z-20 mt-1 w-40 rounded-md border border-zinc-600 bg-zinc-950 p-2 text-xs text-zinc-200 shadow-lg">
            {title && <ul className="space-y-1">{equivalents.map(size => <li key={size}>{size}</li>)}</ul>}
            {Object.keys(fit.equivalents).includes('CM') && <p className="mt-1 text-[0.68rem] text-zinc-400">CM is the size-label equivalent, not measured foot length.</p>}
            {fit.guideUrl && <a href={fit.guideUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-blue-300 underline">Brand size chart<span className="sr-only"> (opens in a new tab)</span></a>}
          </div>
        </details>
      )}
    </Wrapper>
  )
}
