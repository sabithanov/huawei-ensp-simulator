import React, { useEffect, useRef, useState } from 'react';
import { Monitor, RefreshCw, Save, Terminal, Unplug } from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import { ModalDialog } from '../ModalDialog';

interface SandboxPcModalProps {
  open: boolean;
  deviceId: string | null;
  onClose: () => void;
}

function maskToPrefix(mask: string): number {
  const parts = mask.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return 24;
  const bits = parts.map((n) => n.toString(2).padStart(8, '0')).join('');
  if (!/^1*0*$/.test(bits)) return 24;
  return bits.indexOf('0') === -1 ? 32 : bits.indexOf('0');
}

export const SandboxPcModal: React.FC<SandboxPcModalProps> = ({ open, deviceId, onClose }) => {
  const { devices, updatePcConfig, requestPcDhcp, releasePcDhcp, runDevicePing } = useSandbox();
  const device = devices.find((d) => d.id === deviceId && d.kind === 'pc') ?? null;

  const [tab, setTab] = useState<'config' | 'cli'>('config');
  const [mode, setMode] = useState<'static' | 'dhcp'>('static');
  const [ip, setIp] = useState('');
  const [mask, setMask] = useState('255.255.255.0');
  const [gateway, setGateway] = useState('');
  const [dns, setDns] = useState('');
  const [dhcpLog, setDhcpLog] = useState<string | null>(null);

  const [cmdInput, setCmdInput] = useState('');
  const [cliLines, setCliLines] = useState<string[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && device?.pcConfig) {
      setMode(device.pcConfig.mode || 'static');
      setIp(device.pcConfig.ip);
      setMask(device.pcConfig.mask || '255.255.255.0');
      setGateway(device.pcConfig.gateway);
      setDns(device.pcConfig.dns || '');
      setDhcpLog(null);
      setCliLines([
        `${device.name} Command Prompt (eNSP Host)`,
        'Commands: ipconfig, ipconfig /renew, ipconfig /release, ping <ip>, tracert <ip>, clear',
      ]);
      setCmdInput('');
    }
  }, [open, device?.id]);

  // Keep form fields synced if DHCP assigns IP
  useEffect(() => {
    if (device?.pcConfig && mode === 'dhcp') {
      setIp(device.pcConfig.ip);
      setMask(device.pcConfig.mask);
      setGateway(device.pcConfig.gateway);
      setDns(device.pcConfig.dns || '');
    }
  }, [device?.pcConfig?.ip, device?.pcConfig?.gateway, mode]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [cliLines.length]);

  if (!device) return null;

  const handleSaveIp = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'dhcp') {
      const res = requestPcDhcp(device.id);
      setDhcpLog(res.reason);
      return;
    }
    const prefixLen = maskToPrefix(mask.trim());
    updatePcConfig(device.id, {
      mode: 'static',
      ip: ip.trim(),
      mask: mask.trim(),
      prefixLen,
      gateway: gateway.trim(),
      dns: dns.trim() || undefined,
    });
  };

  const handleRequestDhcp = () => {
    setMode('dhcp');
    const res = requestPcDhcp(device.id);
    setDhcpLog(res.reason);
  };

  const handleRunPcCmd = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = cmdInput.trim();
    setCmdInput('');
    if (!raw) return;

    const tokens = raw.split(/\s+/);
    const cmd = tokens[0].toLowerCase();

    if (cmd === 'clear' || cmd === 'cls') {
      setCliLines([]);
      return;
    }

    if (cmd === 'ipconfig') {
      const arg = (tokens[1] || '').toLowerCase();
      if (arg === '/renew') {
        const res = requestPcDhcp(device.id);
        setCliLines((prev) => [
          ...prev,
          `${device.name}> ${raw}`,
          res.success
            ? `DHCP Renew Success! IP: ${res.assignedIp}/${res.prefixLen}, GW: ${res.gateway}${res.dns ? `, DNS: ${res.dns}` : ''} (Server: ${res.serverName} ${res.serverIp})`
            : `DHCP Renew Failed: ${res.reason}`,
        ]);
        return;
      }
      if (arg === '/release') {
        releasePcDhcp(device.id);
        setCliLines((prev) => [...prev, `${device.name}> ${raw}`, 'DHCP lease released. IPv4 address cleared.']);
        return;
      }
      setCliLines((prev) => [
        ...prev,
        `${device.name}> ${raw}`,
        `  Host Name       : ${device.name} (MAC: ${device.mac})`,
        `  IPv4 Mode       : ${(device.pcConfig?.mode || 'static').toUpperCase()}`,
        `  IPv4 Address    : ${device.pcConfig?.ip || '(unset)'}`,
        `  Subnet Mask     : ${device.pcConfig?.mask || '(unset)'}`,
        `  Default Gateway : ${device.pcConfig?.gateway || '(unset)'}`,
        ...(device.pcConfig?.dns ? [`  DNS Server      : ${device.pcConfig.dns}`] : []),
        ...(device.pcConfig?.dhcpServerIp ? [`  DHCP Server     : ${device.pcConfig.dhcpServerIp}`] : []),
      ]);
      return;
    }

    if ((cmd === 'ping' || cmd === 'tracert') && tokens[1]) {
      const target = tokens[1];
      const res = runDevicePing(device.id, target);
      if (cmd === 'tracert') {
        setCliLines((prev) => [
          ...prev,
          `${device.name}> ${raw}`,
          `Tracing route to ${target}:`,
          ...(res.hops.length > 0
            ? res.hops.map((h, idx) => `  ${idx + 1}   ${idx === 0 ? '<1 ms' : `${idx + 1} ms`}   ${h}`)
            : ['  1   *   *   *   Request timed out.']),
          `  Result: ${res.success ? 'Trace complete.' : res.reason}`,
        ]);
      } else {
        setCliLines((prev) => [
          ...prev,
          `${device.name}> ${raw}`,
          `Pinging ${target} with 32 bytes of data:`,
          ...(res.success
            ? [
                ...res.rttMs.map((ms) => `Reply from ${target}: bytes=32 time=${ms}ms TTL=${res.ttl}`),
                `Packets: Sent = 4, Received = 4, Lost = 0 (0% loss)`,
                `[Path] ${res.hops.join(' → ')} (${res.reason})`,
              ]
            : [
                'Request timed out.',
                'Request timed out.',
                'Request timed out.',
                'Request timed out.',
                `Packets: Sent = 4, Received = 0, Lost = 4 (100% loss)`,
                `[Diagnostic] ${res.reason}`,
              ]),
        ]);
      }
      return;
    }

    setCliLines((prev) => [
      ...prev,
      `${device.name}> ${raw}`,
      `Unknown command "${raw}". Available: ipconfig [/renew | /release], ping <ip>, tracert <ip>, clear`,
    ]);
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title={`${device.name} — Workstation IPv4, DHCP & CLI`}
      subtitle={`MAC: ${device.mac} · Configure Static IP, obtain address from DHCP server, or run Ping / Tracert`}
      maxWidthClass="max-w-xl"
    >
      <div className="flex flex-col gap-3.5">
        {/* Tabs */}
        <div className="flex items-center gap-2 border-b border-sky-200 pb-2">
          <button
            type="button"
            onClick={() => setTab('config')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'config' ? 'bg-[#1a84f0] text-white' : 'bg-sky-50 text-slate-600 hover:bg-sky-100'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            IPv4 / DHCP Config
          </button>
          <button
            type="button"
            onClick={() => setTab('cli')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'cli' ? 'bg-[#1a84f0] text-white' : 'bg-sky-50 text-slate-600 hover:bg-sky-100'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            Command Line (Ping / DHCP)
          </button>
        </div>

        {tab === 'config' ? (
          <form onSubmit={handleSaveIp} className="flex flex-col gap-3">
            {/* Static vs DHCP Radio Pills */}
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-700 mr-1">IPv4 Configuration:</span>
              <button
                type="button"
                onClick={() => setMode('static')}
                className={`px-3 py-1 rounded-full text-xs font-bold border cursor-pointer ${
                  mode === 'static'
                    ? 'bg-[#1a84f0] border-[#1a84f0] text-white'
                    : 'bg-white border-sky-200 text-slate-600 hover:bg-sky-50'
                }`}
              >
                Static
              </button>
              <button
                type="button"
                onClick={() => setMode('dhcp')}
                className={`px-3 py-1 rounded-full text-xs font-bold border cursor-pointer ${
                  mode === 'dhcp'
                    ? 'bg-emerald-600 border-emerald-600 text-white'
                    : 'bg-white border-sky-200 text-slate-600 hover:bg-emerald-50'
                }`}
              >
                DHCP (Auto)
              </button>
            </div>

            {mode === 'dhcp' && (
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-900">
                    DHCP Client Mode (Broadcast Discover on VLAN)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleRequestDhcp}
                      className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Request DHCP IP
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        releasePcDhcp(device.id);
                        setDhcpLog('Lease released.');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Unplug className="w-3 h-3" />
                      Release
                    </button>
                  </div>
                </div>
                {dhcpLog && <div className="text-[11px] font-mono text-slate-700">{dhcpLog}</div>}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">IPv4 Address</label>
                <input
                  type="text"
                  value={ip}
                  disabled={mode === 'dhcp'}
                  onChange={(e) => setIp(e.target.value)}
                  placeholder="192.168.10.1"
                  className="w-full px-3 py-2 rounded-xl border border-sky-300 font-mono text-sm disabled:bg-slate-100 disabled:text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Subnet Mask</label>
                <input
                  type="text"
                  value={mask}
                  disabled={mode === 'dhcp'}
                  onChange={(e) => setMask(e.target.value)}
                  placeholder="255.255.255.0"
                  className="w-full px-3 py-2 rounded-xl border border-sky-300 font-mono text-sm disabled:bg-slate-100 disabled:text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Default Gateway</label>
                <input
                  type="text"
                  value={gateway}
                  disabled={mode === 'dhcp'}
                  onChange={(e) => setGateway(e.target.value)}
                  placeholder="192.168.10.254"
                  className="w-full px-3 py-2 rounded-xl border border-sky-300 font-mono text-sm disabled:bg-slate-100 disabled:text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">DNS Server (Optional)</label>
                <input
                  type="text"
                  value={dns}
                  disabled={mode === 'dhcp'}
                  onChange={(e) => setDns(e.target.value)}
                  placeholder="8.8.8.8"
                  className="w-full px-3 py-2 rounded-xl border border-sky-300 font-mono text-sm disabled:bg-slate-100 disabled:text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-400"
                />
              </div>
            </div>

            {mode === 'static' && (
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#1a84f0] hover:bg-[#0f6cd0] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  Apply Static IPv4
                </button>
              </div>
            )}
          </form>
        ) : (
          <div className="flex flex-col gap-2">
            <div ref={scrollRef} className="h-64 overflow-y-auto lab-scroll rounded-xl bg-slate-900 text-emerald-300 p-3 font-mono text-xs leading-relaxed">
              {cliLines.map((line, i) => (
                <pre key={i} className="whitespace-pre-wrap break-words font-mono m-0">
                  {line}
                </pre>
              ))}
              <form onSubmit={handleRunPcCmd} className="flex items-center gap-1.5 mt-1">
                <span className="text-sky-400 font-bold shrink-0">{device.name}&gt;</span>
                <input
                  type="text"
                  value={cmdInput}
                  onChange={(e) => setCmdInput(e.target.value)}
                  autoFocus
                  spellCheck={false}
                  placeholder="ipconfig /renew  or  ping 192.168.20.1"
                  className="flex-1 bg-transparent border-none outline-none text-white font-mono text-xs"
                />
              </form>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setCmdInput('ipconfig /renew')}
                className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[11px] font-mono text-emerald-700 hover:bg-emerald-100 cursor-pointer"
              >
                ipconfig /renew
              </button>
              {devices
                .filter((d) => d.kind === 'pc' && d.id !== device.id && d.pcConfig?.ip)
                .map((peer) => (
                  <button
                    key={peer.id}
                    type="button"
                    onClick={() => setCmdInput(`ping ${peer.pcConfig!.ip}`)}
                    className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-[11px] font-mono text-sky-700 hover:bg-sky-100 cursor-pointer"
                  >
                    ping {peer.pcConfig!.ip} ({peer.name})
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>
    </ModalDialog>
  );
};
