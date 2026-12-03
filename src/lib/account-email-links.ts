import type {DrawerItem} from '@/components/DashboardDrawer';

const customerSupport:DrawerItem={label:'Contact SoldKicks Support',href:'mailto:support@soldkicks.com'};

export function accountEmailLinks(email:string|undefined):DrawerItem[]{
  const domain=email?.trim().toLowerCase().match(/^[^\s@]+@([^\s@]+)$/)?.[1];
  let inbox:DrawerItem|undefined;
  switch(domain){
    case 'gmail.com':
    case 'googlemail.com':
      inbox={label:'Open Gmail',href:'https://mail.google.com/mail/'};
      break;
    case 'outlook.com':
    case 'hotmail.com':
    case 'live.com':
    case 'msn.com':
      inbox={label:'Open Outlook',href:'https://outlook.live.com/mail/'};
      break;
    case 'yahoo.com':
    case 'ymail.com':
    case 'rocketmail.com':
      inbox={label:'Open Yahoo Mail',href:'https://mail.yahoo.com/'};
      break;
    case 'icloud.com':
    case 'me.com':
    case 'mac.com':
      inbox={label:'Open iCloud Mail',href:'https://www.icloud.com/mail/'};
      break;
    case 'proton.me':
    case 'protonmail.com':
    case 'pm.me':
      inbox={label:'Open Proton Mail',href:'https://mail.proton.me/'};
      break;
    case 'aol.com':
      inbox={label:'Open AOL Mail',href:'https://mail.aol.com/'};
      break;
  }
  return inbox?[inbox,customerSupport]:[customerSupport];
}
