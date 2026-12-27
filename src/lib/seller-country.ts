// Intersection of Stripe global availability and the self-serve Connect regions.
// Stripe can still restrict Express onboarding and capabilities per platform/country.
export const sellerCountryOptions=[
  {code:'US',label:'United States'},
  {code:'AT',label:'Austria'},
  {code:'BE',label:'Belgium'},
  {code:'BG',label:'Bulgaria'},
  {code:'CA',label:'Canada'},
  {code:'HR',label:'Croatia'},
  {code:'CY',label:'Cyprus'},
  {code:'CZ',label:'Czechia'},
  {code:'DK',label:'Denmark'},
  {code:'EE',label:'Estonia'},
  {code:'FI',label:'Finland'},
  {code:'FR',label:'France'},
  {code:'DE',label:'Germany'},
  {code:'GR',label:'Greece'},
  {code:'HU',label:'Hungary'},
  {code:'IE',label:'Ireland'},
  {code:'IT',label:'Italy'},
  {code:'LV',label:'Latvia'},
  {code:'LI',label:'Liechtenstein'},
  {code:'LT',label:'Lithuania'},
  {code:'LU',label:'Luxembourg'},
  {code:'MT',label:'Malta'},
  {code:'NL',label:'Netherlands'},
  {code:'NO',label:'Norway'},
  {code:'PL',label:'Poland'},
  {code:'PT',label:'Portugal'},
  {code:'RO',label:'Romania'},
  {code:'SK',label:'Slovakia'},
  {code:'SI',label:'Slovenia'},
  {code:'ES',label:'Spain'},
  {code:'SE',label:'Sweden'},
  {code:'CH',label:'Switzerland'},
  {code:'GB',label:'United Kingdom'},
] as const;

export type SellerCountry=typeof sellerCountryOptions[number]['code'];

export function sellerCountryAllowed(country: string,mode:string|undefined):country is SellerCountry{
  return country==='US'||(mode==='test'&&sellerCountryOptions.some(option=>option.code===country));
}

export function stripeCountry(value:unknown):string|null{
  return typeof value==='string'&&/^[A-Z]{2}$/.test(value)?value:null;
}

export function sellerCountryCanList(actual:string|null,stored?:string|null){
  // A legacy US account may have no app-stored country yet. Stripe's explicit
  // non-US country or a mismatch never qualifies for current US-only listing.
  return (!actual||actual==='US')&&(!stored||stored==='US');
}

export function sellerOnboardingRoute({
  mode, requested, linked, previewCountry,
}:{mode:string|undefined;requested?:string;linked:boolean;previewCountry:string|null}){
  const country=requested??(mode==='test'&&!linked?previewCountry:null)??'US';
  if(!sellerCountryAllowed(country,mode))return {kind:'unavailable' as const};
  if((linked&&country!=='US')||(!linked&&mode==='test'&&previewCountry&&country!==previewCountry)){
    return {kind:'locked' as const};
  }
  return country==='US'?{kind:'us' as const,country}:{kind:'preview' as const,country};
}

// Public seller enrollment is gate-driven, never invitation-only by design,
// and closed by default in production. Opening it is a deliberate owner
// decision (see docs/public-seller-unlock-runbook.md): prerequisites first,
// then set SOLDKICKS_PUBLIC_SELLER_ENROLLMENT=enabled with live Stripe.
// Any other value, or test Stripe in production, stays closed.
export function independentSellerOnboardingEnabled(env:Record<string,string|undefined>){
  if(env.VERCEL_ENV==='production'){
    return env.SOLDKICKS_PUBLIC_SELLER_ENROLLMENT==='enabled'&&env.STRIPE_MODE==='live';
  }
  return env.STRIPE_MODE==='test'&&(env.VERCEL_ENV==='preview'||env.NODE_ENV!=='production');
}

export const independentSellerComingSoon='Public independent seller setup and payouts are not enabled on SoldKicks yet.';
