// i18n-4-2: supplyPrice's refusals by key and code, in the translator passed as i18n (its t). The server and the
// website pass none and say this English copy, which test/i18n.test.mjs holds equal to the catalog.
export const PRICE_TEXT = Object.freeze({
  'errors.price.amount': 'Enter a price above 0 with at most 2 decimal places.',
  'errors.price.currency': 'Enter a currency of 1 to 8 characters.',
  'errors.price.currencyMissing': 'Enter a currency with the price.',
});
const priceRefusal = (i18n, key, code) => Object.assign(new RangeError(i18n ? i18n.t(key) : PRICE_TEXT[key]), { code });
// Canonical decimal text preserves the entered hundredths through SQLite and JSON.
export function supplyPrice(price, currency, i18n) {
  if (currency != null && typeof currency !== 'string') throw priceRefusal(i18n, 'errors.price.currency', 'price_currency');
  const unit = (currency ?? '').trim();
  if ([...unit].length > 8 || /[\u0000-\u001f\u007f]/u.test(unit)) throw priceRefusal(i18n, 'errors.price.currency', 'price_currency');
  if (price == null || (typeof price === 'string' && !price.trim())) return {price:null, currency:null};
  const raw = plainNumber(price);
  if (!['string','number'].includes(typeof price) || !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(raw) || !(Number(raw) > 0) || !Number.isFinite(Number(raw)))
    throw priceRefusal(i18n, 'errors.price.amount', 'price_amount');
  if (!unit) throw priceRefusal(i18n, 'errors.price.currencyMissing', 'price_currency_missing');
  const [whole, fraction = ''] = raw.split('.');
  return {price:(whole.replace(/^0+/, '') || '0') + '.' + fraction.padEnd(2, '0'), currency:unit};
}

// 375a: an input opens with the person's own saved number, every digit kept. Only the
// decimal mark follows the device locale; parseDecimal accepts both marks on save.
export function decimalMark(locale) {
  try { return new Intl.NumberFormat(locale).formatToParts(1.5).find(part=>part.type==='decimal')?.value===','?',':'.'; }
  catch { return '.'; }
}
export const decimalText=(value,mark='.')=>typeof value==='number'&&Number.isFinite(value)?String(value).replace('.',mark):'';
// An amount the app fills in after the form opened (another medicine's last amount, a picked
// reference): amount-field.js never questions it until the person types.
export const filledAmounts=new WeakMap();
export function fillAmount(input,text) { input.value=text;filledAmounts.set(input,text); }
// An unanswered amount as the app reads it: no number, whatever the field's text is.
export const openAmount=text=>text+' ?';
export const isOpenAmount=text=>String(text??'').endsWith(' ?');
// One number as plain digits with a point, every digit kept, or '' when the text is not one
// number. Either mark can be the decimal mark. A mark used twice, or both marks with the
// decimal one last, can only be thousands grouping: 1 to 3 digits, then groups of exactly 3.
// One mark is always read as the decimal mark here. A typed 5,000 can also mean five thousand:
// twoReadings finds those, and amount-field.js asks before such a text reaches this reading.
export function plainNumber(value) {
  const text=String(value??'').trim();
  if(/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(text))return text.replace(',','.');
  const grouped=/^([+-]?[1-9]\d{0,2}([.,])\d{3}(?:\2\d{3})*)(?:(?!\2)[.,](\d*))?$/.exec(text);
  return grouped?grouped[1].replace(/[.,]/g,'')+(grouped[3]?'.'+grouped[3]:''):'';
}
// Exactly one mark with exactly three digits after it, and 1 to 999 before it, can be a whole
// number with a thousands mark or a decimal. Both numbers, or null when the text is clear.
export function twoReadings(value) {
  const text=String(value??'').trim();
  return /^\+?[1-9]\d{0,2}[.,]\d{3}$/.test(text)?{grouped:Number(text.replace(/[.,]/,'')),decimal:Number(text.replace(',','.'))}:null;
}
// Without coercing an empty field to zero. Existing domain validators own ranges and messages.
export function parseDecimal(value,{min=-Infinity,max=Infinity}={}) {
  const text=plainNumber(value),number=text?Number(text):NaN;
  return Number.isFinite(number)&&number>=min&&number<=max?number:NaN;
}
