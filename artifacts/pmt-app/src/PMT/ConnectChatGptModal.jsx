import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Copy, Check, ExternalLink, RefreshCw } from 'lucide-react';

const MCP_SERVER_URL = 'https://project.ethinos.com/mcp';
const CHATGPT_URL = 'https://chatgpt.com';

const EXAMPLE_PROMPTS = [
  'Show me my pending tasks.',
  'Create tasks from this meeting transcript.',
  'What tasks are overdue?',
  'Create a task for my client to review campaign performance.',
  'Show me all my tasks due this week.',
];

const CHATGPT_PETAL_PATH =
  'M1107.3 299.1c-197.999 0-373.9 127.3-435.2 315.3L650 743.5v427.9c0 21.4 11 40.4 29.4 51.4l344.5 198.515V833.3h.1v-27.9L1372.7 604c33.715-19.52 70.44-32.857 108.47-39.828L1447.6 450.3C1361 353.5 1237.1 298.5 1107.3 299.1zm0 117.5-.6.6c79.699 0 156.3 27.5 217.6 78.4-2.5 1.2-7.4 4.3-11 6.1L952.8 709.3c-18.4 10.4-29.4 30-29.4 51.4V1248l-155.1-89.4V755.8c-.1-187.099 151.601-338.9 339-339.2z';

export function ChatGptIcon({ className = 'w-4 h-4' }) {
  return (
    <svg
      viewBox="240 240 1926 1926"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      {[0, 60, 120, 180, 240, 300].map((angle) => (
        <path
          key={angle}
          d={CHATGPT_PETAL_PATH}
          transform={angle ? `rotate(${angle} 1203 1203)` : undefined}
        />
      ))}
    </svg>
  );
}

