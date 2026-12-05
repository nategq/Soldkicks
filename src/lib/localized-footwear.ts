type Category = 'men' | 'women' | 'unisex' | 'kids'
type Unit = 'US' | 'UK' | 'EU' | 'CM' | 'CN'

export type LocalizedFootwearItem = {
  brand?: string | null
  us_size?: string | number | null
  size_system?: string | null
  footwear_sizing?: string | null
  footwear_category?: Category | null
  product_category?: string | null
  apparel_size?: string | null
}

type Row = { m?: number; w?: number; y?: number; uk: number; eu: string | number; cm?: number; cn?: number }
const half = (n: number, length: number) => Array.from({ length }, (_, i) => n + i / 2)

// Numeric CM is the label equivalent, not measured foot length.
const nikeMenEu = [35.5,36,36.5,37.5,38,38.5,39,40,40.5,41,42,42.5,43,44,44.5,45,45.5,46,47,47.5,48,48.5,49,49.5,50,50.5,51,51.5,52,52.5,53,53.5,54,54.5,55,55.5,56,56.5]
const nikeMen = half(3.5, nikeMenEu.length).map((m, i): Row => {
  const cm = [22.5,23,23.5,23.5,24,24,24.5][i] ?? m + 18
  return { m, w: m + 1.5, uk: i < 7 ? m - 0.5 : m - 1, eu: nikeMenEu[i], cm, cn: cm * 10 }
})
const nikeWomenEu = [33.5,34.5,35,35.5,36,36.5,37.5,38,38.5,39,40,40.5,41,42,42.5,43,44,44.5,45,45.5,46,47,47.5,48,48.5,49,49.5,50,50.5,51,51.5,52,52.5,53,53.5,54,54.5,55,55.5]
const nikeWomen = half(3.5, nikeWomenEu.length).map((w, i): Row => {
  const cm = i === 0 ? 21 : w + 17
  return { m: w - 1.5, w, uk: Math.max(1.5, w - 2.5), eu: nikeWomenEu[i], cm, cn: i === 0 ? undefined : cm * 10 }
})
const nikeYouthEu = [32,33,33.5,34,35,35.5,36,36.5,37.5,38,38.5,39,40]
const nikeYouth = half(1, nikeYouthEu.length).map((y, i): Row => {
  const cm = [20,20.5,21,21.5,22,22.5,23,23.5,23.5,24,24,24.5,25][i]
  return { y, uk: i === 0 ? 13.5 : Math.min(6, y - 0.5), eu: nikeYouthEu[i], cm, cn: cm * 10 }
})
const adidasEu = [36,'36 2/3','37 1/3',38,'38 2/3','39 1/3',40,'40 2/3','41 1/3',42,'42 2/3','43 1/3',44,'44 2/3','45 1/3',46,'46 2/3','47 1/3',48,'48 2/3','49 1/3',50,'50 2/3']
const adidasAdult = half(4, adidasEu.length).map((m, i): Row => ({
  m, w: m <= 14.5 ? m + 1 : undefined, uk: m - 0.5, eu: adidasEu[i], cm: m <= 14.5 ? 22 + i / 2 : undefined,
}))
const adidasYouthEu = [35.5,36,'36 2/3','37 1/3',38,'38 2/3','39 1/3',40,'40 2/3']
const adidasYouth = half(3.5, adidasYouthEu.length).map((y, i): Row => ({ y, uk: y - 0.5, eu: adidasYouthEu[i] }))
const newBalanceYouthEu = [35.5,36,37,37.5,38,38.5,39,40]
const newBalanceYouth = half(3.5, newBalanceYouthEu.length).map((y, i): Row => ({ y, uk: y - 0.5, eu: newBalanceYouthEu[i] }))
const newBalanceMenEu = [34,35,35.5,36,37,37.5,38,38.5,39.5,40,40.5,41.5,42,42.5,43,44,44.5,45,45.5,46.5,47,47.5,48.5,49,50,51,52,53,54,55]
const newBalanceMen = [...half(2.5,24),15,16,17,18,19,20].map((m, i): Row => ({
  m, w: m <= 18 ? m + 1.5 : undefined, uk: m - 0.5, eu: newBalanceMenEu[i],
}))
const newBalanceWomenEu = [33,33.5,34,34.5,35,36,36.5,37,37.5,38,39,40,40.5,41,41.5,42.5,43,43.5,44,45,45.5,46,46.5]
const newBalanceWomen = half(3, newBalanceWomenEu.length).map((w, i): Row => ({
  m: w - 1.5, w, uk: w - 2, eu: newBalanceWomenEu[i],
}))

