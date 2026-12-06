export const marketplaceHomeUrl = 'https://soldkicks.com';
export const appInstallUrl = marketplaceHomeUrl + '/get-app';
export const appShareTitle = 'Buy, Sell & Bid in Live Auctions on Sneakers | SoldKicks';
export const appShareDescription = 'Buy, sell, and bid in live auctions on authentic sneakers. Browse right away or add the free SoldKicks app to your Home Screen—no app store download needed.';
export const appShareInvitation = 'Join me on SoldKicks to buy, sell, and bid in Live Auctions on authentic sneakers. Browse right away or add the free app to your Home Screen—no app store download needed: Sneaker Marketplace: ' + marketplaceHomeUrl;
export const appShareImage = {
  url: marketplaceHomeUrl + '/app-icons/soldkicks-app-share.png?v=live-auctions',
  width: 1200, height: 630, alt: 'SoldKicks: Buy, Sell & Bid in Live Auctions on Sneakers',
};

export function appDevice(userAgent: string, platform: string, touchPoints: number) {
  if (/iPhone|iPad|iPod/i.test(userAgent) || (/Mac/i.test(platform) && touchPoints > 1)) {
    return /Safari/i.test(userAgent) && /Version\//i.test(userAgent)
      && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA|DuckDuckGo|YaBrowser|FBAN|FBAV|Instagram/i.test(userAgent) ? 'apple-safari' : 'apple-other';
  }
  return /Android/i.test(userAgent) ? 'android' : 'other';
}

type ShareBrowser = Pick<Navigator, 'share' | 'clipboard'>;

export async function copyAppLink(browser: Pick<Navigator, 'clipboard'>) {
  try { await browser.clipboard.writeText(appInstallUrl); return 'copied' as const; }
  catch { return 'manual' as const; }
}

export async function shareAppLink(browser: ShareBrowser) {
  if (typeof browser.share === 'function') {
    try {
      await browser.share({ title: appShareTitle, text: appShareInvitation, url: appInstallUrl });
      return 'shared' as const;
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') return 'cancelled' as const;
    }
  }
  return copyAppLink(browser);
}
