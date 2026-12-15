import {z} from 'zod';

export const ordinaryBetaStates=[
  'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
  'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NC','ND','OH','OK','OR','PA','RI','SC','SD',
  'TN','TX','UT','VT','VA','WA','WV','WI','WY',
] as const;

const deniedPostal=/^(?:005\d{2}|1[0-4]\d{3}|06390)(?:-\d{4})?$/u;
const textField=(max:number)=>z.string().trim().min(1).max(max).refine(value=>!/[\p{Cc}\p{Cf}]/u.test(value));
const optionalLine=z.union([textField(160),z.literal(''),z.null()]).optional().transform(value=>value||undefined);
export const ordinaryBetaShipTo=z.object({
  name:textField(90),
  address:z.object({line1:textField(160),line2:optionalLine,city:textField(100),
    state:z.string().trim().toUpperCase().pipe(z.enum(ordinaryBetaStates)),
    postal_code:z.string().trim().regex(/^\d{5}(?:-\d{4})?$/u).refine(zip=>!deniedPostal.test(zip)),
    country:z.literal('US'),
  }).strict(),
}).strict();
export type OrdinaryBetaShipTo=z.output<typeof ordinaryBetaShipTo>;

// Includes USPS New York 005 and 100–149, plus Fishers Island's 06390 ZIP.
// This does not validate deliverability or replace checking the carrier label.
export function sameOrdinaryShipTo(input:unknown,pinned:unknown){
  const a=ordinaryBetaShipTo.safeParse(input), b=ordinaryBetaShipTo.safeParse(pinned);
  return a.success&&b.success&&JSON.stringify(a.data)===JSON.stringify(b.data);
}

// Shape filter only. Actual OR deliverability and end-recipient approval
// come from the private live beta database approval, not these fields alone.
export function ordinaryOregonPilotShipTo(shipTo:OrdinaryBetaShipTo){
  return shipTo.address.state==='OR' && /^97\d{3}(?:-\d{4})?$/u.test(shipTo.address.postal_code);
}
