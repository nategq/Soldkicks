import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
const read = path => readFileSync(new URL("../"+path,import.meta.url),"utf8");
test("seller UI explains the marketplace and live-only distinction without promising public placement",()=>{
 const guide=read("src/app/seller-guide/content.tsx");
 const post=read("src/app/sell/post/page.tsx");
 const form=read("src/app/sell/post/form.tsx");
 assert.match(guide,/Marketplace listings and live auction setup have separate requirements/);
 assert.match(guide,/Eligible published fixed-price listings can appear/);
 assert.match(post,/Live auction setup alone does not unlock fixed-price listings/);
 assert.match(post,/href="\/seller-tools"/);
 assert.match(form,/independentQueueOnly&&<p[^>]+>This account can queue an in-hand sneaker for a live auction\. This does not publish a fixed-price listing/);
});
test("the seller gate and separate queue action remain enforced",()=>{
 const route=read("src/app/api/listings/route.ts");
 assert.match(route,/if \(!user\.seller_verified&&!independentQueueOnly\)/);
 assert.match(route,/if\(\(pilotQueueOnly\|\|independentQueueOnly\)&&\(payload\.listing_type!=='live_auction'/);
 assert.match(route,/This seller can only queue an in-hand live auction sneaker/);
});
