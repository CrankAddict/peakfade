import { inactiveEmail } from '../server/email.js';
import { escapeHTML as e } from '../public/lib/chart.js';
export const INACTIVE_VARIANTS=[30,7].flatMap(days=>[390,1440].map(width=>({name:`inactive-email-${days}-${width}-light`,days,width})));
export function renderInactivePreview({days,width}) {
  const email=width===390?'alex@example.test':'backup@example.test';
  const settings={timezone:'Europe/Copenhagen',time_format:width===390?'12':'24'};
  const mail=inactiveEmail(email,{days,deletionAt:Date.parse('2028-11-17T10:30:00Z'),settings},'https://peakfade.test/');
  return `<main class="account-email-preview"><h1>${e(mail.subject)}</h1><p>From: ${e(mail.sender)}<br>To: ${e(email)}<br>Reply-To: support@peakfade.com</p><pre>${e(mail.text_body)}</pre></main>`;
}
