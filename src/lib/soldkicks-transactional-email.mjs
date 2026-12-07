const SITE='https://soldkicks.com';

function safeLink(path){
  if(!/^\/(?!\/)/.test(path)||path.length>400||/[\u0000-\u001f\u007f\\]/.test(path))return null;
  try{
    const decoded=decodeURIComponent(path);
    if(/^\/[/\\]/.test(decoded)||/[\u0000-\u001f\u007f]/.test(decoded))return null;
    const url=new URL(path,SITE);
    return url.origin===SITE?url.href:null;
  }catch{return null;}
}

function htmlEscape(value){
  const escapes={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
  return value.replace(/[&<>"']/g,char=>escapes[char]);
}

/**
 * The paid-order email is the visual baseline. Existing caller defaults keep
 * its HTML and text byte-for-byte unchanged. The transport owns recipients,
 * notice eligibility, environment guards, and delivery deduplication.
 * @param {{subject:string,title:string,message:string,href:string,cta:string,secondaryHref?:string,secondaryCta?:string,eyebrow?:string,detailLines?:string[]}} notice
 */
export function renderSoldKicksTransactionalEmail({subject,title,message,href,cta,secondaryHref,secondaryCta,
  eyebrow='👟 SOLDKICKS UPDATE',detailLines=[]}){
  const link=safeLink(href);
  const other=secondaryHref?safeLink(secondaryHref):null;
  if(!link||Boolean(secondaryHref)!==Boolean(secondaryCta)||(secondaryHref&&!other)||
    !subject.trim()||subject.length>160||/[\r\n\u0000-\u001f\u007f]/.test(subject)||
    !title.trim()||title.length>160||!message.trim()||message.length>1000||
    !cta.trim()||cta.length>80||(secondaryCta&&secondaryCta.length>80)||
    !eyebrow.trim()||eyebrow.length>80||detailLines.length>4||detailLines.some(line=>!line.trim()||line.length>400))return null;
  const detailHtml=detailLines.map(line=>'<p style="margin:0 0 12px">'+htmlEscape(line)+'</p>').join('');
  const secondary=other&&secondaryCta?'<p style="margin:16px 0 0"><a href="'+htmlEscape(other)+'" style="color:#006bb6;font-weight:bold">'+htmlEscape(secondaryCta)+'</a></p>':'';
  return {
    subject,
    text:[title,message,...detailLines,cta+': '+link,...(other&&secondaryCta?[secondaryCta+': '+other]:[]),'Need help? support@soldkicks.com'].join('\n\n'),
    html:'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>'
      +'<body style="margin:0;padding:0;background-color:#f4f6fa;color:#142036;font:16px/1.6 Arial,sans-serif">'
      +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f4f6fa"><tr><td align="center" style="padding:18px 12px">'
      +'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:540px;border-top:6px solid #006bb6;border-radius:10px">'
      +'<tr><td align="center" style="padding:22px 20px 10px"><img src="https://soldkicks.com/soldkicks-email-logo.png" width="190" height="96" alt="SoldKicks" style="display:block;max-width:100%;height:auto;border:0"></td></tr>'
      +'<tr><td style="padding:8px 22px 26px"><p style="margin:0;color:#006bb6;font-size:14px;font-weight:bold">'+htmlEscape(eyebrow)+'</p>'
      +'<h1 style="margin:8px 0 14px;font-size:28px;line-height:1.2">'+htmlEscape(title)+'</h1>'
      +'<p style="margin:0 0 20px">'+htmlEscape(message)+'</p>'+detailHtml
      +'<table role="presentation" cellspacing="0" cellpadding="0"><tr><td bgcolor="#f58426" style="border-radius:8px"><a href="'+htmlEscape(link)+'" style="display:inline-block;padding:13px 18px;border-radius:8px;color:#142036;font-weight:bold;text-decoration:none">'+htmlEscape(cta)+'</a></td></tr></table>'
      +secondary+'<p style="margin:22px 0 0;color:#43506a;font-size:14px">Need help? <a href="mailto:support@soldkicks.com" style="color:#005a9c">Contact SoldKicks Support</a>.</p>'
      +'</td></tr></table></td></tr></table></body></html>',
  };
}
