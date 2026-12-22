import React, { useMemo, useRef, useState } from 'react';
import {
  Award,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  Eye,
  GraduationCap,
  Link2,
  Play,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useSandbox } from '../../context/SandboxContext';
import {
  computeSubmissionChecksum,
  encodeExamToUrlHash,
  evaluateExamCriteria,
  extractCriteriaFromReference,
  stripDeviceConfigsForStudent,
} from '../../engine/examGrader';
import { formatSandboxCurrentConfig } from '../../engine/sandboxVrp';
import type {
  CustomExamPackage,
  ExamCriterion,
  ExamCriterionType,
  ExamSubmissionPackage,
} from '../../types/exam';
import { ModalDialog } from '../ModalDialog';

interface ExamBuilderModalProps {
  open: boolean;
  onClose: () => void;
}

const CRITERION_TYPE_LABELS: Record<ExamCriterionType, string> = {
  vlan: 'VLAN создан на коммутаторе',
  'port-access': 'Access-порт (VLAN)',
  'port-trunk': 'Trunk-порт (разрешённые VLAN)',
  'eth-trunk': 'Eth-Trunk (LACP) UP',
  'mstp-region': 'Единый MSTP-регион активирован',
  'mstp-root': 'MSTP Root Bridge (Primary / Secondary)',
  'interface-ip': 'IP-адрес интерфейса / Vlanif',
  'dhcp-server': 'DHCP-сервер активен и выдаёт IP',
  'ospf-neighbor': 'OSPF соседство (Full)',
  'static-route': 'Статический маршрут (ip route-static)',
  vrrp: 'VRRP виртуальный шлюз',
  acl: 'ACL создан и применён',
  'ping-pass': 'Сквозной Ping ПРОХОДИТ (PASS)',
  'ping-fail': 'Изоляция: Ping НЕ проходит (BLOCKED)',
};

