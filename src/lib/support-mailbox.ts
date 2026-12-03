import 'server-only';

// Match the existing support forwarding destination; this shortcut is admin-only.
export const supportForwardMailbox='soldkicksofficial@gmail.com';
export const routedSupportInbox='https://mail.google.com/mail/?authuser='+
  encodeURIComponent(supportForwardMailbox)+'#search/'+encodeURIComponent('"Original recipient: support@soldkicks.com"');
