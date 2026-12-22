import React, { useMemo } from 'react';
import {
  Cable,
  CheckCircle2,
  Circle,
  ClipboardList,
  Hand,
  MousePointer2,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import { evaluateExamCriteria } from '../../engine/examGrader';
import type { SandboxTool } from '../../types/sandbox';

/**
 * Left-side Student Progress & Task Checklist panel shown during an active teacher-created exam:
 * - Real-time completion percentage (Completed X% · Y/Z pts) updated after every CLI command or cable!
 * - Teacher's task description and list of criteria with live PASS/pending status (strictly NO command hints!).
 * - Minimal cabling/selection tools so the student can connect cables (if required), pan, and click devices,
 *   without teacher palette / template / device-creation clutter.
 */
export const StudentExamSidebar: React.FC = () => {
  const {
    activeExamSession,
    devices,
    links,
    tool,
    setTool,
    setPendingPort,
  } = useSandbox();

  const report = useMemo(() => {
    if (!activeExamSession) return null;
    return evaluateExamCriteria(activeExamSession.exam.criteria, devices, links);
  }, [activeExamSession, devices, links]);

  if (!activeExamSession || !report) return null;

  const { exam } = activeExamSession;

  const studentTools: { id: SandboxTool; label: string; icon: React.ReactNode; activeClass: string }[] = [
    { id: 'select', label: 'Select / PC', icon: <MousePointer2 className="w-3.5 h-3.5" />, activeClass: 'bg-[#1a84f0] text-white border-[#1a84f0]' },
    { id: 'pan', label: 'Pan View', icon: <Hand className="w-3.5 h-3.5" />, activeClass: 'bg-indigo-600 text-white border-indigo-600' },
    { id: 'copper', label: 'Copper GE', icon: <Cable className="w-3.5 h-3.5" />, activeClass: 'bg-sky-600 text-white border-sky-600' },
    { id: 'console', label: 'RS-232 Con', icon: <Cable className="w-3.5 h-3.5" />, activeClass: 'bg-emerald-600 text-white border-emerald-600' },
    ...(exam.stripCables
      ? [{ id: 'delete' as const, label: 'Unplug', icon: <Trash2 className="w-3.5 h-3.5" />, activeClass: 'bg-rose-600 text-white border-rose-600' }]
      : []),
  ];

  return (
    <aside className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-3 flex flex-col gap-3 overflow-y-auto lab-scroll min-w-0">
      {/* Live Percentage Progress Card */}
      <div className="rounded-xl bg-gradient-to-br from-[#1a84f0] to-[#0f6cd0] text-white p-3 shadow-sm">
        <div className="flex items-center justify-between text-[10.5px] font-bold text-sky-100 uppercase tracking-wider">
          <span>Прогресс рубежки</span>
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/90 text-white text-[9.5px]">
            <ShieldAlert className="w-2.5 h-2.5" />
            БЕЗ ПОДСКАЗОК
          </span>
        </div>

        <div className="flex items-baseline justify-between mt-1.5">
          <div className="text-3xl font-extrabold leading-none">{report.percent}%</div>
          <div className="text-xs font-mono font-bold text-sky-100">
            {report.totalEarned}/{report.totalPossible} б. · {report.passedCount}/{report.totalCount}
          </div>
        </div>

        <div className="w-full h-2.5 rounded-full bg-white/25 overflow-hidden mt-2.5">
          <div
            className="h-full bg-emerald-400 transition-all duration-300 rounded-full"
            style={{ width: `${report.percent}%` }}
          />
        </div>
      </div>

      {/* Teacher Task Description */}
      <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-2.5 text-xs">
        <div className="font-extrabold text-slate-800 flex items-center gap-1.5 mb-1">
          <ClipboardList className="w-3.5 h-3.5 text-[#1a84f0] shrink-0" />
          <span className="truncate">{exam.title}</span>
        </div>
        <p className="text-[11px] text-slate-600 leading-relaxed">{exam.description}</p>
      </div>

      {/* Live Teacher Criteria Checklist (NO CLI hints!) */}
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="text-[11px] font-extrabold text-[#1a84f0] uppercase tracking-wider mb-1.5">
          Задания и критерии ({report.passedCount}/{report.totalCount})
        </div>

        <div className="flex-1 overflow-y-auto lab-scroll divide-y divide-slate-100 border border-sky-200/80 rounded-xl bg-white">
          {report.results.map((r, idx) => {
            const pctWeight =
              report.totalPossible > 0
                ? Math.round((r.criterion.points / report.totalPossible) * 100)
                : 0;
            return (
              <div
                key={r.criterion.id}
                className={`px-2.5 py-2 flex items-start gap-2 text-[11.5px] transition-colors ${
                  r.passed ? 'bg-emerald-50/70' : ''
                }`}
              >
                {r.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-300 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div
                    className={`font-semibold leading-snug ${
                      r.passed ? 'text-emerald-900' : 'text-slate-700'
                    }`}
                  >
                    {idx + 1}. {r.criterion.title}
                  </div>
                  <div className="flex items-center justify-between mt-1 text-[10px] font-mono">
                    <span className={r.passed ? 'text-emerald-600 font-bold' : 'text-slate-400'}>
                      {r.passed ? 'Выполнено' : 'Ожидает настройки'}
                    </span>
                    <span className="px-1.5 py-0.2 rounded bg-sky-50 text-sky-700 font-bold">
                      +{pctWeight}%
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Compact Student Tools (Select / Pan / Copper / Console) */}
      <div className="pt-2 border-t border-sky-100 shrink-0">
        <div className="text-[10.5px] font-extrabold text-slate-500 uppercase tracking-wider mb-1.5">
          Инструменты студента
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {studentTools.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTool(t.id);
                setPendingPort(null);
              }}
              className={`px-2 py-1.5 rounded-lg border text-[10.5px] font-bold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                tool === t.id
                  ? t.activeClass + ' shadow-xs'
                  : 'bg-white border-slate-200 text-slate-600 hover:border-sky-300'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
};
