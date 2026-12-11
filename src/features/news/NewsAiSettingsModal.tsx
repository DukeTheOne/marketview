import { useEffect, useState, type FormEvent } from 'react';
import { Check, Cpu, KeyRound, ShieldCheck, Sparkles, X } from 'lucide-react';
import type {
  ByokLlmConfig,
  LlmProviderKind,
  LlmServerStatus,
} from '../../core/schemas/news';

export interface NewsAiSettingsModalProps {
  isOpen: boolean;
  serverLlmStatus: LlmServerStatus;
  byokConfig: ByokLlmConfig;
  onSave: (config: ByokLlmConfig) => void;
  onClear: () => void;
  onClose: () => void;
}

function getServerProviderLabel(status: LlmServerStatus): string {
  if (!status.serverLlmConfigured || status.provider === 'none') {
    return 'Not configured on server';
  }
  const providerName =
    status.provider === 'gemini' ? 'Gemini' : 'OpenAI-Compatible';
  return status.model ? `${providerName} (${status.model})` : providerName;
}

export function NewsAiSettingsModal({
  isOpen,
  serverLlmStatus,
  byokConfig,
  onSave,
  onClear,
  onClose,
}: NewsAiSettingsModalProps) {
  const [enabled, setEnabled] = useState(byokConfig.enabled);
  const [provider, setProvider] = useState<LlmProviderKind>(byokConfig.provider);
  const [apiKey, setApiKey] = useState(byokConfig.apiKey);
  const [baseUrl, setBaseUrl] = useState(byokConfig.baseUrl);
  const [model, setModel] = useState(byokConfig.model);

  useEffect(() => {
    setEnabled(byokConfig.enabled);
    setProvider(byokConfig.provider);
    setApiKey(byokConfig.apiKey);
    setBaseUrl(byokConfig.baseUrl);
    setModel(byokConfig.model);
  }, [byokConfig, isOpen]);

  useEffect(() => {
    if (!isOpen || typeof globalThis.addEventListener !== 'function') {
      return;
    }
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    globalThis.addEventListener('keydown', handleEscape, true);
    return () => {
      globalThis.removeEventListener?.('keydown', handleEscape, true);
    };
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSave({
      enabled,
      provider,
      apiKey: apiKey.trim(),
      baseUrl: baseUrl.trim(),
      model: model.trim(),
    });
    onClose();
  };

  const handleClear = () => {
    onClear();
    onClose();
  };

  return (
    <div
      data-testid="news-ai-settings-modal"
      role="dialog"
      aria-modal="true"
      aria-label="News AI Curation Settings"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md overflow-hidden rounded-xl border border-slate-800 bg-slate-900 text-slate-100 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/95 px-4 py-3">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-bold text-white">
              News AI Curation Settings
            </h2>
          </div>
          <button
            type="button"
            data-testid="news-ai-close-btn"
            onClick={onClose}
            aria-label="Close AI settings"
            className="rounded p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4">
          {/* Server LLM Status */}
          <div
            data-testid="news-server-llm-status"
            className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-950/70 p-3"
          >
            <Cpu
              className={`mt-0.5 h-4 w-4 shrink-0 ${
                serverLlmStatus.serverLlmConfigured
                  ? 'text-emerald-400'
                  : 'text-slate-500'
              }`}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  Server AI Curator
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    serverLlmStatus.serverLlmConfigured
                      ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border border-slate-700 bg-slate-800 text-slate-400'
                  }`}
                >
                  {serverLlmStatus.serverLlmConfigured ? 'Active' : 'Unconfigured'}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-400">
                {getServerProviderLabel(serverLlmStatus)}
              </p>
            </div>
          </div>

          {/* Local BYOK Toggle */}
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-slate-800 bg-slate-950/40 px-3 py-2.5">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-amber-400" />
              <div>
                <div className="text-xs font-semibold text-slate-200">
                  Use Local BYOK LLM Override
                </div>
                <div className="text-[11px] text-slate-400">
                  Optional personal API key sent only for curation requests
                </div>
              </div>
            </div>
            <input
              type="checkbox"
              data-testid="news-byok-enabled-checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-slate-700 bg-slate-900 accent-sky-500"
            />
          </label>

          {/* Provider Selection */}
          <div className="space-y-1.5">
            <span className="block text-[11px] font-semibold text-slate-300">
              LLM Provider
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="news-byok-provider-gemini"
                onClick={() => setProvider('gemini')}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                  provider === 'gemini'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <span>Gemini</span>
                {provider === 'gemini' && (
                  <Check className="h-3.5 w-3.5 text-sky-400" />
                )}
              </button>
              <button
                type="button"
                data-testid="news-byok-provider-openai"
                onClick={() => setProvider('openai_compatible')}
                className={`flex items-center justify-between rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                  provider === 'openai_compatible'
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <span>OpenAI-Compat</span>
                {provider === 'openai_compatible' && (
                  <Check className="h-3.5 w-3.5 text-sky-400" />
                )}
              </button>
            </div>
          </div>

          {/* API Key */}
          <div className="space-y-1">
            <label
              htmlFor="news-byok-api-key"
              className="block text-[11px] font-semibold text-slate-300"
            >
              API Key
            </label>
            <input
              id="news-byok-api-key"
              type="password"
              data-testid="news-byok-api-key-input"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                provider === 'gemini'
                  ? 'AIza... (Google AI Studio)'
                  : 'sk-... (OpenAI / Groq / DeepSeek / Ollama)'
              }
              className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {/* Custom Base URL (OpenAI-Compatible) */}
          {provider === 'openai_compatible' && (
            <div className="space-y-1">
              <label
                htmlFor="news-byok-base-url"
                className="block text-[11px] font-semibold text-slate-300"
              >
                Base URL <span className="text-slate-500">(optional)</span>
              </label>
              <input
                id="news-byok-base-url"
                type="url"
                data-testid="news-byok-base-url-input"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.openai.com/v1 or http://localhost:11434/v1"
                className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>
          )}

          {/* Optional Model Override */}
          <div className="space-y-1">
            <label
              htmlFor="news-byok-model"
              className="block text-[11px] font-semibold text-slate-300"
            >
              Model <span className="text-slate-500">(optional)</span>
            </label>
            <input
              id="news-byok-model"
              type="text"
              data-testid="news-byok-model-input"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder={
                provider === 'gemini' ? 'gemini-2.5-flash' : 'gpt-4o-mini'
              }
              className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
            />
          </div>

          {/* Local-Only Isolation Notice */}
          <div
            data-testid="news-byok-local-notice"
            className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-300"
          >
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              Stored locally in this browser only — never uploaded to Cloud Sync.
            </span>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              data-testid="news-byok-clear-btn"
              onClick={handleClear}
              className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300"
            >
              Clear Local Key
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="submit"
                data-testid="news-byok-save-btn"
                className="rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
              >
                Save &amp; Apply
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
