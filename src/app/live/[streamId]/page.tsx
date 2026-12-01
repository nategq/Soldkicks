import {notFound} from 'next/navigation';
import {configured,db,viewer} from '@/lib/server';
import LiveRoom from './room';

export default async function RoomPage({params,searchParams}:{params:Promise<{streamId:string}>;searchParams:Promise<{studio?:string}>}){
  const {streamId}=await params;
  if(!configured() || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(streamId)) notFound();
  const {data:room,error}=await (await db()).from('live_streams').select('*').eq('id',streamId).maybeSingle();
  if(error) throw error;
  if(!room) notFound();
  const user=await viewer();
  return <LiveRoom initial={room} userId={user?.id??null} ownsRoom={user?.id===room.seller_id} fromStudio={(await searchParams).studio==='1'}/>;
}
