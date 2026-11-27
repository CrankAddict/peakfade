export class ApiError extends Error {
  constructor(status,code,extra={}){super(code);this.status=status;this.code=code;this.extra=extra;}
}
export const apiFail=(status,code,extra)=>{throw new ApiError(status,code,extra);};
export const iso=at=>new Date(at).toISOString();
