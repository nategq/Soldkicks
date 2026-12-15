import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {listenForInstallPrompt,promptToInstall} from '../src/lib/app-install.ts';

test('manifest uses the main app identity, standalone display, and real branded icon sizes',()=>{
  const manifest=JSON.parse(readFileSync(new URL('../public/manifest.json',import.meta.url)));
  assert.deepEqual([manifest.name,manifest.short_name,manifest.id,manifest.scope,manifest.start_url,manifest.display],
    ['SoldKicks','SoldKicks','/','/','/','standalone']);
  for(const [size,purpose] of [[192,'any'],[512,'any'],[512,'maskable']]){
    const icon=manifest.icons.find(icon=>icon.sizes===`${size}x${size}`&&icon.purpose===purpose);
    assert.ok(icon);
    const png=readFileSync(new URL('../public'+icon.src,import.meta.url));
    assert.equal(png.toString('ascii',12,16),'IHDR');
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[size,size]);
  }
});

test('only explicit Get App uses the browser prompt; dismissals are not repeated',async ()=>{
  const window=new EventTarget();
  let standalone=false;
  let path='/manifest.json';
  window.matchMedia=()=>({matches:standalone});
  const globals={window:globalThis.window,document:globalThis.document};
  globalThis.window=window;
  globalThis.document={querySelector:()=>({href:`https://soldkicks.com${path}`})};
  const stop=listenForInstallPrompt();
  try{
    let calls=0;
    function emit(){
      const event=new Event('beforeinstallprompt',{cancelable:true});
      event.prompt=()=>{calls++;return Promise.resolve({outcome:'dismissed'});};
      window.dispatchEvent(event);
      return event;
    }
    assert.equal(promptToInstall(),null);
    assert.equal(emit().defaultPrevented,true);
    assert.equal(calls,0);
    assert.deepEqual(await promptToInstall(),{outcome:'dismissed'});
    assert.equal(calls,1);
    assert.equal(promptToInstall(),null);

    path='/mail.webmanifest';
    assert.equal(emit().defaultPrevented,false);
    assert.equal(promptToInstall(),null);
    path='/manifest.json';
    emit();
    standalone=true;
    assert.equal(promptToInstall(),null);
    window.dispatchEvent(new Event('appinstalled'));
    standalone=false;
    assert.equal(promptToInstall(),null);
    assert.equal(calls,1);
  }finally{
    stop();
    Object.assign(globalThis,globals);
  }
});

test('the homepage exposes separate install and share affordances without replacing hero links',()=>{
  const homepage=readFileSync(new URL('../src/app/page.tsx',import.meta.url),'utf8');
  const experience=readFileSync(new URL('../src/app/get-app/InstallExperience.tsx',import.meta.url),'utf8');
  const hero=homepage.slice(homepage.indexOf('<section className="market-hero">'),homepage.indexOf('</section>'));
  assert.match(hero,/<InstallExperience homepage\/>/);
  assert.match(hero,/href="\/marketplace\?shop=official"/);
  assert.match(hero,/href="\/scan"/);
  assert.match(experience,/const showInstall=homepage\|\|!dismissed\|\|manual/);
  assert.match(experience,/!installed&&showInstall&&<button/);
  assert.match(experience,/homepage\?'Install App':'Install SoldKicks App'/);
  assert.match(experience,/homepage\?<AppShare\/>:/);
  assert.match(experience,/!prompt\)\{setManual\(!manual\);return/);
  assert.match(experience,/browser’s <strong>Share/);
  assert.match(experience,/Add to Home Screen/);
});
