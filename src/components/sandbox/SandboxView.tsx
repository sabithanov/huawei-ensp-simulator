import React, { useEffect, useRef, useState } from 'react';
import {
  Cable,
  Cpu,
  Download,
  FolderOpen,
  GraduationCap,
  Hand,
  Laptop,
  LayoutGrid,
  Maximize2,
  Minimize2,
  Monitor,
  MousePointer2,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  Router,
  Save,
  Search,
  Server,
  Trash2,
  Upload,
} from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import { useTheme } from '../../context/ThemeContext';
import type { SandboxDeviceKind, SandboxTool } from '../../types/sandbox';
import { SandboxConsoleTerminal } from './SandboxConsoleTerminal';
import { SandboxPcModal } from './SandboxPcModal';
import { SandboxPhysicalRack } from './SandboxPhysicalRack';
import { SandboxTopologyCanvas } from './SandboxTopologyCanvas';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { ExamBuilderModal } from '../exam/ExamBuilderModal';
import { StudentExamOverlay } from '../exam/StudentExamBar';
import { StudentExamView } from '../exam/StudentExamView';

interface SandboxViewProps {
  onSwitchToLab: () => void;
}

const HuaweiFlowerLogo: React.FC = () => (
  <svg viewBox="0 0 36 28" className="w-7 h-6 shrink-0" fill="#e60012">
    <path d="M18 24 C16 18 14 10 18 2 C22 10 20 18 18 24 Z" />
    <path d="M17 24 C12 19 8 13 9 5 C14 10 16 17 17 24 Z" opacity="0.92" />
    <path d="M19 24 C24 19 28 13 27 5 C22 10 20 17 19 24 Z" opacity="0.92" />
    <path d="M16 25 C10 23 4 19 2 12 C9 14 13 19 16 25 Z" opacity="0.85" />
    <path d="M20 25 C26 23 32 19 34 12 C27 14 23 19 20 25 Z" opacity="0.85" />
  </svg>
);

