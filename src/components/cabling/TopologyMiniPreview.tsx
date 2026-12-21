import React from 'react';
import { Maximize2 } from 'lucide-react';
import { REQUIRED_LINKS } from '../../data/labSpec';

interface TopologyMiniPreviewProps {
  connectedLinkIds: Set<string>;
  onOpenModal: () => void;
}

export const TopologyMiniPreview: React.FC<TopologyMiniPreviewProps> = ({
  connectedLinkIds,
  onOpenModal,
}) => {
  const linkColor = (id: string) => (connectedLinkIds.has(id) ? '#10b981' : '#94a3b8');

  return (
    <button
      type="button"
      onClick={onOpenModal}
      className="group relative bg-white rounded-xl border border-sky-200 hover:border-sky-400 shadow-sm hover:shadow-md transition-all p-2.5 text-left w-[184px] cursor-pointer"
      title="Click to enlarge Task topology diagram"
    >
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] font-bold text-sky-600">Task topology diagram</span>
        <span className="p-1 rounded-full bg-sky-50 text-sky-500 group-hover:bg-sky-500 group-hover:text-white transition-colors">
          <Maximize2 className="w-3 h-3" />
        </span>
      </div>

      <svg viewBox="0 0 220 120" className="w-full h-[82px]">
        {/* L1 & L2 Core dual link */}
        <line x1="65" y1="22" x2="155" y2="22" stroke={linkColor('L1')} strokeWidth="2" />
        <line x1="65" y1="29" x2="155" y2="29" stroke={linkColor('L2')} strokeWidth="2" />
        <ellipse cx="110" cy="25.5" rx="14" ry="8" fill="none" stroke="#0284c7" strokeWidth="1" strokeDasharray="2 2" />

        {/* L3, L4, L5, L6 Uplinks */}
        <line x1="60" y1="34" x2="60" y2="66" stroke={linkColor('L3')} strokeWidth="1.7" />
        <line x1="68" y1="34" x2="152" y2="66" stroke={linkColor('L4')} strokeWidth="1.7" />
        <line x1="152" y1="34" x2="68" y2="66" stroke={linkColor('L5')} strokeWidth="1.7" />
        <line x1="160" y1="34" x2="160" y2="66" stroke={linkColor('L6')} strokeWidth="1.7" />

        {/* L7..L10 Access links */}
        <line x1="54" y1="80" x2="36" y2="100" stroke={linkColor('L7')} strokeWidth="1.5" />
        <line x1="66" y1="80" x2="84" y2="100" stroke={linkColor('L8')} strokeWidth="1.5" />
        <line x1="154" y1="80" x2="136" y2="100" stroke={linkColor('L9')} strokeWidth="1.5" />
        <line x1="166" y1="80" x2="184" y2="100" stroke={linkColor('L10')} strokeWidth="1.5" />

        {/* Switches */}
        {[
          { x: 48, y: 15, label: 'Ad01' },
          { x: 148, y: 15, label: 'Ad02' },
          { x: 48, y: 64, label: 'Ae01' },
          { x: 148, y: 64, label: 'Ae02' },
        ].map((sw) => (
          <g key={sw.label}>
            <rect x={sw.x} y={sw.y} width="24" height="18" rx="4" fill="#1d8bf1" />
            <text x={sw.x + 12} y={sw.y + 12} textAnchor="middle" fill="#fff" fontSize="7.5" fontWeight="700">
              {sw.label}
            </text>
          </g>
        ))}

        {/* PCs */}
        {[
          { x: 36, label: 'PC1', c: '#2563eb' },
          { x: 84, label: 'PC2', c: '#0d9488' },
          { x: 136, label: 'PC3', c: '#2563eb' },
          { x: 184, label: 'PC4', c: '#0d9488' },
        ].map((pc) => (
          <g key={pc.label}>
            <rect x={pc.x - 11} y="98" width="22" height="14" rx="3" fill="#e0f2fe" stroke={pc.c} strokeWidth="1" />
            <text x={pc.x} y="108" textAnchor="middle" fill={pc.c} fontSize="7" fontWeight="700">
              {pc.label}
            </text>
          </g>
        ))}
      </svg>

      <div className="text-[10px] text-slate-400 text-center mt-0.5">
        {connectedLinkIds.size}/{REQUIRED_LINKS.length} links wired · Click to zoom
      </div>
    </button>
  );
};
