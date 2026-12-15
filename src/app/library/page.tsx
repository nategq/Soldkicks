import type {Metadata} from 'next';
import FootwearLibraryPage, {generateMetadata as footwearMetadata} from '../footwear-library/page';
import type {LibraryParams} from '@/lib/footwear-library-filters';

export const dynamic='force-dynamic';

// One catalog and one canonical URL; /library is a shorter entry point.
export function generateMetadata(props:{searchParams:Promise<LibraryParams>}):Promise<Metadata>{
  return footwearMetadata(props);
}

export default FootwearLibraryPage;
