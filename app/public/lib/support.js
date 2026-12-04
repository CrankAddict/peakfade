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
// i18n-3-9: the Worker and the support emails use this module, which reaches no catalog: the topics, the
// texts above and these refusals stay English here (the server's 400 and the emails), and the Support page
// says them through the catalog (settings.support.*) by topic and by problem code. test/i18n.test.mjs holds
// the two equal. SUPPORT_LIMITED is the server's 429 and stays a server text.
export const SUPPORT_PROBLEMS = Object.freeze({topic:'Choose a topic.',short:'Write at least 10 characters.',long:'Keep your message to 4,000 characters.',null:'Remove the null character from your message.'});
export function supportProblem(topic, message) {
  if (!Object.hasOwn(SUPPORT_TOPICS, topic)) return 'topic';
  if (typeof message !== 'string' || Array.from(message.trim()).length < 10) return 'short';
  if (Array.from(message.trim()).length > 4000) return 'long';
  if (message.includes('\u0000')) return 'null';
  return '';
}
export function supportValidation(topic, message) {
  const problem = supportProblem(topic, message);
  return problem ? SUPPORT_PROBLEMS[problem] : '';
}