export default function ConnectChatGptModal({ open, onClose }) {
  const [copiedKey, setCopiedKey] = useState(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const copyText = async (text, key) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedKey(key);
    setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 2000);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="connect-chatgpt-title"
    >
      <div
        className="sunrise-chatgpt-modal w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white border border-slate-200 rounded-2xl shadow-2xl text-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="sunrise-chatgpt-modal-header flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-3 min-w-0">
            <div className="sunrise-chatgpt-modal-logo w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center flex-shrink-0">
              <ChatGptIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="connect-chatgpt-title" className="text-base font-bold text-slate-900 leading-tight">
                Connect Ethinos Flow Pro to ChatGPT
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Manage your daily work using natural language.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Connect ChatGPT window"
            className="sunrise-chatgpt-close p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors flex-shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body — Get started */}
        <div className="px-6 py-5 border-b border-slate-200 sunrise-chatgpt-modal-section">
          <h3 className="text-sm font-bold text-slate-900">Get started</h3>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            One-time setup using your existing ChatGPT account.
          </p>

          <ol className="space-y-2.5 text-[13px] text-slate-700 leading-snug">
            <li><span className="font-semibold text-slate-900 mr-1.5">1.</span>Log in to your ChatGPT account.</li>
            <li><span className="font-semibold text-slate-900 mr-1.5">2.</span>Open <strong className="font-semibold text-slate-900">Plugins</strong> in the left sidebar.</li>
            <li><span className="font-semibold text-slate-900 mr-1.5">3.</span>Click the <strong className="font-semibold text-slate-900">+</strong> button.</li>
            <li><span className="font-semibold text-slate-900 mr-1.5">4.</span>Select <strong className="font-semibold text-slate-900">Add Custom MCP Server</strong>.</li>
            <li><span className="font-semibold text-slate-900 mr-1.5">5.</span>Enter the plugin name: <strong className="font-semibold text-slate-900">Ethinos Flow Pro</strong>.</li>
            <li className="flex flex-wrap items-center gap-2">
              <span><span className="font-semibold text-slate-900 mr-1.5">6.</span>Enter the Ethinos MCP server URL:</span>
              <span className="sunrise-chatgpt-url-pill inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[12px] font-mono text-slate-800">
                <span>{MCP_SERVER_URL}</span>
                <button
                  type="button"
                  onClick={() => copyText(MCP_SERVER_URL, 'mcp-url')}
                  className="inline-flex items-center text-slate-500 hover:text-slate-900 transition-colors"
                  title="Copy MCP server URL"
                >
                  {copiedKey === 'mcp-url' ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
                </button>
              </span>
            </li>
            <li><span className="font-semibold text-slate-900 mr-1.5">7.</span>Select <strong className="font-semibold text-slate-900">OAuth</strong> authentication.</li>
            <li><span className="font-semibold text-slate-900 mr-1.5">8.</span>Connect and authenticate using your Ethinos credentials.</li>
            <li><span className="font-semibold text-slate-900 mr-1.5">9.</span>Start a new conversation and select <strong className="font-semibold text-slate-900">@Ethinos Flow Pro</strong>.</li>
          </ol>

          <a
            href={CHATGPT_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="sunrise-chatgpt-cta mt-5 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors"
          >
            <span>Open ChatGPT</span>
            <ExternalLink size={15} />
          </a>

          <div className="sunrise-chatgpt-update-note mt-4 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
            <strong className="font-semibold text-slate-800">Keeping ChatGPT up to date:</strong>{' '}
            New clients, staff, QC reviewers, permissions, and backend updates sync automatically — you never need to disconnect or sign in again. If a brand-new capability is announced, open <strong className="font-semibold text-slate-800">Plugins → Ethinos Flow Pro → Refresh</strong> once.
          </div>
        </div>

        {/* Body — Things you can ask ChatGPT */}
        <div className="px-6 py-5">
          <h3 className="text-sm font-bold text-slate-900 mb-3">Things you can ask ChatGPT</h3>
          <div className="space-y-1">
            {EXAMPLE_PROMPTS.map((prompt, idx) => {
              const key = `prompt-${idx}`;
              const isCopied = copiedKey === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => copyText(prompt, key)}
                  className="sunrise-chatgpt-prompt-row w-full flex items-center justify-between gap-3 px-2.5 py-2 rounded-lg hover:bg-slate-100 transition-colors text-left group"
                  title="Copy prompt"
                >
                  <span className="text-[13px] text-slate-700">{prompt}</span>
                  <span className="flex items-center gap-1 text-slate-400 group-hover:text-slate-700 flex-shrink-0">
                    {isCopied ? (
                      <>
                        <Check size={14} className="text-emerald-600" />
                        <span className="text-[11px] font-semibold text-emerald-600">Copied</span>
                      </>
                    ) : (
                      <Copy size={14} />
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export function ChatGptPluginUpdateModal({
  open,
  onClose,
  onOpenSetupGuide,
  releaseSummary,
  currentVersion,
}) {
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(MCP_SERVER_URL);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = MCP_SERVER_URL;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 2000);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="chatgpt-update-modal-title"
    >
      <div
        className="sunrise-chatgpt-modal w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-2xl text-slate-900 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sunrise-chatgpt-modal-header flex items-center justify-between gap-3 px-6 py-4 border-b border-slate-200">
          <div className="flex items-center gap-3 min-w-0">
            <div className="sunrise-chatgpt-update-icon w-9 h-9 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center flex-shrink-0">
              <RefreshCw size={18} />
            </div>
            <div className="min-w-0">
              <h2 id="chatgpt-update-modal-title" className="text-base font-bold text-slate-900 leading-tight">
                Update Your ChatGPT Plugin
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                New Ethinos Flow Pro tools are ready{currentVersion ? ` · v${currentVersion}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close update notice"
            className="sunrise-chatgpt-close p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors flex-shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <p className="text-[13px] text-slate-700 leading-relaxed">
            {releaseSummary ||
              'We released new Ethinos Flow Pro capabilities for ChatGPT. Refresh or reinstall the plugin once so ChatGPT loads the latest tools.'}
          </p>

          <ol className="space-y-2 text-[13px] text-slate-700 leading-snug">
            <li>
              <span className="font-semibold text-slate-900 mr-1.5">1.</span>
              Open ChatGPT → <strong className="font-semibold text-slate-900">Plugins → Ethinos Flow Pro</strong>.
            </li>
            <li>
              <span className="font-semibold text-slate-900 mr-1.5">2.</span>
              Click <strong className="font-semibold text-slate-900">Refresh</strong> (or remove and re-add the plugin if new tools do not appear):
            </li>
          </ol>

          <div className="sunrise-chatgpt-url-pill flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-100 border border-slate-200 text-xs font-mono text-slate-800">
            <span className="truncate">{MCP_SERVER_URL}</span>
            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 flex-shrink-0 font-sans font-semibold"
              title="Copy MCP server URL"
            >
              {copiedUrl ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
              <span>{copiedUrl ? 'Copied' : 'Copy'}</span>
            </button>
          </div>

          <p className="text-xs text-slate-500 leading-relaxed">
            <strong className="font-semibold text-slate-700">3.</strong> Start a <strong className="font-semibold text-slate-700">new conversation</strong> in ChatGPT — this notice will disappear automatically once updated.
          </p>

          <div className="flex flex-col gap-2 pt-1">
            <a
              href={CHATGPT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="sunrise-chatgpt-cta w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors"
            >
              <span>Open ChatGPT to Update</span>
              <ExternalLink size={15} />
            </a>
            <div className="flex items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  if (onOpenSetupGuide) onOpenSetupGuide();
                }}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900 underline underline-offset-2 transition-colors"
              >
                View full setup guide
              </button>
              <button
                type="button"
                onClick={onClose}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
              >
                Remind me later
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
