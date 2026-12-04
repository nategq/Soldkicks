import SupplierHub from '@/components/SupplierHub';
import {requireAdministrator} from '@/lib/administrator';

export const metadata={title:'Official Dropship Suppliers',robots:{index:false,follow:false}};

export default async function Page(){
  await requireAdministrator();
  return <SupplierHub scope="official"/>;
}
