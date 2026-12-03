import 'server-only';

// The existing SoldKicks forwarding webhook and private dashboard use the same mailbox.
export const supportForwardMailbox='soldkicksofficial@gmail.com';
export const routedSupportInbox='https://mail.google.com/mail/?authuser='+
  encodeURIComponent(supportForwardMailbox)+'#search/'+encodeURIComponent('"Original recipient: support@soldkicks.com"');
