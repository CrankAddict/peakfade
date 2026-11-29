// Canonical decimal text preserves the entered hundredths through SQLite and JSON.
export function supplyPrice(price, currency) {
  if (currency != null && typeof currency !== 'string') throw new RangeError('Enter a currency of 1 to 8 characters.');
  const unit = (currency ?? '').trim();
  if ([...unit].length > 8 || /[\u0000-\u001f\u007f]/u.test(unit)) throw new RangeError('Enter a currency of 1 to 8 characters.');
  if (price == null || (typeof price === 'string' && !price.trim())) return {price:null, currency:null};
  const raw = String(price).trim().replace(',', '.');
  if (!['string','number'].includes(typeof price) || !/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(raw) || !(Number(raw) > 0) || !Number.isFinite(Number(raw)))
    throw new RangeError('Enter a price above 0 with at most 2 decimal places.');
  if (!unit) throw new RangeError('Enter a currency with the price.');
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
// Accept either decimal mark, without guessing grouping separators or coercing
// an empty field to zero. Existing domain validators own ranges and messages.
export function parseDecimal(value,{min=-Infinity,max=Infinity}={}) {
  const text=String(value??'').trim();
  if(!/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:e[+-]?\d+)?$/i.test(text))return NaN;
  const number=Number(text.replace(',','.'));
  return Number.isFinite(number)&&number>=min&&number<=max?number:NaN;
}
