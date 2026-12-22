import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  FileText,
  GraduationCap,
  LogOut,
  Send,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import { computeSubmissionChecksum, evaluateExamCriteria } from '../../engine/examGrader';
import { formatSandboxCurrentConfig } from '../../engine/sandboxVrp';
import type { ExamSubmissionPackage } from '../../types/exam';
import { ModalDialog } from '../ModalDialog';

/**
 * 1) Entry dialog when student opens a .exam.json file or clicks a shared #exam=... link
 * 2) Live top bar during the exam (timer, strict No-Hints badge, task prompt, Submit button)
 * 3) Final Submission & Download Report modal
 */
export const StudentExamOverlay: React.FC = () => {
  const {
    devices,
    links,
    pendingExamToStart,
    setPendingExamToStart,
    activeExamSession,
    startStudentExam,
    exitStudentExam,
    showNotice,
  } = useSandbox();

  const [studentName, setStudentName] = useState('');
  const [studentGroup, setStudentGroup] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);

  useEffect(() => {
    if (!activeExamSession) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeExamSession]);

  const elapsedSeconds = activeExamSession
    ? Math.max(0, Math.floor((nowMs - activeExamSession.startedAt) / 1000))
    : 0;

  const remainingSeconds =
    activeExamSession && activeExamSession.exam.timeLimitMinutes > 0
      ? Math.max(0, activeExamSession.exam.timeLimitMinutes * 60 - elapsedSeconds)
      : null;

  const liveReport = useMemo(() => {
    if (!activeExamSession) return null;
    return evaluateExamCriteria(activeExamSession.exam.criteria, devices, links);
  }, [activeExamSession, devices, links]);

  const evalReport = submitModalOpen ? liveReport : null;

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const buildSubmission = (): ExamSubmissionPackage | null => {
    if (!activeExamSession) return null;
    const rep = evaluateExamCriteria(activeExamSession.exam.criteria, devices, links);
    const base: Omit<ExamSubmissionPackage, 'checksum'> = {
      version: 1,
      kind: 'ensp-exam-submission',
      exam: activeExamSession.exam,
      studentName: activeExamSession.studentName,
      studentGroup: activeExamSession.studentGroup,
      submittedAt: new Date().toISOString(),
      elapsedSeconds,
      devices,
      links,
      reportedScore: rep.totalEarned,
      reportedMaxScore: rep.totalPossible,
    };
    return {
      ...base,
      checksum: computeSubmissionChecksum(base),
    };
  };

  const handleDownloadSubmissionJson = () => {
    const sub = buildSubmission();
    if (!sub) return;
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
    if (!sub) return;
    const rep = evaluateExamCriteria(sub.exam.criteria, sub.devices, sub.links);
    const lines = [
      '========================================================================',
      `  ПРОТОКОЛ РУБЕЖНОГО КОНТРОЛЯ: ${sub.exam.title}`,
      '========================================================================',
      `Студент : ${sub.studentName}`,
      `Группа  : ${sub.studentGroup}`,
      `Дата    : ${new Date(sub.submittedAt).toLocaleString()}`,
      `Время   : ${formatTimer(sub.elapsedSeconds)}`,
      `Итог    : ${rep.totalEarned} / ${rep.totalPossible} (${rep.percent}%)`,
      `Хэш     : ${sub.checksum}`,
      '',
      '--- Проверка критериев ---',
      ...rep.results.map(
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

  return (
    <>
      {/* Live Student Exam Banner */}
      {activeExamSession && (
        <div className="mb-2 px-3.5 py-2 rounded-xl bg-gradient-to-r from-amber-50 via-orange-50 to-rose-50 border-2 border-amber-400 flex flex-wrap items-center justify-between gap-2 text-xs shadow-sm shrink-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white font-extrabold text-[10.5px] inline-flex items-center gap-1">
              <ShieldAlert className="w-3 h-3" />
              РУБЕЖКА · БЕЗ ПОДСКАЗОК
            </span>
            <span className="font-extrabold text-slate-900">{activeExamSession.exam.title}</span>
            <span className="text-slate-600 font-semibold">
              {activeExamSession.studentName} ({activeExamSession.studentGroup})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {liveReport && (
              <span
                className={`px-2.5 py-1 rounded-lg font-mono font-extrabold inline-flex items-center gap-1.5 border ${
                  liveReport.percent === 100
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-white text-[#1a84f0] border-sky-300'
                }`}
              >
                <span>Выполнено {liveReport.percent}%</span>
                <span className="opacity-80">
                  ({liveReport.passedCount}/{liveReport.totalCount})
                </span>
              </span>
            )}

            <span
              className={`px-2.5 py-1 rounded-lg font-mono font-bold inline-flex items-center gap-1 ${
                remainingSeconds !== null && remainingSeconds < 300
                  ? 'bg-rose-600 text-white'
                  : 'bg-white border border-amber-300 text-slate-800'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {remainingSeconds !== null ? `Осталось ${formatTimer(remainingSeconds)}` : formatTimer(elapsedSeconds)}
            </span>

            <button
              type="button"
              onClick={() => setTaskModalOpen(true)}
              className="px-3 py-1 rounded-lg bg-white border border-amber-400 hover:bg-amber-100 text-amber-900 font-bold inline-flex items-center gap-1 cursor-pointer"
            >
              <ClipboardList className="w-3.5 h-3.5" />
              Задание ({activeExamSession.exam.criteria.length})
            </button>

            <button
              type="button"
              onClick={() => setSubmitModalOpen(true)}
              className="px-3.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold inline-flex items-center gap-1 cursor-pointer shadow-xs"
            >
              <Send className="w-3.5 h-3.5" />
              Сдать рубежку
            </button>

            <button
              type="button"
              onClick={exitStudentExam}
              title="Выйти из режима рубежки"
              className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-100 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Modal 1: Student Identification Before Starting Exam */}
      <ModalDialog
        open={Boolean(pendingExamToStart)}
        onClose={() => setPendingExamToStart(null)}
        title={pendingExamToStart?.title || 'Рубежный контроль'}
        subtitle={`Автор: ${pendingExamToStart?.author || 'Преподаватель'} · Режим: Без подсказок`}
        maxWidthClass="max-w-lg"
      >
        {pendingExamToStart && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              startStudentExam(pendingExamToStart, studentName, studentGroup);
            }}
            className="flex flex-col gap-3.5 text-xs"
          >
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-slate-700 leading-relaxed">
              <div className="font-bold text-amber-900 mb-1 flex items-center gap-1.5">
                <GraduationCap className="w-4 h-4" />
                Описание задания:
              </div>
              <p>{pendingExamToStart.description}</p>
              <div className="mt-2 text-[11px] font-semibold text-rose-700">
                • Подсказки и шпаргалки команд отключены.
                {pendingExamToStart.timeLimitMinutes > 0 && ` • Лимит времени: ${pendingExamToStart.timeLimitMinutes} мин.`}
                {` • Критериев проверки: ${pendingExamToStart.criteria.length}.`}
              </div>
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Ваше ФИО *</label>
              <input
                type="text"
                required
                autoFocus
                value={studentName}
                onChange={(e) => setStudentName(e.target.value)}
                placeholder="Например: Иванов Иван"
                className="w-full px-3 py-2 rounded-xl border border-sky-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>

            <div>
              <label className="block font-bold text-slate-700 mb-1">Группа *</label>
              <input
                type="text"
                required
                value={studentGroup}
                onChange={(e) => setStudentGroup(e.target.value)}
                placeholder="Например: ИС-21"
                className="w-full px-3 py-2 rounded-xl border border-sky-300 text-sm focus:outline-none focus:ring-2 focus:ring-sky-400"
              />
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingExamToStart(null)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-slate-600 font-bold cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold cursor-pointer"
              >
                Начать рубежку
              </button>
            </div>
          </form>
        )}
      </ModalDialog>

      {/* Modal 2: Task Requirements (Strictly NO CLI Command Hints!) */}
      <ModalDialog
        open={taskModalOpen && Boolean(activeExamSession)}
        onClose={() => setTaskModalOpen(false)}
        title={activeExamSession?.exam.title || 'Задание'}
        subtitle="Условия рубежного контроля (режим без подсказок)"
        maxWidthClass="max-w-2xl"
      >
        {activeExamSession && (
          <div className="flex flex-col gap-3 text-xs">
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-slate-700 leading-relaxed">
              {activeExamSession.exam.description}
            </div>
            <div className="font-bold text-slate-800">Требования (критерии оценивания):</div>
            <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {activeExamSession.exam.criteria.map((c, idx) => (
                <li key={c.id} className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white">
                  <span className="font-semibold text-slate-800">
                    {idx + 1}. {c.title}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 font-mono font-bold shrink-0">
                    {c.points} б.
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </ModalDialog>

      {/* Modal 3: Final Exam Submission & Download Package */}
      <ModalDialog
        open={submitModalOpen && Boolean(activeExamSession) && Boolean(evalReport)}
        onClose={() => setSubmitModalOpen(false)}
        title="Сдача рубежного контроля"
        subtitle={`${activeExamSession?.studentName} (${activeExamSession?.studentGroup}) · ${activeExamSession?.exam.title}`}
        maxWidthClass="max-w-2xl"
        footer={
          <>
            <button
              type="button"
              onClick={handleDownloadTxtReport}
              className="px-3.5 py-2 rounded-xl border border-sky-300 bg-white hover:bg-sky-50 text-sky-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              Скачать отчёт (.txt)
            </button>
            <button
              type="button"
              onClick={handleDownloadSubmissionJson}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Download className="w-4 h-4" />
              Скачать файл сдачи (.submission.json)
            </button>
          </>
        }
      >
        {evalReport && activeExamSession && (
          <div className="flex flex-col gap-3.5 text-xs">
            <div className="rounded-xl bg-gradient-to-r from-[#1a84f0] to-emerald-600 text-white p-4 flex items-center justify-between">
              <div>
                <div className="text-sky-100 font-semibold">Предварительный результат</div>
                <div className="text-3xl font-extrabold mt-0.5">
                  {evalReport.totalEarned} / {evalReport.totalPossible} ({evalReport.percent}%)
                </div>
                <div className="text-sky-100 text-[11px] mt-0.5">
                  Выполнено {evalReport.passedCount} из {evalReport.totalCount} пунктов · Затрачено {formatTimer(elapsedSeconds)}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-60 overflow-y-auto lab-scroll">
              {evalReport.results.map((r, i) => (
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

            <p className="text-[11px] text-slate-500">
              Скачайте файл <strong>.submission.json</strong> и отправьте его преподавателю — преподаватель сможет загрузить его в раздел <strong>«Рубежка → Проверить работу студента»</strong> и увидеть все ваши конфиги и топологию.
            </p>
          </div>
        )}
      </ModalDialog>
    </>
  );
};
