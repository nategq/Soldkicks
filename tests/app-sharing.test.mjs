import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {appDevice, appInstallUrl, appShareTitle, appShareInvitation, appShareImage, copyAppLink, shareAppLink} from '../src/lib/app-sharing.ts';

test('native app share uses canonical production install URL even from a Preview', async () => {
  let payload;
  const result=await shareAppLink({share: async (value)=>{payload=value;},clipboard:{writeText(){assert.fail('unexpected copy');}}});
  assert.equal(result,'shared');
  assert.equal(payload.title,'Buy, Sell & Bid in Live Auctions on Sneakers | SoldKicks');
  assert.equal(payload.url,'https://soldkicks.com/get-app');
  assert.equal(payload.text,appShareInvitation);
  assert.match(payload.text,/bid in Live Auctions on authentic sneakers/);
  assert.match(payload.text,/Home Screen—no app store download needed: Sneaker Marketplace: https:\/\/soldkicks\.com$/);
});

test('dismissed share menu does not copy; unsupported sharing uses clipboard or manual copy',async()=>{
  const copied=[];
  const clipboard={writeText:async value=>{copied.push(value)}};
  assert.equal(await shareAppLink({share:async ()=>{throw new DOMException('Dismissed','AbortError')},clipboard}),'cancelled');
  assert.deepEqual(copied,[]);
  assert.equal(await shareAppLink({clipboard}),'copied');
  assert.equal(await copyAppLink({clipboard}),'copied');
  assert.deepEqual(copied,[appInstallUrl,appInstallUrl]);
  assert.equal(await shareAppLink({}),'manual');
});

test('install guidance handles iPad desktop identity, other iOS browsers, Android and desktops',()=>{
  assert.equal(appDevice('Macintosh Version/26.0 Mobile Safari/605.1.15','MacIntel',5),'apple-safari');
  assert.equal(appDevice('iPhone Version/26 CriOS/140 Safari/605','iPhone',0),'apple-other');
  assert.equal(appDevice('iPhone Instagram Mobile Safari/605','iPhone',0),'apple-other');
  assert.equal(appDevice('Linux Android Chrome/140','Linux',5),'android');
  assert.equal(appDevice('Macintosh Version/26.0 Safari/605','MacIntel',0),'other');
});

test('brand image matches link-preview dimensions and uses same-origin assets',()=>{
  const page=readFileSync(new URL('../src/app/get-app/content.tsx',import.meta.url),'utf8');
  const icon=readFileSync(new URL('../public/app-icons/soldkicks-app-share.png',import.meta.url));
  assert.deepEqual([icon.readUInt32BE(16),icon.readUInt32BE(20)],[1200,630]);
  assert.match(page,/sold-kicks-mark\.webp/);
  assert.match(page,/app-icons\/soldkicks-app-qr\.svg/);
  assert.match(page,/canonical:appInstallUrl/);
  assert.equal(appShareImage.url,'https://soldkicks.com/app-icons/soldkicks-app-share.png?v=live-auctions');
  assert.deepEqual([appShareImage.width,appShareImage.height],[1200,630]);
});

test('the homepage footer mounts one signature share control; the invite keeps browsing public',()=>{
  const footer=readFileSync(new URL('../src/components/Install.tsx',import.meta.url),'utf8');
  const control=readFileSync(new URL('../src/components/AppShare.tsx',import.meta.url),'utf8');
  const page=readFileSync(new URL('../src/app/get-app/content.tsx',import.meta.url),'utf8');
  assert.equal([...footer.matchAll(/<AppShare\b/g)].length,1);
  assert.match(footer,/<AppShare signature\/>/);
  assert.doesNotMatch(footer,/Share Sold Kicks|window\.location\.origin/);
  assert.match(control,/actionStyles\.signature/);
  assert.match(control,/<svg aria-hidden="true"/);
  assert.match(control,/onClick=\{share\}/);
  const experience=readFileSync(new URL('../src/app/get-app/InstallExperience.tsx',import.meta.url),'utf8');
  assert.match(experience,/<Link href="\/"[^>]*>[\s\S]*?Continue Without Installing/);
  assert.match(experience,/Continue Without Installing/);
  assert.match(experience,/Install SoldKicks App/);
  assert.match(experience,/className=\{actionStyles\.signature\}/);
  assert.match(page,/No account or installation is needed to browse/);
});

