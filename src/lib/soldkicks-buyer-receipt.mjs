import {receiptLogoRgbDeflated} from './soldkicks-receipt-logo.mjs';

// A SoldKicks order record, not a Stripe receipt or tax invoice. This accepts
// only a persisted, buyer-owned paid order; it never reads a listing or card.
const paid=new Set(['paid','awaiting_shipment','shipped','delivered']);
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const checkout=/^cs_(live|test)_[A-Za-z0-9]+$/;
const paymentIntent=/^pi_[A-Za-z0-9]+$/;
const refundStates=new Set(['Submitted','Declined','Processing','Refunded','Needs attention']);
const usd=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const printablePositions=/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;
const clean=(input,max=160)=>typeof input==='string'?input.replace(printablePositions,' ').replace(/\s+/g,' ').trim().slice(0,max):'';
const size=(n,system)=>typeof n==='number'&&Number.isFinite(n)&&n>0&&n<100&&['US','EU'].includes(system)?system+' '+n:'';
const cents=n=>Number.isSafeInteger(n)&&n>=0;
const recordedDate=raw=>{
  if(typeof raw!=='string')return null;
  const when=new Date(raw);
  return Number.isFinite(when.valueOf())?when.toISOString():null;
};

export function soldKicksReceiptRecord({order,orderId,buyerId}){
  if(!order||!uuid.test(orderId)||order.id!==orderId||!buyerId||order.buyer_id!==buyerId||
    !paid.has(order.status)||!cents(order.amount_cents)||order.amount_cents===0||
    typeof order.is_official!=='boolean')return null;
  const match=typeof order.stripe_session_id==='string'?checkout.exec(order.stripe_session_id):null;
  const intent=typeof order.stripe_payment_intent_id==='string'&&paymentIntent.test(order.stripe_payment_intent_id);
  if(order.stripe_session_id!=null&&!match || order.stripe_payment_intent_id!=null&&!intent)return null;
  const mode=typeof order.payment_livemode==='boolean'?order.payment_livemode:null;
  const sessionMode=match?match[1]==='live':null;
  if(mode!==null&&sessionMode!==null&&mode!==sessionMode||!match&&(!intent||mode===null))return null;
  // The app must never print Sandbox fixture amounts as real money.
  return {
    orderId,proofId:'SK-PROOF-'+orderId,listingId:uuid.test(order.listing_id??'')?order.listing_id:null,
    amountCents:order.amount_cents,live:mode??sessionMode,official:order.is_official,
    publicStorefrontId:!order.is_official&&uuid.test(order.seller_id??'')?order.seller_id:null,
    item:clean(order.sneaker_title),itemSize:size(order.sneaker_size,order.sneaker_size_system)||clean(order.listing_apparel_size,35),
    createdAt:recordedDate(order.created_at),
  };
}

function displayText(text){
  // The built-in PDF Latin font cannot represent every Unicode title. Terms
  // it cannot faithfully display are labeled unavailable, not transliterated.
  const normalized=text.normalize('NFC');
  return /^[\x20-\x7e\xa0-\xff]+$/.test(normalized)?normalized:null;
}
function lineChunks(text,limit){
  const parts=[];
  for(let i=0;i<text.length;i+=limit)parts.push(text.slice(i,i+limit));
  return parts;
}
function pdfLiteral(text){
  return '('+Array.from(text,ch=>{
    const n=ch.charCodeAt(0);
    if(n>126||n<32)return '\\'+n.toString(8).padStart(3,'0');
    return ch==='('||ch===')'||ch==='\\'?'\\'+ch:ch;
  }).join('')+')';
}

