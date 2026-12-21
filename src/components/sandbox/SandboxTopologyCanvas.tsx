import React, { useCallback, useRef, useState } from 'react';
import {
  Cable,
  Laptop,
  Maximize,
  Monitor,
  Power,
  Router as RouterIcon,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import { useTheme } from '../../context/ThemeContext';
import { isSwitchKind } from '../../engine/sandboxEngine';
import type { SandboxDevice, SandboxLink } from '../../types/sandbox';
import { PortPickerModal } from './PortPickerModal';

interface SandboxTopologyCanvasProps {
  onOpenPcModal: (deviceId: string) => void;
}

export const SandboxTopologyCanvas: React.FC<SandboxTopologyCanvasProps> = ({ onOpenPcModal }) => {
  const {
    devices,
    links,
    evaluation,
    tool,
    selectedDeviceId,
    setSelectedDeviceId,
    pendingPort,
    setPendingPort,
    consoleTargetDevice,
    moveDevice,
    toggleDevicePower,
    deleteDevice,
    deleteLink,
    connectPorts,
    plugConsoleToDevice,
    renameDevice,
    showNotice,
  } = useSandbox();

  const { theme } = useTheme();
  const isDark = theme === 'dark';

  const viewportRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [panning, setPanning] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [dragging, setDragging] = useState<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const [portPickerDeviceId, setPortPickerDeviceId] = useState<string | null>(null);

  const devMap = new Map(devices.map((d) => [d.id, d]));
  const selectedDevice = selectedDeviceId ? devMap.get(selectedDeviceId) ?? null : null;
  const portPickerDevice = portPickerDeviceId ? devMap.get(portPickerDeviceId) ?? null : null;

  const clientToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = viewportRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom]
  );

  const handleFitView = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp || devices.length === 0) {
      setZoom(1);
      setPan({ x: 0, y: 0 });
      return;
    }
    const minX = Math.min(...devices.map((d) => d.x)) - 90;
    const maxX = Math.max(...devices.map((d) => d.x)) + 90;
    const minY = Math.min(...devices.map((d) => d.y)) - 80;
    const maxY = Math.max(...devices.map((d) => d.y)) + 90;
    const width = Math.max(200, maxX - minX);
    const height = Math.max(200, maxY - minY);
    const r = vp.getBoundingClientRect();
    const nextZoom = Math.max(0.4, Math.min(1.25, Math.min(r.width / width, r.height / height) * 0.94));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({
      x: Math.round(r.width / 2 - cx * nextZoom),
      y: Math.round(r.height / 2 - cy * nextZoom),
    });
  }, [devices]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const nextZoom = Math.max(0.35, Math.min(2, Number((zoom * factor).toFixed(2))));
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) {
      setZoom(nextZoom);
      return;
    }
    // Zoom around cursor position
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const wx = (mx - pan.x) / zoom;
    const wy = (my - pan.y) / zoom;
    setZoom(nextZoom);
    setPan({ x: Math.round(mx - wx * nextZoom), y: Math.round(my - wy * nextZoom) });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging) {
      const world = clientToWorld(e.clientX, e.clientY);
      const x = Math.max(40, Math.min(2960, world.x - dragging.offsetX));
      const y = Math.max(40, Math.min(1960, world.y - dragging.offsetY));
      moveDevice(dragging.id, Math.round(x), Math.round(y));
      return;
    }
    if (panning) {
      setPan({
        x: Math.round(panning.origX + (e.clientX - panning.startX)),
        y: Math.round(panning.origY + (e.clientY - panning.startY)),
      });
    }
  };

  const handlePointerUp = () => {
    if (dragging) setDragging(null);
    if (panning) setPanning(null);
  };

  const handleDeviceClick = (dev: SandboxDevice, e: React.MouseEvent) => {
    e.stopPropagation();

    if (tool === 'delete') {
      deleteDevice(dev.id);
      return;
    }

    if (tool === 'console') {
      if (dev.kind === 'notebook') {
        setPendingPort({ deviceId: dev.id, port: 'CONSOLE' });
        showNotice('info', 'Notebook COM selected. Now click any Switch or Router to plug in the Console cable.');
        return;
      }
      if (isSwitchKind(dev.kind) || dev.kind === 'router') {
        plugConsoleToDevice(dev.id);
        setPendingPort(null);
        return;
      }
      showNotice('warning', 'PCs do not have a serial CONSOLE port. Click a Switch or Router.');
      return;
    }

    if (tool === 'copper') {
      if (dev.kind === 'notebook') {
        showNotice('warning', 'Notebook only uses the green Console cable.');
        return;
      }
      if (dev.kind === 'pc') {
        const ref = { deviceId: dev.id, port: 'NIC' };
        if (!pendingPort) {
          setPendingPort(ref);
          showNotice('info', `Selected ${dev.name} NIC. Click destination device to pick its physical port.`);
        } else {
          const res = connectPorts(pendingPort, ref, 'copper');
          setPendingPort(null);
          showNotice(res.ok ? 'success' : 'error', res.message);
        }
        return;
      }
      setPortPickerDeviceId(dev.id);
      return;
    }

    // Single click in Select mode only selects the device (double-click opens PC window like real eNSP!)
    setSelectedDeviceId(dev.id);
  };

  const handleDeviceDoubleClick = (dev: SandboxDevice, e: React.MouseEvent) => {
    e.stopPropagation();
    if (tool !== 'select') return;
    if (dev.kind === 'pc') {
      onOpenPcModal(dev.id);
    }
  };

  const handlePortPicked = (port: string) => {
    if (!portPickerDevice) return;
    const ref = { deviceId: portPickerDevice.id, port };
    const mode: 'copper' | 'console' = tool === 'console' || port === 'CONSOLE' ? 'console' : 'copper';

    if (!pendingPort) {
      setPendingPort(ref);
      setPortPickerDeviceId(null);
      showNotice('info', `Selected ${portPickerDevice.name} ${port}. Now click the peer device.`);
      return;
    }

    const res = connectPorts(pendingPort, ref, mode);
    setPendingPort(null);
    setPortPickerDeviceId(null);
    showNotice(res.ok ? 'success' : 'error', res.message);
  };

  // Group parallel links between same device pair
  const pairBuckets = new Map<string, SandboxLink[]>();
  for (const lk of links) {
    const key = [lk.from.deviceId, lk.to.deviceId].sort().join('::');
    const arr = pairBuckets.get(key) ?? [];
    arr.push(lk);
    pairBuckets.set(key, arr);
  }

  return (
    <div className="flex flex-col gap-2 flex-1 min-h-0">
      {/* Selected Device Quick Inspector Bar */}
      {selectedDevice && (
        <div className="px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-700">Selected:</span>
            <input
              type="text"
              value={selectedDevice.name}
              onChange={(e) => renameDevice(selectedDevice.id, e.target.value)}
              className="px-2 py-0.5 rounded-md border border-sky-300 bg-white font-bold text-slate-800 w-28 text-xs"
              aria-label="Device hostname"
            />
            <span className="text-[11px] text-slate-500 font-mono">
              {selectedDevice.kind === 'pc'
                ? selectedDevice.pcConfig?.ip
                  ? `${selectedDevice.pcConfig.ip}/${selectedDevice.pcConfig.prefixLen} (${selectedDevice.pcConfig.mode.toUpperCase()})`
                  : 'DHCP (No IP yet)'
                : selectedDevice.kind === 'notebook'
                  ? 'Serial Debug Host'
                  : `MAC ${selectedDevice.mac}`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(isSwitchKind(selectedDevice.kind) || selectedDevice.kind === 'router') && (
              <>
                <button
                  type="button"
                  onClick={() => plugConsoleToDevice(selectedDevice.id)}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <Cable className="w-3 h-3" />
                  Plug Console Here
                </button>
                <button
                  type="button"
                  onClick={() => setPortPickerDeviceId(selectedDevice.id)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-sky-300 hover:bg-sky-100 text-sky-700 font-bold text-[11px] cursor-pointer"
                >
                  Inspect Ports
                </button>
              </>
            )}

            {selectedDevice.kind === 'pc' && (
              <button
                type="button"
                onClick={() => onOpenPcModal(selectedDevice.id)}
                className="px-2.5 py-1 rounded-lg bg-[#1a84f0] hover:bg-[#0f6cd0] text-white font-bold text-[11px] cursor-pointer"
              >
                Open PC Config / DHCP / Ping
              </button>
            )}

            {selectedDevice.kind !== 'notebook' && (
              <button
                type="button"
                onClick={() => toggleDevicePower(selectedDevice.id)}
                className={`px-2.5 py-1 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 cursor-pointer ${
                  selectedDevice.poweredOn
                    ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                    : 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                }`}
              >
                <Power className="w-3 h-3" />
                {selectedDevice.poweredOn ? 'Power Off' : 'Power On'}
              </button>
            )}

            <button
              type="button"
              onClick={() => deleteDevice(selectedDevice.id)}
              className="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200 cursor-pointer"
              title="Delete device"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Pending Port Banner */}
      {pendingPort && (
        <div className="px-3 py-1.5 rounded-xl bg-sky-100 border border-sky-300 text-xs text-sky-900 flex items-center justify-between shrink-0">
          <span>
            Patching from <strong>{devMap.get(pendingPort.deviceId)?.name} {pendingPort.port}</strong> → click target device to complete cable.
          </span>
          <button type="button" onClick={() => setPendingPort(null)} className="font-bold underline hover:text-sky-700 cursor-pointer">
            Cancel
          </button>
        </div>
      )}

      {/* Full-Height Zoomable & Pannable eNSP Grid Canvas */}
      <div
        ref={viewportRef}
        onWheel={handleWheel}
        onPointerDown={(e) => {
          if (tool === 'select' && e.target === e.currentTarget) {
            setPanning({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
          }
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        onClick={() => setSelectedDeviceId(null)}
        style={{
          backgroundImage: `radial-gradient(${isDark ? '#1e293b' : '#cbd5e1'} 1px, transparent 1px)`,
          backgroundSize: `${Math.max(10, 20 * zoom)}px ${Math.max(10, 20 * zoom)}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
        className={`ensp-canvas-surface relative flex-1 min-h-[520px] w-full rounded-xl border-2 border-sky-200 bg-[#f9fcff] overflow-hidden select-none ${
          panning
            ? 'cursor-grabbing'
            : tool === 'copper' || tool === 'console'
              ? 'cursor-crosshair'
              : tool === 'delete'
                ? 'cursor-not-allowed'
                : 'cursor-grab'
        }`}
      >
        {/* Transformed Large World Container (3000 x 2000) */}
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
            width: 3000,
            height: 2000,
          }}
          className="relative pointer-events-none"
        >
          {/* SVG Links Layer */}
          <svg width="3000" height="2000" className="absolute inset-0 overflow-visible pointer-events-auto">
            {links.map((lk) => {
              const dA = devMap.get(lk.from.deviceId);
              const dB = devMap.get(lk.to.deviceId);
              if (!dA || !dB) return null;

              const bucketKey = [lk.from.deviceId, lk.to.deviceId].sort().join('::');
              const bucket = pairBuckets.get(bucketKey) ?? [lk];
              const idxInBucket = bucket.findIndex((b) => b.id === lk.id);
              const offsetIndex = idxInBucket - (bucket.length - 1) / 2;

              const dx = dB.x - dA.x;
              const dy = dB.y - dA.y;
              const len = Math.hypot(dx, dy) || 1;
              const nx = -dy / len;
              const ny = dx / len;
              const curveShift = offsetIndex * 34;

              const mx = (dA.x + dB.x) / 2 + nx * curveShift;
              const my = (dA.y + dB.y) / 2 + ny * curveShift;

              const isConsole = lk.cableType === 'console';
              const ev = evaluation.links[lk.id];

              const stroke = isConsole
                ? '#16a34a'
                : !ev?.physicalUp
                  ? '#f43f5e'
                  : ev.badgeTone === 'amber'
                    ? '#f59e0b'
                    : ev.badgeTone === 'sky'
                      ? '#2563eb'
                      : '#10b981';

              const t1 = 0.24;
              const t2 = 0.76;
              const lx1 = (1 - t1) * (1 - t1) * dA.x + 2 * (1 - t1) * t1 * mx + t1 * t1 * dB.x;
              const ly1 = (1 - t1) * (1 - t1) * dA.y + 2 * (1 - t1) * t1 * my + t1 * t1 * dB.y;
              const lx2 = (1 - t2) * (1 - t2) * dA.x + 2 * (1 - t2) * t2 * mx + t2 * t2 * dB.x;
              const ly2 = (1 - t2) * (1 - t2) * dA.y + 2 * (1 - t2) * t2 * my + t2 * t2 * dB.y;
              const midX = 0.25 * dA.x + 0.5 * mx + 0.25 * dB.x;
              const midY = 0.25 * dA.y + 0.5 * my + 0.25 * dB.y;

              return (
                <g
                  key={lk.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (tool === 'delete') deleteLink(lk.id);
                  }}
                  className={tool === 'delete' ? 'cursor-pointer hover:opacity-60' : ''}
                >
                  <path d={`M ${dA.x} ${dA.y} Q ${mx} ${my} ${dB.x} ${dB.y}`} fill="none" stroke="transparent" strokeWidth="14" />
                  <path
                    d={`M ${dA.x} ${dA.y} Q ${mx} ${my} ${dB.x} ${dB.y}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isConsole ? 2.2 : 2.6}
                    strokeDasharray={isConsole ? '6 4' : ev?.stpState === 'blocking' ? '5 4' : undefined}
                  />

                  {!isConsole && (
                    <>
                      <rect x={lx1 - 22} y={ly1 - 7} width="44" height="13" rx="4" fill={isDark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.95)'} stroke={isDark ? '#334155' : '#cbd5e1'} strokeWidth="0.7" />
                      <text x={lx1} y={ly1 + 2.5} textAnchor="middle" fontSize="8.2" fontFamily="monospace" fontWeight="700" fill={isDark ? '#e2e8f0' : '#334155'}>
                        {lk.from.port}
                      </text>
                      <rect x={lx2 - 22} y={ly2 - 7} width="44" height="13" rx="4" fill={isDark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.95)'} stroke={isDark ? '#334155' : '#cbd5e1'} strokeWidth="0.7" />
                      <text x={lx2} y={ly2 + 2.5} textAnchor="middle" fontSize="8.2" fontFamily="monospace" fontWeight="700" fill={isDark ? '#e2e8f0' : '#334155'}>
                        {lk.to.port}
                      </text>
                    </>
                  )}

                  <rect
                    x={midX - 38}
                    y={midY - 8.5}
                    width="76"
                    height="17"
                    rx="8.5"
                    fill={
                      isDark
                        ? isConsole
                          ? '#064e3b'
                          : ev?.physicalUp
                            ? '#0f172a'
                            : '#4c0519'
                        : isConsole
                          ? '#dcfce7'
                          : ev?.physicalUp
                            ? '#ffffff'
                            : '#ffe4e6'
                    }
                    stroke={stroke}
                    strokeWidth="1"
                  />
                  <text x={midX} y={midY + 3} textAnchor="middle" fontSize="8.2" fontWeight="700" fill={isConsole ? (isDark ? '#6ee7b7' : '#15803d') : stroke}>
                    {isConsole ? 'RS-232 CON' : ev?.badgeText ?? 'UP'}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Device Nodes Layer */}
          {devices.map((dev) => {
            const isSelected = selectedDeviceId === dev.id;
            const isConsoleHere = consoleTargetDevice?.id === dev.id;
            const isPendingOrigin = pendingPort?.deviceId === dev.id;

            return (
              <div
                key={dev.id}
                style={{ left: dev.x, top: dev.y }}
                onPointerDown={(e) => {
                  if (tool !== 'select') return;
                  e.stopPropagation();
                  const world = clientToWorld(e.clientX, e.clientY);
                  setDragging({
                    id: dev.id,
                    offsetX: world.x - dev.x,
                    offsetY: world.y - dev.y,
                  });
                }}
                onClick={(e) => handleDeviceClick(dev, e)}
                onDoubleClick={(e) => handleDeviceDoubleClick(dev, e)}
                className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center group transition-shadow ${
                  tool === 'select' ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
                }`}
              >
                {isConsoleHere && (
                  <span className="mb-0.5 px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[8.5px] font-extrabold tracking-wide shadow">
                    CONSOLE
                  </span>
                )}

                <div
                  className={`relative w-12 h-11 rounded-xl flex items-center justify-center shadow-md border-2 transition-all ${
                    isPendingOrigin
                      ? 'ring-4 ring-sky-300 border-sky-500'
                      : isSelected
                        ? 'ring-2 ring-sky-400 border-sky-500'
                        : 'border-white/90 hover:scale-105'
                  } ${
                    !dev.poweredOn
                      ? 'bg-slate-400 text-slate-200 opacity-75'
                      : dev.kind === 'core-switch'
                        ? 'bg-gradient-to-br from-[#1d8bf1] to-[#1268c7] text-white'
                        : dev.kind === 'access-switch'
                          ? 'bg-gradient-to-br from-[#0ea5e9] to-[#0284c7] text-white'
                          : dev.kind === 'router'
                            ? 'bg-gradient-to-br from-[#6366f1] to-[#4338ca] text-white rounded-full w-12 h-12'
                            : dev.kind === 'pc'
                              ? 'bg-white text-sky-700 border-sky-400'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-500'
                  }`}
                >
                  {dev.kind === 'core-switch' && (
                    <svg viewBox="0 0 28 28" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 5l6 6M5 10V5h5" />
                      <path d="M23 5l-6 6M18 5h5v5" />
                      <path d="M5 23l6-6M5 18v5h5" />
                      <path d="M23 23l-6-6M18 23h5v-5" />
                    </svg>
                  )}
                  {dev.kind === 'access-switch' && (
                    <svg viewBox="0 0 28 28" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 10h18m-4-4l4 4-4 4" />
                      <path d="M23 18H5m4-4l-4 4 4 4" />
                    </svg>
                  )}
                  {dev.kind === 'router' && <RouterIcon className="w-6 h-6" />}
                  {dev.kind === 'pc' && <Monitor className="w-6 h-6" />}
                  {dev.kind === 'notebook' && <Laptop className="w-6 h-6" />}

                  {dev.kind !== 'notebook' && (
                    <span
                      className={`absolute -top-1 -right-1 w-3 h-3 rounded-full border-2 border-white ${
                        dev.poweredOn ? 'bg-emerald-400' : 'bg-rose-500'
                      }`}
                    />
                  )}
                </div>

                <div className="mt-1 px-2 py-0.5 rounded-md bg-white/95 border border-sky-100 shadow-xs text-center leading-tight">
                  <div className="text-[11px] font-extrabold text-slate-800">{dev.name}</div>
                  {dev.kind === 'pc' && (
                    <div className="text-[9px] font-mono text-slate-500">
                      {dev.pcConfig?.ip || (dev.pcConfig?.mode === 'dhcp' ? 'DHCP...' : 'No IP')}
                    </div>
                  )}
                  {dev.kind === 'notebook' && (
                    <div className="text-[9px] font-semibold text-emerald-600">
                      {consoleTargetDevice ? `→ ${consoleTargetDevice.name}` : 'Console Host'}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Floating Zoom & Pan Controls (bottom-right) */}
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-3 right-3 z-20 flex items-center gap-1 bg-white/95 backdrop-blur-xs border border-sky-200 rounded-full px-2 py-1 shadow-md text-xs font-bold text-slate-700"
        >
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.35, Number((z - 0.15).toFixed(2))))}
            title="Zoom out"
            className="p-1 rounded-full hover:bg-sky-100 text-sky-700 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}
            title="Reset zoom 100%"
            className="px-1.5 font-mono text-[11px] hover:text-[#1a84f0] cursor-pointer"
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))}
            title="Zoom in"
            className="p-1 rounded-full hover:bg-sky-100 text-sky-700 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="w-px h-3.5 bg-sky-200 mx-0.5" />
          <button
            type="button"
            onClick={handleFitView}
            title="Fit entire topology in view"
            className="px-2 py-0.5 rounded-full bg-sky-50 hover:bg-sky-100 text-[#1a84f0] inline-flex items-center gap-1 text-[11px] cursor-pointer"
          >
            <Maximize className="w-3 h-3" />
            Fit
          </button>
        </div>

        {/* Pan/Zoom Hint Pill (bottom-left) */}
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 px-2.5 py-1 rounded-full bg-white/85 border border-sky-200/80 text-[10.5px] text-slate-500">
          Double-click PC to open · Scroll to zoom · Drag background to pan
        </div>
      </div>

      {/* Physical Port Picker Modal */}
      <PortPickerModal
        open={Boolean(portPickerDevice)}
        device={portPickerDevice}
        cableMode={tool === 'console' ? 'console' : 'copper'}
        allDevices={devices}
        links={links}
        onPickPort={handlePortPicked}
        onUnplugLink={deleteLink}
        onClose={() => setPortPickerDeviceId(null)}
      />
    </div>
  );
};
