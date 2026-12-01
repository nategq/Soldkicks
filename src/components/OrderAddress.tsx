type Shipping = {
  name?: string | null;
  address?: {
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    state?: string | null;
    postal_code?: string | null;
    country?: string | null;
  } | null;
};

export function hasShippingAddress(shipping: Shipping | null | undefined) {
  return Boolean(shipping?.address?.line1 && shipping.address.country);
}

export default function OrderAddress({shipping}: {shipping: Shipping | null | undefined}) {
  const address = shipping?.address;
  if (!address?.line1 || !address.country) return <p>Shipping address unavailable.</p>;
  return <address className="break-words not-italic">
    {shipping?.name && <div>{shipping.name}</div>}
    <div>{address.line1}</div>
    {address.line2 && <div>{address.line2}</div>}
    <div>{[address.city, [address.state, address.postal_code].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</div>
    <div>{address.country}</div>
  </address>;
}
