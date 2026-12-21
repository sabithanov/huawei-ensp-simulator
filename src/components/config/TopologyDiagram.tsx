import React, { useState } from 'react';
import { useLab } from '../../context/LabContext';
import { PC_SPECS } from '../../data/labSpec';
import type { LinkEvalStatus, PcId, SwitchId, TopologyInstanceFilter } from '../../types/lab';

interface TopologyDiagramProps {
  onSelectPc: (pcId: PcId) => void;
}

function getBadgeStyle(
  link: LinkEvalStatus,
  filter: TopologyInstanceFilter
): { label: string; bg: string; border: string; text: string; lineColor: string; dashed?: boolean } {
  if (filter === 'msti1' && (link.linkId === 'L3' || link.linkId === 'L4' || link.linkId === 'L5' || link.linkId === 'L6')) {
    if (link.msti1State === 'forwarding') {
      return {
        label: 'MSTI1 Forwarding',
        bg: '#ecfdf5',
        border: '#10b981',
        text: '#047857',
        lineColor: '#10b981',
      };
    }
    if (link.msti1State === 'blocking') {
      return {
        label: 'MSTI1 Blocking',
        bg: '#fff7ed',
        border: '#f97316',
        text: '#c2410c',
        lineColor: '#fb923c',
        dashed: true,
      };
    }
  }

  if (filter === 'msti2' && (link.linkId === 'L3' || link.linkId === 'L4' || link.linkId === 'L5' || link.linkId === 'L6')) {
    if (link.msti2State === 'forwarding') {
      return {
        label: 'MSTI2 Forwarding',
        bg: '#ecfdf5',
        border: '#0d9488',
        text: '#0f766e',
        lineColor: '#0d9488',
      };
    }
    if (link.msti2State === 'blocking') {
      return {
        label: 'MSTI2 Blocking',
        bg: '#fff7ed',
        border: '#f97316',
        text: '#c2410c',
        lineColor: '#fb923c',
        dashed: true,
      };
    }
  }

  switch (link.state) {
    case 'eth-trunk-up':
      return {
        label: link.badgeLabel,
        bg: '#ecfdf5',
        border: '#10b981',
        text: '#047857',
        lineColor: '#10b981',
      };
    case 'dual-mstp':
      return {
        label: link.badgeLabel,
        bg: '#eff6ff',
        border: '#2563eb',
        text: '#1d4ed8',
        lineColor: '#2563eb',
      };
    case 'forwarding':
      return {
        label: link.badgeLabel,
        bg: '#ecfdf5',
        border: '#10b981',
        text: '#047857',
        lineColor: '#10b981',
      };
    case 'blocking':
      return {
        label: link.badgeLabel,
        bg: '#fff7ed',
        border: '#f97316',
        text: '#c2410c',
        lineColor: '#f97316',
        dashed: true,
      };
    case 'partial':
      return {
        label: link.badgeLabel,
        bg: '#fefce8',
        border: '#eab308',
        text: '#a16207',
        lineColor: '#eab308',
      };
    default:
      return {
        label: 'Unconfigured',
        bg: '#eff6ff',
        border: '#93c5fd',
        text: '#2563eb',
        lineColor: '#cbd5e1',
      };
  }
}