const categoryLabels: Record<Category, string> = { men: 'Men’s', women: 'Women’s', unisex: 'Unisex', kids: 'GS/Kids' }
const europe = new Set('AD AL AT BA BE BG CH CY CZ DE DK EE ES FI FR GR HR HU IS IT LI LT LU LV MC ME MK MT NL NO PL PT RO RS SE SI SK SM TR VA'.split(' '))
export function footwearLocaleUnit(locales: readonly string[]): Unit {
  for (const value of locales) {
    let region: string | undefined
    try { region = new Intl.Locale(value).region } catch { continue }
    if (!region) continue
    if (region === 'GB' || region === 'IE') return 'UK'
    if (region === 'JP') return 'CM'
    if (region === 'CN') return 'CN'
    if (europe.has(region)) return 'EU'
    return 'US'
  }
  return 'US'
}

function chart(brand: string | undefined, scale?: 'm' | 'w' | 'y') {
  if (brand === 'nike' || brand === 'jordan' || brand === 'air jordan') {
    if (scale === 'y') return { rows: nikeYouth, url: 'https://www.nike.com/size-fit/kids-footwear' }
    if (scale === 'w') return { rows: nikeWomen, url: 'https://www.nike.com/size-fit/womens-footwear' }
    return { rows: nikeMen, url: 'https://www.nike.com/size-fit/mens-footwear' }
  }
  if (brand === 'adidas') return scale === 'y'
    ? { rows: adidasYouth, url: 'https://www.adidas.com/us/help/size_charts/kids-shoes' }
    : { rows: adidasAdult, url: 'https://www.adidas.com/us/help/size_charts/shoes/' }
  if (brand === 'new balance') return {
    rows: scale === 'y' ? newBalanceYouth : scale === 'w' ? newBalanceWomen : newBalanceMen,
    url: 'https://www.newbalance.com/size-guide.html',
  }
  return undefined
}

export function localizedFootwear(item: LocalizedFootwearItem, locales: readonly string[] = []) {
  const sizing = item.footwear_sizing
  const category = item.footwear_category ?? (sizing === 'mens' ? 'men' : sizing === 'womens' ? 'women' : sizing === 'youth' ? 'kids' : null)
  const categoryLabel = category ? categoryLabels[category] : null
  const equivalents: Partial<Record<Unit, string>> = {}
  const apparel = item.product_category === 'streetwear' || item.product_category === 'apparel'
  if (apparel) return { label: item.apparel_size ? `Size ${item.apparel_size}` : 'Size not listed', category: null, categoryLabel: null, equivalents, guideUrl: undefined }

  const storedUnit = item.size_system?.trim().toUpperCase() || 'US'
  const rawSize = String(item.us_size ?? '').trim()
  const storedSize = /^\d+(?:\.\d+)?$/.test(rawSize) ? String(Number(rawSize)) : rawSize
  const n = Number(storedSize)
  // A new GS listing has an explicit Kids category, null adult scale, and a supported GS range.
  // Older listings flagged as Kids but still carrying an adult scale must not get GS conversions.
  const gsRange = (storedUnit === 'US' && n >= 4 && n <= 7 && Number.isInteger(n * 2))
    || (storedUnit === 'EU' && n >= 36 && n <= 40)
  const scale = sizing === 'youth' || (category === 'kids' && !sizing && gsRange) ? 'y' : category === 'kids' ? undefined
    : sizing === 'womens' ? 'w' : sizing === 'mens' ? 'm' : category === 'women' ? 'w' : category === 'men' ? 'm' : undefined
  const guide = chart(item.brand?.trim().toLowerCase(), category === 'kids' ? 'y' : scale)
  const fallback = !storedSize ? 'Size not listed' : storedUnit !== 'US' ? `${storedUnit} ${storedSize}`
    : `US ${scale === 'm' ? 'M ' : scale === 'w' ? 'W ' : ''}${storedSize}${scale === 'y' ? 'Y' : ''}`
  const row = scale && storedSize && guide?.rows.find(r => storedUnit === 'EU' ? String(r.eu) === storedSize : storedUnit === 'US' && String(r[scale]) === storedSize)
  if (row) {
    const adult = [row.m === undefined ? null : `M ${row.m}`, row.w === undefined ? null : `W ${row.w}`].filter(Boolean).join(' / ')
    equivalents.US = row.y === undefined ? `US ${adult}` : `US ${row.y}Y`
    equivalents.UK = `UK ${row.uk}`
    equivalents.EU = `EU ${row.eu}`
    if (row.cm !== undefined) equivalents.CM = `CM ${row.cm}`
    if (row.cn !== undefined) equivalents.CN = `CN ${row.cn}`
  }
  return { label: equivalents[footwearLocaleUnit(locales)] ?? fallback, category, categoryLabel, equivalents, guideUrl: guide?.url }
}
