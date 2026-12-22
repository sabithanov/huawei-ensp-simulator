import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import { FINAL_LAB_MANAGED_IDS } from '../../data/finalLabSpec';
import type { FinalLabEvalSummary, FinalLabManagedId } from '../../data/finalLabSpec';
import type { SandboxDevice, SandboxLink } from '../../types/sandbox';

interface FinalLabTopologyCanvasProps {
  devices: SandboxDevice[];
  links: SandboxLink[];
  activeDeviceId: FinalLabManagedId;
  summary: FinalLabEvalSummary;
  onSelectDevice: (id: FinalLabManagedId) => void;
  onOpenHostModal: (id: string) => void;
}

const WORLD_W = 1140;
const WORLD_H = 1000;

/**
 * Interactive Pan & Zoom SVG Topology faithfully recreating
 * Kaiyrkhan/Huawei-Datacom_eNSP Final_Laboratory_NetworkTopology_v1:
 * - Hold Left Mouse Button anywhere on canvas to pan freely in all directions
 * - Scroll wheel or +/-/Fit buttons to zoom
 * - Click any managed router/switch (A1, A2, D1, D2, C1, EdgeR1, DHCP, AC1) to focus its CLI
 * - Click/Double-click any PC / HTTP Client / Server to open IPv4 / DHCP / Ping terminal
 */
