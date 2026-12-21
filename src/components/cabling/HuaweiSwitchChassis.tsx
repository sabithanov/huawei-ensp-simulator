import React from 'react';
import type { CableType, ConnectedCable, PortEndpoint, SwitchId } from '../../types/lab';

interface HuaweiSwitchChassisProps {
  switchId: SwitchId;
  roleLabel: string;
  cables: ConnectedCable[];
  pendingPort: PortEndpoint | null;
  highlightedPorts: Set<string>;
  selectedCableTool: CableType | null;
  onPortClick: (ep: PortEndpoint) => void;
  onPortHover: (info: { endpoint: PortEndpoint; peerText: string | null; x: number; y: number } | null) => void;
}

function makeKey(device: string, port: string): string {
  return `${device}::${port}`;
}

export const HuaweiSwitchChassis: React.FC<HuaweiSwitchChassisProps> = ({
  switchId,
  roleLabel,
  cables,
  pendingPort,
  highlightedPorts,
  selectedCableTool,
  onPortClick,
  onPortHover,
}) => {
  const getPortCable = (port: string): ConnectedCable | undefined => {
    const key = makeKey(switchId, port);
    return cables.find(
      (c) => makeKey(c.from.device, c.from.port) === key || makeKey(c.to.device, c.to.port) === key
    );
  };

  const getPeerLabel = (port: string, cable?: ConnectedCable): string | null => {
    if (!cable) return null;
    const isFrom = cable.from.device === switchId && cable.from.port === port;
    const peer = isFrom ? cable.to : cable.from;
    return `${peer.device} ${peer.port}`;
  };

  const renderRj45Port = (portNum: number, isTopRow: boolean) => {
    const portName = `G0/0/${portNum}`;
    const key = makeKey(switchId, portName);
    const cable = getPortCable(portName);
    const isPending = pendingPort?.device === switchId && pendingPort.port === portName;
    const isHighlighted = highlightedPorts.has(key);

    return (
      <button
        key={portName}
        type="button"
        data-port-key={key}
        onClick={() => onPortClick({ device: switchId, port: portName })}
        onMouseEnter={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          onPortHover({
            endpoint: { device: switchId, port: portName },
            peerText: getPeerLabel(portName, cable),
            x: rect.left + rect.width / 2,
            y: rect.top,
          });
        }}
        onMouseLeave={() => onPortHover(null)}
        aria-label={`${switchId} ${portName}`}
        className={`relative w-[24px] h-[19px] rounded-[2px] border flex items-center justify-center transition-all cursor-pointer group ${
          isPending
            ? 'bg-sky-500 border-sky-200 port-selected-pulse z-10'
            : cable
              ? 'bg-sky-900/90 border-sky-400 shadow-[inset_0_0_4px_rgba(56,189,248,0.6)]'
              : isHighlighted
                ? 'bg-amber-900/80 border-amber-400 ring-2 ring-amber-300/80 z-10'
                : 'bg-[#171b21] border-[#424b59] hover:border-sky-400 hover:bg-[#222b38]'
        }`}
      >
        {/* RJ45 interior cutout */}
        <span
          className={`block w-[14px] h-[10px] rounded-[1px] border ${
            cable
              ? 'bg-sky-400/90 border-sky-200'
              : isPending
                ? 'bg-white border-sky-100'
                : 'bg-[#0c0f13] border-[#313844]'
          }`}
        />
        {/* Link LED */}
        <span
          className={`absolute ${isTopRow ? 'top-[1px]' : 'bottom-[1px]'} right-[2px] w-[3px] h-[3px] rounded-full ${
            cable ? 'bg-emerald-400 shadow-[0_0_4px_#34d399]' : 'bg-slate-600'
          }`}
        />
      </button>
    );
  };

  const renderPortBank = (startPort: number) => {
    const columns = [0, 2, 4, 6, 8, 10];
    return (
      <div className="flex flex-col gap-0.5">
        <div className="bg-[#1b2028] p-1 rounded border border-[#525b69] grid grid-cols-6 gap-[3px]">
          {/* Top row: odd ports */}
          {columns.map((offset) => renderRj45Port(startPort + offset, true))}
          {/* Bottom row: even ports */}
          {columns.map((offset) => renderRj45Port(startPort + offset + 1, false))}
        </div>
        {/* Silkscreen numbering bar */}
        <div className="grid grid-cols-6 gap-[3px] px-1 text-[8px] font-mono font-semibold text-slate-600 leading-none select-none">
          {columns.map((offset) => (
            <div key={offset} className="text-center tracking-tighter">
              {startPort + offset}
              <span className="text-[7px] text-slate-400">↕</span>
              {startPort + offset + 1}
            </div>
          ))}
        </div>
      </div>
    );
  };

  const consoleCable = getPortCable('CONSOLE');
  const consoleKey = makeKey(switchId, 'CONSOLE');
  const isConsolePending = pendingPort?.device === switchId && pendingPort.port === 'CONSOLE';
  const isConsoleHighlighted = selectedCableTool === 'console' && !consoleCable;

  return (
    <div className="relative flex items-center bg-gradient-to-b from-[#e4e8ee] via-[#d7dde6] to-[#c7cfd9] border border-[#657080] rounded-[4px] shadow-inner h-[76px] px-1.5 gap-2">
      {/* Left dark Huawei branding bezel */}
      <div className="w-[74px] shrink-0 h-[66px] bg-gradient-to-b from-[#2c333f] to-[#1e232c] rounded-[3px] px-2 py-1 flex flex-col justify-between text-white border border-[#464f5e]">
        <div className="flex items-center justify-between">
          <span className="text-[8px] font-extrabold tracking-wider text-slate-200">HUAWEI</span>
          <span className="text-[9px] font-bold px-1 py-[1px] rounded bg-sky-500/90 text-white leading-tight">
            {switchId}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[6.5px] text-slate-300 font-mono">
          <div className="flex flex-col gap-0.5">
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_3px_#34d399]" />
              PWR1
            </span>
            <span className="flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400/70" />
              SYS
            </span>
          </div>
          <span className="text-[6px] text-slate-400 leading-tight truncate">{roleLabel}</span>
        </div>

        <div className="text-[6.5px] text-slate-400 font-semibold tracking-tight truncate">
          CloudEngine S5735
        </div>
      </div>

      {/* Bank 1: Ports 1-12 */}
      {renderPortBank(1)}

      {/* Bank 2: Ports 13-24 */}
      {renderPortBank(13)}

      {/* 4 SFP+ Optical Slots */}
      <div className="flex flex-col gap-0.5 shrink-0">
        <div className="bg-[#1b2028] p-1 rounded border border-[#525b69] grid grid-cols-2 gap-[3px]">
          {[1, 3, 2, 4].map((sfpNum) => {
            const portName = `SFP${sfpNum}`;
            return (
              <button
                key={portName}
                type="button"
                onClick={() => onPortClick({ device: switchId, port: portName })}
                onMouseEnter={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  onPortHover({
                    endpoint: { device: switchId, port: `10GE SFP+${sfpNum}` },
                    peerText: 'Optical slot (unused in this lab)',
                    x: rect.left + rect.width / 2,
                    y: rect.top,
                  });
                }}
                onMouseLeave={() => onPortHover(null)}
                aria-label={`${switchId} SFP ${sfpNum}`}
                className="w-[22px] h-[19px] bg-[#10141a] border border-[#4a5363] hover:border-amber-400 rounded-[2px] flex items-center justify-center cursor-pointer"
              >
                <span className="w-[14px] h-[10px] bg-[#07090d] border border-[#2c3442] rounded-[1px]" />
              </button>
            );
          })}
        </div>
        <div className="text-center text-[7px] font-bold bg-amber-300/80 text-slate-800 rounded-[2px] leading-tight py-[1px] select-none">
          10GE/GE
        </div>
      </div>

      {/* Right Management Block: ETH, CONSOLE, USB */}
      <div className="flex flex-col items-center justify-center gap-0.5 ml-auto pr-1 shrink-0">
        <div className="flex items-center gap-1.5 text-[7px] font-extrabold tracking-tight select-none">
          <span className="text-rose-700 w-[24px] text-center">ETH</span>
          <span className="text-rose-700 w-[38px] text-center">CONSOLE</span>
          <span className="text-slate-600 w-[12px] text-center">USB</span>
        </div>
        <div className="flex items-center gap-1.5">
          {/* ETH Mgmt port */}
          <button
            type="button"
            onClick={() => onPortClick({ device: switchId, port: 'ETH' })}
            onMouseEnter={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onPortHover({
                endpoint: { device: switchId, port: 'ETH (Out-of-band Mgmt)' },
                peerText: 'Unused in this lab',
                x: rect.left + rect.width / 2,
                y: rect.top,
              });
            }}
            onMouseLeave={() => onPortHover(null)}
            aria-label={`${switchId} ETH port`}
            className="w-[24px] h-[20px] rounded-[2px] bg-[#1b2028] border border-[#525b69] hover:border-slate-300 flex items-center justify-center cursor-pointer"
          >
            <span className="w-[14px] h-[11px] bg-[#0c0f13] border border-[#3a4250]" />
          </button>

          {/* CONSOLE port */}
          <button
            type="button"
            data-port-key={consoleKey}
            onClick={() => onPortClick({ device: switchId, port: 'CONSOLE' })}
            onMouseEnter={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              onPortHover({
                endpoint: { device: switchId, port: 'CONSOLE' },
                peerText: getPeerLabel('CONSOLE', consoleCable),
                x: rect.left + rect.width / 2,
                y: rect.top,
              });
            }}
            onMouseLeave={() => onPortHover(null)}
            aria-label={`${switchId} CONSOLE port`}
            className={`w-[28px] h-[20px] rounded-[2px] border flex items-center justify-center transition-all cursor-pointer ${
              isConsolePending
                ? 'bg-emerald-500 border-emerald-200 port-selected-pulse'
                : consoleCable
                  ? 'bg-emerald-800 border-emerald-400 shadow-[0_0_6px_rgba(16,185,129,0.7)]'
                  : isConsoleHighlighted
                    ? 'bg-emerald-950 border-emerald-400 ring-2 ring-emerald-300/80'
                    : 'bg-[#1b2028] border-[#525b69] hover:border-emerald-400'
            }`}
          >
            <span
              className={`w-[15px] h-[11px] border ${
                consoleCable ? 'bg-emerald-400 border-emerald-100' : 'bg-[#0c0f13] border-[#3a4250]'
              }`}
            />
          </button>

          {/* USB port */}
          <div
            title="USB Storage Port"
            className="w-[10px] h-[20px] rounded-[2px] bg-[#202631] border border-[#566070] flex items-center justify-center"
          >
            <span className="w-[4px] h-[12px] bg-[#0d1016] rounded-[1px]" />
          </div>
        </div>
        <div className="text-[7px] text-slate-500 font-mono select-none">
          {consoleCable ? '● Console Active' : 'Mgmt / Serial'}
        </div>
      </div>
    </div>
  );
};
