// Supply only the current user's settings from the embedding application.
let config = {ui:{userName:'user',assistantName:'机'},gateway:{},model:{}};
export function configureOvernight(settings) {
  const ui = {...config.ui, ...settings.ui};
  ui.assistantName = settings.ui?.assistantName ?? settings.ui?.duName ?? config.ui.assistantName;
  config = {ui,gateway:settings.gateway || {},model:settings.model || {}};
}
export const getSettings = () => ({ui:config.ui});
export const getBackendGatewaySettings = () => config.gateway;
export const getModelSettings = () => config.model;
