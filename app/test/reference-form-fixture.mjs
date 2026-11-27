// Minimal event and form surfaces for exercising the real picker and dialog listeners in Node.
export function referenceForm(html) {
  let focus;
  function node() {
    const listeners = new Map();
    return {value:'', addEventListener:(type, fn) => listeners.set(type, fn),
      fire(type, event) { return listeners.get(type)(event); },
      focus() { focus = this; }, dispatchEvent() {}};
  }
  const fields = Object.fromEntries([...html.matchAll(/<(?:input|select) name="([^"]+)"/g)]
    .map(([,name]) => [name, node()]));
  const input = node(), results = node(), status = node(), source = node(), close = node();
  const button = node(), error = node(), search = node(), form = node(), dialog = node();
  const lookup = nodes => selector => nodes[selector] ?? null;
  search.querySelector = lookup({input, ul:results, '[role="status"]':status});
  form.elements = {namedItem:key => fields[key]};
  form.querySelector = lookup({'[data-reference-source]':source, '[type="submit"]':button, '[role="alert"]':error});
  const values = () => Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, field.value]));
  form.entries = () => Object.entries(values());
  let rows = [];
  Object.defineProperty(results, 'innerHTML', {set(markup) {
    rows = [...markup.matchAll(/data-reference-id="([^"]+)"/g)].map(([,referenceId]) => {
      const row = node();
      row.dataset = {referenceId};
      row.closest = () => row;
      return row;
    });
  }});
  results.querySelectorAll = () => rows;
  dialog.querySelector = lookup({form, '[data-reference-search]':html.includes('<div data-reference-search>') ? search : null,
    '[data-medication-close]':close});
  dialog.showModal = () => { dialog.open = true; };
  dialog.close = () => { dialog.open = false; dialog.fire('close'); };
  return {dialog, form, status, source, fields, values, focus:() => focus,
    type(query) { input.value = query; input.fire('input'); return rows.map(row => row.dataset.referenceId); },
    pick(id) { results.fire('click', {target:rows.find(row => row.dataset.referenceId === id)}); }};
}