export const SandboxView: React.FC<SandboxViewProps> = ({ onSwitchToLab }) => {
  const {
    devices,
    links,
    tool,
    setTool,
    subView,
    setSubView,
    setPendingPort,
    addDevice,
    loadPreset,
    saveSandbox,
    exportSandboxJson,
    exportSandboxEnspTopo,
    importSandboxFile,
    activeExamSession,
    notice,
  } = useSandbox();

  const { theme } = useTheme();
  const isHuawei = theme === 'huawei';

  const [pcModalId, setPcModalId] = useState<string | null>(null);
  const [examBuilderOpen, setExamBuilderOpen] = useState(false);
  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(false);
  const [deviceFilter, setDeviceFilter] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onFsChange = () => setIsBrowserFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleBrowserFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      const expand = showLeftPanel || showRightPanel;
      setShowLeftPanel(!expand);
      setShowRightPanel(!expand);
    }
  };

  const devicePalette: { kind: SandboxDeviceKind; label: string; short: string; sub: string; icon: React.ReactNode; tone: string }[] = [
    { kind: 'router', label: 'Router AR2220', short: 'AR2220 Router', sub: '8×GE · DHCP/OSPF/NAT', icon: <Router className="w-4 h-4" />, tone: 'text-indigo-600 bg-indigo-50 border-indigo-200' },
    { kind: 'core-switch', label: 'Core Switch (L3)', short: 'S5735 Core', sub: 'S5735 · 24G + Vlanif', icon: <Network className="w-4 h-4" />, tone: 'text-blue-600 bg-blue-50 border-blue-200' },
    { kind: 'access-switch', label: 'Access Switch (L2)', short: 'S3700 Access', sub: 'S5735 · 24G + MSTP', icon: <Cpu className="w-4 h-4" />, tone: 'text-sky-600 bg-sky-50 border-sky-200' },
    { kind: 'pc', label: 'PC Workstation', short: 'Desktop PC', sub: 'Static/DHCP + Ping CLI', icon: <Monitor className="w-4 h-4" />, tone: 'text-teal-600 bg-teal-50 border-teal-200' },
    { kind: 'notebook', label: 'Console Laptop', short: 'Notebook', sub: 'RS-232 COM Debug Host', icon: <Laptop className="w-4 h-4" />, tone: 'text-emerald-600 bg-emerald-50 border-emerald-200' },
  ];

  const filteredPalette = devicePalette.filter(
    (d) =>
      !deviceFilter.trim() ||
      d.label.toLowerCase().includes(deviceFilter.toLowerCase()) ||
      d.short.toLowerCase().includes(deviceFilter.toLowerCase())
  );

  const tools: { id: SandboxTool; label: string; icon: React.ReactNode; activeClass: string }[] = [
    { id: 'select', label: 'Select / Move', icon: <MousePointer2 className="w-3.5 h-3.5" />, activeClass: 'bg-[#1a84f0] text-white border-[#1a84f0]' },
    { id: 'pan', label: 'Pan View', icon: <Hand className="w-3.5 h-3.5" />, activeClass: 'bg-indigo-600 text-white border-indigo-600' },
    { id: 'copper', label: 'Copper GE', icon: <Cable className="w-3.5 h-3.5" />, activeClass: 'bg-sky-600 text-white border-sky-600' },
    { id: 'console', label: 'RS-232 Serial', icon: <Cable className="w-3.5 h-3.5" />, activeClass: 'bg-emerald-600 text-white border-emerald-600' },
    { id: 'delete', label: 'Delete Item', icon: <Trash2 className="w-3.5 h-3.5" />, activeClass: 'bg-rose-600 text-white border-rose-600' },
  ];

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') importSandboxFile(file.name, reader.result);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // When a teacher-created Exam ("Рубежка") is active, render the clean 2-column Student Exam layout!
  if (activeExamSession) {
    return <StudentExamView />;
  }

  const gridColsClass =
    showLeftPanel && showRightPanel
      ? 'xl:grid-cols-[232px_minmax(0,1fr)_440px]'
      : showLeftPanel && !showRightPanel
        ? 'xl:grid-cols-[232px_minmax(0,1fr)]'
        : !showLeftPanel && showRightPanel
          ? 'xl:grid-cols-[minmax(0,1fr)_440px]'
          : 'xl:grid-cols-[minmax(0,1fr)]';

  return (
    <div className={`w-full min-h-screen xl:h-screen xl:overflow-hidden flex flex-col ${isHuawei ? 'p-0' : 'px-3 py-2.5'}`}>
      {/* TOP HEADER BAR — Huawei Pro Industrial Workbench vs Standard Pill Bar */}
      {isHuawei ? (
        <header className="w-full bg-gradient-to-r from-[#0e203a] via-[#13294b] to-[#0f2340] border-b-[3px] border-[#e60012] px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-white shadow-md shrink-0">
          {/* Left: Huawei Brand + Status */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2">
              <HuaweiFlowerLogo />
              <div className="leading-tight">
                <div className="text-sm font-extrabold tracking-tight text-white flex items-center gap-2">
                  <span>Huawei eNSP · Network Simulation Workbench</span>
                  <span className="px-1.5 py-0.5 rounded bg-slate-700/80 text-[10px] font-mono text-slate-200">
                    v3.2 Enterprise
                  </span>
                </div>
                <div className="text-[10px] font-mono text-emerald-400 flex items-center gap-1.5 mt-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  <span>CONNECTED · SIMULATION RUNNING</span>
                </div>
              </div>
            </div>

            <div className="inline-flex items-center rounded bg-white/10 p-0.5 border border-white/15 text-[11px] font-bold">
              <button
                type="button"
                onClick={onSwitchToLab}
                className="px-2.5 py-1 rounded text-slate-200 hover:bg-white/10 cursor-pointer"
              >
                Training Lab
              </button>
              <span className="px-2.5 py-1 rounded bg-[#e60012] text-white">eNSP Workbench</span>
            </div>
          </div>

          {/* Center/Right: Action buttons + Theme Switcher */}
          <div className="flex flex-wrap items-center gap-1.5">
            <ThemeSwitcher />

            {!activeExamSession && (
              <>
                <button
                  type="button"
                  onClick={() => setExamBuilderOpen(true)}
                  title="Создать рубежку своими руками или проверить работу студента"
                  className="px-2.5 py-1.5 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  Рубежка
                </button>
                <button
                  type="button"
                  onClick={saveSandbox}
                  className="px-2.5 py-1.5 rounded bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save
                </button>
                <button
                  type="button"
                  onClick={exportSandboxEnspTopo}
                  className="px-2.5 py-1.5 rounded bg-white/10 hover:bg-white/20 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export .topo
                </button>
                <button
                  type="button"
                  onClick={exportSandboxJson}
                  className="px-2 py-1.5 rounded bg-white/10 hover:bg-white/20 border border-white/20 text-slate-200 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  .json
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import .topo / .exam
                </button>
              </>
            )}
            <button
              type="button"
              onClick={toggleBrowserFullscreen}
              className="px-2.5 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              {isBrowserFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{isBrowserFullscreen ? 'Exit' : 'Fullscreen'}</span>
            </button>
          </div>
        </header>
      ) : (
        <header className="app-header-bar flex flex-wrap items-center justify-between gap-2 mb-2.5 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <div className="theme-pill inline-flex items-center bg-white rounded-full p-1 border border-sky-200 shadow-sm text-xs font-bold">
              <button
                type="button"
                onClick={onSwitchToLab}
                className="px-3 py-1 rounded-full text-slate-600 hover:text-[#1a84f0] transition-colors cursor-pointer"
              >
                Training Lab
              </button>
              <span className="px-3 py-1 rounded-full bg-gradient-to-r from-[#1a84f0] to-[#0f6cd0] text-white shadow-xs">
                eNSP Sandbox
              </span>
            </div>
            <ThemeSwitcher />
          </div>

          <div className="theme-pill bg-white px-5 py-1 rounded-full border border-sky-200 shadow-sm flex items-center gap-2 text-sm sm:text-base font-extrabold">
            <span className="text-slate-800">Huawei eNSP</span>
            <span className="text-[#1a84f0]">Topology Builder</span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {!activeExamSession && (
              <>
                <button
                  type="button"
                  onClick={() => setExamBuilderOpen(true)}
                  title="Создать рубежку своими руками или проверить работу студента"
                  className="px-3 py-1.5 rounded-full bg-amber-500 hover:bg-amber-600 text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer shadow-xs"
                >
                  <GraduationCap className="w-3.5 h-3.5" />
                  Рубежка
                </button>
                <button
                  type="button"
                  onClick={saveSandbox}
                  className="theme-btn-subtle px-2.5 py-1.5 rounded-full bg-white border border-sky-300 hover:bg-sky-50 text-[#1a84f0] text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
                >
                  <Save className="w-3.5 h-3.5" />
                  Save
                </button>
                <button
                  type="button"
                  onClick={exportSandboxEnspTopo}
                  title="Export as Huawei eNSP .topo (XML)"
                  className="theme-btn-subtle px-2.5 py-1.5 rounded-full bg-white border border-sky-300 hover:bg-sky-50 text-[#1a84f0] text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export .topo
                </button>
                <button
                  type="button"
                  onClick={exportSandboxJson}
                  title="Export full Sandbox snapshot (.json)"
                  className="theme-btn-subtle px-2.5 py-1.5 rounded-full bg-white border border-sky-300 hover:bg-sky-50 text-[#1a84f0] text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  .json
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Import Huawei eNSP .topo / .xml, .exam.json, vrpcfg.cfg, or Sandbox .json"
                  className="px-2.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-400 hover:bg-emerald-100 text-emerald-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import .topo / .exam
                </button>
              </>
            )}
            <button
              type="button"
              onClick={toggleBrowserFullscreen}
              title="Toggle full-screen mode"
              className="px-3 py-1.5 rounded-full bg-[#1a84f0] hover:bg-[#0f6cd0] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
            >
              {isBrowserFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{isBrowserFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
            </button>
          </div>
        </header>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept=".topo,.xml,.json,.cfg,.txt,application/json,application/xml,text/xml"
        onChange={handleImportFile}
        className="hidden"
      />

      {/* Student Exam Banner + Entry / Task / Submission Modals */}
      <div className={isHuawei ? 'px-2.5 pt-2' : ''}>
        <StudentExamOverlay />
      </div>

      {/* Notice Banner */}
      {notice && (
        <div
          className={`${isHuawei ? 'mx-2.5 mt-2' : 'mb-2'} px-3.5 py-1.5 rounded-xl border text-xs font-semibold shrink-0 ${
            notice.kind === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
              : notice.kind === 'error'
                ? 'bg-rose-50 border-rose-300 text-rose-800'
                : notice.kind === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-sky-50 border-sky-300 text-sky-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Full-Screen Responsive Workspace */}
      <main className={`flex-1 min-h-0 min-w-0 grid grid-cols-1 ${gridColsClass} ${isHuawei ? 'gap-2.5 p-2.5' : 'gap-3'} items-stretch overflow-hidden`}>
        {/* LEFT COLUMN: Device Palette / Industrial TOOLBOX */}
        {showLeftPanel && (
          <aside className={`theme-card bg-white ${isHuawei ? 'rounded-lg border border-slate-300 overflow-hidden' : 'rounded-2xl border-2 border-[#7ec0f8] p-3'} shadow-md flex flex-col overflow-y-auto lab-scroll`}>
            {isHuawei ? (
              <>
                <div className="px-3 py-2 bg-slate-100 border-b border-slate-300 flex items-center justify-between">
                  <span className="text-xs font-extrabold tracking-wider text-slate-700">TOOLBOX</span>
                  <button type="button" onClick={() => setShowLeftPanel(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                    <PanelLeftClose className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="p-2.5 flex flex-col gap-3 flex-1 overflow-y-auto lab-scroll">
                  {/* Search box */}
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={deviceFilter}
                      onChange={(e) => setDeviceFilter(e.target.value)}
                      placeholder="Search devices..."
                      className="w-full pl-8 pr-2.5 py-1 rounded border border-slate-300 bg-slate-50 text-xs focus:outline-none focus:border-[#13294b]"
                    />
                  </div>

                  {/* 2-Column Industrial Devices Grid */}
                  <div>
                    <div className="text-[10.5px] font-extrabold text-slate-500 uppercase tracking-wider mb-1.5">
                      Devices
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {filteredPalette.map((item) => (
                        <button
                          key={item.kind}
                          type="button"
                          onClick={() => addDevice(item.kind)}
                          className="p-2 rounded border border-slate-300 bg-white hover:border-[#13294b] hover:bg-slate-50 flex flex-col items-center gap-1 text-center transition-colors cursor-pointer"
                        >
                          <span className={`p-1.5 rounded border ${item.tone}`}>{item.icon}</span>
                          <span className="text-[10.5px] font-bold text-slate-700 leading-tight">{item.short}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* 2-Column Cables Grid */}
                  <div className="pt-2 border-t border-slate-200">
                    <div className="text-[10.5px] font-extrabold text-slate-500 uppercase tracking-wider mb-1.5">
                      Cables & Tools
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {tools.map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => { setTool(t.id); setPendingPort(null); }}
                          className={`p-2 rounded border text-[10.5px] font-bold flex flex-col items-center gap-1 cursor-pointer ${
                            tool === t.id
                              ? 'bg-[#13294b] text-white border-[#13294b]'
                              : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {t.icon}
                          <span>{t.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Templates (hidden during active student exam) */}
                  {!activeExamSession && (
                  <div className="pt-2 border-t border-slate-200 mt-auto">
                    <div className="text-[10.5px] font-extrabold text-slate-500 uppercase tracking-wider mb-1.5">
                      Templates
                    </div>
                    <div className="flex flex-col gap-1 text-xs">
                      <button type="button" onClick={() => loadPreset('empty')} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-left font-semibold text-slate-700 cursor-pointer">
                        Empty Canvas
                      </button>
                      <button type="button" onClick={() => loadPreset('router-demo')} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-left font-semibold text-slate-700 cursor-pointer">
                        OSPF / Router AR1 Lab
                      </button>
                      <button type="button" onClick={() => loadPreset('mstp-lacp')} className="w-full px-2.5 py-1.5 rounded border border-slate-300 bg-white hover:bg-slate-50 text-left font-semibold text-slate-700 cursor-pointer">
                        Dual-Core MSTP + LACP
                      </button>
                      <button type="button" onClick={() => loadPreset('final-lab')} className="w-full px-2.5 py-1.5 rounded border border-sky-400 bg-sky-50 hover:bg-sky-100 text-left font-bold text-sky-900 cursor-pointer">
                        Final Lab #2 (Enterprise)
                      </button>
                    </div>
                  </div>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-col gap-3 flex-1">
                <div>
                  <h2 className="text-xs font-extrabold text-[#1a84f0] uppercase tracking-wider mb-1.5">
                    Add Devices (eNSP)
                  </h2>
                  <div className="flex flex-col gap-1.5">
                    {devicePalette.map((item) => (
                      <button
                        key={item.kind}
                        type="button"
                        onClick={() => addDevice(item.kind)}
                        className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 hover:border-sky-400 hover:bg-sky-50/60 flex items-center gap-2 text-left transition-all cursor-pointer group"
                      >
                        <span className={`p-1.5 rounded-lg border ${item.tone}`}>{item.icon}</span>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-slate-800 leading-tight">{item.label}</div>
                          <div className="text-[10px] text-slate-400 truncate">{item.sub}</div>
                        </div>
                        <Plus className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#1a84f0]" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-2 border-t border-sky-100">
                  <h2 className="text-xs font-extrabold text-[#1a84f0] uppercase tracking-wider mb-1.5">
                    Tools & Cables
                  </h2>
                  <div className="grid grid-cols-2 gap-1.5">
                    {tools.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => { setTool(t.id); setPendingPort(null); }}
                        className={`px-2 py-1.5 rounded-xl border text-[11px] font-bold flex flex-col items-center gap-1 transition-all cursor-pointer ${
                          tool === t.id ? t.activeClass + ' shadow-sm' : 'bg-white border-slate-200 text-slate-600 hover:border-sky-300'
                        }`}
                      >
                        {t.icon}
                        <span>{t.label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {!activeExamSession && (
                <div className="pt-2 border-t border-sky-100 mt-auto">
                  <h2 className="text-xs font-extrabold text-[#1a84f0] uppercase tracking-wider mb-1.5 flex items-center gap-1">
                    <FolderOpen className="w-3.5 h-3.5" />
                    Templates
                  </h2>
                  <div className="flex flex-col gap-1 text-xs">
                    <button type="button" onClick={() => loadPreset('empty')} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-sky-400 hover:bg-sky-50 text-left font-semibold text-slate-700 cursor-pointer">
                      Empty Canvas
                    </button>
                    <button type="button" onClick={() => loadPreset('router-demo')} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-sky-400 hover:bg-sky-50 text-left font-semibold text-slate-700 cursor-pointer">
                      Router AR1 + 2 Switches
                    </button>
                    <button type="button" onClick={() => loadPreset('mstp-lacp')} className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 hover:border-sky-400 hover:bg-sky-50 text-left font-semibold text-slate-700 cursor-pointer">
                      4-Switch MSTP + LACP
                    </button>
                    <button type="button" onClick={() => loadPreset('final-lab')} className="w-full px-2.5 py-1.5 rounded-lg border border-sky-300 bg-sky-50/70 hover:border-sky-500 hover:bg-sky-100 text-left font-bold text-sky-800 cursor-pointer">
                      Final Lab #2 (Enterprise)
                    </button>
                  </div>
                </div>
                )}
              </div>
            )}
          </aside>
        )}

        {/* CENTER COLUMN: Expandable Canvas / Physical Rack */}
        <section className={`theme-card bg-white ${isHuawei ? 'rounded-lg border border-slate-300 p-2.5' : 'rounded-2xl border-2 border-[#7ec0f8] p-3'} shadow-md flex flex-col gap-2 min-w-0 min-h-0 overflow-hidden`}>
          <div className={`flex flex-wrap items-center justify-between gap-2 pb-2 shrink-0 ${isHuawei ? 'border-b border-slate-300' : 'border-b-2 border-[#7ec0f8]/70'}`}>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowLeftPanel((v) => !v)}
                title={showLeftPanel ? 'Hide toolbox' : 'Show toolbox'}
                className="p-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#1a84f0] border border-sky-200 cursor-pointer"
              >
                {showLeftPanel ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
              </button>

              <div className={`inline-flex items-center p-0.5 text-xs font-bold ${isHuawei ? 'bg-slate-100 rounded border border-slate-300' : 'bg-sky-50 rounded-full border border-sky-200'}`}>
                <button
                  type="button"
                  onClick={() => { setSubView('canvas'); setPendingPort(null); }}
                  className={`px-3 py-1 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${isHuawei ? 'rounded' : 'rounded-full'} ${
                    subView === 'canvas'
                      ? isHuawei
                        ? 'bg-[#13294b] text-white'
                        : 'bg-[#1a84f0] text-white shadow-xs'
                      : 'text-slate-600 hover:text-sky-700'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Topology Canvas
                </button>
                <button
                  type="button"
                  onClick={() => { setSubView('rack'); setPendingPort(null); }}
                  className={`px-3 py-1 inline-flex items-center gap-1.5 transition-colors cursor-pointer ${isHuawei ? 'rounded' : 'rounded-full'} ${
                    subView === 'rack'
                      ? isHuawei
                        ? 'bg-[#13294b] text-white'
                        : 'bg-[#1a84f0] text-white shadow-xs'
                      : 'text-slate-600 hover:text-sky-700'
                  }`}
                >
                  <Server className="w-3.5 h-3.5" />
                  Physical Rack
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-slate-500 whitespace-nowrap">
                {devices.length} devices · {links.filter((l) => l.cableType === 'copper').length} links
              </span>
              <button
                type="button"
                onClick={() => setShowRightPanel((v) => !v)}
                title={showRightPanel ? 'Hide console terminal for huge topology' : 'Show console terminal'}
                className="p-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#1a84f0] border border-sky-200 cursor-pointer"
              >
                {showRightPanel ? <PanelRightClose className="w-4 h-4" /> : <PanelRightOpen className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {subView === 'canvas' ? (
            <SandboxTopologyCanvas onOpenPcModal={(id) => setPcModalId(id)} />
          ) : (
            <div className="flex-1 overflow-y-auto lab-scroll">
              <SandboxPhysicalRack />
            </div>
          )}
        </section>

        {/* RIGHT COLUMN: Physical Serial Console */}
        {showRightPanel && <SandboxConsoleTerminal />}
      </main>

      <SandboxPcModal open={pcModalId !== null} deviceId={pcModalId} onClose={() => setPcModalId(null)} />
      <ExamBuilderModal open={examBuilderOpen} onClose={() => setExamBuilderOpen(false)} />
    </div>
  );
};
