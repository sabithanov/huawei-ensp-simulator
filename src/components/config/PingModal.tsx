import React, { useEffect, useState } from 'react';
import { CheckCircle2, Play, Radio, ShieldCheck, XCircle } from 'lucide-react';
import { useLab } from '../../context/LabContext';
import { ALL_PING_TARGETS, PC_IDS, PC_SPECS } from '../../data/labSpec';
import type { PcId, PingResultRecord } from '../../types/lab';
import { ModalDialog } from '../ModalDialog';

interface PingModalProps {
  open: boolean;
  initialPc: PcId;
  onClose: () => void;
}

export const PingModal: React.FC<PingModalProps> = ({ open, initialPc, onClose }) => {
  const { runPcPing, pingRecords, simulation } = useLab();

  const [sourcePc, setSourcePc] = useState<PcId>(initialPc);
  const [targetIp, setTargetIp] = useState<string>('172.17.10.2');
  const [latestResult, setLatestResult] = useState<PingResultRecord | null>(null);

  useEffect(() => {
    if (open) {
      setSourcePc(initialPc);
      // Suggest same-department peer by default
      const peerDefaults: Record<PcId, string> = {
        PC1: '172.17.10.2',
        PC2: '172.17.20.2',
        PC3: '172.17.10.1',
        PC4: '172.17.20.1',
      };
      setTargetIp(peerDefaults[initialPc]);
      setLatestResult(null);
    }
  }, [open, initialPc]);

  const srcSpec = PC_SPECS[sourcePc];

  const handleRunPing = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = targetIp.trim();
    if (!cleaned) return;
    const record = runPcPing(sourcePc, cleaned);
    setLatestResult(record);
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={`Host Ping Verification — ${sourcePc} (${srcSpec.department})`}
      subtitle={`Source IP: ${srcSpec.cidr} · Gateway: ${srcSpec.gateway} · Switch Port: ${srcSpec.connectedSwitch} ${srcSpec.connectedPort}`}
      maxWidthClass="max-w-2xl"
    >
      <div className="flex flex-col gap-4">
        {/* Source PC selector pills */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-slate-600 mr-1">Source Host:</span>
          {PC_IDS.map((pid) => {
            const p = PC_SPECS[pid];
            const active = sourcePc === pid;
            return (
              <button
                key={pid}
                type="button"
                onClick={() => setSourcePc(pid)}
                className={`px-3 py-1 rounded-full text-xs font-bold border transition-all cursor-pointer ${
                  active
                    ? 'bg-[#1a84f0] border-[#1a84f0] text-white shadow-xs'
                    : 'bg-white border-sky-200 text-slate-700 hover:border-sky-400'
                }`}
              >
                {pid} ({p.department})
              </button>
            );
          })}
        </div>

        {/* Target IP Input + Execute */}
        <form onSubmit={handleRunPing} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={targetIp}
            onChange={(e) => setTargetIp(e.target.value)}
            placeholder="Enter target IP (e.g. 172.17.10.2)"
            className="flex-1 min-w-[200px] px-3.5 py-2 rounded-xl border border-sky-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-sky-400"
          />
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#1a84f0] to-[#0f6cd0] hover:brightness-105 text-white text-sm font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Play className="w-4 h-4" />
            Send Ping
          </button>
        </form>

        {/* Quick Target Presets */}
        <div>
          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
            Quick Targets
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ALL_PING_TARGETS.filter((t) => t.ip !== srcSpec.ip).map((t) => (
              <button
                key={t.ip}
                type="button"
                onClick={() => {
                  setTargetIp(t.ip);
                  const record = runPcPing(sourcePc, t.ip);
                  setLatestResult(record);
                }}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer ${
                  targetIp === t.ip
                    ? 'bg-sky-100 border-sky-400 text-sky-900 font-semibold'
                    : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-sky-50 hover:border-sky-300'
                }`}
              >
                <span className="font-mono font-bold">{t.ip}</span> · {t.label.split(' ')[0]}
              </button>
            ))}
          </div>
        </div>

        {/* Simulated Ping Console Output */}
        {latestResult ? (
          <div className="rounded-xl border border-slate-700 bg-slate-900 text-slate-100 p-3.5 font-mono text-xs leading-relaxed">
            <div className="flex items-center justify-between border-b border-slate-700 pb-2 mb-2">
              <span className="text-sky-300 font-bold">
                {latestResult.source}&gt; ping {latestResult.targetIp}
              </span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                  latestResult.success
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {latestResult.success ? (
                  <>
                    <CheckCircle2 className="w-3 h-3" /> Reachable
                  </>
                ) : (
                  <>
                    <XCircle className="w-3 h-3" /> Unreachable
                  </>
                )}
              </span>
            </div>

            <div className="text-slate-300">
              Pinging {latestResult.targetIp} [{latestResult.targetLabel}] with 32 bytes of data:
            </div>
            {latestResult.success ? (
              <div className="mt-1 text-emerald-300">
                {latestResult.rttMs.map((ms, idx) => (
                  <div key={idx}>
                    Reply from {latestResult.targetIp}: bytes=32 time={ms}ms TTL={latestResult.isL2Direct ? 128 : 127}
                  </div>
                ))}
                <div className="mt-2 text-slate-300">
                  Ping statistics for {latestResult.targetIp}: Packets: Sent = 4, Received = 4, Lost = 0 (0% loss)
                </div>
              </div>
            ) : (
              <div className="mt-1 text-rose-300">
                <div>Request timed out.</div>
                <div>Request timed out.</div>
                <div>Request timed out.</div>
                <div>Request timed out.</div>
                <div className="mt-2 text-slate-300">
                  Ping statistics for {latestResult.targetIp}: Packets: Sent = 4, Received = 0, Lost = 4 (100% loss)
                </div>
              </div>
            )}

            <div className="mt-3 pt-2 border-t border-slate-700 text-[11px] font-sans flex flex-col gap-1">
              <div className="text-sky-300">
                <strong>Evaluated Path:</strong> {latestResult.pathSummary}
              </div>
              <div className="text-slate-300">
                <strong>Diagnostic:</strong> {latestResult.reason}
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-sky-300 bg-sky-50/50 p-5 text-center text-xs text-slate-500 flex flex-col items-center gap-1.5">
            <Radio className="w-5 h-5 text-sky-500" />
            Select a target IP or click <strong>Send Ping</strong> to test end-to-end connectivity across VLANs and MSTP instances.
          </div>
        )}

        {/* L2 Isolation & Recent Ping Log */}
        <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 border border-slate-200 text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-slate-700">
            <ShieldCheck className={`w-4 h-4 ${simulation.connectivity.l2Isolation ? 'text-emerald-500' : 'text-slate-400'}`} />
            Department L2 Isolation (VLAN 10 ≠ VLAN 20):
          </span>
          <span
            className={`font-bold ${
              simulation.connectivity.l2Isolation ? 'text-emerald-600' : 'text-amber-600'
            }`}
          >
            {simulation.connectivity.l2Isolation ? 'Verified Isolated' : 'Pending Access VLAN Config'}
          </span>
        </div>

        {pingRecords.length > 0 && (
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1">
              Recent Ping Verification History
            </div>
            <div className="max-h-28 overflow-y-auto lab-scroll divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
              {pingRecords.slice(0, 8).map((rec) => (
                <div key={rec.id} className="px-3 py-1.5 flex items-center justify-between gap-2">
                  <span className="font-mono text-slate-700">
                    <strong>{rec.source}</strong> → {rec.targetIp}{' '}
                    <span className="text-slate-400">({rec.targetLabel})</span>
                  </span>
                  <span
                    className={`font-bold text-[11px] ${
                      rec.success ? 'text-emerald-600' : 'text-rose-500'
                    }`}
                  >
                    {rec.success ? 'PASS' : 'FAIL'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </ModalDialog>
  );
};
