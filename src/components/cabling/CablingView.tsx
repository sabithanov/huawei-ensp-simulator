import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Laptop,
  Monitor,
  Unplug,
  Zap,
} from 'lucide-react';
import { useLab } from '../../context/LabContext';
import { PC_IDS, PC_SPECS, REQUIRED_LINKS, SWITCH_IDS, SWITCH_MODELS } from '../../data/labSpec';
import type { PcId, PortEndpoint } from '../../types/lab';
import { ModalDialog } from '../ModalDialog';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { HuaweiSwitchChassis } from './HuaweiSwitchChassis';
import { TopologyMiniPreview } from './TopologyMiniPreview';

interface Point {
  x: number;
  y: number;
}

interface HoverTooltip {
  endpoint: PortEndpoint;
  peerText: string | null;
  x: number;
  y: number;
}

function portKey(device: string, port: string): string {
  return `${device}::${port}`;
}

export const CablingView: React.FC<{ onSwitchToSandbox?: () => void }> = ({ onSwitchToSandbox }) => {
  const {
    setView,
    cables,
    selectedCableTool,
    setSelectedCableTool,
    pendingPort,
    setPendingPort,
    highlightedLinkId,
    setHighlightedLinkId,
    handlePortClick,
    disconnectCable,
    autoWireAllCables,
    ethernetConnectedCount,
    consoleConnectedSwitch,
    learningMode,
  } = useLab();

  const stageRef = useRef<HTMLDivElement>(null);
  const [portCoords, setPortCoords] = useState<Record<string, Point>>({});
  const [hoverInfo, setHoverInfo] = useState<HoverTooltip | null>(null);
  const [topoModalOpen, setTopoModalOpen] = useState(false);

  const connectedLinkIds = useMemo(
    () => new Set(cables.map((c) => c.linkSpecId).filter(Boolean) as string[]),
    [cables]
  );

  const highlightedPorts = useMemo(() => {
    const set = new Set<string>();
    if (highlightedLinkId) {
      const spec = REQUIRED_LINKS.find((l) => l.id === highlightedLinkId);
      if (spec) {
        set.add(portKey(spec.from.device, spec.from.port));
        set.add(portKey(spec.to.device, spec.to.port));
      }
    }
    return set;
  }, [highlightedLinkId]);

  const measurePorts = useCallback(() => {
    const container = stageRef.current;
    if (!container) return;
    const base = container.getBoundingClientRect();
    const nodes = container.querySelectorAll<HTMLElement>('[data-port-key]');
    const next: Record<string, Point> = {};
    nodes.forEach((el) => {
      const key = el.dataset.portKey;
      if (!key) return;
      const r = el.getBoundingClientRect();
      next[key] = {
        x: r.left - base.left + r.width / 2,
        y: r.top - base.top + r.height / 2,
      };
    });
    setPortCoords(next);
  }, []);

  useEffect(() => {
    measurePorts();
    const container = stageRef.current;
    if (!container) return;
    const ro = new ResizeObserver(() => measurePorts());
    ro.observe(container);
    window.addEventListener('resize', measurePorts);
    const timer = window.setTimeout(measurePorts, 120);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measurePorts);
      window.clearTimeout(timer);
    };
  }, [measurePorts, cables.length]);

  const allDone = ethernetConnectedCount === REQUIRED_LINKS.length && Boolean(consoleConnectedSwitch);

  const buildCablePath = (p1: Point, p2: Point, idx: number): string => {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy);
    const sameRow = Math.abs(dy) < 20;

    if (sameRow) {
      const lift = 34 + (idx % 3) * 14;
      return `M ${p1.x} ${p1.y} C ${p1.x} ${p1.y - lift}, ${p2.x} ${p2.y - lift}, ${p2.x} ${p2.y}`;
    }

    // Smooth drooping catenary-like bezier curve
    const sway = ((idx % 5) - 2) * 16;
    const sag = Math.min(85, Math.max(28, dist * 0.22));
    const c1x = p1.x + dx * 0.25 + sway;
    const c1y = p1.y + sag;
    const c2x = p2.x - dx * 0.25 + sway;
    const c2y = p2.y - sag * 0.45;
    return `M ${p1.x} ${p1.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  };

  return (
    <div className="min-h-screen flex flex-col px-4 py-3 max-w-[1380px] mx-auto">
      {/* Top Navigation & Header Row */}
      <header className="app-header-bar flex flex-wrap items-center justify-between gap-3 mb-3">
        {/* Top-left Step Indicator */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="theme-pill flex items-center bg-white rounded-full p-1 border border-sky-200 shadow-sm text-xs font-semibold">
          <div
            className={`px-3.5 py-1.5 rounded-full flex items-center gap-1.5 transition-colors ${
              ethernetConnectedCount === REQUIRED_LINKS.length
                ? 'bg-emerald-500 text-white'
                : 'bg-[#1a84f0] text-white'
            }`}
          >
            <span>1. Links</span>
            <span className="font-mono">
              {ethernetConnectedCount}/{REQUIRED_LINKS.length}
            </span>
          </div>
          <div
            className={`px-3.5 py-1.5 rounded-full flex items-center gap-1.5 transition-colors ${
              consoleConnectedSwitch
                ? 'bg-emerald-50 text-emerald-700'
                : 'text-slate-500'
            }`}
          >
            <span>2. Console</span>
            {consoleConnectedSwitch && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
          </div>
          </div>
          <ThemeSwitcher />
        </div>

        {/* Center Title Pill */}
        <div className="flex flex-col items-center gap-1.5">
          <div className="theme-pill bg-white px-7 py-2 rounded-full border border-sky-200 shadow-sm flex items-center gap-2 text-lg sm:text-xl font-extrabold tracking-tight">
            <span className="text-slate-800">Virtual Simulation ·</span>
            <span className="text-[#1a84f0]">MSTP + LACP</span>
          </div>
          <div className="bg-white/95 px-5 py-1 rounded-full border border-sky-200/80 shadow-xs text-xs font-medium text-slate-600">
            Pick cable → click <span className="font-bold text-[#1a84f0]">local port</span> → click{' '}
            <span className="font-bold text-[#1a84f0]">peer port</span>
            {pendingPort && (
              <span className="ml-2.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-sky-100 text-sky-700 font-semibold">
                Selected: {pendingPort.device} {pendingPort.port}
                <button
                  type="button"
                  onClick={() => setPendingPort(null)}
                  className="underline hover:text-sky-900 cursor-pointer"
                >
                  cancel
                </button>
              </span>
            )}
          </div>
        </div>

        {/* Top-right Skip / Proceed & eNSP Mode Switch */}
        <div className="flex items-center gap-2">
          {onSwitchToSandbox && (
            <button
              type="button"
              onClick={onSwitchToSandbox}
              className="px-3.5 py-2 rounded-full text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors cursor-pointer"
            >
              eNSP Sandbox →
            </button>
          )}
          <button
            type="button"
            onClick={() => setView('config')}
            className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold flex items-center gap-1.5 transition-all cursor-pointer shadow-sm ${
              allDone
                ? 'bg-gradient-to-r from-[#1a84f0] to-[#0f6cd0] text-white hover:shadow-md ring-2 ring-sky-300'
                : 'bg-white text-[#1a84f0] border border-sky-300 hover:bg-sky-50'
            }`}
          >
            <span>{allDone ? 'Cabling complete, go to config' : 'Skip cabling, go to config'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Workspace Frame */}
      <main className="theme-card flex-1 bg-white/80 backdrop-blur-xs rounded-2xl border border-sky-200/90 shadow-md p-3.5 grid grid-cols-1 lg:grid-cols-[276px_1fr] gap-4 items-start">
        {/* LEFT SIDEBAR: Device Links + Cables and Tools */}
        <aside className="flex flex-col gap-3">
          {/* Device Links Checklist Card */}
          <section className="bg-white rounded-xl border border-sky-200 shadow-xs overflow-hidden">
            <div className="bg-gradient-to-r from-[#1e8df5] to-[#1275dc] px-3.5 py-2 flex items-center justify-between">
              <h2 className="text-xs font-bold text-white tracking-wide">
                Device Links (Local → Peer)
              </h2>
              <span className="text-[11px] font-mono font-bold text-sky-100">
                {ethernetConnectedCount}/{REQUIRED_LINKS.length}
              </span>
            </div>

            <div className="divide-y divide-slate-100 max-h-[346px] overflow-y-auto lab-scroll">
              {REQUIRED_LINKS.map((spec) => {
                const connectedCable = cables.find((c) => c.linkSpecId === spec.id);
                const isDone = Boolean(connectedCable);
                const isHighlighted = highlightedLinkId === spec.id;
                const peerPortLabel =
                  spec.to.port === 'NIC' ? `${spec.to.device} Network card` : `${spec.to.device} ${spec.to.port}`;

                return (
                  <div
                    key={spec.id}
                    onClick={() => {
                      if (!isDone) {
                        setHighlightedLinkId(isHighlighted ? null : spec.id);
                        setSelectedCableTool('twisted-pair');
                      }
                    }}
                    className={`px-3 py-1.5 flex items-center justify-between gap-2 text-[11px] transition-colors ${
                      isDone
                        ? 'bg-emerald-50/70'
                        : isHighlighted
                          ? 'bg-amber-50 ring-1 ring-inset ring-amber-300 cursor-pointer'
                          : 'hover:bg-sky-50/70 cursor-pointer'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 font-semibold text-slate-700 leading-tight">
                        <span
                          className={`font-bold ${
                            isDone ? 'text-emerald-600' : 'text-[#1a84f0]'
                          }`}
                        >
                          {spec.id}
                        </span>
                        <span className="truncate">
                          {spec.from.device} {spec.from.port}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400 truncate pl-4 leading-tight mt-0.5">
                        → {peerPortLabel} · Twisted pair
                      </div>
                    </div>

                    {isDone && connectedCable ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            disconnectCable(connectedCable.id);
                          }}
                          title={`Unplug ${spec.id}`}
                          className="p-0.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <Unplug className="w-3 h-3" />
                        </button>
                      </div>
                    ) : (
                      <Circle className="w-3.5 h-3.5 text-slate-300 shrink-0" />
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Cables and Tools Card */}
          <section className="bg-white rounded-xl border border-sky-200 shadow-xs overflow-hidden">
            <div className="bg-sky-50 border-b border-sky-100 px-3.5 py-2 text-center">
              <h2 className="text-xs font-bold text-[#1a84f0]">Cables and Tools</h2>
            </div>

            <div className="p-3 flex flex-col items-center gap-2.5">
              {/* Twisted Pair Tool */}
              <button
                type="button"
                onClick={() => {
                  setSelectedCableTool('twisted-pair');
                  setPendingPort(null);
                }}
                className={`w-full max-w-[168px] p-2.5 rounded-xl border-2 flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                  selectedCableTool === 'twisted-pair'
                    ? 'border-[#1a84f0] bg-sky-50/70 shadow-sm ring-2 ring-sky-200'
                    : 'border-slate-200 bg-white hover:border-sky-300'
                }`}
              >
                <svg viewBox="0 0 80 48" className="w-16 h-10">
                  <line x1="16" y1="36" x2="64" y2="12" stroke="#2692f3" strokeWidth="5.5" strokeLinecap="round" />
                  <rect x="7" y="31" width="13" height="10" rx="2" transform="rotate(-26 13 36)" fill="#e2e8f0" stroke="#64748b" strokeWidth="1.5" />
                  <rect x="60" y="7" width="13" height="10" rx="2" transform="rotate(-26 66 12)" fill="#e2e8f0" stroke="#64748b" strokeWidth="1.5" />
                </svg>
                <span className="text-xs font-bold text-slate-700">Twisted pair</span>
              </button>

              {/* Console Cable Tool */}
              <button
                type="button"
                onClick={() => {
                  setSelectedCableTool('console');
                  setPendingPort(null);
                  setHighlightedLinkId(null);
                }}
                className={`w-full max-w-[168px] p-2.5 rounded-xl border-2 flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                  selectedCableTool === 'console'
                    ? 'border-emerald-500 bg-emerald-50/70 shadow-sm ring-2 ring-emerald-200'
                    : 'border-slate-200 bg-white hover:border-emerald-300'
                }`}
              >
                <svg viewBox="0 0 80 48" className="w-16 h-10">
                  <line x1="16" y1="36" x2="64" y2="12" stroke="#16a34a" strokeWidth="5.5" strokeLinecap="round" />
                  <rect x="7" y="31" width="13" height="10" rx="2" transform="rotate(-26 13 36)" fill="#dcfce7" stroke="#15803d" strokeWidth="1.5" />
                  <rect x="60" y="7" width="13" height="10" rx="2" transform="rotate(-26 66 12)" fill="#dcfce7" stroke="#15803d" strokeWidth="1.5" />
                </svg>
                <span className="text-xs font-bold text-slate-700">Console</span>
              </button>

              <p className="text-[11px] text-slate-400 text-center leading-snug mt-0.5">
                Pick a cable → click a port
                <br />
                Then click the peer port to connect
              </p>

              {learningMode === 'guided' && !allDone && (
                <button
                  type="button"
                  onClick={autoWireAllCables}
                  className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-sky-600 hover:text-sky-800 hover:underline cursor-pointer"
                >
                  <Zap className="w-3 h-3" />
                  Auto-wire all links
                </button>
              )}
            </div>
          </section>
        </aside>

        {/* RIGHT STAGE: Metallic Switch Rack + Bottom PCs, Notebook, Mini-Topology + SVG Cable Overlay */}
        <section ref={stageRef} className="relative flex flex-col gap-5 select-none">
          {/* Metallic Huawei Switch Rack */}
          <div className="bg-gradient-to-b from-[#3d4654] via-[#2c3340] to-[#232934] rounded-xl p-3.5 border-2 border-[#4e596b] shadow-xl">
            <div className="flex items-center justify-between text-[10px] text-slate-300 font-mono mb-2 px-1">
              <span>HUAWEI 42U LAB RACK · CORE & ACCESS STACK</span>
              <span>Click any GigabitEthernet (1–24) or CONSOLE port</span>
            </div>

            <div className="bg-[#181d25] rounded-lg p-2.5 border border-[#404958] flex flex-col gap-2.5 overflow-x-auto">
              <div className="min-w-[780px] flex flex-col gap-2.5">
                {SWITCH_IDS.map((swId) => (
                  <HuaweiSwitchChassis
                    key={swId}
                    switchId={swId}
                    roleLabel={SWITCH_MODELS[swId].roleLabel}
                    cables={cables}
                    pendingPort={pendingPort}
                    highlightedPorts={highlightedPorts}
                    selectedCableTool={selectedCableTool}
                    onPortClick={handlePortClick}
                    onPortHover={setHoverInfo}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Bottom Hardware Desk: 4 PCs + Notebook + Mini Topology Preview */}
          <div className="bg-gradient-to-b from-slate-100/80 to-sky-50/70 rounded-xl border border-sky-200/80 px-4 py-4 flex flex-wrap items-end justify-between gap-4">
            {/* 4 End-Host PCs */}
            <div className="flex items-end gap-3 sm:gap-5 flex-wrap">
              {PC_IDS.map((pcId: PcId) => {
                const pc = PC_SPECS[pcId];
                const key = portKey(pcId, 'NIC');
                const cable = cables.find(
                  (c) => portKey(c.from.device, c.from.port) === key || portKey(c.to.device, c.to.port) === key
                );
                const isPending = pendingPort?.device === pcId && pendingPort.port === 'NIC';
                const isHighlighted = highlightedPorts.has(key);
                const isFinance = pc.department === 'Finance';

                return (
                  <div key={pcId} className="flex flex-col items-center gap-1.5">
                    {/* Clickable NIC Port Socket above PC */}
                    <button
                      type="button"
                      data-port-key={key}
                      onClick={() => handlePortClick({ device: pcId, port: 'NIC' })}
                      onMouseEnter={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        setHoverInfo({
                          endpoint: { device: pcId, port: 'Network card (NIC)' },
                          peerText: cable ? `${cable.from.device} ${cable.from.port}` : null,
                          x: r.left + r.width / 2,
                          y: r.top,
                        });
                      }}
                      onMouseLeave={() => setHoverInfo(null)}
                      aria-label={`${pcId} Network card`}
                      className={`px-2 py-1 rounded-md border-2 text-[9px] font-mono font-bold flex items-center gap-1 transition-all cursor-pointer ${
                        isPending
                          ? 'bg-[#1a84f0] border-sky-200 text-white port-selected-pulse'
                          : cable
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                            : isHighlighted
                              ? 'bg-amber-50 border-amber-400 text-amber-800 ring-2 ring-amber-300'
                              : 'bg-white border-slate-300 text-slate-600 hover:border-sky-400 hover:text-sky-700'
                      }`}
                    >
                      <span
                        className={`w-2 h-2 rounded-full ${
                          cable ? 'bg-emerald-500' : isPending ? 'bg-white' : 'bg-slate-400'
                        }`}
                      />
                      NIC
                    </button>

                    {/* PC Tower + Monitor Graphic */}
                    <div
                      onClick={() => handlePortClick({ device: pcId, port: 'NIC' })}
                      className="flex items-end gap-1 cursor-pointer group"
                    >
                      <div className="w-5 h-11 rounded bg-slate-700 border border-slate-500 flex flex-col items-center justify-between py-1 shadow-xs">
                        <span className="w-2.5 h-0.5 bg-slate-400 rounded" />
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            cable ? 'bg-emerald-400' : 'bg-sky-400/70'
                          }`}
                        />
                      </div>
                      <div className="flex flex-col items-center">
                        <div className="w-11 h-8 rounded bg-slate-800 border-2 border-slate-500 group-hover:border-sky-400 flex items-center justify-center shadow-xs transition-colors">
                          <Monitor className={`w-4 h-4 ${cable ? 'text-emerald-400' : 'text-sky-300'}`} />
                        </div>
                        <div className="w-4 h-1.5 bg-slate-500 rounded-b" />
                        <div className="w-7 h-1 bg-slate-600 rounded-full" />
                      </div>
                    </div>

                    {/* PC Labels */}
                    <div className="text-center leading-tight">
                      <div className="text-xs font-extrabold text-slate-800">{pcId}</div>
                      <div
                        className={`text-[10px] font-semibold ${
                          isFinance ? 'text-blue-600' : 'text-teal-600'
                        }`}
                      >
                        {pc.department} · VLAN {pc.vlan}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Debug Host Notebook */}
            <div className="flex flex-col items-center gap-1.5">
              <div className="flex items-center gap-2">
                {/* Clickable Console Port on Notebook */}
                <button
                  type="button"
                  data-port-key={portKey('Notebook', 'CONSOLE')}
                  onClick={() => handlePortClick({ device: 'Notebook', port: 'CONSOLE' })}
                  onMouseEnter={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setHoverInfo({
                      endpoint: { device: 'Notebook', port: 'RS-232 / Console Port' },
                      peerText: consoleConnectedSwitch ? `${consoleConnectedSwitch} CONSOLE` : null,
                      x: r.left + r.width / 2,
                      y: r.top,
                    });
                  }}
                  onMouseLeave={() => setHoverInfo(null)}
                  aria-label="Notebook Console Port"
                  className={`px-2 py-1 rounded-md border-2 text-[9px] font-mono font-bold flex items-center gap-1 transition-all cursor-pointer ${
                    pendingPort?.device === 'Notebook'
                      ? 'bg-emerald-600 border-emerald-200 text-white port-selected-pulse'
                      : consoleConnectedSwitch
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                        : selectedCableTool === 'console'
                          ? 'bg-emerald-50 border-emerald-400 text-emerald-700 ring-2 ring-emerald-200'
                          : 'bg-white border-slate-300 text-slate-600 hover:border-emerald-400'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      consoleConnectedSwitch ? 'bg-emerald-500' : 'bg-slate-400'
                    }`}
                  />
                  COM
                </button>

                {/* Laptop Screen & Keyboard */}
                <div
                  onClick={() => handlePortClick({ device: 'Notebook', port: 'CONSOLE' })}
                  className="flex flex-col items-center cursor-pointer group"
                >
                  <div className="w-[144px] h-[84px] rounded-t-lg bg-[#2e3644] p-1.5 border-2 border-[#4d5768] group-hover:border-emerald-400 transition-colors shadow-md">
                    <div className="w-full h-full bg-white rounded-sm flex flex-col items-center justify-center px-2 text-center">
                      <div className="flex items-center gap-1 text-[10px] font-bold text-slate-700">
                        <Laptop className="w-3 h-3 text-sky-600" />
                        Console · debug host
                      </div>
                      <div
                        className={`text-[9.5px] font-semibold mt-1 px-1.5 py-0.5 rounded-full ${
                          consoleConnectedSwitch
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'text-slate-400'
                        }`}
                      >
                        {consoleConnectedSwitch
                          ? `Connected: ${consoleConnectedSwitch}`
                          : 'Waiting for connection'}
                      </div>
                    </div>
                  </div>
                  <div className="w-[164px] h-3 bg-gradient-to-b from-[#647082] to-[#3f4959] rounded-b-lg shadow" />
                </div>
              </div>
              <span className="text-xs font-extrabold text-slate-700">Notebook</span>
            </div>

            {/* Bottom-right Task Topology Mini-Preview */}
            <TopologyMiniPreview
              connectedLinkIds={connectedLinkIds}
              onOpenModal={() => setTopoModalOpen(true)}
            />
          </div>

          {/* SVG Smooth Connected Cables Overlay */}
          <svg className="pointer-events-none absolute inset-0 w-full h-full overflow-visible z-20">
            <defs>
              <filter id="cable-shadow" x="-10%" y="-10%" width="120%" height="120%">
                <feDropShadow dx="0" dy="2" stdDeviation="1.8" floodColor="#0f172a" floodOpacity="0.25" />
              </filter>
            </defs>
            {cables.map((cable, idx) => {
              const p1 = portCoords[portKey(cable.from.device, cable.from.port)];
              const p2 = portCoords[portKey(cable.to.device, cable.to.port)];
              if (!p1 || !p2) return null;

              const isConsole = cable.cableType === 'console';
              const stroke = isConsole ? '#16a34a' : '#2188f0';
              const pathD = buildCablePath(p1, p2, idx);

              return (
                <g key={cable.id} filter="url(#cable-shadow)">
                  <path
                    d={pathD}
                    fill="none"
                    stroke="rgba(255,255,255,0.7)"
                    strokeWidth="5"
                    strokeLinecap="round"
                  />
                  <path
                    d={pathD}
                    fill="none"
                    stroke={stroke}
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                  <circle cx={p1.x} cy={p1.y} r="4.5" fill={stroke} stroke="#ffffff" strokeWidth="1.5" />
                  <circle cx={p2.x} cy={p2.y} r="4.5" fill={stroke} stroke="#ffffff" strokeWidth="1.5" />
                </g>
              );
            })}
          </svg>
        </section>
      </main>

      {/* Fixed Port Hover Tooltip */}
      {hoverInfo && (
        <div
          style={{ left: hoverInfo.x, top: hoverInfo.y - 10 }}
          className="fixed -translate-x-1/2 -translate-y-full z-50 pointer-events-none bg-slate-900/95 text-white px-2.5 py-1.5 rounded-lg text-[11px] shadow-xl border border-slate-700 whitespace-nowrap"
        >
          <div className="font-mono font-bold text-sky-300">
            {hoverInfo.endpoint.device} {hoverInfo.endpoint.port}
          </div>
          <div className="text-[10px] text-slate-300">
            {hoverInfo.peerText ? `Connected ↔ ${hoverInfo.peerText}` : 'Available port'}
          </div>
        </div>
      )}

      {/* Full-size Reference Task Topology Modal */}
      <ModalDialog
        open={topoModalOpen}
        onClose={() => setTopoModalOpen(false)}
        title="Task Topology Diagram — Reference Cabling & IP Plan"
        subtitle="MSTP dual-instance load sharing + LACP Eth-Trunk core aggregation"
        maxWidthClass="max-w-3xl"
      >
        <div className="flex flex-col gap-4">
          <div className="bg-sky-50/60 border border-sky-200 rounded-xl p-4">
            <svg viewBox="0 0 640 340" className="w-full h-auto">
              {/* Dual Eth-Trunk links L1/L2 */}
              <line x1="210" y1="74" x2="430" y2="74" stroke="#1a84f0" strokeWidth="3" />
              <line x1="210" y1="90" x2="430" y2="90" stroke="#1a84f0" strokeWidth="3" />
              <ellipse cx="320" cy="82" rx="34" ry="18" fill="#eff6ff" stroke="#1a84f0" strokeWidth="1.5" strokeDasharray="4 3" />
              <text x="320" y="85" textAnchor="middle" fontSize="10" fontWeight="700" fill="#1d4ed8">Eth-Trunk 1</text>
              <text x="242" y="68" fontSize="9.5" fill="#475569">G0/0/22</text>
              <text x="242" y="103" fontSize="9.5" fill="#475569">G0/0/23</text>
              <text x="366" y="68" fontSize="9.5" fill="#475569">G0/0/22</text>
              <text x="366" y="103" fontSize="9.5" fill="#475569">G0/0/23</text>

              {/* Uplinks L3..L6 */}
              <line x1="185" y1="106" x2="185" y2="195" stroke="#2563eb" strokeWidth="2.2" />
              <line x1="205" y1="106" x2="435" y2="195" stroke="#2563eb" strokeWidth="2.2" />
              <line x1="435" y1="106" x2="205" y2="195" stroke="#0d9488" strokeWidth="2.2" />
              <line x1="455" y1="106" x2="455" y2="195" stroke="#0d9488" strokeWidth="2.2" />

              <text x="142" y="124" fontSize="9.5" fill="#475569">G0/0/20</text>
              <text x="218" y="124" fontSize="9.5" fill="#475569">G0/0/21</text>
              <text x="385" y="124" fontSize="9.5" fill="#475569">G0/0/21</text>
              <text x="462" y="124" fontSize="9.5" fill="#475569">G0/0/20</text>

              <text x="142" y="188" fontSize="9.5" fill="#475569">G0/0/24</text>
              <text x="216" y="188" fontSize="9.5" fill="#475569">G0/0/23</text>
              <text x="388" y="188" fontSize="9.5" fill="#475569">G0/0/23</text>
              <text x="462" y="188" fontSize="9.5" fill="#475569">G0/0/24</text>

              {/* Access links L7..L10 */}
              <line x1="175" y1="230" x2="115" y2="278" stroke="#64748b" strokeWidth="2" />
              <line x1="195" y1="230" x2="255" y2="278" stroke="#64748b" strokeWidth="2" />
              <line x1="445" y1="230" x2="385" y2="278" stroke="#64748b" strokeWidth="2" />
              <line x1="465" y1="230" x2="525" y2="278" stroke="#64748b" strokeWidth="2" />

              <text x="122" y="250" fontSize="9" fill="#475569">G0/0/1</text>
              <text x="234" y="250" fontSize="9" fill="#475569">G0/0/2</text>
              <text x="392" y="250" fontSize="9" fill="#475569">G0/0/1</text>
              <text x="502" y="250" fontSize="9" fill="#475569">G0/0/2</text>

              {/* Core Switches */}
              <rect x="155" y="58" width="60" height="48" rx="10" fill="#1a84f0" />
              <text x="185" y="86" textAnchor="middle" fill="#fff" fontSize="13" fontWeight="800">Ad01</text>
              <text x="185" y="20" textAnchor="middle" fill="#334155" fontSize="9.5">Vlanif10: 172.17.10.253/24 · Vlanif20: 172.17.20.253/24</text>
              <text x="185" y="34" textAnchor="middle" fill="#ea580c" fontSize="9.5" fontWeight="600">Vlanif100: 10.10.100.253/24 (Mgmt) · MSTI1 Root</text>

              <rect x="425" y="58" width="60" height="48" rx="10" fill="#1a84f0" />
              <text x="455" y="86" textAnchor="middle" fill="#fff" fontSize="13" fontWeight="800">Ad02</text>
              <text x="455" y="20" textAnchor="middle" fill="#334155" fontSize="9.5">Vlanif10: 172.17.10.252/24 · Vlanif20: 172.17.20.252/24</text>
              <text x="455" y="34" textAnchor="middle" fill="#ea580c" fontSize="9.5" fontWeight="600">Vlanif100: 10.10.100.252/24 (Mgmt) · MSTI2 Root</text>

              {/* Access Switches */}
              <rect x="155" y="195" width="60" height="38" rx="9" fill="#0284c7" />
              <text x="185" y="218" textAnchor="middle" fill="#fff" fontSize="12" fontWeight="800">Ae01</text>
              <text x="72" y="216" textAnchor="middle" fill="#ea580c" fontSize="9" fontWeight="600">10.10.100.1/24</text>

              <rect x="425" y="195" width="60" height="38" rx="9" fill="#0284c7" />
              <text x="455" y="218" textAnchor="middle" fill="#fff" fontSize="12" fontWeight="800">Ae02</text>
              <text x="568" y="216" textAnchor="middle" fill="#ea580c" fontSize="9" fontWeight="600">10.10.100.2/24</text>

              {/* PCs */}
              {[
                { x: 115, id: 'PC1', dept: 'Finance · VLAN 10', ip: '172.17.10.1/24', col: '#1d4ed8' },
                { x: 255, id: 'PC2', dept: 'Marketing · VLAN 20', ip: '172.17.20.1/24', col: '#0f766e' },
                { x: 385, id: 'PC3', dept: 'Finance · VLAN 10', ip: '172.17.10.2/24', col: '#1d4ed8' },
                { x: 525, id: 'PC4', dept: 'Marketing · VLAN 20', ip: '172.17.20.2/24', col: '#0f766e' },
              ].map((p) => (
                <g key={p.id}>
                  <rect x={p.x - 42} y="278" width="84" height="46" rx="8" fill="#ffffff" stroke={p.col} strokeWidth="1.5" />
                  <text x={p.x} y="294" textAnchor="middle" fill={p.col} fontSize="11" fontWeight="800">{p.id}</text>
                  <text x={p.x} y="307" textAnchor="middle" fill="#475569" fontSize="8.5">{p.dept}</text>
                  <text x={p.x} y="319" textAnchor="middle" fill="#64748b" fontSize="8">{p.ip}</text>
                </g>
              ))}
            </svg>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs">
            {REQUIRED_LINKS.map((l) => (
              <div
                key={l.id}
                className={`px-3 py-1.5 rounded-lg border flex items-center justify-between ${
                  connectedLinkIds.has(l.id)
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                <span className="font-mono">
                  <strong>{l.id}</strong>: {l.from.device} {l.from.port} ↔ {l.to.device} {l.to.port}
                </span>
                {connectedLinkIds.has(l.id) && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />}
              </div>
            ))}
          </div>
        </div>
      </ModalDialog>
    </div>
  );
};
