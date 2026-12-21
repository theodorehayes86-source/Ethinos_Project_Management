import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Copy, Check, ExternalLink } from 'lucide-react';

const MCP_SERVER_URL = 'https://project.ethinos.com/mcp';
const CHATGPT_URL = 'https://chatgpt.com';

const EXAMPLE_PROMPTS = [
  'Show me my pending tasks.',
  'Create tasks from this meeting transcript.',
  'What tasks are overdue?',
  'Create a task for my client to review campaign performance.',
  'Show me all my tasks due this week.',
];

export function ChatGptIcon({ className = 'w-4 h-4' }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zm-12.64 4.135l-2.02-1.164a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.704 5.46a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z" />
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
