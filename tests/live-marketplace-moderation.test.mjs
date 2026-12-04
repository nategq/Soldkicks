import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';

const stub=(source)=>'data:text/javascript,'+encodeURIComponent(source);
const aliases={
  'server-only':stub(''),
  '@/lib/server':stub(`
    export const admin=()=>globalThis.__moderationFixture.db;
    export const video=()=>globalThis.__moderationFixture.video;
    export class RequestError extends Error {
      constructor(message,status) { super(message); this.status=status; }
    }
  `),
  '@/lib/live-auction-payment':stub('export const releaseNow=(id)=>globalThis.__moderationFixture.releaseNow(id);'),
  '@stream-io/node-sdk':stub('export class StreamError extends Error {}'),
};
registerHooks({resolve(specifier,context,next){
  return next(context.parentURL?.endsWith('/marketplace-moderation.ts')&&specifier in aliases
    ? aliases[specifier]:specifier,context);
}});

const {verifyAndEndMarketplaceStream,applyMarketplaceModeration}=
  await import('../src/lib/marketplace-moderation.ts');

test('server-side Stream end must be verified by a read of the same call',async()=>{
  const events=[];
  let ended=false;
  const call={
    get:async()=>{events.push('get');return {call:{id:'room',type:'livestream',ended_at:ended?'confirmed':null}};},
    end:async()=>{events.push('end');ended=true;},
  };
  assert.equal(await verifyAndEndMarketplaceStream('room',call),true);
  assert.deepEqual(events,['get','end','get']);
  await verifyAndEndMarketplaceStream('room',call);
  assert.deepEqual(events,['get','end','get','get']);
  await assert.rejects(verifyAndEndMarketplaceStream('wrong',call),/did not match/);
  assert.equal(await verifyAndEndMarketplaceStream('room',{
    ...call,get:async()=>({call:{id:'room',type:'livestream'}}),end:async()=>{},
  }),false);
});

test('force end persists the database and audit first, releases only unprotected holds, and confirms remote stop',async()=>{
  process.env.ADMIN_EMAIL='moderator@example.test';
  const actor={id:'admin',email:'moderator@example.test',email_confirmed_at:'verified'};
  const command={action:'force_end',reason:'Moderation rule',roomId:'room'};
  const events=[];
  let ended=false;
  globalThis.__moderationFixture={
    db:{rpc:async(name,args)=>{
      events.push(name);
      if(name==='moderate_live_marketplace'){
        assert.equal(args.p_room,'room');
        assert.equal(args.p_actor,'admin');
        return {data:{auditId:'audit',changed:true,removedMessageId:null,roomResults:[{
          roomId:'room',remotePending:true,alreadyRemoteEnded:false,releaseListingIds:['unprotected'],protectedOrders:1,
        }]}};
      }
      assert.equal(name,'confirm_marketplace_stream_end');
      assert.equal(ended,true);
      return {data:true};
    }},
    video:{video:{call:(kind,id)=>{
      assert.equal(kind,'livestream');
      assert.equal(id,'room');
      return {
        get:async()=>({call:{id,type:kind,ended_at:ended?'confirmed':null}}),
        end:async()=>{events.push('stream.end');ended=true;},
      };
    }}},
    releaseNow:async id=>events.push('release:'+id),
  };
  await assert.rejects(applyMarketplaceModeration({...actor,email:'other@example.test'},command),error=>error.status===403);
  assert.deepEqual(events,[]);
  const confirmed=await applyMarketplaceModeration(actor,command);
  assert.deepEqual(confirmed.roomResults,[{roomId:'room',remoteState:'ended',protectedOrders:1}]);
  assert.deepEqual(events,['moderate_live_marketplace','release:unprotected','stream.end','confirm_marketplace_stream_end']);

  globalThis.__moderationFixture.video.video.call=()=>({
    get:async()=>({call:{id:'room',type:'livestream'}}),
    end:async()=>{throw new Error('Stream timeout');},
  });
  events.length=0;
  const pending=await applyMarketplaceModeration(actor,command);
  assert.deepEqual(pending.roomResults,[{roomId:'room',remoteState:'pending',protectedOrders:1}]);
  assert.deepEqual(events,['moderate_live_marketplace','release:unprotected']);
});