export const TopologyDiagram: React.FC<TopologyDiagramProps> = ({ onSelectPc }) => {
  const { activeSwitch, setActiveSwitch, simulation, switches } = useLab();
  const [instanceFilter, setInstanceFilter] = useState<TopologyInstanceFilter>('all');

  const renderBadge = (
    cx: number,
    cy: number,
    linkId: string,
    width = 86
  ) => {
    const link = simulation.links[linkId];
    if (!link) return null;
    const style = getBadgeStyle(link, instanceFilter);
    return (
      <g className="pointer-events-none">
        <rect
          x={cx - width / 2}
          y={cy - 10}
          width={width}
          height={20}
          rx={10}
          fill={style.bg}
          stroke={style.border}
          strokeWidth="1.2"
        />
        <text
          x={cx}
          y={cy + 3.5}
          textAnchor="middle"
          fontSize="9.5"
          fontWeight="700"
          fill={style.text}
        >
          {style.label}
        </text>
      </g>
    );
  };

  const lineStyle = (linkId: string) => {
    const link = simulation.links[linkId];
    if (!link) return { stroke: '#cbd5e1', dash: undefined };
    const st = getBadgeStyle(link, instanceFilter);
    return { stroke: st.lineColor, dash: st.dashed ? '5 4' : undefined };
  };

  const renderCoreSwitch = (id: SwitchId, x: number, y: number) => {
    const isSelected = activeSwitch === id;
    const sw = switches[id];
    const isI1Root = sw.mstp.instanceRootRoles[1] === 'primary' || sw.mstp.instancePriorities[1] === 0;
    const isI2Root = sw.mstp.instanceRootRoles[2] === 'primary' || sw.mstp.instancePriorities[2] === 0;

    return (
      <g
        onClick={() => setActiveSwitch(id)}
        className="cursor-pointer group"
        role="button"
        tabIndex={0}
        aria-label={`Select switch ${id} CLI`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') setActiveSwitch(id);
        }}
      >
        {/* Active selection halo */}
        {isSelected && (
          <rect
            x={x - 30}
            y={y - 30}
            width={60}
            height={60}
            rx={14}
            fill="none"
            stroke="#1a84f0"
            strokeWidth="2.5"
            strokeDasharray="4 2"
          />
        )}

        {/* Switch name label */}
        <text x={x} y={y - 34} textAnchor="middle" fontSize="13.5" fontWeight="800" fill="#1e293b">
          {sw.sysname}
        </text>

        {/* Core Switch Icon (Blue L3 rounded square) */}
        <rect
          x={x - 24}
          y={y - 24}
          width={48}
          height={48}
          rx={10}
          fill={isSelected ? '#1273dc' : '#1d8bf1'}
          className="transition-colors"
        />
        {/* Core switch diagonal arrows icon */}
        <g stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d={`M ${x - 13} ${y - 13} L ${x - 4} ${y - 4} M ${x - 13} ${y - 7} L ${x - 13} ${y - 13} L ${x - 7} ${y - 13}`} />
          <path d={`M ${x + 13} ${y - 13} L ${x + 4} ${y - 4} M ${x + 7} ${y - 13} L ${x + 13} ${y - 13} L ${x + 13} ${y - 7}`} />
          <path d={`M ${x - 13} ${y + 13} L ${x - 4} ${y + 4} M ${x - 13} ${y + 7} L ${x - 13} ${y + 13} L ${x - 7} ${y + 13}`} />
          <path d={`M ${x + 13} ${y + 13} L ${x + 4} ${y + 4} M ${x + 7} ${y + 13} L ${x + 13} ${y + 13} L ${x + 13} ${y + 7}`} />
        </g>

        {/* Optional Root Badge */}
        {(isI1Root || isI2Root) && (
          <g>
            <rect
              x={x - 32}
              y={y + 27}
              width={64}
              height={14}
              rx={7}
              fill={isI1Root ? '#dbeafe' : '#ccfbf1'}
              stroke={isI1Root ? '#3b82f6' : '#14b8a6'}
              strokeWidth="0.9"
            />
            <text
              x={x}
              y={y + 37}
              textAnchor="middle"
              fontSize="8"
              fontWeight="700"
              fill={isI1Root ? '#1d4ed8' : '#0f766e'}
            >
              {isI1Root ? 'MSTI1 Root' : 'MSTI2 Root'}
            </text>
          </g>
        )}
      </g>
    );
  };

  const renderAccessSwitch = (id: SwitchId, x: number, y: number, labelSide: 'left' | 'right') => {
    const isSelected = activeSwitch === id;
    const sw = switches[id];

    return (
      <g
        onClick={() => setActiveSwitch(id)}
        className="cursor-pointer group"
        role="button"
        tabIndex={0}
        aria-label={`Select switch ${id} CLI`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') setActiveSwitch(id);
        }}
      >
        {isSelected && (
          <rect
            x={x - 28}
            y={y - 24}
            width={56}
            height={48}
            rx={12}
            fill="none"
            stroke="#1a84f0"
            strokeWidth="2.5"
            strokeDasharray="4 2"
          />
        )}

        {/* Access Switch Icon (L2 horizontal arrows) */}
        <rect
          x={x - 22}
          y={y - 19}
          width={44}
          height={38}
          rx={8}
          fill={isSelected ? '#1273dc' : '#1d8bf1'}
        />
        <g stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d={`M ${x - 12} ${y - 6} L ${x + 12} ${y - 6} M ${x + 7} ${y - 10} L ${x + 12} ${y - 6} L ${x + 7} ${y - 2}`} />
          <path d={`M ${x + 12} ${y + 6} L ${x - 12} ${y + 6} M ${x - 7} ${y + 2} L ${x - 12} ${y + 6} L ${x - 7} ${y + 10}`} />
        </g>

        <text
          x={labelSide === 'left' ? x - 31 : x - 31}
          y={y + 4}
          textAnchor="end"
          fontSize="13.5"
          fontWeight="800"
          fill="#1e293b"
        >
          {sw.sysname}
        </text>
      </g>
    );
  };

  const renderPcNode = (pcId: PcId, x: number, y: number) => {
    const pc = PC_SPECS[pcId];
    const connected = simulation.pcConnected[pcId];
    const isFinance = pc.department === 'Finance';
    const accent = isFinance ? '#2563eb' : '#0d9488';

    return (
      <g
        key={pcId}
        onClick={() => onSelectPc(pcId)}
        className="cursor-pointer group"
        role="button"
        tabIndex={0}
        aria-label={`Open Ping tool for ${pcId}`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') onSelectPc(pcId);
        }}
      >
        {/* Subtle hover hit area */}
        <rect
          x={x - 46}
          y={y - 24}
          width={92}
          height={102}
          rx={10}
          fill="transparent"
          className="group-hover:fill-sky-50/80 transition-colors"
        />

        {/* Monitor icon */}
        <rect
          x={x - 18}
          y={y - 20}
          width={36}
          height={25}
          rx={4}
          fill="#ffffff"
          stroke={accent}
          strokeWidth="2.2"
        />
        <rect x={x - 13} y={y - 15} width={26} height={14} rx={1.5} fill={connected ? '#d1fae5' : '#e0f2fe'} />
        <line x1={x} y1={y + 5} x2={x} y2={y + 11} stroke={accent} strokeWidth="2.2" />
        <line x1={x - 10} y1={y + 11} x2={x + 10} y2={y + 11} stroke={accent} strokeWidth="2.2" strokeLinecap="round" />

        {/* PC Name & Dept */}
        <text x={x} y={y + 26} textAnchor="middle" fontSize="12.5" fontWeight="800" fill="#1e293b">
          {pc.id}
        </text>
        <text x={x} y={y + 38} textAnchor="middle" fontSize="9.5" fontWeight="600" fill={accent}>
          {pc.department}
        </text>

        {/* Status pill */}
        <rect
          x={x - 38}
          y={y + 43}
          width={76}
          height={16}
          rx={8}
          fill={connected ? '#dcfce7' : '#e2e8f0'}
          stroke={connected ? '#22c55e' : '#cbd5e1'}
          strokeWidth="0.9"
        />
        <text
          x={x}
          y={y + 54}
          textAnchor="middle"
          fontSize="8.8"
          fontWeight="700"
          fill={connected ? '#15803d' : '#64748b'}
        >
          {connected ? 'Connected' : 'Not connected'}
        </text>

        {/* IP & GW */}
        <text x={x} y={y + 69} textAnchor="middle" fontSize="8.5" fill="#475569" fontFamily="monospace">
          IP {pc.cidr}
        </text>
        <text x={x} y={y + 80} textAnchor="middle" fontSize="8.2" fill="#64748b" fontFamily="monospace">
          GW {pc.gateway}
        </text>
      </g>
    );
  };

  const l1 = lineStyle('L1');
  const l2 = lineStyle('L2');
  const l3 = lineStyle('L3');
  const l4 = lineStyle('L4');
  const l5 = lineStyle('L5');
  const l6 = lineStyle('L6');
  const l7 = lineStyle('L7');
  const l8 = lineStyle('L8');
  const l9 = lineStyle('L9');
  const l10 = lineStyle('L10');

  return (
    <div className="flex flex-col">
      {/* Instance View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
        <span className="text-[11px] text-slate-500">
          Click a <strong>switch</strong> for CLI · click a <strong>PC</strong> to Ping
        </span>
        <div className="inline-flex items-center rounded-full bg-sky-50 p-0.5 border border-sky-200 text-[10.5px] font-semibold">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'msti1', label: 'MSTI 1 (V10)' },
              { id: 'msti2', label: 'MSTI 2 (V20)' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setInstanceFilter(tab.id)}
              className={`px-2.5 py-0.5 rounded-full transition-colors cursor-pointer ${
                instanceFilter === tab.id
                  ? 'bg-[#1a84f0] text-white shadow-xs'
                  : 'text-slate-600 hover:text-sky-700'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main SVG Topology Diagram */}
      <div className="w-full overflow-x-auto">
        <svg viewBox="0 0 560 510" className="w-full h-auto min-w-[420px] select-none">
          {/* Core IP Address Annotations (Top) */}
          <g fontSize="9" fill="#64748b" textAnchor="middle">
            <text x="145" y="16">Vlanif10 172.17.10.253/24</text>
            <text x="145" y="29">Vlanif20 172.17.20.253/24</text>
            <text x="145" y="42">
              Vlanif100 10.10.100.253/24 <tspan fill="#ea580c" fontWeight="600">(Management VLAN)</tspan>
            </text>

            <text x="415" y="16">Vlanif10 172.17.10.252/24</text>
            <text x="415" y="29">Vlanif20 172.17.20.252/24</text>
            <text x="415" y="42">
              Vlanif100 10.10.100.252/24 <tspan fill="#ea580c" fontWeight="600">(Management VLAN)</tspan>
            </text>
          </g>

          {/* L1 & L2 Core Dual Links */}
          <line x1="169" y1="97" x2="391" y2="97" stroke={l1.stroke} strokeWidth="2.4" />
          <line x1="169" y1="121" x2="391" y2="121" stroke={l2.stroke} strokeWidth="2.4" />

          {/* Eth-Trunk Aggregation Ring when Up */}
          {simulation.ethTrunkUp && (
            <ellipse
              cx="280"
              cy="109"
              rx="66"
              ry="22"
              fill="rgba(16, 185, 129, 0.08)"
              stroke="#10b981"
              strokeWidth="1.5"
              strokeDasharray="4 3"
            />
          )}

          {/* Core Port Labels */}
          <g fontSize="9.5" fill="#475569" fontFamily="monospace">
            <text x="174" y="92">G0/0/22</text>
            <text x="174" y="116">G0/0/23</text>
            <text x="346" y="92">G0/0/22</text>
            <text x="346" y="116">G0/0/23</text>
          </g>

          {/* L3: Ad01 G0/0/20 <-> Ae01 G0/0/24 */}
          <line x1="138" y1="133" x2="138" y2="275" stroke={l3.stroke} strokeWidth="2.2" strokeDasharray={l3.dash} />
          {/* L4: Ad01 G0/0/21 <-> Ae02 G0/0/23 */}
          <line x1="162" y1="133" x2="398" y2="275" stroke={l4.stroke} strokeWidth="2.2" strokeDasharray={l4.dash} />
          {/* L5: Ad02 G0/0/21 <-> Ae01 G0/0/23 */}
          <line x1="398" y1="133" x2="162" y2="275" stroke={l5.stroke} strokeWidth="2.2" strokeDasharray={l5.dash} />
          {/* L6: Ad02 G0/0/20 <-> Ae02 G0/0/24 */}
          <line x1="422" y1="133" x2="422" y2="275" stroke={l6.stroke} strokeWidth="2.2" strokeDasharray={l6.dash} />

          {/* Uplink Port Labels */}
          <g fontSize="9.2" fill="#475569" fontFamily="monospace">
            <text x="90" y="150">G0/0/20</text>
            <text x="176" y="150">G0/0/21</text>
            <text x="344" y="150">G0/0/21</text>
            <text x="430" y="150">G0/0/20</text>

            <text x="142" y="264">G0/0/24</text>
            <text x="188" y="264">G0/0/23</text>
            <text x="330" y="264">G0/0/23</text>
            <text x="378" y="264">G0/0/24</text>
          </g>

          {/* Access Links L7..L10 */}
          <line x1="134" y1="312" x2="78" y2="404" stroke={l7.stroke} strokeWidth="2" />
          <line x1="154" y1="312" x2="210" y2="404" stroke={l8.stroke} strokeWidth="2" />
          <line x1="406" y1="312" x2="350" y2="404" stroke={l9.stroke} strokeWidth="2" />
          <line x1="426" y1="312" x2="482" y2="404" stroke={l10.stroke} strokeWidth="2" />

          {/* Access Port Labels */}
          <g fontSize="9.2" fill="#475569" fontFamily="monospace">
            <text x="82" y="330">G0/0/1</text>
            <text x="174" y="330">G0/0/2</text>
            <text x="352" y="330">G0/0/1</text>
            <text x="444" y="330">G0/0/2</text>
          </g>

          {/* Dynamic Pill Badges on Every Link */}
          {renderBadge(280, 82, 'L1', 90)}
          {renderBadge(280, 136, 'L2', 90)}
          {renderBadge(78, 204, 'L3', 92)}
          {renderBadge(300, 188, 'L4', 92)}
          {renderBadge(260, 232, 'L5', 92)}
          {renderBadge(482, 204, 'L6', 92)}

          {renderBadge(88, 362, 'L7', 84)}
          {renderBadge(198, 362, 'L8', 84)}
          {renderBadge(362, 362, 'L9', 84)}
          {renderBadge(472, 362, 'L10', 84)}

          {/* Switch Nodes */}
          {renderCoreSwitch('Ad01', 145, 108)}
          {renderCoreSwitch('Ad02', 415, 108)}
          {renderAccessSwitch('Ae01', 145, 294, 'left')}
          {renderAccessSwitch('Ae02', 415, 294, 'right')}

          {/* Access Management VLAN Annotations */}
          <g fontSize="8.8" fill="#64748b">
            <text x="176" y="290">Vlanif100 10.10.100.1/24</text>
            <text x="176" y="303" fill="#ea580c" fontWeight="600">(Management VLAN)</text>

            <text x="446" y="290">Vlanif100 10.10.100.2/24</text>
            <text x="446" y="303" fill="#ea580c" fontWeight="600">(Management VLAN)</text>
          </g>

          {/* End Hosts PC1..PC4 */}
          {renderPcNode('PC1', 78, 424)}
          {renderPcNode('PC2', 210, 424)}
          {renderPcNode('PC3', 350, 424)}
          {renderPcNode('PC4', 482, 424)}
        </svg>
      </div>
    </div>
  );
};