export const ExamBuilderModal: React.FC<ExamBuilderModalProps> = ({ open, onClose }) => {
  const {
    devices,
    links,
    setPendingExamToStart,
    loadInspectionTopology,
    showNotice,
  } = useSandbox();

  const [tab, setTab] = useState<'create' | 'grade'>('create');

  // Teacher Exam Builder State
  const [title, setTitle] = useState('Рубежный контроль №1 · Настройка сети Huawei');
  const [description, setDescription] = useState(
    'Выполните настройку устройств согласно топологии без подсказок: создайте VLAN, настройте маршрутизацию / DHCP / STP и проверьте связность между хостами.'
  );
  const [author, setAuthor] = useState('Преподаватель');
  const [timeLimitMinutes, setTimeLimitMinutes] = useState(45);
  const [stripConfigs, setStripConfigs] = useState(true);
  const [stripCables, setStripCables] = useState(false);
  const [resetPcIps, setResetPcIps] = useState(false);
  const [criteria, setCriteria] = useState<ExamCriterion[]>([
    {
      id: 'c-init-1',
      title: 'Проверить связность PC1 → PC2',
      points: 100,
      type: 'ping-pass',
      deviceName: 'PC1',
      ip: '192.168.20.1',
    },
  ]);

  // Add Criterion Quick Form
  const [newType, setNewType] = useState<ExamCriterionType>('vlan');
  const [newTitle, setNewTitle] = useState('');
  const [newPoints, setNewPoints] = useState(10);
  const [newDevice, setNewDevice] = useState(devices[0]?.name || 'SW1');
  const [newPort, setNewPort] = useState('G0/0/1');
  const [newVlans, setNewVlans] = useState('10 20');
  const [newIp, setNewIp] = useState('192.168.10.254');
  const [newPrefix, setNewPrefix] = useState(24);
  const [newInst, setNewInst] = useState(1);
  const [newRole, setNewRole] = useState<'primary' | 'secondary'>('primary');

  // Student Submission Grader State
  const [loadedSubmission, setLoadedSubmission] = useState<ExamSubmissionPackage | null>(null);
  const [inspectDevId, setInspectDevId] = useState<string>('');
  const submissionInputRef = useRef<HTMLInputElement>(null);

  const totalPoints = useMemo(() => criteria.reduce((s, c) => s + c.points, 0), [criteria]);

  const buildExamPackage = (): CustomExamPackage => {
    const starterDevices = stripConfigs
      ? stripDeviceConfigsForStudent(devices, { resetPcIps })
      : JSON.parse(JSON.stringify(devices));

    const starterLinks = stripCables
      ? links.filter((l) => l.cableType === 'console')
      : JSON.parse(JSON.stringify(links));

    return {
      version: 1,
      id: `exam-${Date.now()}`,
      title: title.trim() || 'Рубежный контроль',
      description: description.trim(),
      author: author.trim() || 'Преподаватель',
      timeLimitMinutes: Math.max(0, Number(timeLimitMinutes) || 0),
      strictNoHints: true,
      stripCables,
      starterDevices,
      starterLinks,
      criteria,
      createdAt: new Date().toISOString(),
    };
  };

  const handleNormalizeTo100 = () => {
    if (criteria.length === 0) return;
    const base = Math.floor(100 / criteria.length);
    const rem = 100 - base * criteria.length;
    setCriteria((prev) =>
      prev.map((c, idx) => ({ ...c, points: base + (idx < rem ? 1 : 0) }))
    );
    showNotice('success', 'Веса всех критериев распределены ровно на 100%!');
  };

  const handleAutoExtract = () => {
    const extracted = extractCriteriaFromReference(devices, links);
    if (extracted.length === 0) {
      showNotice(
        'warning',
        'На текущей топологии не найдено настроенных VLAN/IP/DHCP/OSPF/Ping. Настройте эталонную сеть или добавьте критерии вручную.'
      );
      return;
    }
    setCriteria(extracted);
    showNotice('success', `Автоматически создано ${extracted.length} критериев (всего 100 баллов) по вашей эталонной схеме!`);
  };

  const handleAddCriterion = (e: React.FormEvent) => {
    e.preventDefault();
    const parsedVlans = newVlans
      .split(/[\s,]+/)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 4094);

    const autoLabel =
      newTitle.trim() ||
      `${newDevice ? `${newDevice}: ` : ''}${CRITERION_TYPE_LABELS[newType]}${newIp && ['interface-ip', 'ping-pass', 'ping-fail', 'static-route', 'vrrp'].includes(newType) ? ` (${newIp})` : ''}`;

    const item: ExamCriterion = {
      id: `crit-${Date.now()}`,
      title: autoLabel,
      points: Math.max(1, Number(newPoints) || 10),
      type: newType,
      deviceName: newType === 'mstp-region' ? undefined : newDevice.trim(),
      port: ['port-access', 'port-trunk', 'interface-ip'].includes(newType) ? newPort.trim() : undefined,
      vlans: ['vlan', 'port-access', 'port-trunk'].includes(newType) ? parsedVlans : undefined,
      ip: ['interface-ip', 'ping-pass', 'ping-fail', 'static-route', 'vrrp'].includes(newType) ? newIp.trim() : undefined,
      prefixLen: newType === 'interface-ip' ? newPrefix : undefined,
      instanceId: newType === 'mstp-root' ? newInst : undefined,
      role: newType === 'mstp-root' ? newRole : undefined,
    };

    setCriteria((prev) => [...prev, item]);
    setNewTitle('');
  };

  const handleDownloadExamFile = () => {
    const pkg = buildExamPackage();
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${pkg.title.replace(/[^\wа-яА-ЯёЁ-]+/g, '_').slice(0, 40)}.exam.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showNotice('success', 'Файл рубежки (.exam.json) скачан! Отправьте его студентам.');
  };

  const handleCopyShareLink = async () => {
    const pkg = buildExamPackage();
    const hash = encodeExamToUrlHash(pkg);
    const baseUrl = `${window.location.origin}${window.location.pathname}`;
    const fullUrl = `${baseUrl}${hash}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      showNotice('success', `Ссылка на рубежку скопирована! (${Math.round(fullUrl.length / 1024)} KB)`);
    } catch {
      showNotice('info', 'Не удалось скопировать в буфер — используйте скачивание .exam.json.');
    }
  };

  const handlePreviewAsStudent = () => {
    const pkg = buildExamPackage();
    setPendingExamToStart(pkg);
    onClose();
  };

  const handleLoadSubmissionFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as ExamSubmissionPackage;
        if (parsed?.kind !== 'ensp-exam-submission' || !parsed.exam || !Array.isArray(parsed.devices)) {
          showNotice('error', 'Это не файл сдачи студента (.submission.json).');
          return;
        }
        setLoadedSubmission(parsed);
        const firstSw = parsed.devices.find((d) => d.kind !== 'pc' && d.kind !== 'notebook');
        setInspectDevId(firstSw?.id || '');
        showNotice('success', `Загружена работа студента: ${parsed.studentName} (${parsed.studentGroup}).`);
      } catch {
        showNotice('error', 'Не удалось прочитать файл сдачи (.submission.json).');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  // Independent re-evaluation of the student's submitted topology!
  const gradedSubmission = useMemo(() => {
    if (!loadedSubmission) return null;
    const report = evaluateExamCriteria(
      loadedSubmission.exam.criteria,
      loadedSubmission.devices,
      loadedSubmission.links
    );
    const { checksum, ...rest } = loadedSubmission;
    const expectedChecksum = computeSubmissionChecksum(rest);
    const checksumValid = checksum === expectedChecksum;
    return { report, checksumValid };
  }, [loadedSubmission]);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Рубежный контроль (Конструктор и Проверка)"
      subtitle="Создайте свою лабораторную работу без подсказок для студентов или проверьте сданные файлы .submission.json"
      maxWidthClass="max-w-4xl"
    >
      <div className="flex flex-col gap-4">
        {/* Top Mode Tabs */}
        <div className="flex flex-wrap items-center gap-2 border-b border-sky-200 pb-2.5">
          <button
            type="button"
            onClick={() => setTab('create')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'create' ? 'bg-[#1a84f0] text-white' : 'bg-sky-50 text-slate-600 hover:bg-sky-100'
            }`}
          >
            <GraduationCap className="w-4 h-4" />
            1. Создать рубежку из текущей топологии
          </button>
          <button
            type="button"
            onClick={() => setTab('grade')}
            className={`px-4 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'grade' ? 'bg-emerald-600 text-white' : 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
            }`}
          >
            <ClipboardCheck className="w-4 h-4" />
            2. Проверить работу студента (.submission.json)
          </button>
        </div>

        {/* TAB 1: CREATE CUSTOM EXAM */}
        {tab === 'create' ? (
          <div className="flex flex-col gap-4 text-xs">
            {/* Metadata & Strictness Options */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 rounded-xl bg-sky-50/70 border border-sky-200 p-3.5">
              <div className="md:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Название рубежки</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-sky-300 bg-white font-semibold"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block font-bold text-slate-700 mb-1">Задание для студента (без подсказок команд)</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-sky-300 bg-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Преподаватель</label>
                <input
                  type="text"
                  value={author}
                  onChange={(e) => setAuthor(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-sky-300 bg-white"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">Лимит времени (минут, 0 = без таймера)</label>
                <input
                  type="number"
                  min={0}
                  max={240}
                  value={timeLimitMinutes}
                  onChange={(e) => setTimeLimitMinutes(Number(e.target.value))}
                  className="w-full px-3 py-1.5 rounded-lg border border-sky-300 bg-white font-mono"
                />
              </div>

              <div className="md:col-span-2 flex flex-wrap gap-4 pt-1">
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stripConfigs}
                    onChange={(e) => setStripConfigs(e.target.checked)}
                    className="rounded"
                  />
                  Очистить CLI-конфиги устройств для студента (настраивает сам с нуля)
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stripCables}
                    onChange={(e) => setStripCables(e.target.checked)}
                    className="rounded"
                  />
                  Убрать медные кабели (студент сам соединит порты)
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={resetPcIps}
                    onChange={(e) => setResetPcIps(e.target.checked)}
                    className="rounded"
                  />
                  Очистить IP на PC
                </label>
              </div>
            </div>

            {/* Grading Criteria Section */}
            <div className="rounded-xl border border-sky-200 bg-white p-3.5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-extrabold text-slate-800 text-sm">
                    Критерии автопроверки ({criteria.length} шт · Сумма: {totalPoints} б.)
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Настройте эталонную сеть в песочнице и нажмите авто-извлечение, либо добавьте пункты вручную.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleNormalizeTo100}
                    className="px-2.5 py-1.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-800 font-bold cursor-pointer"
                  >
                    Поровну = 100%
                  </button>
                  <button
                    type="button"
                    onClick={handleAutoExtract}
                    className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Снять критерии с текущей сети
                  </button>
                </div>
              </div>

              {/* Existing Criteria List */}
              <div className="max-h-44 overflow-y-auto lab-scroll divide-y divide-slate-100 border border-slate-200 rounded-lg">
                {criteria.length === 0 ? (
                  <div className="p-4 text-center text-slate-400">Добавьте хотя бы один критерий проверки.</div>
                ) : (
                  criteria.map((c, idx) => (
                    <div key={c.id} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-slate-800 truncate">
                          {idx + 1}. {c.title}
                        </div>
                        <div className="text-[10.5px] font-mono text-slate-500">
                          [{c.type}] {c.deviceName || 'All'} {c.port || ''} {c.vlans?.length ? `VLAN:${c.vlans.join(',')}` : ''} {c.ip || ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 font-bold font-mono">
                          {c.points} б. ({totalPoints > 0 ? Math.round((c.points / totalPoints) * 100) : 0}%)
                        </span>
                        <button
                          type="button"
                          onClick={() => setCriteria((prev) => prev.filter((x) => x.id !== c.id))}
                          className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer"
                          title="Удалить критерий"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Add Criterion Form */}
              <form onSubmit={handleAddCriterion} className="grid grid-cols-2 sm:grid-cols-6 gap-2 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                <select
                  value={newType}
                  onChange={(e) => setNewType(e.target.value as ExamCriterionType)}
                  className="col-span-2 px-2 py-1.5 rounded border border-slate-300 bg-white font-semibold"
                >
                  {(Object.keys(CRITERION_TYPE_LABELS) as ExamCriterionType[]).map((k) => (
                    <option key={k} value={k}>
                      {CRITERION_TYPE_LABELS[k]}
                    </option>
                  ))}
                </select>

                {newType !== 'mstp-region' && (
                  <input
                    type="text"
                    value={newDevice}
                    onChange={(e) => setNewDevice(e.target.value)}
                    placeholder="Устройство (SW1 / PC1)"
                    className="px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                  />
                )}

                {['port-access', 'port-trunk', 'interface-ip'].includes(newType) && (
                  <input
                    type="text"
                    value={newPort}
                    onChange={(e) => setNewPort(e.target.value)}
                    placeholder="G0/0/1 или Vlanif10"
                    className="px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                  />
                )}

                {['vlan', 'port-access', 'port-trunk'].includes(newType) && (
                  <input
                    type="text"
                    value={newVlans}
                    onChange={(e) => setNewVlans(e.target.value)}
                    placeholder="VLAN (10 20)"
                    className="px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                  />
                )}

                {['interface-ip', 'ping-pass', 'ping-fail', 'static-route', 'vrrp'].includes(newType) && (
                  <input
                    type="text"
                    value={newIp}
                    onChange={(e) => setNewIp(e.target.value)}
                    placeholder="IP (192.168.10.1)"
                    className="px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                  />
                )}

                {newType === 'interface-ip' && (
                  <input
                    type="number"
                    value={newPrefix}
                    onChange={(e) => setNewPrefix(Number(e.target.value))}
                    placeholder="/24"
                    className="px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                  />
                )}

                {newType === 'mstp-root' && (
                  <>
                    <input
                      type="number"
                      value={newInst}
                      onChange={(e) => setNewInst(Number(e.target.value))}
                      placeholder="Inst (1)"
                      className="px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                    />
                    <select
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value as 'primary' | 'secondary')}
                      className="px-2 py-1.5 rounded border border-slate-300 bg-white"
                    >
                      <option value="primary">Primary</option>
                      <option value="secondary">Secondary</option>
                    </select>
                  </>
                )}

                <input
                  type="number"
                  min={1}
                  max={100}
                  value={newPoints}
                  onChange={(e) => setNewPoints(Number(e.target.value))}
                  placeholder="Баллы"
                  className="px-2 py-1.5 rounded border border-slate-300 bg-white font-mono"
                />

                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Описание пункта (необязательно)"
                  className="col-span-2 sm:col-span-4 px-2 py-1.5 rounded border border-slate-300 bg-white"
                />

                <button
                  type="submit"
                  className="col-span-2 px-3 py-1.5 rounded-lg bg-[#1a84f0] hover:bg-[#0f6cd0] text-white font-bold inline-flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Добавить критерий
                </button>
              </form>
            </div>

            {/* Publish / Distribute Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="text-[11px] text-slate-500">
                Рубежка всегда запускается в строгом режиме <strong>БЕЗ ПОДСКАЗОК</strong>.
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handlePreviewAsStudent}
                  className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5" />
                  Запустить как студент
                </button>
                <button
                  type="button"
                  onClick={handleCopyShareLink}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Скопировать ссылку
                </button>
                <button
                  type="button"
                  onClick={handleDownloadExamFile}
                  className="px-3.5 py-2 rounded-xl bg-[#1a84f0] hover:bg-[#0f6cd0] text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Скачать .exam.json
                </button>
              </div>
            </div>
          </div>
        ) : (
          /* TAB 2: GRADE STUDENT SUBMISSION */
          <div className="flex flex-col gap-4 text-xs">
            <div className="rounded-xl border-2 border-dashed border-emerald-300 bg-emerald-50/50 p-5 text-center flex flex-col items-center gap-2">
              <Award className="w-8 h-8 text-emerald-600" />
              <div className="font-bold text-slate-800 text-sm">
                Загрузите файл сдачи студента (.submission.json)
              </div>
              <p className="text-slate-500 max-w-md">
                Система заново прогонит реальную симуляцию сети студента, проверит контрольную сумму файла и покажет честную оценку и все конфиги.
              </p>
              <button
                type="button"
                onClick={() => submissionInputRef.current?.click()}
                className="mt-1 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-4 h-4" />
                Выбрать файл .submission.json
              </button>
              <input
                ref={submissionInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleLoadSubmissionFile}
                className="hidden"
              />
            </div>

            {loadedSubmission && gradedSubmission && (
              <div className="flex flex-col gap-3">
                {/* Summary Header */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-xl bg-gradient-to-br from-[#1a84f0] to-[#0f6cd0] text-white p-3.5">
                    <div className="text-[11px] text-sky-100">Независимая оценка движка</div>
                    <div className="text-2xl font-extrabold mt-0.5">
                      {gradedSubmission.report.totalEarned} / {gradedSubmission.report.totalPossible} ({gradedSubmission.report.percent}%)
                    </div>
                    <div className="text-[11px] text-sky-100 mt-0.5">
                      Пройдено {gradedSubmission.report.passedCount} из {gradedSubmission.report.totalCount} критериев
                    </div>
                  </div>

                  <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3.5">
                    <div className="font-bold text-slate-800">{loadedSubmission.studentName}</div>
                    <div className="text-slate-600">Группа: {loadedSubmission.studentGroup}</div>
                    <div className="text-slate-500 mt-1">
                      Время: {Math.floor(loadedSubmission.elapsedSeconds / 60)} мин {loadedSubmission.elapsedSeconds % 60} сек
                    </div>
                  </div>

                  <div className="rounded-xl border border-sky-200 bg-white p-3.5 flex flex-col justify-between gap-2">
                    <div
                      className={`inline-flex items-center gap-1.5 font-bold ${
                        gradedSubmission.checksumValid ? 'text-emerald-700' : 'text-rose-600'
                      }`}
                    >
                      {gradedSubmission.checksumValid ? (
                        <>
                          <ShieldCheck className="w-4 h-4" /> Целостность OK ({loadedSubmission.checksum})
                        </>
                      ) : (
                        <>
                          <ShieldAlert className="w-4 h-4" /> Внимание: файл изменён вручную!
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        loadInspectionTopology(
                          loadedSubmission.devices,
                          loadedSubmission.links,
                          `${loadedSubmission.studentName} (${loadedSubmission.studentGroup})`
                        );
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#1a84f0] hover:bg-[#0f6cd0] text-white font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      Открыть схему студента на холсте
                    </button>
                  </div>
                </div>

                {/* Criteria Results */}
                <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 max-h-48 overflow-y-auto lab-scroll">
                  {gradedSubmission.report.results.map((r, i) => (
                    <div
                      key={r.criterion.id}
                      className={`px-3 py-2 flex items-start justify-between gap-3 ${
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
                      <span
                        className={`px-2 py-0.5 rounded-full font-mono font-bold shrink-0 ${
                          r.passed ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'
                        }`}
                      >
                        {r.earnedPoints}/{r.criterion.points}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Per-Device Config Inspection */}
                <div className="rounded-xl border border-slate-200 overflow-hidden">
                  <div className="px-3 py-2 bg-slate-100 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-700">Конфигурации устройств студента</span>
                    <div className="flex flex-wrap gap-1">
                      {loadedSubmission.devices
                        .filter((d) => d.kind !== 'pc' && d.kind !== 'notebook')
                        .map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => setInspectDevId(d.id)}
                            className={`px-2.5 py-0.5 rounded font-bold cursor-pointer ${
                              inspectDevId === d.id
                                ? 'bg-[#1a84f0] text-white'
                                : 'bg-white border border-slate-300 text-slate-600'
                            }`}
                          >
                            {d.name}
                          </button>
                        ))}
                    </div>
                  </div>
                  <pre className="p-3 bg-slate-900 text-emerald-200 font-mono text-[11px] max-h-48 overflow-y-auto lab-scroll m-0">
                    {(() => {
                      const d = loadedSubmission.devices.find((x) => x.id === inspectDevId);
                      return d ? formatSandboxCurrentConfig(d) : '(Выберите устройство)';
                    })()}
                  </pre>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </ModalDialog>
  );
};

// Keep Copy icon imported cleanly if needed
void Copy;
