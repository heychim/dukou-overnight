import {getSettings} from '../../store/settings.js';

const storageKey = 'dukou:overnight:preferences';
export const assistantName = () => getSettings().ui.assistantName || '';

export function nightPreferences() {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey)) || {};
    return {keyword:typeof value.keyword === 'string' ? value.keyword.slice(0,64) : '',comfort:value.comfort === true};
  } catch { return {keyword:'',comfort:false}; }
}

export function saveNightPreferences(preferences) {
  localStorage.setItem(storageKey,JSON.stringify(preferences));
}
