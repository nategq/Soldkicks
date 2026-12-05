export const appInstallUrl = 'https://soldkicks.com/get-app';
export const appShareTitle = 'Buy, Sell & Bid on Sneakers';
export const appShareInvitation = 'Join me on SoldKicks. Browse right away or add the free app to your Home Screen. No app store download needed.';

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
