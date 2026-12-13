'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Send,
  ShieldAlert,
  CheckCircle2,
  XCircle,
  Wrench,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';

interface ToolExec {
  id: string;
  toolName: string;
  inputArgs: Record<string, unknown>;
  outputSummary: Record<string, unknown>;
  status: string;
  durationMs: number;
}

interface ApprovalItem {
  id: string;
  actionType: string;
  targetType: string;
  targetId: string;
  payload: Record<string, unknown>;
  rationale: string;
  status: string;
  createdAt: string;
}

interface AiRun {
  id: string;
  prompt: string;
  response: string | null;
  providerMode: 'CLAUDE' | 'LOCAL_MOCK';
  status: string;
  latencyMs: number;
  createdAt: string;
  toolExecutions?: ToolExec[];
  approvalRequests?: ApprovalItem[];
}

const SAMPLE_PROMPTS = [
  'Why is order ORD-1024 delayed?',
  'Which products are running low on stock?',
  'Find orders where payment failed but an order was created.',
];

export default function AiAssistantPanel({
  token,
  tenantId,
  onNotify,
  onActionExecuted,
}: {
  token: string;
  tenantId: string;
  onNotify: (msg: string) => void;
  onActionExecuted: () => void;
}) {
  const [prompt, setPrompt] = useState('');
  const [running, setRunning] = useState(false);
  const [runs, setRuns] = useState<AiRun[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAiState = useCallback(async () => {
    setLoading(true);
    try {
      const [runsRes, appRes] = await Promise.all([
        apiRequest<{ runs: AiRun[] }>('/tenant/ai/runs', { token, tenantId }),
        apiRequest<{ approvals: ApprovalItem[] }>('/tenant/ai/approvals', { token, tenantId }),
      ]);
      setRuns(runsRes.runs);
      setApprovals(appRes.approvals);
    } catch {
      // AI routes might not be active yet during partial setup
    } finally {
      setLoading(false);
    }
  }, [token, tenantId]);

  useEffect(() => {
    loadAiState();
  }, [loadAiState]);

  const handleAsk = async (queryText?: string) => {
    const q = (queryText ?? prompt).trim();
    if (!q) return;
    setRunning(true);
    try {
      const data = await apiRequest<{ run: AiRun }>('/tenant/ai/chat', {
        method: 'POST',
        token,
        tenantId,
        body: JSON.stringify({ prompt: q }),
      });
      setRuns((prev) => [data.run, ...prev]);
      setPrompt('');
      await loadAiState();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'AI investigation failed');
    } finally {
      setRunning(false);
    }
  };

  const handleDecision = async (approvalId: string, decision: 'approve' | 'reject') => {
    try {
      await apiRequest(`/tenant/ai/approvals/${approvalId}/${decision}`, {
        method: 'POST',
        token,
        tenantId,
        body: JSON.stringify({}),
      });
      onNotify(decision === 'approve' ? 'Action approved and executed' : 'Action rejected');
      await loadAiState();
      onActionExecuted();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to process approval');
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Left: Investigation Console */}
      <div className="lg:col-span-2 space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-semibold text-slate-900">ShopPilot Operations AI Agent</h2>
                <p className="text-xs text-slate-500">
                  LangGraph tool-calling agent · Reads live workspace data · Requires human approval for mutations
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {SAMPLE_PROMPTS.map((sp) => (
              <button
                key={sp}
                onClick={() => handleAsk(sp)}
                disabled={running}
                className="text-xs rounded-full border border-indigo-200 bg-indigo-50/60 text-indigo-700 px-3 py-1 hover:bg-indigo-100 flex items-center gap-1"
              >
                <Sparkles className="w-3 h-3" /> {sp}
              </button>
            ))}
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleAsk();
            }}
            className="flex gap-2"
          >
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask about delayed orders, stock levels, failed payments, or customer issues..."
              className="flex-1 rounded-lg border border-slate-300 px-3.5 py-2 text-sm focus:border-indigo-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={running || !prompt.trim()}
              className="rounded-lg bg-indigo-600 hover:bg-indigo-700 px-4 py-2 text-sm font-medium text-white flex items-center gap-1.5 disabled:opacity-50"
            >
              {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              Investigate
            </button>
          </form>
        </div>

        {/* Execution History & Tool Traces */}
        <div className="space-y-3">
          {loading && runs.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading AI execution history...
            </div>
          ) : runs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
              Run an operational query above to inspect multi-tool AI diagnostics.
            </div>
          ) : (
            runs.map((run) => (
              <div key={run.id} className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-sm text-slate-900">&ldquo;{run.prompt}&rdquo;</div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span
                      className={`px-2 py-0.5 rounded-full font-medium ${
                        run.providerMode === 'CLAUDE'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {run.providerMode === 'CLAUDE' ? 'Claude API' : 'LOCAL_MOCK Mode'}
                    </span>
                    <span className="text-slate-400">{run.latencyMs}ms</span>
                  </div>
                </div>

                {run.response && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
                    {run.response}
                  </div>
                )}

                {run.toolExecutions && run.toolExecutions.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1">
                      <Wrench className="w-3 h-3" /> Tool Executions ({run.toolExecutions.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {run.toolExecutions.map((t) => (
                        <div
                          key={t.id}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs flex items-center justify-between"
                        >
                          <span className="font-mono text-indigo-700">{t.toolName}</span>
                          <span className="text-[11px] text-slate-500">
                            {t.status} · {t.durationMs}ms
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right: Human-in-the-Loop Approval Queue */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 h-fit space-y-4">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 text-amber-600" />
          <div>
            <h3 className="font-semibold text-sm text-slate-900">Human Approval Queue</h3>
            <p className="text-xs text-slate-500">Sensitive actions require explicit sign-off</p>
          </div>
        </div>

        {approvals.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
            No approval requests yet.
          </div>
        ) : (
          <div className="space-y-3">
            {approvals.map((app) => (
              <div
                key={app.id}
                className={`rounded-lg border p-3.5 space-y-2 text-xs ${
                  app.status === 'PENDING'
                    ? 'border-amber-300 bg-amber-50/40'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{app.actionType}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                      app.status === 'PENDING'
                        ? 'bg-amber-100 text-amber-800'
                        : app.status === 'EXECUTED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {app.status}
                  </span>
                </div>
                <p className="text-slate-600">{app.rationale}</p>
                <div className="font-mono text-[11px] text-slate-500 break-all">
                  Target: {app.targetType} ({app.targetId})
                </div>
                {app.status === 'PENDING' && (
                  <div className="flex gap-2 pt-1">
                    <button
                      onClick={() => handleDecision(app.id, 'approve')}
                      className="flex-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white py-1.5 font-medium flex items-center justify-center gap-1"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                    </button>
                    <button
                      onClick={() => handleDecision(app.id, 'reject')}
                      className="flex-1 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 py-1.5 font-medium flex items-center justify-center gap-1"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
