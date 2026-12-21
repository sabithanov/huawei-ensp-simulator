import React, { useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  Circle,
  Download,
  FileJson,
  FileText,
  Terminal,
} from 'lucide-react';
import { useLab } from '../../context/LabContext';
import { REQUIRED_LINKS, SWITCH_IDS } from '../../data/labSpec';
import { executeVrpCommand } from '../../engine/vrpCli';
import type { SwitchId } from '../../types/lab';
import { ModalDialog } from '../ModalDialog';

export const TipsModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { simulation, activeSwitch } = useLab();
  const activeTask = simulation.tasks[simulation.activeTaskIndex];

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Huawei VRP Syntax Cheat Sheet & Task Tips"
      subtitle={`Active Switch: ${activeSwitch} · Current Focus: Task ${activeTask.id} — ${activeTask.shortTitle}`}
      maxWidthClass="max-w-3xl"
    >
      <div className="flex flex-col gap-4 text-xs">
        {/* Contextual Active Task Tip */}
        <div className="rounded-xl bg-sky-50 border border-sky-200 p-3.5">
          <div className="flex items-center gap-2 font-bold text-sky-900 mb-1">
            <BookOpen className="w-4 h-4 text-[#1a84f0]" />
            Current Task {activeTask.id}: {activeTask.title}
          </div>
          <p className="text-slate-600 mb-2">{activeTask.description}</p>
          <div className="bg-slate-900 text-sky-200 rounded-lg p-2.5 font-mono text-[11.5px] space-y-0.5">
            {activeTask.hints.map((h, i) => (
              <div key={i}>{h}</div>
            ))}
          </div>
        </div>

        {/* Full Reference Cheat Sheet */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="rounded-xl border border-slate-200 p-3 bg-white">
            <h2 className="font-bold text-slate-800 mb-1.5">1. VLANs & Port Link Types</h2>
            <pre className="bg-slate-50 border border-slate-200 rounded-lg p-2 font-mono text-[11px] text-slate-700 overflow-x-auto">
{`system-view
vlan batch 10 20 100
interface GigabitEthernet 0/0/1
 port link-type access
 port default vlan 10
 stp edged-port enable
interface GigabitEthernet 0/0/24
 port link-type trunk
 port trunk allow-pass vlan 10 20 100`}
            </pre>
          </div>

          <div className="rounded-xl border border-slate-200 p-3 bg-white">
            <h2 className="font-bold text-slate-800 mb-1.5">2. Core Eth-Trunk (LACP)</h2>
            <pre className="bg-slate-50 border border-slate-200 rounded-lg p-2 font-mono text-[11px] text-slate-700 overflow-x-auto">
{`interface Eth-Trunk 1
 mode lacp-static
 trunkport GigabitEthernet 0/0/22 to 0/0/23
 port link-type trunk
 port trunk allow-pass vlan 10 20 100
quit`}
            </pre>
          </div>

          <div className="rounded-xl border border-slate-200 p-3 bg-white">
            <h2 className="font-bold text-slate-800 mb-1.5">3. MSTP Region & Root Roles</h2>
            <pre className="bg-slate-50 border border-slate-200 rounded-lg p-2 font-mono text-[11px] text-slate-700 overflow-x-auto">
{`stp mode mstp
stp region-configuration
 region-name RG1
 instance 1 vlan 10
 instance 2 vlan 20
 active region-configuration
quit
! Ad01:
stp instance 1 root primary
stp instance 2 root secondary
! Ad02:
stp instance 2 root primary
stp instance 1 root secondary`}
            </pre>
          </div>

          <div className="rounded-xl border border-slate-200 p-3 bg-white">
            <h2 className="font-bold text-slate-800 mb-1.5">4. Vlanif & Verification Commands</h2>
            <pre className="bg-slate-50 border border-slate-200 rounded-lg p-2 font-mono text-[11px] text-slate-700 overflow-x-auto">
{`interface Vlanif 10
 ip address 172.17.10.253 24
quit
! Verification:
display vlan
display eth-trunk
display stp brief
display stp region-configuration
display ip interface brief
display current-configuration`}
            </pre>
          </div>
        </div>
      </div>
    </ModalDialog>
  );
};

