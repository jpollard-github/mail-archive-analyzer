import type { MailboxEntity } from '../identity/model.js';
import { compareText } from '../identity/paths.js';

export const escapeHtml = (value: unknown): string => String(value)
  .replaceAll('&', '&amp;')
  .replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;')
  .replaceAll('"', '&quot;')
  .replaceAll("'", '&#39;');

export function bestPrivateLabel(entity: MailboxEntity): string {
  const names = [
    ...entity.sources.gmail.displayNameVariants,
    ...entity.sources.outlook.displayNameVariants,
  ].sort((left, right) => right.count - left.count || compareText(left.value, right.value));
  return `${names[0]?.value ?? 'No display name'} | ${entity.normalizedAddress}`;
}
export function privateRevealScript(payload: Array<{ id: string; value: string }>): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  return `<script>
const decodeBase64Utf8=(value)=>{const bytes=Uint8Array.from(atob(value),(character)=>character.charCodeAt(0));return new TextDecoder('utf-8',{fatal:true}).decode(bytes)};
const revealRows=JSON.parse(decodeBase64Utf8('${encoded}'));
const revealMap=new Map(revealRows.map((row)=>[row.id,row.value]));
const root=document.documentElement;
const render=(revealed)=>{root.dataset.privateRevealed=String(revealed);for(const element of document.querySelectorAll('[data-mailbox-id]')){const id=element.getAttribute('data-mailbox-id');element.textContent=revealed?(revealMap.get(id)||id):id;}};
document.getElementById('reveal')?.addEventListener('click',()=>render(true));
document.getElementById('hide')?.addEventListener('click',()=>render(false));
render(false);
</script>`;
}
export function htmlShell(title: string, body: string, script: string): string {
  return `<!doctype html>
<html lang="en" data-private-revealed="false">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; connect-src 'none'; img-src 'none'; media-src 'none'; object-src 'none'; frame-src 'none'">
<title>${escapeHtml(title)}</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:1180px;margin:0 auto;padding:2rem;background:#f5f3ee;color:#1f2933}
h1,h2{line-height:1.2}.warning{border-left:5px solid #9b2c2c;background:#fff5f5;padding:1rem}.controls{position:sticky;top:0;background:#f5f3ee;padding:.75rem 0}
button{padding:.55rem .8rem;margin-right:.5rem}table{width:100%;border-collapse:collapse;background:white;margin:1rem 0 2rem}
th,td{text-align:left;vertical-align:top;border:1px solid #d8d2c4;padding:.55rem}th{background:#ece7dc}
code{overflow-wrap:anywhere}.flag{display:inline-block;margin:.1rem;padding:.15rem .35rem;background:#ece7dc;border-radius:.25rem}
</style>
</head>
<body>
<h1>${escapeHtml(title)}</h1>
<p class="warning"><strong>Private local report.</strong> Mailbox labels are masked on every initial load. This report cannot write decisions and no candidate is accepted.</p>
<div class="controls"><button id="reveal" type="button">Reveal private mailbox labels locally</button><button id="hide" type="button">Mask labels</button></div>
${body}
${script}
</body>
</html>`;
}
