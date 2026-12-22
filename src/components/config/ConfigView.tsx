import React, { useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Download,
  FileBarChart2,
  Globe,
  Lightbulb,
  RotateCcw,
  Save,
  Terminal,
} from 'lucide-react';
import { useLab } from '../../context/LabContext';
import { SWITCH_IDS } from '../../data/labSpec';
import type { PcId } from '../../types/lab';
import {
  ExportModal,
  ResetConfirmModal,
  ReviewReportModal,
  TasksModal,
  TipsModal,
} from './LabModals';
import { PingModal } from './PingModal';
import { TopologyDiagram } from './TopologyDiagram';
import { VrpTerminal } from './VrpTerminal';
import { ThemeSwitcher } from '../ThemeSwitcher';

export const ConfigView: React.FC<{ onSwitchToSandbox?: () => void }> = ({ onSwitchToSandbox }) => {
  const {
    setView,
    activeSwitch,
    setActiveSwitch,
    learningMode,
    setLearningMode,
    startMode,
    setStartMode,
    simulation,
    saveProgress,
    resetLab,
  } = useLab();

  const [pingPc, setPingPc] = useState<PcId | null>(null);
  const [tipsOpen, setTipsOpen] = useState(false);
  const [tasksOpen, setTasksOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  const activeTask = simulation.tasks[simulation.activeTaskIndex];

  const connectivityItems = [
    { key: 'mstpDualInstance', label: 'MSTP dual instance', pass: simulation.connectivity.mstpDualInstance },
    { key: 'ethTrunk', label: 'Eth-Trunk', pass: simulation.connectivity.ethTrunk },
    { key: 'financeComm', label: 'Finance department communication', pass: simulation.connectivity.financeComm },
    { key: 'marketingComm', label: 'Marketing department communication', pass: simulation.connectivity.marketingComm },
    { key: 'l2Isolation', label: 'Department level 2 isolation', pass: simulation.connectivity.l2Isolation },
  ];

  return (
    <div className="min-h-screen flex flex-col px-4 py-3 max-w-[1380px] mx-auto">
      {/* Header Row */}
      <header className="app-header-bar relative flex flex-col items-center mb-3.5">
        <div className="w-full flex flex-wrap items-center justify-between gap-2 relative">
          {/* Top-left Mode Switch + Theme Switcher */}
          <div className="flex flex-wrap items-center gap-2">
            {onSwitchToSandbox && (
              <button
                type="button"
                onClick={onSwitchToSandbox}
                className="px-3.5 py-1.5 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-xs transition-colors cursor-pointer"
              >
                eNSP Free Sandbox
              </button>
            )}
            <ThemeSwitcher />
          </div>

          {/* Center Title Pill */}
          <div className="theme-pill bg-white px-7 py-1.5 rounded-full border border-sky-200 shadow-sm flex items-center gap-2 text-base sm:text-xl font-extrabold tracking-tight">
            <span className="text-slate-800">Virtual Simulation ·</span>
            <span className="text-[#1a84f0]">MSTP + LACP</span>
          </div>

          {/* Top-right Back to Cabling Button */}
          <button
            type="button"
            onClick={() => setView('cabling')}
            className="theme-btn-subtle px-4 py-1.5 rounded-full bg-white text-[#1a84f0] border border-sky-300 hover:bg-sky-50 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Cabling</span>
          </button>
        </div>

        {/* Subtitle */}
        <p className="mt-2 max-w-4xl text-center text-xs sm:text-[13px] text-slate-600 leading-relaxed px-2">
          Two cores <strong className="text-[#1a84f0]">Ad01 / Ad02</strong> Use{' '}
          <strong className="text-emerald-600">Eth-Trunk (LACP)</strong> Dual-link interconnection; four switches unify the MST domain, instance 1 primary root{' '}
          <strong className="text-slate-800">Ad01</strong>, instance 2 primary root{' '}
          <strong className="text-slate-800">Ad02</strong>, to achieve load sharing and mutual backup
        </p>
      </header>

      {/* Main 2-Column Workspace */}
      <main className="flex-1 grid grid-cols-1 xl:grid-cols-[minmax(440px,46%)_1fr] gap-4 items-stretch">
        {/* LEFT COLUMN: Topology + Task Progress + Connectivity Check */}
        <section className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-4 flex flex-col gap-3.5">
          {/* Section Title */}
          <div className="flex items-center gap-2 pb-2 border-b-2 border-[#7ec0f8]/70">
            <Globe className="w-4 h-4 text-[#1a84f0]" />
            <h2 className="text-sm font-bold text-[#1a84f0]">Network Topology & Port Status</h2>
          </div>

          {/* Interactive Network Topology Diagram */}
          <div className="flex-1 flex flex-col justify-center">
            <TopologyDiagram onSelectPc={(pcId) => setPingPc(pcId)} />
          </div>

          {/* Bottom 2 Sub-Cards: Task Progress & Connectivity Check */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {/* Task Progress Card */}
            <div className="rounded-xl border border-[#8bc4f9] bg-sky-50/35 p-3.5 flex flex-col justify-between gap-2.5">
              <div>
                <h3 className="text-xs font-bold text-[#1a84f0] mb-2">Task Progress</h3>
                <button
                  type="button"
                  onClick={() => setTasksOpen(true)}
                  className="px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#1e8df5] to-[#1275dc] hover:brightness-105 text-white text-xs font-bold inline-flex items-center gap-1 shadow-xs transition-all cursor-pointer"
                >
                  <span>Click to view the task list</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div>
                <div className="w-full h-2 rounded-full bg-sky-100 overflow-hidden mb-1.5">
                  <div
                    className="h-full bg-gradient-to-r from-[#1a84f0] to-emerald-500 transition-all duration-300"
                    style={{ width: `${simulation.progressPercent}%` }}
                  />
                </div>
                <div className="text-xs text-slate-600 font-medium">
                  Completed <strong className="text-slate-900">{simulation.progressPercent}%</strong> ·{' '}
                  <span className="font-mono font-bold text-slate-700">
                    {simulation.completedCount}/{simulation.totalTasks}
                  </span>
                </div>
              </div>
            </div>

            {/* Connectivity Check Card */}
            <div className="rounded-xl border border-[#8bc4f9] bg-sky-50/35 p-3.5">
              <h3 className="text-xs font-bold text-[#1a84f0] mb-2">Connectivity Check</h3>
              <ul className="space-y-1.5 text-xs">
                {connectivityItems.map((item) => (
                  <li key={item.key} className="flex items-center justify-between gap-2">
                    <span className="text-slate-700 leading-tight">{item.label}</span>
                    {item.pass ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[10.5px] shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        Pass
                      </span>
                    ) : (
                      <span className="text-slate-400 font-mono text-xs shrink-0">—</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: CLI Configuration */}
        <section className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-4 flex flex-col gap-3">
          {/* Section Header */}
          <div className="flex items-center gap-2 pb-2 border-b-2 border-[#7ec0f8]/70">
            <Terminal className="w-4 h-4 text-[#1a84f0]" />
            <h2 className="text-sm font-bold text-[#1a84f0]">CLI Configuration</h2>
          </div>

          {/* Device Tabs + Controls Bar */}
          <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-2.5 flex flex-col gap-2">
            {/* 4 Switch Tabs */}
            <div className="grid grid-cols-4 gap-2">
              {SWITCH_IDS.map((id) => {
                const isActive = activeSwitch === id;
                const isTargetForActiveTask =
                  startMode === 'progressive' &&
                  activeTask &&
                  !activeTask.completed &&
                  activeTask.targetDevices.includes(id);

                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setActiveSwitch(id)}
                    className={`relative py-1.5 px-3 rounded-full text-xs font-extrabold border transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[#1a84f0] border-[#1a84f0] text-white shadow-sm'
                        : 'bg-white border-sky-300 text-[#1a84f0] hover:bg-sky-50'
                    }`}
                  >
                    {id}
                    {isTargetForActiveTask && !isActive && (
                      <span
                        title={`Recommended for Task ${activeTask.id}`}
                        className="absolute -top-1 -right-1 w-2.5 h-2.5 rounded-full bg-amber-400 ring-2 ring-white"
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Mode & Start Controls Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => setTasksOpen(true)}
                className="text-slate-600 hover:text-[#1a84f0] font-semibold truncate max-w-[190px] text-left cursor-pointer"
                title={activeTask ? `Task ${activeTask.id}: ${activeTask.title}` : 'All tasks complete'}
              >
                {simulation.completedCount === simulation.totalTasks
                  ? 'All 11 tasks completed!'
                  : `Task ${activeTask.id}: ${activeTask.shortTitle}`}
              </button>

              <div className="flex flex-wrap items-center gap-2">
                {/* Exam Mode / Guided Mode Toggle */}
                <div className="inline-flex items-center rounded-full bg-white border border-sky-200 p-0.5">
                  <button
                    type="button"
                    onClick={() => setLearningMode('exam')}
                    className={`px-2.5 py-0.5 rounded-full font-bold transition-colors cursor-pointer ${
                      learningMode === 'exam'
                        ? 'bg-[#1a84f0] text-white'
                        : 'text-slate-600 hover:text-sky-700'
                    }`}
                  >
                    Exam (No Hints)
                  </button>
                  <button
                    type="button"
                    onClick={() => setLearningMode('guided')}
                    className={`px-2.5 py-0.5 rounded-full font-bold transition-colors cursor-pointer ${
                      learningMode === 'guided'
                        ? 'bg-[#1a84f0] text-white'
                        : 'text-slate-600 hover:text-sky-700'
                    }`}
                  >
                    Guided Mode
                  </button>
                </div>

                {/* Progressive Start / Full Start Toggle */}
                <div className="inline-flex items-center rounded-full bg-white border border-sky-200 p-0.5">
                  <button
                    type="button"
                    onClick={() => setStartMode('progressive')}
                    className={`px-2.5 py-0.5 rounded-full font-bold transition-colors cursor-pointer ${
                      startMode === 'progressive'
                        ? 'bg-[#1a84f0] text-white'
                        : 'text-slate-600 hover:text-sky-700'
                    }`}
                  >
                    Progressive Start
                  </button>
                  <button
                    type="button"
                    onClick={() => setStartMode('full')}
                    className={`px-2.5 py-0.5 rounded-full font-bold transition-colors cursor-pointer ${
                      startMode === 'full'
                        ? 'bg-[#1a84f0] text-white'
                        : 'text-slate-600 hover:text-sky-700'
                    }`}
                  >
                    Full Start
                  </button>
                </div>
              </div>
            </div>

            {/* Progressive Start Banner */}
            {startMode === 'progressive' && activeTask && !activeTask.completed && (
              <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-center justify-between gap-2">
                <span>
                  <strong>Step-by-step focus:</strong> Task {activeTask.id} ({activeTask.targetDevices.join(', ')})
                </span>
                {!activeTask.targetDevices.includes(activeSwitch) && (
                  <button
                    type="button"
                    onClick={() => setActiveSwitch(activeTask.targetDevices[0])}
                    className="px-2 py-0.5 rounded bg-amber-500 text-white font-bold hover:bg-amber-600 cursor-pointer shrink-0"
                  >
                    Switch to {activeTask.targetDevices[0]}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Interactive Huawei VRP CLI Emulator */}
          <VrpTerminal />

          {/* Scenario Hint Box */}
          <div className="rounded-xl border border-[#8bc4f9] bg-sky-50/40 px-3.5 py-2.5 text-xs leading-relaxed">
            {learningMode === 'guided' && activeTask && !activeTask.completed ? (
              <p className="text-slate-700">
                <strong className="text-[#1a84f0]">Current Task {activeTask.id}:</strong> {activeTask.description}
              </p>
            ) : (
              <p className="text-slate-700">
                <strong>Scenario tasks:</strong> Four switches unify the MST domain for load sharing; two cores use Eth-Trunk (LACP) to aggregate G0/0/22 and G0/0/23 dual links; click on the PC in the topology to initiate Ping verification.
              </p>
            )}
            <p className="text-emerald-600 font-semibold mt-1">
              Enter system view, return to user view with Ctrl+Z.
            </p>
          </div>

          {/* Bottom Action Buttons (Tips hidden in Exam / No-Hints Mode) */}
          <div className={`grid ${learningMode === 'guided' ? 'grid-cols-3 sm:grid-cols-6' : 'grid-cols-2 sm:grid-cols-5'} gap-2`}>
            {learningMode === 'guided' && (
              <button
                type="button"
                onClick={() => setTipsOpen(true)}
                className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
              >
                <Lightbulb className="w-3.5 h-3.5 shrink-0" />
                <span>Tips</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setTasksOpen(true)}
              className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Tasks</span>
            </button>

            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer leading-tight text-center"
            >
              <FileBarChart2 className="w-3.5 h-3.5 shrink-0" />
              <span>Review Report</span>
            </button>

            <button
              type="button"
              onClick={() => setExportOpen(true)}
              className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer leading-tight text-center"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>Export Snapshot</span>
            </button>

            <button
              type="button"
              onClick={saveProgress}
              className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1 shadow-sm transition-all cursor-pointer leading-tight text-center"
            >
              <Save className="w-3.5 h-3.5 shrink-0" />
              <span>Save Progress</span>
            </button>

            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Reset</span>
            </button>
          </div>
        </section>
      </main>

      {/* Interactive Modals */}
      <PingModal
        open={pingPc !== null}
        initialPc={pingPc ?? 'PC1'}
        onClose={() => setPingPc(null)}
      />
      <TipsModal open={tipsOpen} onClose={() => setTipsOpen(false)} />
      <TasksModal open={tasksOpen} onClose={() => setTasksOpen(false)} />
      <ReviewReportModal open={reportOpen} onClose={() => setReportOpen(false)} />
      <ExportModal open={exportOpen} onClose={() => setExportOpen(false)} />
      <ResetConfirmModal
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={resetLab}
      />
    </div>
  );
};