export const TasksModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { simulation, setActiveSwitch, learningMode } = useLab();

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={`Lab Task Checklist (${simulation.completedCount}/${simulation.totalTasks} Completed · ${simulation.progressPercent}%)`}
      subtitle="Complete all 11 incremental milestones to achieve full MSTP + LACP convergence."
      maxWidthClass="max-w-3xl"
    >
      <div className="flex flex-col gap-2.5">
        {/* Progress Bar */}
        <div className="w-full h-2.5 rounded-full bg-sky-100 overflow-hidden mb-1">
          <div
            className="h-full bg-gradient-to-r from-[#1a84f0] to-emerald-500 transition-all duration-300"
            style={{ width: `${simulation.progressPercent}%` }}
          />
        </div>

        {simulation.tasks.map((task) => (
          <div
            key={task.id}
            className={`rounded-xl border p-3 transition-colors ${
              task.completed
                ? 'bg-emerald-50/70 border-emerald-200'
                : 'bg-white border-sky-200/80'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                {task.completed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="text-xs font-bold text-slate-800">
                    Task {task.id}: {task.title}
                  </div>
                  <p className="text-[11.5px] text-slate-600 mt-0.5">{task.description}</p>
                  <div className="text-[11px] font-mono text-slate-500 mt-1">{task.details}</div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1 shrink-0">
                {task.targetDevices.map((dev) => (
                  <button
                    key={dev}
                    type="button"
                    onClick={() => {
                      setActiveSwitch(dev);
                      onClose();
                    }}
                    className="px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-sky-100 text-sky-700 hover:bg-[#1a84f0] hover:text-white transition-colors cursor-pointer"
                  >
                    {dev}
                  </button>
                ))}
              </div>
            </div>

            {learningMode === 'guided' && !task.completed && (
              <div className="mt-2 ml-6 px-2.5 py-1.5 rounded-lg bg-sky-50 border border-sky-100 text-[11px] font-mono text-sky-900">
                Hint: {task.hints.join('  ;  ')}
              </div>
            )}
          </div>
        ))}
      </div>
    </ModalDialog>
  );
};

export const ReviewReportModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { simulation, switches, ethernetConnectedCount, consoleConnectedSwitch, exportSnapshot } = useLab();
  const [selectedConfigTab, setSelectedConfigTab] = useState<SwitchId>('Ad01');

  const taskScore = Math.round((simulation.completedCount / simulation.totalTasks) * 85);
  const cablingScore = Math.round((ethernetConnectedCount / REQUIRED_LINKS.length) * 15);
  const totalScore = Math.min(100, taskScore + cablingScore);

  const runningConfigText = executeVrpCommand(
    'display current-configuration',
    selectedConfigTab,
    switches,
    { view: 'user' }
  )
    .outputLines.map((l) => l.text)
    .join('\n');

  const checks = [
    { label: 'MSTP Dual Instance Load Sharing', pass: simulation.connectivity.mstpDualInstance },
    { label: 'Core Eth-Trunk (LACP) Aggregation', pass: simulation.connectivity.ethTrunk },
    { label: 'Finance Department Comm. (VLAN 10)', pass: simulation.connectivity.financeComm },
    { label: 'Marketing Department Comm. (VLAN 20)', pass: simulation.connectivity.marketingComm },
    { label: 'Department Level 2 Isolation', pass: simulation.connectivity.l2Isolation },
  ];

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Lab Review & Verification Report"
      subtitle="Comprehensive score breakdown, topology verification summary, and per-device running config"
      maxWidthClass="max-w-4xl"
      footer={
        <>
          <button
            type="button"
            onClick={() => exportSnapshot('txt')}
            className="px-3.5 py-1.5 rounded-lg border border-sky-300 bg-white text-sky-700 hover:bg-sky-50 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            Download TXT Report
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-[#1a84f0] hover:bg-[#0f6cd0] text-white text-xs font-bold cursor-pointer"
          >
            Close
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Top Score Banner */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl bg-gradient-to-br from-[#1a84f0] to-[#0f6cd0] text-white p-4 flex items-center justify-between">
            <div>
              <div className="text-xs text-sky-100 font-medium">Overall Lab Score</div>
              <div className="text-3xl font-extrabold mt-0.5">{totalScore}/100</div>
              <div className="text-[11px] text-sky-100 mt-0.5">
                Tasks {taskScore}/85 · Cabling {cablingScore}/15
              </div>
            </div>
            <Award className="w-10 h-10 text-sky-200/90" />
          </div>

          <div className="rounded-xl bg-sky-50 border border-sky-200 p-4">
            <div className="text-xs font-bold text-slate-600">CLI Milestones</div>
            <div className="text-2xl font-extrabold text-slate-800 mt-0.5">
              {simulation.completedCount} / {simulation.totalTasks}
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              MST Region: {simulation.mstpRegionName ? `"${simulation.mstpRegionName}"` : 'Not unified'}
            </div>
          </div>

          <div className="rounded-xl bg-sky-50 border border-sky-200 p-4">
            <div className="text-xs font-bold text-slate-600">Physical Cabling</div>
            <div className="text-2xl font-extrabold text-slate-800 mt-0.5">
              {ethernetConnectedCount} / {REQUIRED_LINKS.length} Links
            </div>
            <div className="text-[11px] text-slate-500 mt-1">
              Console: {consoleConnectedSwitch ? `Connected (${consoleConnectedSwitch})` : 'Not attached'}
            </div>
          </div>
        </div>

        {/* Connectivity Matrix */}
        <div className="rounded-xl border border-sky-200 bg-white p-3.5">
          <h2 className="text-xs font-bold text-slate-700 mb-2">Topology Verification Summary</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {checks.map((c) => (
              <div
                key={c.label}
                className={`px-3 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
                  c.pass
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800 font-semibold'
                    : 'bg-slate-50 border-slate-200 text-slate-500'
                }`}
              >
                <span className="truncate">{c.label}</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                    c.pass ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {c.pass ? 'PASS' : 'PENDING'}
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Per-Device Running Config Viewer */}
        <div className="rounded-xl border border-sky-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between px-3.5 py-2 bg-sky-50 border-b border-sky-200">
            <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-[#1a84f0]" />
              Per-Device Running Configuration
            </span>
            <div className="flex items-center gap-1">
              {SWITCH_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSelectedConfigTab(id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                    selectedConfigTab === id
                      ? 'bg-[#1a84f0] text-white'
                      : 'bg-white text-slate-600 border border-sky-200 hover:bg-sky-100'
                  }`}
                >
                  {id}
                </button>
              ))}
            </div>
          </div>
          <pre className="p-3.5 bg-slate-900 text-sky-100 font-mono text-[11.5px] max-h-64 overflow-y-auto lab-scroll m-0">
            {runningConfigText}
          </pre>
        </div>
      </div>
    </ModalDialog>
  );
};

