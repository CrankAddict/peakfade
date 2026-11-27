import assert from 'node:assert/strict';
// Node's Request accepts browser-only options. Deliberately model Workers'
// narrower init contract before constructing the actual standards object.
export function workerRequest(url,init={}) {
  const supported=['method','headers','body','redirect','cache','signal','cf','encodeBody'];
  assert.ok(Object.keys(init).every(key=>supported.includes(key)),'Unsupported Workers Request init option');
  assert.ok(init.redirect===undefined||['follow','manual'].includes(init.redirect),'Unsupported Workers redirect');
  return new Request(url,init);
}
