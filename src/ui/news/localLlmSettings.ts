import {
  ByokLlmConfigSchema,
  type ByokLlmConfig,
} from '../../core/schemas/news';

export const LOCAL_LLM_CONFIG_STORAGE_KEY = 'marketview_local_llm_config_v1';

export const DEFAULT_BYOK_LLM_CONFIG: ByokLlmConfig = {
  enabled: false,
  provider: 'gemini',
  apiKey: '',
  baseUrl: '',
  model: '',
};

/**
 * Reads the user's optional BYOK LLM configuration from browser localStorage only.
 * Never persisted in UserPreferencesSchema, IndexedDB, or Firebase Cloud Sync.
 */
export function loadLocalLlmConfig(): ByokLlmConfig {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_BYOK_LLM_CONFIG };
  }
  try {
    const raw = window.localStorage.getItem(LOCAL_LLM_CONFIG_STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_BYOK_LLM_CONFIG };
    }
    const parsed = JSON.parse(raw);
    return ByokLlmConfigSchema.parse(parsed);
  } catch {
    return { ...DEFAULT_BYOK_LLM_CONFIG };
  }
}

/**
 * Saves the user's optional BYOK LLM configuration to browser localStorage only.
 */
export function saveLocalLlmConfig(config: ByokLlmConfig): ByokLlmConfig {
  const validated = ByokLlmConfigSchema.parse(config);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(
        LOCAL_LLM_CONFIG_STORAGE_KEY,
        JSON.stringify(validated)
      );
    } catch {
      // Ignore storage quota or private-mode access errors cleanly
    }
  }
  return validated;
}

/**
 * Clears any saved BYOK LLM configuration from browser localStorage.
 */
export function clearLocalLlmConfig(): ByokLlmConfig {
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(LOCAL_LLM_CONFIG_STORAGE_KEY);
    } catch {
      // Ignore private-mode access errors cleanly
    }
  }
  return { ...DEFAULT_BYOK_LLM_CONFIG };
}