export const ExportModal: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
  const { exportSnapshot } = useLab();

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Export Lab Snapshot"
      subtitle="Download your current cabling state, switch running configs, and evaluation results."
      maxWidthClass="max-w-md"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => {
            exportSnapshot('json');
            onClose();
          }}
          className="p-4 rounded-xl border-2 border-sky-200 hover:border-[#1a84f0] hover:bg-sky-50/70 flex flex-col items-center gap-2 transition-all cursor-pointer text-center"
        >
          <FileJson className="w-8 h-8 text-[#1a84f0]" />
          <div className="text-sm font-bold text-slate-800">JSON Snapshot</div>
          <div className="text-[11px] text-slate-500">
            Full machine-readable lab state, cables, switch objects, and ping logs.
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            exportSnapshot('txt');
            onClose();
          }}
          className="p-4 rounded-xl border-2 border-sky-200 hover:border-emerald-500 hover:bg-emerald-50/60 flex flex-col items-center gap-2 transition-all cursor-pointer text-center"
        >
          <FileText className="w-8 h-8 text-emerald-600" />
          <div className="text-sm font-bold text-slate-800">TXT Config Report</div>
          <div className="text-[11px] text-slate-500">
            Readable summary with task checklist and all 4 switch running configs.
          </div>
        </button>
      </div>
    </ModalDialog>
  );
};

export const ResetConfirmModal: React.FC<{
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
}> = ({ open, onClose, onConfirm }) => {
  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Reset Virtual Simulation?"
      subtitle="This will clear all connected cables, switch CLI configurations, ping logs, and saved localStorage progress."
      maxWidthClass="max-w-md"
      footer={
        <>
          <button
            type="button"
            autoFocus
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
          >
            Reset Everything
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3 text-xs text-slate-600">
        <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          All four switches (<strong>Ad01</strong>, <strong>Ad02</strong>, <strong>Ae01</strong>,{' '}
          <strong>Ae02</strong>) will revert to factory defaults and all physical links will be unplugged. You can export a snapshot first if you want to keep a copy.
        </p>
      </div>
    </ModalDialog>
  );
};
