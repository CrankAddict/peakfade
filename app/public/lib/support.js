// Shared keys/labels and the exact, nonpersonal app-details attachment format.
export const SUPPORT_TOPICS = Object.freeze({feature:'Feature request',bug:'Bug report',privacy:'Data & privacy',general:'General'});
// Shared app and sign-in footer markup. All labels and destinations are fixed.
export const externalLink = (href, text) => '<span><a href="' + href + '" target="_blank" rel="noopener noreferrer">' + text + '</a></span>';
export const TIP_URL = 'https://ko-fi.com/peakfade';
export const tipLink = externalLink(TIP_URL, 'Tip on Ko-fi');
export const mailLink = '<span><a href="mailto:support@peakfade.com">support@peakfade.com</a></span>';
export const contactLinks = mailLink + tipLink;
export const SUPPORT_FAILED = "Saved, but the email didn't go through. Try again, or write to support@peakfade.com.";
export const SUPPORT_LIMITED = 'You have reached the support message limit. Please try again later, or write to support@peakfade.com.';
export const SUPPORT_WAIT = 'Your message is saved. Please wait a minute before trying the email again.';
export const SUPPORT_NOTE = "Messages you send are stored; leave out any health details you don't want to share.";
export const DETAIL_KEYS = Object.freeze(['app_version','browser','browser_version','os','screen_width','screen_height','display_mode','theme','timezone']);
export const BROWSERS = Object.freeze(['Firefox','Edge','Opera','Samsung Internet','Chrome','Safari','Unknown browser']);
export const SYSTEMS = Object.freeze(['Android','iOS','Windows','macOS','ChromeOS','Linux','Unknown OS']);
export function appDetailsText(d) {
  return `Peakfade ${d.app_version}, ${d.browser}${d.browser_version ? ' '+d.browser_version : ''} on ${d.os}, ${d.screen_width} × ${d.screen_height}, ${d.display_mode}, ${d.theme} theme, time zone ${d.timezone}`;
}
export function supportValidation(topic, message) {
  if (!Object.hasOwn(SUPPORT_TOPICS, topic)) return 'Choose a topic.';
  if (typeof message !== 'string' || Array.from(message.trim()).length < 10) return 'Write at least 10 characters.';
  if (Array.from(message.trim()).length > 4000) return 'Keep your message to 4,000 characters.';
  if (message.includes('\u0000')) return 'Remove the null character from your message.';
  return '';
}
