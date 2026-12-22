import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cable,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Download,
  FileText,
  Globe,
  Hand,
  LayoutGrid,
  LogOut,
  MousePointer2,
  PowerOff,
  RotateCcw,
  Save,
  Send,
  Server,
  ShieldAlert,
  Terminal,
  Trash2,
  Unplug,
  XCircle,
} from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import { computeSubmissionChecksum, evaluateExamCriteria } from '../../engine/examGrader';
import { isSwitchKind } from '../../engine/sandboxEngine';
import { formatSandboxCurrentConfig, getSandboxCliPrompt } from '../../engine/sandboxVrp';
import type { ExamSubmissionPackage } from '../../types/exam';
import type { SandboxTool } from '../../types/sandbox';
import { ModalDialog } from '../ModalDialog';
import { ThemeSwitcher } from '../ThemeSwitcher';
import { SandboxPcModal } from '../sandbox/SandboxPcModal';
import { SandboxPhysicalRack } from '../sandbox/SandboxPhysicalRack';
import { SandboxTopologyCanvas } from '../sandbox/SandboxTopologyCanvas';

/**
 * Exact 2-column Student Exam ("Рубежка") view matching the reference layout:
 * - Left card: Teacher's Topology on top + [Task Progress (%)] and [Criteria Check] side-by-side at bottom.
 * - Right card: CLI Configuration with device tabs + clean no-hints terminal + Teacher's task text + Action buttons.
 */
