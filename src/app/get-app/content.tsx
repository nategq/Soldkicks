import HomeLink from '@/components/HomeLink';

export const metadata={title:'Get the SoldKicks app',description:'Add SoldKicks to your phone’s Home Screen for free. No App Store download required.'};

export default function GetApp(){
  return <article className="mx-auto max-w-2xl space-y-5">
    <h1>Get the SoldKicks app</h1>
    <p>Add SoldKicks to your Home Screen for free. No App Store download or account is needed to install it, and you can always keep using the website in your browser.</p>
    <section className="panel space-y-3">
      <h2>iPhone or iPad (Safari)</h2>
      <ol className="list-decimal space-y-2 pl-5">
        <li>Open <strong>soldkicks.com</strong> in Safari and tap <strong>Share <span aria-hidden="true">⬆️</span></strong>. If you don’t see Share, open Safari’s page menu first.</li>
        <li>Tap <strong>Add to Home Screen</strong>. Turn on <strong>Open as Web App</strong> if shown, then tap <strong>Add</strong>.</li>
      </ol>
      <p className="text-sm">If Add to Home Screen isn’t listed, scroll down to <strong>Edit Actions</strong> to add it.</p>
    </section>
    <section className="panel space-y-3">
      <h2>Android (Chrome)</h2>
      <p>Tap <strong>Get App</strong>, then confirm the browser’s install prompt. If no prompt appears, use Chrome’s <strong>⋮</strong> menu and choose <strong>Add to Home screen</strong> or <strong>Install app</strong>, if available. If you opened SoldKicks inside another app, open it in Chrome first.</p>
    </section>
    <section className="panel space-y-3">
      <h2>Remove it anytime</h2>
      <p>Press and hold the SoldKicks icon on your Home Screen and choose <strong>Remove</strong>, <strong>Delete</strong> or <strong>Uninstall</strong>, depending on your device. This doesn’t delete your SoldKicks account. You can still use the website anytime.</p>
    </section>
    <p><HomeLink className="underline">SoldKicks home</HomeLink></p>
  </article>;
}