export function soldKicksBuyerReceiptPdf(record,{caseStatus,officialRefundedCents}={}){
  const ops=['0.016 0.050 0.100 rg 0 705 612 87 re f','0 0.420 0.714 rg 0 699 612 6 re f',
    '0.961 0.518 0.149 rg 40 674 55 4 re f','q 108 0 0 54 42 720 cm /Logo Do Q'];
  const put=(t,y,size=11,bold=false,tone='0.060 0.102 0.164',x=42)=>{
    ops.push(`${tone} rg BT /${bold?'B':'R'} ${size} Tf ${x} ${y} Td ${pdfLiteral(t)} Tj ET`);
  };
  put('Proof of purchase',746,22,true,'1 1 1',172);
  put(record.live?'Purchase status: payment recorded':'SANDBOX TEST RECORD - NO REAL PAYMENT',648,15,true);
  let y=619;
  const field=(label,body,limit=50)=>{
    put(label,y,10,true);
    y-=17;
    for(const line of lineChunks(body,limit)){put(line,y);y-=15;}
    y-=8;
  };
  field('Order ID',record.orderId);
  field('Proof number',record.proofId);
  if(record.listingId)field('Listing ID',record.listingId);
  field('Order created (UTC)',record.createdAt?record.createdAt.slice(0,16).replace('T',' ')+' UTC':'Not recorded in this copy');
  field('Seller channel',record.official?'SoldKicks Official Drops':'Independent marketplace seller');
  if(!record.official)field('Public storefront (not legal issuer)',record.publicStorefrontId
    ?'soldkicks.com/sellers/'+record.publicStorefrontId:'Not recorded in this copy',65);
  field('Item brand / model',displayText(record.item)||'See the item snapshot on your SoldKicks order.');
  field('Recorded size',record.itemSize?(displayText(record.itemSize)||'See your SoldKicks order.'):'Not recorded in this copy');
  field('Original purchase total (USD)',usd.format(record.amountCents/100));
  const refundRecorded=record.official&&cents(officialRefundedCents)&&officialRefundedCents>0&&officialRefundedCents<=record.amountCents;
  if(refundRecorded)field('Recorded refund total (USD)',usd.format(officialRefundedCents/100));
  if(refundStates.has(caseStatus))field('Refund request status',caseStatus);
  if(!refundRecorded&&!refundStates.has(caseStatus)){
    put('Refund information is not recorded in this copy.',y,10);
    y-=15;
  }
  put('Unavailable in this copy: payment date, condition, quantity, and masked payment method.',y,9);
  put('Item price, shipping, taxes, discounts and legal billing issuer are not separately recorded.',y-14,9);
  put('This SoldKicks order record is not a tax invoice or payment-provider receipt.',y-28,9);
  const paymentY=y-47;
  const supportY=y-64;
  put(record.live?'Secure payment reference: View the Stripe receipt through your SoldKicks order.':
    'Secure payment reference: No live payment reference applies.',paymentY,10,true,'0 0.318 0.612');
  put('Need help? Contact support@soldkicks.com with your Order ID.',supportY,10,true,'0 0.318 0.612');
  const encodedLogo=Buffer.from(receiptLogoRgbDeflated,'base64').toString('hex')+'>';
  const stream=ops.join('\n')+'\n';
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /R 4 0 R /B 5 0 R >> /XObject << /Logo 8 0 R >> >> /Contents 6 0 R /Annots [7 0 R${record.live?' 9 0 R':''}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    `<< /Length ${Buffer.byteLength(stream,'ascii')} >>\nstream\n${stream}endstream`,
    `<< /Type /Annot /Subtype /Link /Rect [42 ${supportY-3} 355 ${supportY+10}] /Border [0 0 0] /A << /S /URI /URI (mailto:support@soldkicks.com) >> >>`,
    `<< /Type /XObject /Subtype /Image /Width 108 /Height 54 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /FlateDecode] /Length ${encodedLogo.length+1} >>\nstream\n${encodedLogo}\nendstream`,
    ...(record.live?[`<< /Type /Annot /Subtype /Link /Rect [42 ${paymentY-3} 440 ${paymentY+10}] /Border [0 0 0] /A << /S /URI /URI ${pdfLiteral('https://soldkicks.com/orders/'+record.orderId+'/receipt')} >> >>`]:[]),
  ];
  const pieces=['%PDF-1.4\n'];
  let at=pieces[0].length;
  const offsets=[];
  for(const [i,o] of objects.entries()){
    offsets.push(at);
    const piece=(i+1)+' 0 obj\n'+o+'\nendobj\n';
    pieces.push(piece);
    at+=Buffer.byteLength(piece,'ascii');
  }
  pieces.push(`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`,
    offsets.map(offset=>offset.toString().padStart(10,'0')+' 00000 n \n').join(''),
    `trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`);
  return Uint8Array.from(Buffer.from(pieces.join(''),'ascii'));
}
