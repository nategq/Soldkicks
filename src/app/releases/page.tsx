import type {Metadata} from 'next';
import {BrandReleaseCalendar} from '@/components/DropWatchCalendar';

export const metadata:Metadata={
  title:'DropWatch™ Release Calendar',
  description:'Track confirmed and rumored U.S. sneaker launch dates, retail prices, and release alerts with SoldKicks DropWatch.',
  alternates:{canonical:'/releases'},
};

export default async function Releases({searchParams}:PageProps<'/releases'>){
  return <BrandReleaseCalendar params={await searchParams}/>;
}
