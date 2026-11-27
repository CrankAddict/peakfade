// Only the fixed consent path may resume after sign-in. No external redirect.
export function loginReturn(href){
  const page=new URL(href),values=page.searchParams.getAll('next');if(values.length!==1)return null;
  const next=values[0];if(next.length>8192||!next.startsWith('/connect/authorize?')||/[\r\n\\]/.test(next))return null;
  const url=new URL(next,page.origin);return url.origin===page.origin&&url.pathname==='/connect/authorize'&&!url.hash?url.pathname+url.search:null;
}
