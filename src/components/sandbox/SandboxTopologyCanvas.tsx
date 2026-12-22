import React, { useCallback, useRef, useState } from 'react';
import {
  Cable,
  Hand,
  Laptop,
  Maximize,
  Monitor,
  MousePointer2,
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

/** Realistic Industrial Huawei Pro SVG icons matching the blueprint workbench mockup */
const HuaweiIndustrialIcon: React.FC<{ kind: SandboxDevice['kind']; poweredOn: boolean }> = ({ kind, poweredOn }) => {
  const opacity = poweredOn ? 1 : 0.45;
  if (kind === 'core-switch') {
    return (
      <svg viewBox="0 0 56 56" className="w-14 h-14 drop-shadow" style={{ opacity }}>
        <rect x="4" y="4" width="48" height="48" rx="6" fill="#46688c" stroke="#233a54" strokeWidth="2" />
        <rect x="8" y="8" width="40" height="40" rx="4" fill="#547aa3" />
        {/* 8-way core routing arrows */}
        <g stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M28 12v10M24 16l4-4 4 4" />
          <path d="M28 44V34M24 40l4 4 4-4" />
          <path d="M12 28h10M16 24l-4 4 4 4" />
          <path d="M44 28H34M40 24l4 4-4 4" />
          <path d="M16 16l7 7M16 21v-5h5" />
          <path d="M40 16l-7 7M35 16h5v5" />
          <path d="M16 40l7-7M16 35v5h5" />
          <path d="M40 40l-7-7M35 40h5v-5" />
        </g>
        <circle cx="28" cy="28" r="5" fill="#e60012" stroke="#ffffff" strokeWidth="1.5" />
      </svg>
    );
  }
  if (kind === 'access-switch') {
    return (
      <svg viewBox="0 0 64 42" className="w-16 h-11 drop-shadow" style={{ opacity }}>
        {/* Isometric 1U Huawei Switch */}
        <polygon points="10,6 58,6 52,20 4,20" fill="#6387ad" stroke="#233a54" strokeWidth="1.6" />
        <rect x="4" y="20" width="48" height="16" rx="2" fill="#3a597a" stroke="#233a54" strokeWidth="1.6" />
        <polygon points="52,20 58,6 58,22 52,36" fill="#29425e" stroke="#233a54" strokeWidth="1.6" />
        {/* Top arrows */}
        <g stroke="#ffffff" strokeWidth="1.7" strokeLinecap="round" fill="none">
          <path d="M18 11h16M31 8.5l3 2.5-3 2.5" />
          <path d="M44 15H28M31 12.5l-3 2.5 3 2.5" />
        </g>
        {/* Front ports strip */}
        {[8, 13, 18, 23, 28, 33, 38, 43].map((px) => (
          <rect key={px} x={px} y="24" width="3.5" height="4" rx="0.5" fill="#0f172a" />
        ))}
        <circle cx="48" cy="31" r="1.6" fill={poweredOn ? '#22c55e' : '#ef4444'} />
      </svg>
    );
  }
  if (kind === 'router') {
    return (
      <svg viewBox="0 0 56 46" className="w-14 h-12 drop-shadow" style={{ opacity }}>
        <ellipse cx="28" cy="34" rx="23" ry="9" fill="#2d4969" stroke="#1b3047" strokeWidth="1.8" />
        <rect x="5" y="14" width="46" height="20" fill="#3c6087" />
        <line x1="5" y1="14" x2="5" y2="34" stroke="#1b3047" strokeWidth="1.8" />
        <line x1="51" y1="14" x2="51" y2="34" stroke="#1b3047" strokeWidth="1.8" />
        <ellipse cx="28" cy="14" rx="23" ry="9" fill="#5b84b0" stroke="#1b3047" strokeWidth="1.8" />
        <g stroke="#ffffff" strokeWidth="2" strokeLinecap="round" fill="none">
          <path d="M16 11l8 3-8 3" />
          <path d="M40 17l-8-3 8-3" />
          <path d="M24 9l4 5 4-5" />
        </g>
        <circle cx="28" cy="25" r="2.2" fill={poweredOn ? '#22c55e' : '#ef4444'} />
      </svg>
    );
  }
  if (kind === 'pc') {
    return (
      <svg viewBox="0 0 64 48" className="w-15 h-12 drop-shadow" style={{ opacity }}>
        {/* Monitor */}
        <rect x="4" y="6" width="36" height="26" rx="2.5" fill="#475569" stroke="#1e293b" strokeWidth="1.6" />
        <rect x="7" y="9" width="30" height="20" rx="1" fill="#93c5fd" />
        <rect x="18" y="32" width="8" height="6" fill="#475569" />
        <rect x="12" y="38" width="20" height="3" rx="1" fill="#334155" />
        {/* Desktop Tower */}
        <rect x="44" y="8" width="16" height="33" rx="2" fill="#475569" stroke="#1e293b" strokeWidth="1.6" />
        <rect x="47" y="12" width="10" height="2.5" rx="0.8" fill="#cbd5e1" />
        <rect x="47" y="17" width="10" height="2" rx="0.8" fill="#94a3b8" />
        <circle cx="52" cy="34" r="2" fill={poweredOn ? '#22c55e' : '#ef4444'} />
      </svg>
    );
  }
  // Notebook
  return (
    <svg viewBox="0 0 64 46" className="w-15 h-11 drop-shadow">
      <rect x="10" y="6" width="44" height="28" rx="3" fill="#334155" stroke="#1e293b" strokeWidth="1.6" />
      <rect x="13" y="9" width="38" height="22" rx="1" fill="#64748b" />
      <polygon points="4,34 60,34 63,40 1,40" fill="#94a3b8" stroke="#334155" strokeWidth="1.4" />
    </svg>
  );
};

export const SandboxTopologyCanvas: React.FC<SandboxTopologyCanvasProps> = ({ onOpenPcModal }) => {
  const {
    devices,
    links,
    evaluation,
    tool,
    setTool,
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
    activeExamSession,
    showNotice,
  } = useSandbox();

  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const isHuawei = theme === 'huawei';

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
    const maxY = Math.max(...devices.map((d) => d.y)) + 95;
    const width = Math.max(200, maxX - minX);
    const height = Math.max(200, maxY - minY);
    const r = vp.getBoundingClientRect();
    const nextZoom = Math.max(0.35, Math.min(1.25, Math.min(r.width / width, r.height / height) * 0.92));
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
    const nextZoom = Math.max(0.3, Math.min(2.2, Number((zoom * factor).toFixed(2))));
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) {
      setZoom(nextZoom);
      return;
    }
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const wx = (mx - pan.x) / zoom;
    const wy = (my - pan.y) / zoom;
    setZoom(nextZoom);
    setPan({ x: Math.round(mx - wx * nextZoom), y: Math.round(my - wy * nextZoom) });
  };

  const handleViewportPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    // Ignore clicks on floating controls
    if ((e.target as HTMLElement).closest('[data-canvas-ui]')) return;

    // Middle mouse button OR Pan tool anywhere OR Left-click anywhere on empty canvas background!
    const isDeviceClick = Boolean((e.target as HTMLElement).closest('[data-device-node]'));
    const isLinkClickInDelete = tool === 'delete' && Boolean((e.target as HTMLElement).closest('[data-link-el]'));

    if (e.button === 1 || tool === 'pan' || (e.button === 0 && !isDeviceClick && !isLinkClickInDelete)) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setPanning({
        startX: e.clientX,
        startY: e.clientY,
        origX: pan.x,
        origY: pan.y,
      });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging) {
      const world = clientToWorld(e.clientX, e.clientY);
      const x = Math.max(-1200, Math.min(4000, world.x - dragging.offsetX));
      const y = Math.max(-1200, Math.min(3000, world.y - dragging.offsetY));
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

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragging) setDragging(null);
    if (panning) {
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      setPanning(null);
    }
  };

  const handleDeviceClick = (dev: SandboxDevice, e: React.MouseEvent) => {
    e.stopPropagation();

    if (tool === 'pan') return;

    if (tool === 'delete') {
      if (activeExamSession) {
        showNotice('warning', 'Во время рубежки нельзя удалять устройства учителя — можно удалять только кабели.');
        return;
      }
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

    setSelectedDeviceId(dev.id);
    // During an active Student Exam, clicking a Switch or Router connects Console CLI directly (like Training Lab!)
    if (activeExamSession && (isSwitchKind(dev.kind) || dev.kind === 'router')) {
      plugConsoleToDevice(dev.id);
    }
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

  const pairBuckets = new Map<string, SandboxLink[]>();
  for (const lk of links) {
    const key = [lk.from.deviceId, lk.to.deviceId].sort().join('::');
    const arr = pairBuckets.get(key) ?? [];
    arr.push(lk);
    pairBuckets.set(key, arr);
  }

  // Engineering blueprint square grid for Huawei Pro vs dot grid for other themes
  const gridStyle: React.CSSProperties = isHuawei
    ? {
        backgroundImage: `
          linear-gradient(to right, rgba(148, 163, 184, 0.28) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(148, 163, 184, 0.28) 1px, transparent 1px),
          linear-gradient(to right, rgba(100, 116, 139, 0.22) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(100, 116, 139, 0.22) 1px, transparent 1px)
        `,
        backgroundSize: `${20 * zoom}px ${20 * zoom}px, ${20 * zoom}px ${20 * zoom}px, ${100 * zoom}px ${100 * zoom}px, ${100 * zoom}px ${100 * zoom}px`,
        backgroundPosition: `${pan.x}px ${pan.y}px`,
      }
    : {
        backgroundImage: `radial-gradient(${isDark ? '#1e293b' : '#cbd5e1'} 1px, transparent 1px)`,
        backgroundSize: `${Math.max(10, 20 * zoom)}px ${Math.max(10, 20 * zoom)}px`,
        backgroundPosition: `${pan.x}px ${pan.y}px`,
      };

  return (
    <div className="flex flex-col gap-2 flex-1 min-h-0 min-w-0">
      {/* Huawei Pro Inline Canvas Toolbar (matching reference screenshot) */}
      {isHuawei && (
        <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-100 border border-slate-300 text-xs shrink-0">
          {[
            { id: 'select' as const, label: 'Select / Move', icon: <MousePointer2 className="w-3.5 h-3.5" /> },
            { id: 'pan' as const, label: 'Pan View (Hand)', icon: <Hand className="w-3.5 h-3.5" /> },
            { id: 'copper' as const, label: 'Copper GE', icon: <Cable className="w-3.5 h-3.5" /> },
            { id: 'console' as const, label: 'RS-232 Serial', icon: <Cable className="w-3.5 h-3.5" /> },
            { id: 'delete' as const, label: 'Delete', icon: <Trash2 className="w-3.5 h-3.5" /> },
          ].map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => { setTool(b.id); setPendingPort(null); }}
              className={`px-2.5 py-1 rounded border font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                tool === b.id
                  ? 'bg-[#13294b] text-white border-[#13294b]'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              {b.icon}
              <span>{b.label}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={handleFitView}
            className="ml-auto px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <Maximize className="w-3.5 h-3.5" />
            Fit Topology
          </button>
        </div>
      )}

      {/* Selected Device Quick Inspector Bar (hidden in clean Student Exam view) */}
      {selectedDevice && !activeExamSession && (
        <div className="px-3 py-1.5 rounded-xl bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2">
            <span className="font-bold text-slate-700">Selected:</span>
            <input
              type="text"
              value={selectedDevice.name}
              disabled={Boolean(activeExamSession)}
              onChange={(e) => renameDevice(selectedDevice.id, e.target.value)}
              className="px-2 py-0.5 rounded-md border border-sky-300 bg-white disabled:bg-slate-100 font-bold text-slate-800 w-28 text-xs"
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

            {!activeExamSession && (
              <button
                type="button"
                onClick={() => deleteDevice(selectedDevice.id)}
                className="px-2 py-1 rounded-lg bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200 cursor-pointer"
                title="Delete device"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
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

      {/* Full-Height Zoomable & Left-Click Pannable Canvas */}
      <div
        ref={viewportRef}
        onWheel={handleWheel}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={() => setSelectedDeviceId(null)}
        style={gridStyle}
        className={`ensp-canvas-surface relative flex-1 ${activeExamSession ? 'min-h-[300px]' : 'min-h-[500px]'} w-full rounded-xl border-2 border-sky-200 bg-[#f9fcff] overflow-hidden select-none touch-none ${
          panning
            ? 'cursor-grabbing'
            : tool === 'pan'
              ? 'cursor-grab'
              : tool === 'copper' || tool === 'console'
                ? 'cursor-crosshair'
                : tool === 'delete'
                  ? 'cursor-not-allowed'
                  : 'cursor-grab'
        }`}
      >
        {/* Transformed Infinite World Container */}
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: '0 0',
          }}
          className="relative w-0 h-0 pointer-events-none"
        >
          {/* SVG Links Layer — pointer-events-none on <svg> so empty canvas drags ALWAYS pan! */}
          <svg
            width="1"
            height="1"
            className="absolute left-0 top-0 overflow-visible pointer-events-none"
          >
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
                : isHuawei
                  ? !ev?.physicalUp
                    ? '#dc2626'
                    : '#475569'
                  : !ev?.physicalUp
                    ? '#f43f5e'
                    : ev.badgeTone === 'amber'
                      ? '#f59e0b'
                      : ev.badgeTone === 'sky'
                        ? '#2563eb'
                        : '#10b981';

              const ledColorA = !ev?.physicalUp ? '#ef4444' : ev.stpState === 'blocking' ? '#f59e0b' : '#22c55e';
              const ledColorB = !ev?.physicalUp ? '#ef4444' : '#22c55e';

              const tLed1 = Math.min(0.28, 34 / len);
              const tLed2 = Math.max(0.72, 1 - 34 / len);
              const px1 = (1 - tLed1) * (1 - tLed1) * dA.x + 2 * (1 - tLed1) * tLed1 * mx + tLed1 * tLed1 * dB.x;
              const py1 = (1 - tLed1) * (1 - tLed1) * dA.y + 2 * (1 - tLed1) * tLed1 * my + tLed1 * tLed1 * dB.y;
              const px2 = (1 - tLed2) * (1 - tLed2) * dA.x + 2 * (1 - tLed2) * tLed2 * mx + tLed2 * tLed2 * dB.x;
              const py2 = (1 - tLed2) * (1 - tLed2) * dA.y + 2 * (1 - tLed2) * tLed2 * my + tLed2 * tLed2 * dB.y;

              const t1 = 0.25;
              const t2 = 0.75;
              const lx1 = (1 - t1) * (1 - t1) * dA.x + 2 * (1 - t1) * t1 * mx + t1 * t1 * dB.x;
              const ly1 = (1 - t1) * (1 - t1) * dA.y + 2 * (1 - t1) * t1 * my + t1 * t1 * dB.y;
              const lx2 = (1 - t2) * (1 - t2) * dA.x + 2 * (1 - t2) * t2 * mx + t2 * t2 * dB.x;
              const ly2 = (1 - t2) * (1 - t2) * dA.y + 2 * (1 - t2) * t2 * my + t2 * t2 * dB.y;
              const midX = 0.25 * dA.x + 0.5 * mx + 0.25 * dB.x;
              const midY = 0.25 * dA.y + 0.5 * my + 0.25 * dB.y;

              return (
                <g
                  key={lk.id}
                  data-link-el="true"
                  onClick={(e) => {
                    if (tool === 'delete') {
                      e.stopPropagation();
                      deleteLink(lk.id);
                    }
                  }}
                  className={tool === 'delete' ? 'pointer-events-auto cursor-pointer hover:opacity-60' : 'pointer-events-none'}
                >
                  {tool === 'delete' && (
                    <path d={`M ${dA.x} ${dA.y} Q ${mx} ${my} ${dB.x} ${dB.y}`} fill="none" stroke="transparent" strokeWidth="14" />
                  )}
                  <path
                    d={`M ${dA.x} ${dA.y} Q ${mx} ${my} ${dB.x} ${dB.y}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isConsole ? 2.1 : isHuawei ? 2.2 : 2.6}
                    strokeDasharray={isConsole ? '5 4' : ev?.stpState === 'blocking' && !isHuawei ? '5 4' : undefined}
                  />

                  {/* Huawei Pro physical link LEDs on both port endpoints! */}
                  {isHuawei && !isConsole && (
                    <>
                      <circle cx={px1} cy={py1} r="4.5" fill={ledColorA} stroke="#ffffff" strokeWidth="1.5" />
                      <circle cx={px2} cy={py2} r="4.5" fill={ledColorB} stroke="#ffffff" strokeWidth="1.5" />
                    </>
                  )}

                  {!isConsole && (
                    <>
                      <rect x={lx1 - 22} y={ly1 - 7} width="44" height="13" rx="3" fill={isDark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.92)'} stroke={isDark ? '#334155' : '#cbd5e1'} strokeWidth="0.7" />
                      <text x={lx1} y={ly1 + 2.5} textAnchor="middle" fontSize="8.2" fontFamily="monospace" fontWeight="700" fill={isDark ? '#e2e8f0' : '#334155'}>
                        {lk.from.port}
                      </text>
                      <rect x={lx2 - 22} y={ly2 - 7} width="44" height="13" rx="3" fill={isDark ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.92)'} stroke={isDark ? '#334155' : '#cbd5e1'} strokeWidth="0.7" />
                      <text x={lx2} y={ly2 + 2.5} textAnchor="middle" fontSize="8.2" fontFamily="monospace" fontWeight="700" fill={isDark ? '#e2e8f0' : '#334155'}>
                        {lk.to.port}
                      </text>
                    </>
                  )}

                  {/* In Huawei Pro, only show status pill for STP Blocking, Eth-Trunk, Down, or Console (keeps clean blueprint look like screenshot 2!) */}
                  {(!isHuawei || isConsole || !ev?.physicalUp || ev.stpState === 'blocking' || ev.isEthTrunk) && (
                    <>
                      <rect
                        x={midX - 42}
                        y={midY - 9}
                        width="84"
                        height="18"
                        rx={isHuawei ? 4 : 9}
                        fill={
                          isDark
                            ? isConsole
                              ? '#064e3b'
                              : ev?.physicalUp
                                ? '#0f172a'
                                : '#4c0519'
                            : isConsole
                              ? '#dcfce7'
                              : ev?.stpState === 'blocking'
                                ? '#fff7ed'
                                : ev?.physicalUp
                                  ? '#ffffff'
                                  : '#ffe4e6'
                        }
                        stroke={ev?.stpState === 'blocking' ? '#f59e0b' : stroke}
                        strokeWidth="1.1"
                      />
                      <text
                        x={midX}
                        y={midY + 3}
                        textAnchor="middle"
                        fontSize="8.2"
                        fontWeight="700"
                        fill={
                          isConsole
                            ? isDark
                              ? '#6ee7b7'
                              : '#15803d'
                            : ev?.stpState === 'blocking'
                              ? '#c2410c'
                              : stroke
                        }
                      >
                        {isConsole
                          ? 'RS-232 COM1'
                          : isHuawei && ev?.stpState === 'blocking'
                            ? '● STP BLOCKED'
                            : ev?.badgeText ?? 'UP'}
                      </text>
                    </>
                  )}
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
                data-device-node="true"
                style={{ left: dev.x, top: dev.y }}
                onPointerDown={(e) => {
                  if (tool !== 'select' || e.button !== 0) return;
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
                className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center group ${
                  tool === 'pan'
                    ? 'cursor-grab'
                    : tool === 'select'
                      ? 'cursor-grab active:cursor-grabbing'
                      : 'cursor-pointer'
                }`}
              >
                {isConsoleHere && (
                  <span className="mb-0.5 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[8.5px] font-extrabold tracking-wide shadow">
                    CONSOLE
                  </span>
                )}

                {isHuawei ? (
                  <div
                    className={`relative p-1 rounded-lg transition-all ${
                      isPendingOrigin
                        ? 'ring-4 ring-sky-400 bg-sky-100/60'
                        : isSelected
                          ? 'ring-2 ring-[#13294b] bg-slate-200/60'
                          : 'hover:scale-105'
                    }`}
                  >
                    <HuaweiIndustrialIcon kind={dev.kind} poweredOn={dev.poweredOn} />
                  </div>
                ) : (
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
                )}

                <div
                  className={`mt-0.5 px-2 py-0.5 rounded text-center leading-tight ${
                    isHuawei
                      ? 'bg-white/90 text-slate-900 font-bold'
                      : 'bg-white/95 border border-sky-100 shadow-xs'
                  }`}
                >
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
          data-canvas-ui="true"
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-3 right-3 z-20 flex items-center gap-1 bg-white/95 backdrop-blur-xs border border-sky-200 rounded-full px-2 py-1 shadow-md text-xs font-bold text-slate-700"
        >
          <button
            type="button"
            onClick={() => setTool(tool === 'pan' ? 'select' : 'pan')}
            title="Toggle Hand Pan tool (or just drag empty canvas with left mouse button)"
            className={`px-2 py-0.5 rounded-full inline-flex items-center gap-1 text-[11px] cursor-pointer ${
              tool === 'pan' ? 'bg-[#1a84f0] text-white' : 'hover:bg-sky-100 text-sky-700'
            }`}
          >
            <Hand className="w-3 h-3" />
            Pan
          </button>
          <span className="w-px h-3.5 bg-sky-200 mx-0.5" />
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(0.3, Number((z - 0.15).toFixed(2))))}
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
            onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))}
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
        <div
          data-canvas-ui="true"
          className="pointer-events-none absolute bottom-3 left-3 z-10 px-2.5 py-1 rounded-full bg-white/90 border border-sky-200/80 text-[10.5px] text-slate-600"
        >
          Hold left mouse on canvas to pan · Scroll to zoom · Double-click PC to open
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