export const FinalLabTopologyCanvas: React.FC<FinalLabTopologyCanvasProps> = ({
  devices,
  links,
  activeDeviceId,
  summary,
  onSelectDevice,
  onOpenHostModal,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.62);
  const [pan, setPan] = useState({ x: 10, y: 8 });
  const [panning, setPanning] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);

  const fitView = useCallback(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const r = vp.getBoundingClientRect();
    if (r.width < 50 || r.height < 50) return;
    const nextZoom = Math.max(0.35, Math.min(1.2, Math.min(r.width / WORLD_W, r.height / WORLD_H) * 0.96));
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({
      x: Math.round((r.width - WORLD_W * nextZoom) / 2),
      y: Math.round((r.height - WORLD_H * nextZoom) / 2),
    });
  }, []);

  useEffect(() => {
    fitView();
    const ro = new ResizeObserver(() => fitView());
    if (viewportRef.current) ro.observe(viewportRef.current);
    return () => ro.disconnect();
  }, [fitView]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.9;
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

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('[data-canvas-ui]')) return;
    if ((e.target as HTMLElement).closest('[data-node-btn]')) return;
    if (e.button === 0 || e.button === 1) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setPanning({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panning) return;
    setPan({
      x: Math.round(panning.origX + (e.clientX - panning.startX)),
      y: Math.round(panning.origY + (e.clientY - panning.startY)),
    });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panning) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setPanning(null);
  };

  const devMap = new Map(devices.map((d) => [d.id, d]));
  const isManaged = (id: string): id is FinalLabManagedId =>
    (FINAL_LAB_MANAGED_IDS as readonly string[]).includes(id);

  const lacpUp = summary.tasks[1]?.completed;

  return (
    <div
      ref={viewportRef}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{
        backgroundImage: 'radial-gradient(#cbd5e1 1px, transparent 1px)',
        backgroundSize: `${Math.max(10, 22 * zoom)}px ${Math.max(10, 22 * zoom)}px`,
        backgroundPosition: `${pan.x}px ${pan.y}px`,
      }}
      className={`ensp-canvas-surface relative flex-1 min-h-[300px] w-full rounded-xl border border-sky-200 bg-white overflow-hidden select-none touch-none ${
        panning ? 'cursor-grabbing' : 'cursor-grab'
      }`}
    >
      <div
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
          transformOrigin: '0 0',
          width: WORLD_W,
          height: WORLD_H,
        }}
        className="relative"
      >
        <svg viewBox={`0 0 ${WORLD_W} ${WORLD_H}`} width={WORLD_W} height={WORLD_H} className="block overflow-visible">
          {/* VLAN 111 & VLAN 112 Colored Highlight Bubbles (matching Final_Laboratory_NetworkTopology_v1!) */}
          <circle cx="242" cy="875" r="106" fill="#67e8f9" fillOpacity="0.45" stroke="#22d3ee" strokeWidth="1.5" />
          <text x="200" y="968" fontSize="14" fontWeight="800" fill="#0e7490">VLAN 111</text>

          <circle cx="420" cy="885" r="95" fill="#fef08a" fillOpacity="0.58" stroke="#facc15" strokeWidth="1.5" />
          <text x="392" y="968" fontSize="14" fontWeight="800" fill="#a16207">VLAN 112</text>

          <circle cx="608" cy="885" r="95" fill="#67e8f9" fillOpacity="0.45" stroke="#22d3ee" strokeWidth="1.5" />
          <text x="580" y="968" fontSize="14" fontWeight="800" fill="#0e7490">VLAN 111</text>

          <circle cx="792" cy="885" r="95" fill="#fef08a" fillOpacity="0.58" stroke="#facc15" strokeWidth="1.5" />
          <text x="765" y="968" fontSize="14" fontWeight="800" fill="#a16207">VLAN 112</text>

          {/* Bottom DHCP Client Ranges */}
          <rect x="285" y="975" width="230" height="22" rx="4" fill="#fef08a" stroke="#eab308" strokeWidth="0.9" />
          <text x="400" y="990" textAnchor="middle" fontSize="10.5" fontFamily="monospace" fontWeight="700" fill="#713f12">
            DHCP: 172.16.112.11 - 172.16.112.250/24
          </text>
          <rect x="530" y="975" width="230" height="22" rx="4" fill="#cffafe" stroke="#06b6d4" strokeWidth="0.9" />
          <text x="645" y="990" textAnchor="middle" fontSize="10.5" fontFamily="monospace" fontWeight="700" fill="#155e75">
            DHCP: 172.16.111.11 - 172.16.111.250/24
          </text>

          {/* Wireless STA1 & STA2 dashed links */}
          <line x1="80" y1="742" x2="80" y2="858" stroke="#64748b" strokeWidth="1.8" strokeDasharray="5 4" />
          <line x1="1000" y1="742" x2="1000" y2="858" stroke="#64748b" strokeWidth="1.8" strokeDasharray="5 4" />

          {/* Physical Links */}
          {links.map((lk) => {
            const a = devMap.get(lk.from.deviceId);
            const b = devMap.get(lk.to.deviceId);
            if (!a || !b) return null;

            const isLacp1 = lk.id === 'fl-lacp-1';
            const isLacp2 = lk.id === 'fl-lacp-2';
            const dyShift = isLacp1 ? -8 : isLacp2 ? 8 : 0;
            const st = summary.linkStates[lk.id];
            const color =
              isLacp1 || isLacp2
                ? lacpUp
                  ? '#10b981'
                  : '#334155'
                : st?.tone === 'amber'
                  ? '#f59e0b'
                  : st?.tone === 'sky'
                    ? '#2563eb'
                    : '#334155';

            const lx1 = a.x + (b.x - a.x) * 0.24;
            const ly1 = a.y + dyShift + (b.y - a.y) * 0.24;
            const lx2 = a.x + (b.x - a.x) * 0.76;
            const ly2 = a.y + dyShift + (b.y - a.y) * 0.76;

            return (
              <g key={lk.id}>
                <line
                  x1={a.x}
                  y1={a.y + dyShift}
                  x2={b.x}
                  y2={b.y + dyShift}
                  stroke={color}
                  strokeWidth={isLacp1 || isLacp2 ? 2.6 : 2}
                  strokeDasharray={st?.tone === 'amber' ? '6 4' : undefined}
                />
                <text x={lx1} y={ly1 - 4} textAnchor="middle" fontSize="9.5" fontFamily="monospace" fontWeight="700" fill="#1e293b">
                  {lk.from.port}
                </text>
                {lk.to.port !== 'NIC' && (
                  <text x={lx2} y={ly2 - 4} textAnchor="middle" fontSize="9.5" fontFamily="monospace" fontWeight="700" fill="#1e293b">
                    {lk.to.port}
                  </text>
                )}
              </g>
            );
          })}

          {/* LACP Oval Ring between D1 & D2 */}
          <ellipse
            cx="520"
            cy="515"
            rx="34"
            ry="18"
            fill={lacpUp ? '#dcfce7' : '#fdba74'}
            fillOpacity="0.88"
            stroke={lacpUp ? '#16a34a' : '#ea580c'}
            strokeWidth="1.8"
          />
          <text x="520" y="519" textAnchor="middle" fontSize="11" fontWeight="800" fill={lacpUp ? '#15803d' : '#9a3412'}>
            {lacpUp ? 'LACP UP' : 'LACP'}
          </text>

          {/* Reference IP & Protocol Callout Boxes (exact values from Final_Laboratory.md) */}
          {/* Internet / EdgeR1 / C1 / D1 / D2 IPs */}
          <g fontFamily="monospace" fontSize="10" fontWeight="700">
            <rect x="362" y="20" width="118" height="32" rx="4" fill="#a5f3fc" stroke="#0891b2" strokeWidth="0.8" />
            <text x="368" y="34" fill="#0f172a">Loopback 2 (Inet)</text>
            <text x="368" y="47" fill="#0e7490">192.168.137.1/24</text>

            <rect x="394" y="132" width="116" height="17" rx="3" fill="#fef08a" />
            <text x="452" y="144" textAnchor="middle" fill="#854d0e">192.168.137.254/24</text>

            <text x="395" y="210" fill="#1e293b">Loopback50 50.1.1.1/32</text>
            <text x="395" y="222" fill="#475569">router-id 50.1.1.1</text>

            <rect x="572" y="206" width="102" height="17" rx="3" fill="#86efac" />
            <text x="623" y="218" textAnchor="middle" fill="#14532d">172.16.128.1/24</text>

            <rect x="424" y="255" width="88" height="16" rx="3" fill="#fef08a" />
            <text x="468" y="266" textAnchor="middle" fill="#854d0e">10.1.1.101/30</text>
            <rect x="424" y="302" width="88" height="16" rx="3" fill="#fef08a" />
            <text x="468" y="313" textAnchor="middle" fill="#854d0e">10.1.1.102/30</text>

            <text x="556" y="352" fill="#1e293b">Loopback50 50.2.2.2/32</text>
            <text x="556" y="365" fill="#475569">router-id 50.2.2.2</text>

            <rect x="372" y="392" width="86" height="16" rx="3" fill="#fef08a" />
            <text x="415" y="403" textAnchor="middle" fill="#854d0e">10.1.1.105/30</text>
            <rect x="582" y="392" width="86" height="16" rx="3" fill="#fef08a" />
            <text x="625" y="403" textAnchor="middle" fill="#854d0e">10.1.1.109/30</text>

            <rect x="282" y="446" width="86" height="28" rx="3" fill="#fef08a" />
            <text x="325" y="458" textAnchor="middle" fill="#854d0e">VLANIF 4</text>
            <text x="325" y="470" textAnchor="middle" fill="#854d0e">10.1.1.106/30</text>

            <rect x="672" y="446" width="86" height="28" rx="3" fill="#fef08a" />
            <text x="715" y="458" textAnchor="middle" fill="#854d0e">VLANIF 8</text>
            <text x="715" y="470" textAnchor="middle" fill="#854d0e">10.1.1.110/30</text>

            {/* Server Farm Labels */}
            <rect x="662" y="20" width="124" height="28" rx="4" fill="#a5f3fc" />
            <text x="668" y="32" fill="#0f172a">Bridge / Loopback 1</text>
            <text x="668" y="44" fill="#0e7490">172.16.128.254/24</text>

            <rect x="662" y="54" width="132" height="28" rx="4" fill="#86efac" />
            <text x="668" y="66" fill="#14532d">TFTP Server (Ubuntu)</text>
            <text x="668" y="78" fill="#14532d">172.16.128.69/24</text>

            <rect x="1008" y="50" width="106" height="16" rx="3" fill="#86efac" />
            <text x="1061" y="61" textAnchor="middle" fill="#14532d">172.16.128.80/24</text>
            <rect x="1044" y="142" width="90" height="16" rx="3" fill="#86efac" />
            <text x="1089" y="153" textAnchor="middle" fill="#14532d">.128.53/24</text>
            <rect x="1044" y="242" width="90" height="16" rx="3" fill="#86efac" />
            <text x="1089" y="253" textAnchor="middle" fill="#14532d">.128.21/24</text>

            <rect x="928" y="314" width="106" height="16" rx="3" fill="#86efac" />
            <text x="981" y="325" textAnchor="middle" fill="#14532d">172.16.128.67/24</text>
            <text x="938" y="352" fill="#1e293b">Lo50 50.5.5.5/32</text>
            <text x="938" y="365" fill="#475569">router-id 50.5.5.5</text>

            {/* AC1 Box */}
            <rect x="70" y="280" width="96" height="28" rx="4" fill="#e2e8f0" />
            <text x="118" y="292" textAnchor="middle" fill="#1e293b">VLANIF 43</text>
            <text x="118" y="304" textAnchor="middle" fill="#1e293b">10.1.43.254/24</text>
            <text x="8" y="346" fill="#1e293b">Loopback 50</text>
            <text x="8" y="359" fill="#475569">50.6.6.6/32</text>
            <rect x="180" y="388" width="144" height="28" rx="4" fill="#e2e8f0" />
            <text x="252" y="400" textAnchor="middle" fill="#334155">Trunk Port</text>
            <text x="252" y="412" textAnchor="middle" fill="#334155">Allowed VLANs 43 100 200</text>

            {/* VRRP Pink Callouts (D1, Center Virtual IP, D2) */}
            <rect x="462" y="544" width="118" height="54" rx="5" fill="#f5d0fe" stroke="#d946ef" strokeWidth="1" />
            <text x="521" y="558" textAnchor="middle" fill="#701a75">Virtual IP (VRRP):</text>
            <text x="521" y="571" textAnchor="middle" fill="#86198f">172.16.111.254</text>
            <text x="521" y="583" textAnchor="middle" fill="#86198f">172.16.112.254</text>
            <text x="521" y="595" textAnchor="middle" fill="#86198f">10.1.50.254</text>

            <rect x="34" y="492" width="228" height="74" rx="5" fill="#f5d0fe" fillOpacity="0.85" stroke="#d946ef" strokeWidth="0.9" />
            <text x="42" y="506" fill="#1e293b">Lo50 50.3.3.3/32   Master: V111, V50</text>
            <text x="42" y="520" fill="#475569">VLANIF111: 172.16.111.1</text>
            <text x="42" y="534" fill="#475569">VLANIF112: 172.16.112.1 (Backup)</text>
            <text x="42" y="548" fill="#475569">VLANIF50 : 10.1.50.1</text>
            <text x="42" y="561" fill="#701a75">MSTP Root: I1(111), I3(50)</text>

            <rect x="780" y="492" width="232" height="74" rx="5" fill="#f5d0fe" fillOpacity="0.85" stroke="#d946ef" strokeWidth="0.9" />
            <text x="788" y="506" fill="#1e293b">Lo50 50.4.4.4/32   Master: V112</text>
            <text x="788" y="520" fill="#475569">VLANIF111: 172.16.111.2 (Backup)</text>
            <text x="788" y="534" fill="#475569">VLANIF112: 172.16.112.2</text>
            <text x="788" y="548" fill="#475569">VLANIF50 : 10.1.50.2 (Backup)</text>
            <text x="788" y="561" fill="#701a75">MSTP Root: I2(112)</text>

            {/* MGMT VLAN 50 Green Callouts on A1 & A2 */}
            <rect x="172" y="644" width="136" height="28" rx="4" fill="#86efac" />
            <text x="240" y="656" textAnchor="middle" fill="#14532d">MGMT VLAN</text>
            <text x="240" y="668" textAnchor="middle" fill="#14532d">VLANIF50: 10.1.50.101/24</text>

            <rect x="730" y="644" width="136" height="28" rx="4" fill="#86efac" />
            <text x="798" y="656" textAnchor="middle" fill="#14532d">MGMT VLAN</text>
            <text x="798" y="668" textAnchor="middle" fill="#14532d">VLANIF50: 10.1.50.102/24</text>

            {/* WLAN AP DHCP Pool Label */}
            <rect x="915" y="666" width="182" height="28" rx="4" fill="#e2e8f0" />
            <text x="1006" y="678" textAnchor="middle" fill="#334155">DHCP Pool AP</text>
            <text x="1006" y="690" textAnchor="middle" fill="#334155">10.1.43.101 - 10.1.43.200/24</text>

            <rect x="915" y="948" width="205" height="32" rx="4" fill="#e2e8f0" />
            <text x="922" y="961" fill="#334155">Staff: 192.168.100.11 - .250/24</text>
            <text x="922" y="974" fill="#334155">Guest: 192.168.200.11 - .250/24</text>
          </g>

          {/* Static Decorative STA1 & STA2 Laptops */}
          {[
            { x: 80, y: 880, label: 'STA1' },
            { x: 1000, y: 880, label: 'STA2' },
          ].map((sta) => (
            <g key={sta.label}>
              <rect x={sta.x - 18} y={sta.y - 14} width="36" height="22" rx="3" fill="#bae6fd" stroke="#0284c7" strokeWidth="1.6" />
              <polygon points={`${sta.x - 24},${sta.y + 8} ${sta.x + 24},${sta.y + 8} ${sta.x + 20},${sta.y + 15} ${sta.x - 20},${sta.y + 15}`} fill="#7dd3fc" stroke="#0284c7" strokeWidth="1.2" />
              <text x={sta.x} y={sta.y + 30} textAnchor="middle" fontSize="11.5" fontWeight="800" fill="#1e293b">
                {sta.label}
              </text>
            </g>
          ))}

          {/* Interactive Device Nodes */}
          {devices.map((dev) => {
            const managed = isManaged(dev.id);
            const selected = managed && activeDeviceId === dev.id;
            const isCloud = dev.id === 'Internet' || dev.id === 'Bridge';
            const isServer = dev.id === 'HTTPServer' || dev.id === 'DNSServer' || dev.id === 'FTPServer';
            const isAp = dev.id === 'AP1' || dev.id === 'AP2';

            return (
              <g
                key={dev.id}
                data-node-btn="true"
                onClick={(e) => {
                  e.stopPropagation();
                  if (managed) onSelectDevice(dev.id as FinalLabManagedId);
                  else if (dev.kind === 'pc') onOpenHostModal(dev.id);
                }}
                className="cursor-pointer group"
              >
                {selected && (
                  <circle
                    cx={dev.x}
                    cy={dev.y}
                    r={32}
                    fill="rgba(26,132,240,0.12)"
                    stroke="#1a84f0"
                    strokeWidth="2.8"
                    strokeDasharray="5 3"
                  />
                )}

                {isCloud ? (
                  <>
                    <ellipse cx={dev.x} cy={dev.y} rx="38" ry="24" fill="#a5f3fc" stroke="#06b6d4" strokeWidth="2" />
                    <text x={dev.x} y={dev.y + 4} textAnchor="middle" fontSize="12" fontWeight="800" fill="#0e7490">
                      {dev.name}
                    </text>
                  </>
                ) : isServer ? (
                  <>
                    <rect x={dev.x - 16} y={dev.y - 22} width="32" height="44" rx="4" fill="#7dd3fc" stroke="#0284c7" strokeWidth="1.8" />
                    <text x={dev.x} y={dev.y + 2} textAnchor="middle" fontSize="8.5" fontWeight="900" fill="#0c4a6e">
                      .COM
                    </text>
                    <text x={dev.x} y={dev.y - 28} textAnchor="middle" fontSize="11.5" fontWeight="800" fill="#1e293b">
                      {dev.name}
                    </text>
                  </>
                ) : isAp ? (
                  <>
                    <rect x={dev.x - 18} y={dev.y - 12} width="36" height="24" rx="5" fill="#7dd3fc" stroke="#0284c7" strokeWidth="1.8" />
                    <line x1={dev.x - 10} y1={dev.y - 12} x2={dev.x - 10} y2={dev.y - 24} stroke="#0284c7" strokeWidth="2" />
                    <line x1={dev.x + 10} y1={dev.y - 12} x2={dev.x + 10} y2={dev.y - 24} stroke="#0284c7" strokeWidth="2" />
                    <text x={dev.x} y={dev.y + 27} textAnchor="middle" fontSize="12" fontWeight="800" fill="#1e293b">
                      {dev.name}
                    </text>
                  </>
                ) : dev.kind === 'router' ? (
                  <>
                    <circle cx={dev.x} cy={dev.y} r="23" fill={selected ? '#0f6cd0' : '#38bdf8'} stroke="#0369a1" strokeWidth="2.2" />
                    <text x={dev.x} y={dev.y + 5} textAnchor="middle" fontSize="15" fontWeight="900" fill="#ffffff">
                      R
                    </text>
                    <text
                      x={dev.id === 'EdgeR1' ? dev.x - 32 : dev.id === 'DHCP' ? dev.x : dev.x - 32}
                      y={dev.id === 'DHCP' ? dev.y + 38 : dev.y + 4}
                      textAnchor={dev.id === 'DHCP' ? 'middle' : 'end'}
                      fontSize="13"
                      fontWeight="800"
                      fill="#0f172a"
                    >
                      {dev.id === 'DHCP' ? 'DHCP Server' : dev.name}
                    </text>
                  </>
                ) : dev.kind === 'core-switch' ? (
                  <>
                    <rect
                      x={dev.x - 22}
                      y={dev.y - 22}
                      width="44"
                      height="44"
                      rx="8"
                      fill={selected ? '#0f6cd0' : '#38bdf8'}
                      stroke="#0369a1"
                      strokeWidth="2.2"
                    />
                    <g stroke="#ffffff" strokeWidth="2" strokeLinecap="round" fill="none">
                      <path d={`M${dev.x - 11} ${dev.y - 11}l6 6M${dev.x + 11} ${dev.y - 11}l-6 6M${dev.x - 11} ${dev.y + 11}l6-6M${dev.x + 11} ${dev.y + 11}l-6-6`} />
                    </g>
                    <text
                      x={dev.id === 'D1' ? dev.x - 30 : dev.id === 'D2' ? dev.x + 30 : dev.x}
                      y={dev.id === 'AC1' ? dev.y + 36 : dev.y + 5}
                      textAnchor={dev.id === 'D1' ? 'end' : dev.id === 'D2' ? 'start' : 'middle'}
                      fontSize="13"
                      fontWeight="800"
                      fill="#0f172a"
                    >
                      {dev.name}
                    </text>
                  </>
                ) : dev.kind === 'access-switch' ? (
                  <>
                    <rect
                      x={dev.x - 21}
                      y={dev.y - 15}
                      width="42"
                      height="30"
                      rx="6"
                      fill={selected ? '#0f6cd0' : '#7dd3fc'}
                      stroke="#0284c7"
                      strokeWidth="2"
                    />
                    <g stroke="#0c4a6e" strokeWidth="2" strokeLinecap="round" fill="none">
                      <path d={`M${dev.x - 11} ${dev.y - 4}h22M${dev.x + 6} ${dev.y - 8}l5 4-5 4`} />
                      <path d={`M${dev.x + 11} ${dev.y + 5}h-22M${dev.x - 6} ${dev.y + 1}l-5 4 5 4`} />
                    </g>
                    <text
                      x={dev.id === 'A1' ? dev.x + 30 : dev.id === 'A2' ? dev.x - 30 : dev.x}
                      y={dev.id === 'D3' ? dev.y + 28 : dev.y + 4}
                      textAnchor={dev.id === 'A1' ? 'start' : dev.id === 'A2' ? 'end' : 'middle'}
                      fontSize="13"
                      fontWeight="800"
                      fill="#0f172a"
                    >
                      {dev.name}
                    </text>
                  </>
                ) : (
                  /* End Host PC / HTTP Client */
                  <>
                    <rect x={dev.x - 18} y={dev.y - 16} width="36" height="24" rx="4" fill="#ffffff" stroke="#0284c7" strokeWidth="2" />
                    <rect x={dev.x - 13} y={dev.y - 11} width="26" height="14" rx="1.5" fill={dev.pcConfig?.ip ? '#bbf7d0' : '#e0f2fe'} />
                    <line x1={dev.x} y1={dev.y + 8} x2={dev.x} y2={dev.y + 14} stroke="#0284c7" strokeWidth="2" />
                    <line x1={dev.x - 10} y1={dev.y + 14} x2={dev.x + 10} y2={dev.y + 14} stroke="#0284c7" strokeWidth="2" strokeLinecap="round" />
                    <text x={dev.x} y={dev.y + 28} textAnchor="middle" fontSize="11.5" fontWeight="800" fill="#0f172a">
                      {dev.name}
                    </text>
                    <text x={dev.x} y={dev.y + 40} textAnchor="middle" fontSize="9.5" fontFamily="monospace" fill="#334155">
                      {dev.pcConfig?.ip || 'DHCP'}
                    </text>
                  </>
                )}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Floating Zoom & Pan Controls */}
      <div
        data-canvas-ui="true"
        className="absolute bottom-2.5 right-2.5 z-20 flex items-center gap-1 bg-white/95 border border-sky-200 rounded-full px-2 py-1 shadow-md text-xs font-bold text-slate-700"
      >
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.3, Number((z - 0.12).toFixed(2))))}
          title="Отдалить"
          className="p-1 rounded-full hover:bg-sky-100 text-sky-700 cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={fitView}
          className="px-1.5 font-mono text-[11px] hover:text-[#1a84f0] cursor-pointer"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(2.2, Number((z + 0.12).toFixed(2))))}
          title="Приблизить"
          className="p-1 rounded-full hover:bg-sky-100 text-sky-700 cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <span className="w-px h-3.5 bg-sky-200 mx-0.5" />
        <button
          type="button"
          onClick={fitView}
          title="Поместить всю топологию в окно"
          className="px-2 py-0.5 rounded-full bg-sky-50 hover:bg-sky-100 text-[#1a84f0] inline-flex items-center gap-1 text-[11px] cursor-pointer"
        >
          <Maximize className="w-3 h-3" />
          Fit
        </button>
      </div>

      <div
        data-canvas-ui="true"
        className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 px-2.5 py-1 rounded-full bg-white/90 border border-sky-200 text-[10.5px] text-slate-600"
      >
        Зажмите ЛКМ чтобы двигать схему · Колёсико — зум · Клик по свитчу/роутеру → CLI · Клик по ПК → Ping/DHCP
      </div>
    </div>
  );
};
