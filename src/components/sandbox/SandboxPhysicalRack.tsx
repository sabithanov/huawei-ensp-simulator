import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Laptop, Monitor, Power, Unplug } from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import { isSwitchKind } from '../../engine/sandboxEngine';
import type { SandboxDevice, SandboxLink, SandboxPortRef } from '../../types/sandbox';

interface Point {
  x: number;
  y: number;
}

function pKey(deviceId: string, port: string): string {
  return `${deviceId}::${port}`;
}

/**
 * Hardware Rack View for user's custom eNSP topology:
 * Every Switch & Router you added is mounted inside a physical metallic rack,
 * while PCs and Notebook sit on the desk below with live SVG patch & console cables!
 */
export const SandboxPhysicalRack: React.FC = () => {
  const {
    devices,
    links,
    tool,
    setTool,
    pendingPort,
    setPendingPort,
    connectPorts,
    deleteLink,
    toggleDevicePower,
    consoleTargetDevice,
    showNotice,
  } = useSandbox();

  const stageRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<Record<string, Point>>({});
  const [hoverTip, setHoverTip] = useState<{ label: string; peer: string | null; x: number; y: number } | null>(null);

  const rackDevices = devices.filter((d) => isSwitchKind(d.kind) || d.kind === 'router');
  const pcDevices = devices.filter((d) => d.kind === 'pc');
  const notebooks = devices.filter((d) => d.kind === 'notebook');

  const activeCableMode: 'copper' | 'console' = tool === 'console' ? 'console' : 'copper';

  const measure = useCallback(() => {
    const container = stageRef.current;
    if (!container) return;
    const base = container.getBoundingClientRect();
    const map: Record<string, Point> = {};
    container.querySelectorAll<HTMLElement>('[data-sb-port]').forEach((el) => {
      const k = el.dataset.sbPort;
      if (!k) return;
      const r = el.getBoundingClientRect();
      map[k] = { x: r.left - base.left + r.width / 2, y: r.top - base.top + r.height / 2 };
    });
    setCoords(map);
  }, []);

  useEffect(() => {
    measure();
    const c = stageRef.current;
    if (!c) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(c);
    window.addEventListener('resize', measure);
    const t = window.setTimeout(measure, 120);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
      window.clearTimeout(t);
    };
  }, [measure, devices.length, links.length]);

  const devMap = new Map(devices.map((d) => [d.id, d]));

  const findLink = (deviceId: string, port: string): SandboxLink | undefined =>
    links.find(
      (l) =>
        (l.from.deviceId === deviceId && l.from.port === port) ||
        (l.to.deviceId === deviceId && l.to.port === port)
    );

  const getPeerText = (deviceId: string, link?: SandboxLink): string | null => {
    if (!link) return null;
    const peer = link.from.deviceId === deviceId ? link.to : link.from;
    const pDev = devMap.get(peer.deviceId);
    return `${pDev?.name ?? '?'} ${peer.port}`;
  };

  const handlePhysicalPortClick = (ref: SandboxPortRef) => {
    const existing = findLink(ref.deviceId, ref.port);

    if (tool === 'delete') {
      if (existing) deleteLink(existing.id);
      return;
    }

    // If clicking an occupied port, allow quick unplug when holding no pending port
    if (existing && !pendingPort) {
      deleteLink(existing.id);
      return;
    }

    if (pendingPort && pendingPort.deviceId === ref.deviceId && pendingPort.port === ref.port) {
      setPendingPort(null);
      return;
    }

    const dev = devMap.get(ref.deviceId);
    if (!dev) return;

    // Auto-select console cable if user clicks CONSOLE or Notebook COM!
    const inferredMode: 'copper' | 'console' =
      ref.port === 'CONSOLE' || dev.kind === 'notebook' ? 'console' : activeCableMode;

    if (!pendingPort) {
      if (inferredMode === 'console' && tool !== 'console') {
        setTool('console');
      } else if (inferredMode === 'copper' && tool === 'select') {
        setTool('copper');
      }
      setPendingPort(ref);
      return;
    }

    const res = connectPorts(pendingPort, ref, inferredMode);
    setPendingPort(null);
    showNotice(res.ok ? 'success' : 'error', res.message);
  };

  const buildPath = (p1: Point, p2: Point, idx: number) => {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const dist = Math.hypot(dx, dy);
    if (Math.abs(dy) < 18) {
      const lift = 30 + (idx % 3) * 14;
      return `M ${p1.x} ${p1.y} C ${p1.x} ${p1.y - lift}, ${p2.x} ${p2.y - lift}, ${p2.x} ${p2.y}`;
    }
    const sag = Math.min(80, Math.max(26, dist * 0.2));
    const sway = ((idx % 5) - 2) * 14;
    return `M ${p1.x} ${p1.y} C ${p1.x + dx * 0.25 + sway} ${p1.y + sag}, ${p2.x - dx * 0.25 + sway} ${p2.y - sag * 0.4}, ${p2.x} ${p2.y}`;
  };

  const renderPortBtn = (dev: SandboxDevice, port: string, isConsole = false) => {
    const link = findLink(dev.id, port);
    const isPending = pendingPort?.deviceId === dev.id && pendingPort.port === port;
    const key = pKey(dev.id, port);
    const isConsoleHighlight = tool === 'console' && isConsole && !link;

    return (
      <button
        key={port}
        type="button"
        data-sb-port={key}
        onClick={() => handlePhysicalPortClick({ deviceId: dev.id, port })}
        onMouseEnter={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHoverTip({
            label: `${dev.name} ${port}`,
            peer: getPeerText(dev.id, link),
            x: r.left + r.width / 2,
            y: r.top,
          });
        }}
        onMouseLeave={() => setHoverTip(null)}
        className={`relative ${isConsole ? 'w-[28px]' : 'w-[22px]'} h-[18px] rounded-[2px] border flex items-center justify-center transition-all cursor-pointer ${
          isPending
            ? isConsole
              ? 'bg-emerald-500 border-emerald-200 port-selected-pulse z-10'
              : 'bg-sky-500 border-sky-200 port-selected-pulse z-10'
            : link
              ? isConsole
                ? 'bg-emerald-800 border-emerald-400'
                : 'bg-sky-900 border-sky-400'
              : isConsoleHighlight
                ? 'bg-emerald-950 border-emerald-400 ring-2 ring-emerald-300/80'
                : 'bg-[#171b21] border-[#485261] hover:border-sky-400'
        }`}
      >
        <span
          className={`w-[13px] h-[9px] rounded-[1px] border ${
            link
              ? isConsole
                ? 'bg-emerald-400 border-emerald-100'
                : 'bg-sky-400 border-sky-100'
              : 'bg-[#0b0e13] border-[#313844]'
          }`}
        />
        <span
          className={`absolute top-[1px] right-[1.5px] w-[3px] h-[3px] rounded-full ${
            link && dev.poweredOn ? 'bg-emerald-400' : 'bg-slate-600'
          }`}
        />
      </button>
    );
  };

  return (
    <div ref={stageRef} className="relative flex flex-col gap-4 select-none min-h-[470px]">
      {/* Quick Hint Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-slate-600">
        <span>
          <strong>Physical Hardware Mode:</strong> Click any free port → click peer port to patch. Click an occupied port to unplug.
        </span>
        {pendingPort && (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-100 text-sky-800 font-bold">
            Selected: {devMap.get(pendingPort.deviceId)?.name} {pendingPort.port}
            <button type="button" onClick={() => setPendingPort(null)} className="underline cursor-pointer">
              cancel
            </button>
          </span>
        )}
      </div>

      {/* Metallic Rack Chassis */}
      <div className="bg-gradient-to-b from-[#3d4654] via-[#2c3340] to-[#232934] rounded-xl p-3 border-2 border-[#4e596b] shadow-lg">
        <div className="flex items-center justify-between text-[10px] text-slate-300 font-mono mb-2 px-1">
          <span>CUSTOM eNSP LAB RACK ({rackDevices.length} MOUNTED UNITS)</span>
          <span>Click CONSOLE port to switch physical serial cable</span>
        </div>

        <div className="bg-[#181d25] rounded-lg p-2.5 border border-[#404958] flex flex-col gap-2.5 overflow-x-auto">
          {rackDevices.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              No switches or routers in rack yet. Add devices from the left palette!
            </div>
          ) : (
            <div className="min-w-[680px] flex flex-col gap-2">
              {rackDevices.map((dev) => {
                const isRouter = dev.kind === 'router';
                const hasConsole = consoleTargetDevice?.id === dev.id;
                return (
                  <div
                    key={dev.id}
                    className={`flex items-center rounded-[4px] border h-[72px] px-1.5 gap-2 ${
                      isRouter
                        ? 'bg-gradient-to-b from-[#374151] to-[#28313e] border-slate-500 text-white'
                        : 'bg-gradient-to-b from-[#e4e8ee] to-[#cad2dc] border-[#657080] text-slate-800'
                    }`}
                  >
                    {/* Left Bezel + Power Button */}
                    <div className="w-[96px] shrink-0 h-[62px] bg-[#1e242d] rounded-[3px] px-2 py-1 flex flex-col justify-between text-white border border-slate-600">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[9.5px] font-extrabold text-sky-300 truncate">{dev.name}</span>
                        <button
                          type="button"
                          onClick={() => toggleDevicePower(dev.id)}
                          title={dev.poweredOn ? 'Power OFF' : 'Power ON'}
                          className={`p-0.5 rounded cursor-pointer ${
                            dev.poweredOn ? 'text-emerald-400 hover:bg-slate-700' : 'text-rose-400 hover:bg-slate-700'
                          }`}
                        >
                          <Power className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="text-[7px] text-slate-400 font-mono">
                        {isRouter ? 'AR2220 Router' : dev.kind === 'core-switch' ? 'S5735 Core L3' : 'S5735 Access L2'}
                      </div>
                      <div className="flex items-center gap-1 text-[7px] font-mono">
                        <span className={`w-1.5 h-1.5 rounded-full ${dev.poweredOn ? 'bg-emerald-400' : 'bg-rose-500'}`} />
                        <span>{dev.poweredOn ? 'PWR OK' : 'OFF'}</span>
                        {hasConsole && <span className="ml-auto text-emerald-300 font-bold">CON</span>}
                      </div>
                    </div>

                    {/* Ports */}
                    {isRouter ? (
                      <div className="flex items-center gap-1.5 bg-[#1b2028] p-1.5 rounded border border-slate-600">
                        {Array.from({ length: 8 }, (_, i) => (
                          <div key={i} className="flex flex-col items-center gap-0.5">
                            {renderPortBtn(dev, `G0/0/${i}`, false)}
                            <span className="text-[7px] font-mono text-slate-400">G0/{i}</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="flex items-center gap-2">
                        {[1, 13].map((start) => (
                          <div key={start} className="flex flex-col gap-0.5">
                            <div className="bg-[#1b2028] p-1 rounded border border-[#525b69] grid grid-cols-6 gap-[3px]">
                              {[0, 2, 4, 6, 8, 10].map((o) => renderPortBtn(dev, `G0/0/${start + o}`, false))}
                              {[0, 2, 4, 6, 8, 10].map((o) => renderPortBtn(dev, `G0/0/${start + o + 1}`, false))}
                            </div>
                            <div className="grid grid-cols-6 gap-[3px] px-1 text-[7.5px] font-mono text-slate-600 leading-none">
                              {[0, 2, 4, 6, 8, 10].map((o) => (
                                <span key={o} className="text-center">
                                  {start + o}↕{start + o + 1}
                                </span>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Console Port */}
                    <div className="ml-auto flex flex-col items-center gap-0.5 pr-1">
                      <span className={`text-[7.5px] font-extrabold ${isRouter ? 'text-emerald-300' : 'text-rose-700'}`}>
                        CONSOLE
                      </span>
                      {renderPortBtn(dev, 'CONSOLE', true)}
                      <span className={`text-[7px] font-mono ${isRouter ? 'text-slate-400' : 'text-slate-500'}`}>
                        {hasConsole ? '● Active' : 'RS-232'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Desk: PCs + Console Notebook */}
      <div className="bg-gradient-to-b from-slate-100/80 to-sky-50/70 rounded-xl border border-sky-200 px-4 py-4 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-4">
          {pcDevices.map((pc) => {
            const lk = findLink(pc.id, 'NIC');
            const isPending = pendingPort?.deviceId === pc.id && pendingPort.port === 'NIC';
            return (
              <div key={pc.id} className="flex flex-col items-center gap-1">
                <button
                  type="button"
                  data-sb-port={pKey(pc.id, 'NIC')}
                  onClick={() => handlePhysicalPortClick({ deviceId: pc.id, port: 'NIC' })}
                  className={`px-2 py-0.5 rounded border-2 text-[9px] font-mono font-bold flex items-center gap-1 cursor-pointer ${
                    isPending
                      ? 'bg-sky-500 border-sky-200 text-white port-selected-pulse'
                      : lk
                        ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                        : 'bg-white border-slate-300 text-slate-600 hover:border-sky-400'
                  }`}
                >
                  NIC {lk && <Unplug className="w-2.5 h-2.5 text-rose-500" />}
                </button>
                <div className="w-11 h-8 rounded bg-slate-800 border-2 border-slate-500 flex items-center justify-center">
                  <Monitor className={`w-4 h-4 ${lk ? 'text-emerald-400' : 'text-sky-300'}`} />
                </div>
                <div className="text-center leading-tight">
                  <div className="text-xs font-extrabold text-slate-800">{pc.name}</div>
                  <div className="text-[9.5px] font-mono text-slate-500">{pc.pcConfig?.ip}</div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Console Laptop */}
        {notebooks.map((nb) => {
          const isPending = pendingPort?.deviceId === nb.id;
          return (
            <div key={nb.id} className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                data-sb-port={pKey(nb.id, 'CONSOLE')}
                onClick={() => handlePhysicalPortClick({ deviceId: nb.id, port: 'CONSOLE' })}
                className={`px-2 py-1 rounded border-2 text-[9.5px] font-mono font-bold cursor-pointer ${
                  isPending
                    ? 'bg-emerald-600 border-emerald-200 text-white port-selected-pulse'
                    : consoleTargetDevice
                      ? 'bg-emerald-50 border-emerald-500 text-emerald-700'
                      : 'bg-white border-emerald-400 text-emerald-700 ring-2 ring-emerald-200'
                }`}
              >
                COM
              </button>
              <div className="flex flex-col items-center">
                <div className="w-[140px] h-[74px] rounded-t-lg bg-[#2e3644] p-1.5 border-2 border-slate-500">
                  <div className="w-full h-full bg-white rounded-sm flex flex-col items-center justify-center text-center px-1.5">
                    <div className="flex items-center gap-1 text-[10px] font-bold text-slate-700">
                      <Laptop className="w-3 h-3 text-sky-600" />
                      {nb.name}
                    </div>
                    <div
                      className={`text-[9.5px] font-semibold mt-1 px-1.5 py-0.5 rounded-full ${
                        consoleTargetDevice ? 'bg-emerald-100 text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      {consoleTargetDevice ? `→ ${consoleTargetDevice.name} CON` : 'Unplugged'}
                    </div>
                  </div>
                </div>
                <div className="w-[156px] h-2.5 bg-slate-500 rounded-b-lg" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Live SVG Cable Overlay */}
      <svg className="pointer-events-none absolute inset-0 w-full h-full overflow-visible z-20">
        {links.map((lk, idx) => {
          const p1 = coords[pKey(lk.from.deviceId, lk.from.port)];
          const p2 = coords[pKey(lk.to.deviceId, lk.to.port)];
          if (!p1 || !p2) return null;
          const stroke = lk.cableType === 'console' ? '#16a34a' : '#2188f0';
          const d = buildPath(p1, p2, idx);
          return (
            <g key={lk.id}>
              <path d={d} fill="none" stroke="rgba(255,255,255,0.75)" strokeWidth="4.5" strokeLinecap="round" />
              <path d={d} fill="none" stroke={stroke} strokeWidth="2.8" strokeLinecap="round" />
              <circle cx={p1.x} cy={p1.y} r="4" fill={stroke} stroke="#fff" strokeWidth="1.4" />
              <circle cx={p2.x} cy={p2.y} r="4" fill={stroke} stroke="#fff" strokeWidth="1.4" />
            </g>
          );
        })}
      </svg>

      {/* Hover Tooltip */}
      {hoverTip && (
        <div
          style={{ left: hoverTip.x, top: hoverTip.y - 10 }}
          className="fixed -translate-x-1/2 -translate-y-full z-50 pointer-events-none bg-slate-900/95 text-white px-2.5 py-1 rounded-lg text-[11px] shadow-xl border border-slate-700 whitespace-nowrap"
        >
          <div className="font-mono font-bold text-sky-300">{hoverTip.label}</div>
          <div className="text-[10px] text-slate-300">
            {hoverTip.peer ? `Connected ↔ ${hoverTip.peer} (click to unplug)` : 'Free port (click to patch)'}
          </div>
        </div>
      )}
    </div>
  );
};
