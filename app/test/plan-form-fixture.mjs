import assert from 'node:assert/strict';

// plan-prefill-2: read a rendered #plan-form the way a browser submits it, so tests
// can save exactly what the editor showed (untouched) or change one field.
const decode = text => text.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
export function formValues(html) {
  const start = html.indexOf('<form id="plan-form"'), form = html.slice(start, html.indexOf('</form>', start)), values = {};
  assert.ok(start >= 0 && form.length > 100, 'plan form rendered');
  const add = (name, value) => { (values[name] ??= []).push(value); };
  for (const [, attrs] of form.matchAll(/<input\b([^>]*)>/g)) {
    const name = /\bname="([^"]+)"/.exec(attrs)?.[1], type = /\btype="([^"]+)"/.exec(attrs)?.[1] ?? 'text';
    if (!name || type === 'checkbox' && !/\bchecked\b/.test(attrs)) continue;
    add(name, decode(/\bvalue="([^"]*)"/.exec(attrs)?.[1] ?? ''));
  }
  for (const [, name, options] of form.matchAll(/<select\b[^>]*\bname="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g))
    add(name, decode((/<option value="([^"]*)"[^>]*\bselected\b/.exec(options) ?? /<option value="([^"]*)"/.exec(options))[1]));
  return values;
}
export class FakeFormData {
  constructor(form) { this.values = Object.entries(form.values ?? form).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map(x => [k, String(x)])); }
  get(k) { return this.values.find(v => v[0] === k)?.[1] ?? null; }
  getAll(k) { return this.values.filter(v => v[0] === k).map(v => v[1]); }
  [Symbol.iterator]() { return this.values[Symbol.iterator](); }
}
// [name, shown value] for the main dose and each later dose, in list order.
export const amounts = html => [...html.matchAll(/<input\b[^>]*\bname="(dose|step_dose)"[^>]*>/g)].map(m => [m[1], decode(/\bvalue="([^"]*)"/.exec(m[0])?.[1] ?? '')]);
