import Link from 'next/link';
import SupplierHub from '@/components/SupplierHub';
import {requireAdministrator} from '@/lib/administrator';

export const metadata={title:'Official Dropship Suppliers',robots:{index:false,follow:false}};

export default async function Page(){
  await requireAdministrator();
  return <div className="space-y-4">
    <Link href="/admin?tab=marketplace" className="button inline-flex min-h-11 items-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400">
      Back to Marketplace &amp; Orders
    </Link>
    <SupplierHub scope="official"/>
  </div>;
}
