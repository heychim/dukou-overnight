// Supply only the current user's settings from the embedding application.
let config = {ui:{userName:'user',duName:'机'},gateway:{},model:{}};
export function configureOvernight(settings) {
  config = {ui:{...config.ui,...settings.ui},gateway:settings.gateway || {},model:settings.model || {}};
}
export const getSettings = () => ({ui:config.ui});
export const getBackendGatewaySettings = () => config.gateway;
export const getModelSettings = () => config.model;