test('native installation is user initiated, consumed once, and suppressed in installed mode', async()=>{
  const {getAppInstallState,listenForInstallPrompt,promptToInstall}=await import('../src/lib/app-install.ts');
  const win=new EventTarget();
  const display=new EventTarget();
  Object.assign(win,{matchMedia:()=>display});
  globalThis.window=win;
  globalThis.document={querySelector:()=>({href:'https://soldkicks.com/manifest.json'})};
  const stop=listenForInstallPrompt();
  try{
    let prompted=0;
    function sendPrompt(){
      const event=new Event('beforeinstallprompt',{cancelable:true});
      event.prompt=async()=>{prompted++;return {outcome:'dismissed'}};
      win.dispatchEvent(event);
      return event;
    }
    assert.equal(getAppInstallState(),'guide');
    assert.equal(sendPrompt().defaultPrevented,true);
    assert.equal(getAppInstallState(),'prompt');
    assert.equal(prompted,0);
    assert.equal((await promptToInstall()).outcome,'dismissed');
    assert.equal(prompted,1);
    assert.equal(promptToInstall(),null);
    display.matches=true;
    assert.equal(getAppInstallState(),'installed');
    display.matches=false;
    win.dispatchEvent(new Event('appinstalled'));
    assert.equal(getAppInstallState(),'installed');
    assert.equal(promptToInstall(),null);
  } finally {stop();delete globalThis.window;delete globalThis.document;}
});

test('declining the welcome saves a local preference and notifies the UI', async()=>{
  const {dismissInstall,hasDismissedInstall,installChoiceKey,subscribeToInstallChoice}=await import('../src/lib/app-install-choice.ts');
  const win=new EventTarget();
  const data=new Map();
  Object.assign(win,{localStorage:{getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}});
  globalThis.window=win;
  let updates=0;
  const stop=subscribeToInstallChoice(()=>updates++);
  try{
    assert.equal(hasDismissedInstall(),false);
    dismissInstall();
    assert.equal(data.get(installChoiceKey),'yes');
    assert.equal(hasDismissedInstall(),true);
    assert.equal(updates,1);
  } finally {stop();delete globalThis.window;}
});


test('signature action colors override the global button layer with readable contrast',()=>{
  const css=readFileSync(new URL('../src/components/KnicksAction.module.css',import.meta.url),'utf8');
  assert.doesNotMatch(css,/@layer/);
  const base=css.match(/\.signature \{([^}]+)\}/)[1];
  const background=base.match(/background-color:\s*(#[0-9a-f]{6});/i)[1];
  const foreground=base.match(/\n\s+color:\s*(#[0-9a-f]{6});/i)[1];
  assert.equal(background,'#F58426');
  function luminance(hex){
    return [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16)/255)
      .map(v=>v<=0.04045?v/12.92:((v+.055)/1.055)**2.4)
      .reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0);
  }
  assert.ok((luminance(background)+.05)/(luminance(foreground)+.05)>=4.5);
});


test('footer places the single share button directly before Follow and above policy links',()=>{
  const layout=readFileSync(new URL('../src/app/layout.tsx',import.meta.url),'utf8');
  const footer=readFileSync(new URL('../src/components/SiteFooter.tsx',import.meta.url),'utf8');
  const install=readFileSync(new URL('../src/components/Install.tsx',import.meta.url),'utf8');
  assert.equal([...layout.matchAll(/<SiteFooter\b/g)].length,1);
  assert.equal([...footer.matchAll(/<Install\/>/g)].length,1);
  assert.match(footer,/<Install\/><section aria-label="Social media"/);
  assert.ok(footer.indexOf('<Install/>')<footer.indexOf('<nav className='));
  assert.match(install,/data-footer-app-share/);
  assert.doesNotMatch(install,/<footer/);
});

test('SoldKicks pages specify auction-forward OG titles and their own canonical URLs',()=>{
  const paths=['page.tsx','marketplace/layout.tsx','get-app/content.tsx'];
  for(const path of paths){
    const page=readFileSync(new URL('../src/app/'+path,import.meta.url),'utf8');
    assert.match(page,/title:\{absolute:appShareTitle\}/);
    assert.match(page,/openGraph:\{[^\n]+title:appShareTitle[^\n]+images:\[appShareImage\]/);
    assert.match(page,/alternates:\{canonical:/);
  }
  assert.equal(appShareTitle,'Buy, Sell & Bid in Live Auctions on Sneakers | SoldKicks');
});
