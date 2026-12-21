import React, { useEffect, useRef, useState } from 'react';
import {
  Cable,
  Cpu,
  Download,
  FolderOpen,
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
  Server,
  Trash2,
  Upload,
} from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import type { SandboxDeviceKind, SandboxTool } from '../../types/sandbox';
import { SandboxConsoleTerminal } from './SandboxConsoleTerminal';
import { SandboxPcModal } from './SandboxPcModal';
import { SandboxPhysicalRack } from './SandboxPhysicalRack';
import { SandboxTopologyCanvas } from './SandboxTopologyCanvas';
import { ThemeSwitcher } from '../ThemeSwitcher';

interface SandboxViewProps {
  onSwitchToLab: () => void;
}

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
    notice,
  } = useSandbox();

  const [pcModalId, setPcModalId] = useState<string | null>(null);
  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [isBrowserFullscreen, setIsBrowserFullscreen] = useState(false);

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
      // fallback: maximize canvas by hiding both sidebars
      const expand = showLeftPanel || showRightPanel;
      setShowLeftPanel(!expand);
      setShowRightPanel(!expand);
    }
  };

  const devicePalette: { kind: SandboxDeviceKind; label: string; sub: string; icon: React.ReactNode; tone: string }[] = [
    { kind: 'core-switch', label: 'Core Switch (L3)', sub: 'S5735 · 24G + Vlanif', icon: <Network className="w-4 h-4" />, tone: 'text-blue-600 bg-blue-50 border-blue-200' },
    { kind: 'access-switch', label: 'Access Switch (L2)', sub: 'S5735 · 24G + MSTP', icon: <Cpu className="w-4 h-4" />, tone: 'text-sky-600 bg-sky-50 border-sky-200' },
    { kind: 'router', label: 'Router AR2220', sub: '8×GE · DHCP/OSPF/NAT', icon: <Router className="w-4 h-4" />, tone: 'text-indigo-600 bg-indigo-50 border-indigo-200' },
    { kind: 'pc', label: 'PC Workstation', sub: 'Static/DHCP + Ping CLI', icon: <Monitor className="w-4 h-4" />, tone: 'text-teal-600 bg-teal-50 border-teal-200' },
    { kind: 'notebook', label: 'Console Laptop', sub: 'RS-232 COM Debug Host', icon: <Laptop className="w-4 h-4" />, tone: 'text-emerald-600 bg-emerald-50 border-emerald-200' },
  ];

  const tools: { id: SandboxTool; label: string; icon: React.ReactNode; activeClass: string }[] = [
    { id: 'select', label: 'Select / Move', icon: <MousePointer2 className="w-3.5 h-3.5" />, activeClass: 'bg-[#1a84f0] text-white border-[#1a84f0]' },
    { id: 'copper', label: 'Copper Cable', icon: <Cable className="w-3.5 h-3.5" />, activeClass: 'bg-sky-600 text-white border-sky-600' },
    { id: 'console', label: 'Console Cable', icon: <Cable className="w-3.5 h-3.5" />, activeClass: 'bg-emerald-600 text-white border-emerald-600' },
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

  // Dynamic grid columns based on collapsed panels so canvas expands smoothly to 100% width!
  const gridColsClass =
    showLeftPanel && showRightPanel
      ? 'xl:grid-cols-[228px_1fr_430px]'
      : showLeftPanel && !showRightPanel
        ? 'xl:grid-cols-[228px_1fr]'
        : !showLeftPanel && showRightPanel
          ? 'xl:grid-cols-[1fr_430px]'
          : 'xl:grid-cols-1';

  return (
    <div className="w-full min-h-screen xl:h-screen xl:overflow-hidden flex flex-col px-3 py-2.5">
      {/* Full-Width Top Mode Switcher & Actions Bar */}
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
            title="Import Huawei eNSP .topo / .xml, vrpcfg.cfg, or Sandbox .json"
            className="px-2.5 py-1.5 rounded-full bg-emerald-50 border border-emerald-400 hover:bg-emerald-100 text-emerald-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
          >
            <Upload className="w-3.5 h-3.5" />
            Import .topo / .cfg
          </button>
          <button
            type="button"
            onClick={toggleBrowserFullscreen}
            title="Toggle full-screen mode"
            className="px-3 py-1.5 rounded-full bg-[#1a84f0] hover:bg-[#0f6cd0] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
          >
            {isBrowserFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            <span>{isBrowserFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".topo,.xml,.json,.cfg,.txt,application/json,application/xml,text/xml"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>
      </header>

      {/* Notice Banner */}
      {notice && (
        <div
          className={`mb-2 px-3.5 py-1.5 rounded-xl border text-xs font-semibold shrink-0 ${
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
      <main className={`flex-1 min-h-0 grid grid-cols-1 ${gridColsClass} gap-3 items-stretch`}>
        {/* LEFT COLUMN: Device Palette */}
        {showLeftPanel && (
          <aside className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-3 flex flex-col gap-3 overflow-y-auto lab-scroll">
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
              </div>
            </div>
          </aside>
        )}

        {/* CENTER COLUMN: Expandable Canvas / Physical Rack */}
        <section className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-3 flex flex-col gap-2.5 min-w-0 min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-2 border-[#7ec0f8]/70 shrink-0">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowLeftPanel((v) => !v)}
                title={showLeftPanel ? 'Hide device palette for more canvas space' : 'Show device palette'}
                className="p-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 text-[#1a84f0] border border-sky-200 cursor-pointer"
              >
                {showLeftPanel ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeftOpen className="w-4 h-4" />}
              </button>

              <div className="inline-flex items-center bg-sky-50 p-0.5 rounded-full border border-sky-200 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => { setSubView('canvas'); setPendingPort(null); }}
                  className={`px-3 py-1 rounded-full inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    subView === 'canvas' ? 'bg-[#1a84f0] text-white shadow-xs' : 'text-slate-600 hover:text-sky-700'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Topology Canvas (eNSP)
                </button>
                <button
                  type="button"
                  onClick={() => { setSubView('rack'); setPendingPort(null); }}
                  className={`px-3 py-1 rounded-full inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                    subView === 'rack' ? 'bg-[#1a84f0] text-white shadow-xs' : 'text-slate-600 hover:text-sky-700'
                  }`}
                >
                  <Server className="w-3.5 h-3.5" />
                  Physical Rack (Hardware Ports)
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-slate-500">
                {devices.length} devices · {links.filter((l) => l.cableType === 'copper').length} copper links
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
    </div>
  );
};
