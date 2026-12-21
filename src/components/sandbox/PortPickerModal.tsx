import React from 'react';
import { Unplug } from 'lucide-react';
import { isSwitchKind } from '../../engine/sandboxEngine';
import type { SandboxDevice, SandboxLink } from '../../types/sandbox';
import { ModalDialog } from '../ModalDialog';

interface PortPickerModalProps {
  open: boolean;
  device: SandboxDevice | null;
  cableMode: 'copper' | 'console';
  allDevices: SandboxDevice[];
  links: SandboxLink[];
  onPickPort: (port: string) => void;
  onUnplugLink: (linkId: string) => void;
  onClose: () => void;
}

export const PortPickerModal: React.FC<PortPickerModalProps> = ({
  open,
  device,
  cableMode,
  allDevices,
  links,
  onPickPort,
  onUnplugLink,
  onClose,
}) => {
  if (!device) return null;

  const devMap = new Map(allDevices.map((d) => [d.id, d]));

  const findLinkOnPort = (port: string) =>
    links.find(
      (l) =>
        (l.from.deviceId === device.id && l.from.port === port) ||
        (l.to.deviceId === device.id && l.to.port === port)
    );

  const peerLabel = (link: SandboxLink): string => {
    const peer = link.from.deviceId === device.id ? link.to : link.from;
    const pDev = devMap.get(peer.deviceId);
    return `${pDev?.name ?? 'Device'} ${peer.port}`;
  };

  const renderPortButton = (port: string, label: string, isConsole = false) => {
    const link = findLinkOnPort(port);
    const compatible = cableMode === 'console' ? isConsole : !isConsole;
    const iface = device.interfaces[port];

    return (
      <div key={port} className="flex flex-col items-center gap-0.5">
        <button
          type="button"
          disabled={!compatible || Boolean(link)}
          onClick={() => onPickPort(port)}
          title={
            link
              ? `Occupied by ${peerLabel(link)}`
              : !compatible
                ? cableMode === 'console'
                  ? 'Select CONSOLE port for console cable'
                  : 'Select RJ45 Ethernet port for copper cable'
                : `Plug cable into ${device.name} ${port}`
          }
          className={`relative w-12 h-9 rounded border-2 flex flex-col items-center justify-center font-mono text-[10px] font-bold transition-all ${
            link
              ? isConsole
                ? 'bg-emerald-900 border-emerald-400 text-emerald-200 cursor-not-allowed'
                : 'bg-sky-900 border-sky-400 text-sky-200 cursor-not-allowed'
              : compatible
                ? isConsole
                  ? 'bg-[#171d26] border-emerald-400 text-emerald-300 hover:bg-emerald-600 hover:text-white cursor-pointer ring-2 ring-emerald-300/60'
                  : 'bg-[#171d26] border-slate-500 text-slate-200 hover:border-sky-400 hover:bg-sky-600 hover:text-white cursor-pointer'
                : 'bg-[#11151b] border-slate-700 text-slate-600 opacity-50 cursor-not-allowed'
          }`}
        >
          <span>{label}</span>
          {iface?.ethTrunkId !== null && iface?.ethTrunkId !== undefined && (
            <span className="text-[7px] text-amber-300 leading-none">ET{iface.ethTrunkId}</span>
          )}
          <span
            className={`absolute top-0.5 right-0.5 w-1.5 h-1.5 rounded-full ${
              link ? 'bg-emerald-400' : 'bg-slate-600'
            }`}
          />
        </button>

        {link ? (
          <button
            type="button"
            onClick={() => onUnplugLink(link.id)}
            title={`Unplug ${peerLabel(link)}`}
            className="text-[9px] text-rose-600 hover:text-rose-800 inline-flex items-center gap-0.5 cursor-pointer max-w-[60px] truncate"
          >
            <Unplug className="w-2.5 h-2.5 shrink-0" />
            <span className="truncate">{peerLabel(link).split(' ')[0]}</span>
          </button>
        ) : (
          <span className="text-[9px] text-slate-400 font-mono">{port}</span>
        )}
      </div>
    );
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={`Physical Ports — ${device.name}`}
      subtitle={
        cableMode === 'console'
          ? 'Pick the green CONSOLE / COM port to attach the serial cable'
          : 'Pick a physical Ethernet port on the hardware faceplate to plug in the patch cable'
      }
      maxWidthClass="max-w-3xl"
    >
      <div className="flex flex-col gap-4">
        {/* Realistic Metallic Hardware Faceplate */}
        <div className="rounded-xl bg-gradient-to-b from-[#d8dfe8] to-[#c4cdd9] border-2 border-slate-500 p-4 shadow-inner">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded bg-slate-800 text-white text-[10px] font-extrabold tracking-wider">
                HUAWEI
              </span>
              <span className="text-xs font-bold text-slate-800">{device.name}</span>
              <span className="text-[11px] text-slate-600 font-mono">
                {device.kind === 'router'
                  ? 'AR2220 Enterprise Router'
                  : isSwitchKind(device.kind)
                    ? 'CloudEngine S5735-L24T4X-A'
                    : device.kind === 'pc'
                      ? 'Workstation NIC'
                      : 'Debug Host Serial COM'}
              </span>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                device.poweredOn ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
              }`}
            >
              {device.poweredOn ? '● POWER ON' : '○ POWER OFF'}
            </span>
          </div>

          {/* Switch 24 Ports + Console */}
          {isSwitchKind(device.kind) && (
            <div className="flex flex-wrap items-start gap-4">
              <div className="grid grid-cols-6 sm:grid-cols-8 gap-2 flex-1">
                {Array.from({ length: 24 }, (_, idx) => {
                  const num = idx + 1;
                  return renderPortButton(`G0/0/${num}`, `G${num}`, false);
                })}
              </div>
              <div className="pl-3 border-l-2 border-slate-400/70 flex flex-col items-center gap-1">
                <span className="text-[10px] font-extrabold text-rose-700">CONSOLE</span>
                {renderPortButton('CONSOLE', 'CON', true)}
              </div>
            </div>
          )}

          {/* Router 8 Ports + Console */}
          {device.kind === 'router' && (
            <div className="flex flex-wrap items-start gap-4">
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-2 flex-1">
                {Array.from({ length: 8 }, (_, idx) => renderPortButton(`G0/0/${idx}`, `G${idx}`, false))}
              </div>
              <div className="pl-3 border-l-2 border-slate-400/70 flex flex-col items-center gap-1">
                <span className="text-[10px] font-extrabold text-rose-700">CONSOLE</span>
                {renderPortButton('CONSOLE', 'CON', true)}
              </div>
            </div>
          )}

          {/* PC NIC */}
          {device.kind === 'pc' && (
            <div className="flex items-center justify-center py-4">
              {renderPortButton('NIC', 'NIC', false)}
            </div>
          )}

          {/* Notebook COM */}
          {device.kind === 'notebook' && (
            <div className="flex items-center justify-center py-4">
              {renderPortButton('CONSOLE', 'COM', true)}
            </div>
          )}
        </div>

        <div className="text-xs text-slate-500 flex items-center justify-between">
          <span>Click any highlighted free port to connect, or click the unplug icon under an occupied port to disconnect it.</span>
        </div>
      </div>
    </ModalDialog>
  );
};
