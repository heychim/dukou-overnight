import {getBackendGatewaySettings} from '../store/settings.js';
export function backendGatewayFetch(path, options={}) {
  const {baseUrl,adminToken,request} = getBackendGatewaySettings();
  if (!path.startsWith('/api/') || /[\\\\]/.test(path)) throw Error('无效的 Gateway 路径');
  if (request) return request(path,options);
  if (!baseUrl) throw Error('尚未配置个人 Gateway');
  const base=new URL(baseUrl);
  const target=new URL(base.href.replace(/\/+$/,'')+path);
  if (!['https:','http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash || target.origin!==base.origin) throw Error('无效的 Gateway 地址');
  const headers=new Headers(options.headers);
  if(adminToken) headers.set('Authorization','Bearer '+adminToken);
  return fetch(target,{...options,headers,redirect:'error',cache:'no-store'});
}