export const StudentExamView: React.FC = () => {
  const {
    devices,
    links,
    tool,
    setTool,
    subView,
    setSubView,
    setPendingPort,
    consoleTargetDevice,
    consoleLines,
    plugConsoleToDevice,
    unplugConsole,
    runConsoleCommand,
    returnConsoleToUserView,
    clearConsoleScreen,
    activeExamSession,
    startStudentExam,
    exitStudentExam,
    saveSandbox,
    notice,
    showNotice,
  } = useSandbox();

  const [pcModalId, setPcModalId] = useState<string | null>(null);
  const [tasksModalOpen, setTasksModalOpen] = useState(false);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [nowMs, setNowMs] = useState(Date.now());

  // Terminal local input state (strictly NO hints, NO quick commands, NO placeholder hints)
  const [input, setInput] = useState('');
  const [histIdx, setHistIdx] = useState(-1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    setHistIdx(-1);
    if (consoleTargetDevice?.poweredOn) inputRef.current?.focus();
  }, [consoleTargetDevice?.id, consoleTargetDevice?.poweredOn]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [consoleLines.length]);

  const manageableDevices = useMemo(
    () => devices.filter((d) => isSwitchKind(d.kind) || d.kind === 'router'),
    [devices]
  );

  // Live percentage & criteria evaluation recalculated after every CLI command or cable!
  const report = useMemo(() => {
    if (!activeExamSession) return null;
    return evaluateExamCriteria(activeExamSession.exam.criteria, devices, links);
  }, [activeExamSession, devices, links]);

  if (!activeExamSession || !report) return null;

  const { exam, studentName, studentGroup, startedAt } = activeExamSession;
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  const remainingSeconds =
    exam.timeLimitMinutes > 0 ? Math.max(0, exam.timeLimitMinutes * 60 - elapsedSeconds) : null;

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const prompt = consoleTargetDevice ? getSandboxCliPrompt(consoleTargetDevice) : '';

  const handleSubmitCmd = (e: React.FormEvent) => {
    e.preventDefault();
    runConsoleCommand(input);
    setInput('');
    setHistIdx(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!consoleTargetDevice) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      setInput('');
      returnConsoleToUserView();
      return;
    }
    const history = consoleTargetDevice.cliHistory;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (history.length === 0) return;
      const next = histIdx === -1 ? history.length - 1 : Math.max(0, histIdx - 1);
      setHistIdx(next);
      setInput(history[next]);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (histIdx === -1) return;
      if (histIdx >= history.length - 1) {
        setHistIdx(-1);
        setInput('');
      } else {
        const next = histIdx + 1;
        setHistIdx(next);
        setInput(history[next]);
      }
    }
  };

  const buildSubmission = (): ExamSubmissionPackage => {
    const base: Omit<ExamSubmissionPackage, 'checksum'> = {
      version: 1,
      kind: 'ensp-exam-submission',
      exam,
      studentName,
      studentGroup,
      submittedAt: new Date().toISOString(),
      elapsedSeconds,
      devices,
      links,
      reportedScore: report.totalEarned,
      reportedMaxScore: report.totalPossible,
    };
    return { ...base, checksum: computeSubmissionChecksum(base) };
  };

  const handleDownloadSubmissionJson = () => {
    const sub = buildSubmission();
    const safeName = `${sub.studentGroup}_${sub.studentName}`.replace(/[^\wа-яА-ЯёЁ-]+/g, '_');
    const blob = new Blob([JSON.stringify(sub, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.submission.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showNotice('success', 'Файл сдачи (.submission.json) скачан — отправьте его преподавателю!');
  };

  const handleDownloadTxtReport = () => {
    const sub = buildSubmission();
    const lines = [
      '========================================================================',
      `  ПРОТОКОЛ РУБЕЖНОГО КОНТРОЛЯ: ${sub.exam.title}`,
      '========================================================================',
      `Студент : ${sub.studentName}`,
      `Группа  : ${sub.studentGroup}`,
      `Время   : ${formatTimer(sub.elapsedSeconds)}`,
      `Итог    : ${report.totalEarned} / ${report.totalPossible} (${report.percent}%)`,
      `Хэш     : ${sub.checksum}`,
      '',
      '--- Проверка критериев ---',
      ...report.results.map(
        (r, i) => `  [${r.passed ? 'PASS' : 'FAIL'}] ${i + 1}. ${r.criterion.title} (${r.earnedPoints}/${r.criterion.points}) — ${r.detail}`
      ),
      '',
      '--- Конфигурации устройств ---',
      ...sub.devices
        .filter((d) => d.kind !== 'pc' && d.kind !== 'notebook')
        .map((d) => `\n===== ${d.name} =====\n${formatSandboxCurrentConfig(d)}`),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sub.studentGroup}_${sub.studentName}_report.txt`.replace(/[^\wа-яА-ЯёЁ.-]+/g, '_');
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const quickTools: { id: SandboxTool; label: string; icon: React.ReactNode }[] = [
    { id: 'select', label: 'Select', icon: <MousePointer2 className="w-3.5 h-3.5" /> },
    { id: 'pan', label: 'Pan', icon: <Hand className="w-3.5 h-3.5" /> },
    { id: 'copper', label: 'Cable', icon: <Cable className="w-3.5 h-3.5" /> },
    { id: 'console', label: 'Console', icon: <Cable className="w-3.5 h-3.5" /> },
    ...(exam.stripCables ? [{ id: 'delete' as const, label: 'Unplug', icon: <Trash2 className="w-3.5 h-3.5" /> }] : []),
  ];

  return (
    <div className="w-full min-h-screen xl:h-screen xl:overflow-hidden flex flex-col px-3.5 py-2.5">
      {/* Header Row */}
      <header className="app-header-bar flex flex-wrap items-center justify-between gap-2 mb-2.5 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1 rounded-full bg-rose-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs">
            <ShieldAlert className="w-3.5 h-3.5" />
            РУБЕЖКА · БЕЗ ПОДСКАЗОК
          </span>
          <ThemeSwitcher />
        </div>

        <div className="theme-pill bg-white px-6 py-1.5 rounded-full border border-sky-200 shadow-sm flex items-center gap-2 text-sm sm:text-base font-extrabold">
          <span className="text-slate-800">{exam.title}</span>
          <span className="text-slate-400">·</span>
          <span className="text-[#1a84f0] text-xs sm:text-sm font-bold">
            {studentName} ({studentGroup})
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1.5 rounded-full font-mono text-xs font-bold inline-flex items-center gap-1.5 border shadow-xs ${
              remainingSeconds !== null && remainingSeconds < 300
                ? 'bg-rose-600 text-white border-rose-600'
                : 'bg-white text-slate-700 border-sky-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            {remainingSeconds !== null ? formatTimer(remainingSeconds) : formatTimer(elapsedSeconds)}
          </span>
          <button
            type="button"
            onClick={exitStudentExam}
            className="theme-btn-subtle px-3 py-1.5 rounded-full bg-white border border-sky-300 hover:bg-rose-50 hover:text-rose-600 hover:border-rose-300 text-slate-600 text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-xs"
          >
            <LogOut className="w-3.5 h-3.5" />
            Выход
          </button>
        </div>
      </header>

      {notice && (
        <div
          className={`mb-2 px-3.5 py-1.5 rounded-xl border text-xs font-semibold shrink-0 ${
            notice.kind === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
              : notice.kind === 'error'
                ? 'bg-rose-50 border-rose-300 text-rose-800'
                : notice.kind === 'warning'
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-sky-50 border-sky-300 text-sky-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* EXACT 2-COLUMN LAYOUT MATCHING REFERENCE SCREENSHOT:
          Left: Teacher Topology (top) + Task Progress % & Criteria Check (bottom)
          Right: CLI Configuration (device tabs + no-hints CLI + task description + action buttons) */}
      <main className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-[minmax(480px,50%)_1fr] gap-3.5 items-stretch">
        {/* LEFT COLUMN */}
        <section className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-3.5 flex flex-col gap-3 min-h-0 min-w-0">
          {/* Top Header + View/Tool Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b-2 border-[#7ec0f8]/70 shrink-0">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#1a84f0]" />
              <h2 className="text-sm font-bold text-[#1a84f0]">Network Topology & Port Status</h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Compact student tools */}
              <div className="inline-flex items-center rounded-full bg-sky-50 p-0.5 border border-sky-200 text-[11px] font-bold">
                {quickTools.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => { setTool(t.id); setPendingPort(null); }}
                    className={`px-2 py-0.5 rounded-full inline-flex items-center gap-1 transition-colors cursor-pointer ${
                      tool === t.id ? 'bg-[#1a84f0] text-white' : 'text-slate-600 hover:text-sky-700'
                    }`}
                  >
                    {t.icon}
                    <span>{t.label}</span>
                  </button>
                ))}
              </div>

              {/* Topology vs Physical Rack toggle */}
              <div className="inline-flex items-center rounded-full bg-sky-50 p-0.5 border border-sky-200 text-[11px] font-bold">
                <button
                  type="button"
                  onClick={() => setSubView('canvas')}
                  className={`px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 cursor-pointer ${
                    subView === 'canvas' ? 'bg-[#1a84f0] text-white' : 'text-slate-600'
                  }`}
                >
                  <LayoutGrid className="w-3 h-3" />
                  Schema
                </button>
                <button
                  type="button"
                  onClick={() => setSubView('rack')}
                  className={`px-2.5 py-0.5 rounded-full inline-flex items-center gap-1 cursor-pointer ${
                    subView === 'rack' ? 'bg-[#1a84f0] text-white' : 'text-slate-600'
                  }`}
                >
                  <Server className="w-3 h-3" />
                  Rack
                </button>
              </div>
            </div>
          </div>

          {/* Teacher's Interactive Topology Area */}
          <div className="flex-1 min-h-[280px] flex flex-col min-w-0 overflow-hidden">
            {subView === 'canvas' ? (
              <SandboxTopologyCanvas onOpenPcModal={(id) => setPcModalId(id)} />
            ) : (
              <div className="flex-1 overflow-y-auto lab-scroll">
                <SandboxPhysicalRack />
              </div>
            )}
          </div>

          {/* BOTTOM 2 SUB-CARDS UNDER TOPOLOGY (1-to-1 like reference screenshot!):
              Left: Task Progress (%) · Right: Criteria Check (live pass/dash) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 shrink-0">
            {/* Task Progress Card */}
            <div className="rounded-xl border border-[#8bc4f9] bg-sky-50/35 p-3.5 flex flex-col justify-between gap-2.5">
              <div>
                <h3 className="text-xs font-bold text-[#1a84f0] mb-2">Task Progress</h3>
                <button
                  type="button"
                  onClick={() => setTasksModalOpen(true)}
                  className="px-3.5 py-1.5 rounded-full bg-gradient-to-r from-[#1e8df5] to-[#1275dc] hover:brightness-105 text-white text-xs font-bold inline-flex items-center gap-1 shadow-xs transition-all cursor-pointer"
                >
                  <span>Click to view the task list</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div>
                <div className="w-full h-2.5 rounded-full bg-sky-100 overflow-hidden mb-1.5">
                  <div
                    className="h-full bg-gradient-to-r from-[#1a84f0] to-emerald-500 transition-all duration-300"
                    style={{ width: `${report.percent}%` }}
                  />
                </div>
                <div className="text-xs text-slate-600 font-medium">
                  Completed <strong className="text-slate-900 text-sm">{report.percent}%</strong> ·{' '}
                  <span className="font-mono font-bold text-slate-700">
                    {report.passedCount}/{report.totalCount}
                  </span>{' '}
                  <span className="text-[11px] text-slate-500">
                    ({report.totalEarned}/{report.totalPossible} б.)
                  </span>
                </div>
              </div>
            </div>

            {/* Criteria Check Card */}
            <div className="rounded-xl border border-[#8bc4f9] bg-sky-50/35 p-3.5 flex flex-col">
              <h3 className="text-xs font-bold text-[#1a84f0] mb-2">Criteria Check</h3>
              <ul className="space-y-1.5 text-xs max-h-[118px] overflow-y-auto lab-scroll pr-1">
                {report.results.map((r) => (
                  <li key={r.criterion.id} className="flex items-center justify-between gap-2">
                    <span className="text-slate-700 leading-tight truncate" title={r.criterion.title}>
                      {r.criterion.title}
                    </span>
                    {r.passed ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[10.5px] shrink-0">
                        <CheckCircle2 className="w-3 h-3" />
                        Pass
                      </span>
                    ) : (
                      <span className="text-slate-400 font-mono text-xs shrink-0">—</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* RIGHT COLUMN: CLI CONFIGURATION (Zero hints!) */}
        <section className="theme-card bg-white rounded-2xl border-2 border-[#7ec0f8] shadow-md p-3.5 flex flex-col gap-3 min-h-0 min-w-0">
          {/* Header */}
          <div className="flex items-center justify-between gap-2 pb-2 border-b-2 border-[#7ec0f8]/70 shrink-0">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#1a84f0]" />
              <h2 className="text-sm font-bold text-[#1a84f0]">CLI Configuration</h2>
            </div>

            <div className="flex items-center gap-2 text-xs">
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold text-[11px]">
                {consoleTargetDevice ? `Console: ${consoleTargetDevice.name}` : 'Console: Unplugged'}
              </span>
              {consoleTargetDevice && (
                <button
                  type="button"
                  onClick={unplugConsole}
                  title="Unplug console cable"
                  className="text-rose-500 hover:text-rose-700 cursor-pointer"
                >
                  <Unplug className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={clearConsoleScreen}
                title="Clear terminal"
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Device Tabs (matching screenshot's blue oval device tabs — clicking plugs RS-232 console cable to that device!) */}
          <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-2.5 flex flex-col gap-2 shrink-0">
            <div className="flex flex-wrap gap-2">
              {manageableDevices.map((dev) => {
                const isActive = consoleTargetDevice?.id === dev.id;
                return (
                  <button
                    key={dev.id}
                    type="button"
                    onClick={() => plugConsoleToDevice(dev.id)}
                    className={`flex-1 min-w-[78px] py-1.5 px-3 rounded-full text-xs font-extrabold border transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[#1a84f0] border-[#1a84f0] text-white shadow-sm'
                        : 'bg-white border-sky-300 text-[#1a84f0] hover:bg-sky-50'
                    }`}
                  >
                    {dev.name}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-600 px-0.5">
              <span className="font-semibold">
                Completed: <strong className="text-[#1a84f0]">{report.percent}%</strong> ({report.passedCount}/{report.totalCount})
              </span>
              <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-700 font-extrabold">
                Exam Mode · Без подсказок
              </span>
            </div>
          </div>

          {/* Pure Black / Clean VRP Terminal — ZERO hints! */}
          <div
            ref={scrollRef}
            onClick={() => inputRef.current?.focus()}
            className="flex-1 min-h-[260px] overflow-y-auto lab-scroll rounded-xl border border-slate-700 bg-[#0b0d0e] px-4 py-3 font-mono text-[12.5px] leading-relaxed text-slate-100 cursor-text"
          >
            {consoleLines.map((line) => {
              const cls =
                line.type === 'error'
                  ? 'text-rose-400'
                  : line.type === 'success'
                    ? 'text-emerald-400'
                    : line.type === 'system'
                      ? 'text-emerald-400 font-bold'
                      : line.type === 'command'
                        ? 'text-white font-semibold'
                        : 'text-slate-200';
              return (
                <pre key={line.id} className={`whitespace-pre-wrap break-words font-mono m-0 ${cls}`}>
                  {line.text}
                </pre>
              );
            })}

            {!consoleTargetDevice ? (
              <div className="mt-3 text-slate-400 text-xs">
                No console cable attached. Select a switch/router tab above or connect the Console cable.
              </div>
            ) : !consoleTargetDevice.poweredOn ? (
              <div className="mt-3 text-amber-400 text-xs inline-flex items-center gap-1.5">
                <PowerOff className="w-3.5 h-3.5" />
                {consoleTargetDevice.name} is powered OFF.
              </div>
            ) : (
              <form onSubmit={handleSubmitCmd} className="flex items-center gap-1 mt-1">
                <span className="text-emerald-400 font-bold shrink-0">{prompt}</span>
                <input
                  ref={inputRef}
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label="VRP CLI command input"
                  className="flex-1 bg-transparent border-none outline-none text-white font-mono text-[12.5px]"
                />
              </form>
            )}
          </div>

          {/* Teacher's Task Statement Box (NO hints!) */}
          <div className="rounded-xl border border-[#8bc4f9] bg-sky-50/40 px-3.5 py-2.5 text-xs leading-relaxed shrink-0">
            <p className="text-slate-700">
              <strong className="text-slate-900">Задание:</strong> {exam.description}
            </p>
          </div>

          {/* Bottom 4 Action Buttons (matching screenshot — NO Tips!) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTasksModalOpen(true)}
              className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
            >
              <ClipboardCheck className="w-3.5 h-3.5 shrink-0" />
              <span>Задания</span>
            </button>

            <button
              type="button"
              onClick={() => setSubmitModalOpen(true)}
              className="py-2 px-2 rounded-xl bg-gradient-to-b from-emerald-500 to-emerald-600 hover:brightness-105 text-white text-xs font-extrabold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Send className="w-3.5 h-3.5 shrink-0" />
              <span>Сдать рубежку</span>
            </button>

            <button
              type="button"
              onClick={saveSandbox}
              className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Save className="w-3.5 h-3.5 shrink-0" />
              <span>Сохранить</span>
            </button>

            <button
              type="button"
              onClick={() => setResetModalOpen(true)}
              className="py-2 px-2 rounded-xl bg-gradient-to-b from-[#2b97f8] to-[#1379e6] hover:brightness-105 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>Сброс</span>
            </button>
          </div>
        </section>
      </main>

      {/* PC IP / DHCP / Ping Modal */}
      <SandboxPcModal open={pcModalId !== null} deviceId={pcModalId} onClose={() => setPcModalId(null)} />

      {/* Task List Modal (NO hints!) */}
      <ModalDialog
        open={tasksModalOpen}
        onClose={() => setTasksModalOpen(false)}
        title={`${exam.title} (${report.percent}% · ${report.passedCount}/${report.totalCount})`}
        subtitle="Список заданий и критериев оценивания (без подсказок)"
        maxWidthClass="max-w-2xl"
      >
        <div className="flex flex-col gap-3 text-xs">
          <div className="w-full h-2.5 rounded-full bg-sky-100 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-[#1a84f0] to-emerald-500 transition-all"
              style={{ width: `${report.percent}%` }}
            />
          </div>
          <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-slate-700 leading-relaxed">
            {exam.description}
          </div>
          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
            {report.results.map((r, i) => (
              <div
                key={r.criterion.id}
                className={`px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                  r.passed ? 'bg-emerald-50/70' : 'bg-white'
                }`}
              >
                <div className="flex items-center gap-2">
                  {r.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <XCircle className="w-4 h-4 text-slate-300 shrink-0" />
                  )}
                  <span className="font-semibold text-slate-800">
                    {i + 1}. {r.criterion.title}
                  </span>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 font-mono font-bold shrink-0">
                  {r.earnedPoints}/{r.criterion.points} б.
                </span>
              </div>
            ))}
          </div>
        </div>
      </ModalDialog>

      {/* Final Submission Modal */}
      <ModalDialog
        open={submitModalOpen}
        onClose={() => setSubmitModalOpen(false)}
        title="Сдача рубежного контроля"
        subtitle={`${studentName} (${studentGroup}) · ${exam.title}`}
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={handleDownloadTxtReport}
              className="px-3.5 py-2 rounded-xl border border-sky-300 bg-white hover:bg-sky-50 text-sky-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Отчёт (.txt)
            </button>
            <button
              type="button"
              onClick={handleDownloadSubmissionJson}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Download className="w-4 h-4" />
              Скачать сдачу (.submission.json)
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-3 text-xs">
          <div className="rounded-xl bg-gradient-to-r from-[#1a84f0] to-emerald-600 text-white p-4">
            <div className="text-sky-100 font-semibold">Итоговый результат</div>
            <div className="text-3xl font-extrabold mt-0.5">
              {report.percent}% ({report.totalEarned}/{report.totalPossible} б.)
            </div>
            <div className="text-sky-100 text-[11px] mt-0.5">
              Выполнено {report.passedCount} из {report.totalCount} критериев · Время {formatTimer(elapsedSeconds)}
            </div>
          </div>

          <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-60 overflow-y-auto lab-scroll">
            {report.results.map((r, i) => (
              <div
                key={r.criterion.id}
                className={`px-3 py-2 flex items-start justify-between gap-2 ${
                  r.passed ? 'bg-emerald-50/50' : 'bg-rose-50/40'
                }`}
              >
                <div className="flex items-start gap-2">
                  {r.passed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  ) : (
                    <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <div className="font-bold text-slate-800">
                      {i + 1}. {r.criterion.title}
                    </div>
                    <div className="text-[11px] font-mono text-slate-600">{r.detail}</div>
                  </div>
                </div>
                <span className="font-mono font-bold shrink-0">
                  {r.earnedPoints}/{r.criterion.points}
                </span>
              </div>
            ))}
          </div>
        </div>
      </ModalDialog>

      {/* Reset Confirmation Modal */}
      <ModalDialog
        open={resetModalOpen}
        onClose={() => setResetModalOpen(false)}
        title="Сбросить настройки рубежки?"
        subtitle="Все ваши команды на устройствах вернутся к исходному состоянию рубежки."
        maxWidthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              autoFocus
              onClick={() => setResetModalOpen(false)}
              className="px-4 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => {
                startStudentExam(exam, studentName, studentGroup);
                setResetModalOpen(false);
              }}
              className="px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
            >
              Сбросить
            </button>
          </>
        }
      >
        <p className="text-xs text-slate-600">
          Вы уверены, что хотите очистить все введённые настройки и начать рубежку заново?
        </p>
      </ModalDialog>
    </div>
  );
};
