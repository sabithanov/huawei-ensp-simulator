import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import {
  evaluateSandboxTopology,
  isSwitchKind,
  requestDhcpLease,
  simulateSandboxPing,
} from '../engine/sandboxEngine';
import {
  applyVrpCfgToDevice,
  exportEnspTopoXml,
  parseEnspTopoXml,
} from '../engine/enspTopoParser';
import { decodeExamFromUrlHash } from '../engine/examGrader';
import { createFinalLabTopology } from '../data/finalLabSpec';
import type { ActiveStudentExamSession, CustomExamPackage } from '../types/exam';
import { executeSandboxVrpCommand, getSandboxCliPrompt } from '../engine/sandboxVrp';
import type {
  DhcpDiscoverResult,
  PersistedSandboxState,
  SandboxDevice,
  SandboxDeviceKind,
  SandboxEvalResult,
  SandboxInterfaceConfig,
  SandboxLink,
  SandboxPcConfig,
  SandboxPingResult,
  SandboxPortRef,
  SandboxSubView,
  SandboxTerminalLine,
  SandboxTool,
} from '../types/sandbox';

const SANDBOX_STORAGE_KEY = 'huawei-ensp-sandbox-v1';

interface SandboxContextValue {
  devices: SandboxDevice[];
  links: SandboxLink[];
  evaluation: SandboxEvalResult;

  tool: SandboxTool;
  setTool: (t: SandboxTool) => void;
  subView: SandboxSubView;
  setSubView: (v: SandboxSubView) => void;

  selectedDeviceId: string | null;
  setSelectedDeviceId: (id: string | null) => void;
  pendingPort: SandboxPortRef | null;
  setPendingPort: (ref: SandboxPortRef | null) => void;

  notebookDevice: SandboxDevice | null;
  consoleLink: SandboxLink | null;
  consoleTargetDevice: SandboxDevice | null;
  consoleLines: SandboxTerminalLine[];

  addDevice: (kind: SandboxDeviceKind, x?: number, y?: number) => SandboxDevice;
  moveDevice: (id: string, x: number, y: number) => void;
  renameDevice: (id: string, name: string) => void;
  toggleDevicePower: (id: string) => void;
  deleteDevice: (id: string) => void;
  updatePcConfig: (id: string, cfg: SandboxPcConfig) => void;
  requestPcDhcp: (pcId: string) => DhcpDiscoverResult;
  releasePcDhcp: (pcId: string) => void;

  connectPorts: (from: SandboxPortRef, to: SandboxPortRef, cableType: 'copper' | 'console') => { ok: boolean; message: string };
  plugConsoleToDevice: (targetDeviceId: string) => void;
  unplugConsole: () => void;
  deleteLink: (linkId: string) => void;

  runConsoleCommand: (cmd: string) => void;
  returnConsoleToUserView: () => void;
  clearConsoleScreen: () => void;
  runDevicePing: (sourceDeviceId: string, targetIp: string) => SandboxPingResult;

  loadPreset: (preset: 'empty' | 'mstp-lacp' | 'router-demo' | 'final-lab') => void;
  saveSandbox: () => void;
  exportSandboxJson: () => void;
  exportSandboxEnspTopo: () => void;
  importSandboxFile: (fileName: string, raw: string) => boolean;

  // Custom Exam (Рубежка)
  pendingExamToStart: CustomExamPackage | null;
  setPendingExamToStart: (exam: CustomExamPackage | null) => void;
  activeExamSession: ActiveStudentExamSession | null;
  startStudentExam: (exam: CustomExamPackage, studentName: string, studentGroup: string) => void;
  exitStudentExam: () => void;
  loadInspectionTopology: (devs: SandboxDevice[], lks: SandboxLink[], label: string) => void;

  notice: { kind: 'success' | 'error' | 'info' | 'warning'; text: string } | null;
  showNotice: (kind: 'success' | 'error' | 'info' | 'warning', text: string) => void;
}

const SandboxContext = createContext<SandboxContextValue | null>(null);

let deviceSeq = 1;

function createInterfacesForKind(kind: SandboxDeviceKind): {
  portCount: number;
  interfaces: Record<string, SandboxInterfaceConfig>;
} {
  const interfaces: Record<string, SandboxInterfaceConfig> = {};
  if (kind === 'core-switch' || kind === 'access-switch') {
    for (let i = 1; i <= 24; i++) {
      const shortName = `G0/0/${i}`;
      interfaces[shortName] = {
        name: `GigabitEthernet0/0/${i}`,
        shortName,
        linkType: 'hybrid',
        defaultVlan: 1,
        trunkAllowedVlans: [1],
        ethTrunkId: null,
        stpEdgedPort: false,
        shutdown: false,
      };
    }
    return { portCount: 24, interfaces };
  }
  if (kind === 'router') {
    for (let i = 0; i <= 7; i++) {
      const shortName = `G0/0/${i}`;
      interfaces[shortName] = {
        name: `GigabitEthernet0/0/${i}`,
        shortName,
        linkType: 'routed',
        defaultVlan: 1,
        trunkAllowedVlans: [],
        ethTrunkId: null,
        stpEdgedPort: false,
        shutdown: false,
      };
    }
    return { portCount: 8, interfaces };
  }
  if (kind === 'pc') {
    interfaces['NIC'] = {
      name: 'Ethernet0/0/1',
      shortName: 'NIC',
      linkType: 'routed',
      defaultVlan: 1,
      trunkAllowedVlans: [],
      ethTrunkId: null,
      stpEdgedPort: false,
      shutdown: false,
    };
    return { portCount: 1, interfaces };
  }
  return { portCount: 1, interfaces };
}

function hydrateDevice(d: SandboxDevice): SandboxDevice {
  return {
    ...d,
    dhcpEnabled: d.dhcpEnabled ?? false,
    dhcpPools: d.dhcpPools ?? {},
    dhcpLeases: d.dhcpLeases ?? [],
    ospfProcesses: d.ospfProcesses ?? {},
    ripProcesses: d.ripProcesses ?? {},
    acls: d.acls ?? {},
    natStatics: d.natStatics ?? [],
    lldpEnabled: d.lldpEnabled ?? true,
    infoCenterEnabled: d.infoCenterEnabled ?? true,
    aaaUsers: d.aaaUsers ?? {},
    pcConfig: d.pcConfig ? { ...d.pcConfig, mode: d.pcConfig.mode ?? 'static' } : undefined,
  };
}

export function createSandboxDevice(
  kind: SandboxDeviceKind,
  existing: SandboxDevice[],
  x: number,
  y: number,
  customName?: string,
  customId?: string
): SandboxDevice {
  const prefixMap: Record<SandboxDeviceKind, string> = {
    'core-switch': 'CoreSW',
    'access-switch': 'SW',
    router: 'AR',
    pc: 'PC',
    notebook: 'ConsolePC',
  };
  const prefix = prefixMap[kind];
  let num = 1;
  while (existing.some((d) => d.name.toLowerCase() === `${prefix}${num}`.toLowerCase())) {
    num++;
  }
  const name = customName ?? (kind === 'notebook' && num === 1 ? 'Notebook' : `${prefix}${num}`);
  const id = customId ?? `dev-${Date.now()}-${deviceSeq++}`;
  const macTail = (existing.length + deviceSeq).toString(16).padStart(4, '0');
  const { portCount, interfaces } = createInterfacesForKind(kind);
  const pcCount = existing.filter((d) => d.kind === 'pc').length + 1;

  return {
    id,
    kind,
    name,
    mac: `4c1f-cc01-${macTail}`,
    x,
    y,
    poweredOn: true,
    portCount,
    vlans: isSwitchKind(kind) ? [1] : [],
    interfaces,
    ethTrunks: {},
    vlanifs: {},
    staticRoutes: [],
    mstp: {
      enabled: true,
      mode: 'mstp',
      stagedRegionName: '',
      stagedRevisionLevel: 0,
      stagedInstanceVlanMap: {},
      activeRegionName: '',
      activeRevisionLevel: 0,
      activeInstanceVlanMap: {},
      regionActivated: false,
      instancePriorities: { 0: 32768, 1: 32768, 2: 32768 },
      instanceRootRoles: { 0: 'normal', 1: 'normal', 2: 'normal' },
    },
    dhcpEnabled: false,
    dhcpPools: {},
    dhcpLeases: [],
    ospfProcesses: {},
    ripProcesses: {},
    acls: {},
    natStatics: [],
    lldpEnabled: true,
    infoCenterEnabled: true,
    aaaUsers: {},
    pcConfig:
      kind === 'pc'
        ? {
            mode: 'static',
            ip: `192.168.10.${pcCount}`,
            mask: '255.255.255.0',
            prefixLen: 24,
            gateway: '192.168.10.254',
          }
        : undefined,
    cliContext: { view: 'user' },
    cliHistory: [],
  };
}

function buildPreset(preset: 'empty' | 'mstp-lacp' | 'router-demo' | 'final-lab'): {
  devices: SandboxDevice[];
  links: SandboxLink[];
  consoleLines: SandboxTerminalLine[];
} {
  if (preset === 'final-lab') {
    const fl = createFinalLabTopology();
    const nb = createSandboxDevice('notebook', fl.devices, 80, 140, 'Notebook', 'dev-notebook');
    const devices = [...fl.devices, nb];
    const links: SandboxLink[] = [
      ...fl.links,
      { id: 'fl-con', from: { deviceId: nb.id, port: 'CONSOLE' }, to: { deviceId: 'D1', port: 'CONSOLE' }, cableType: 'console' },
    ];
    return {
      devices,
      links,
      consoleLines: [
        { id: 'fl-sb-1', type: 'system', text: '--- Loaded Final Laboratory #2 Enterprise Campus Topology (21 nodes, 25 links) ---' },
        { id: 'fl-sb-2', type: 'info', text: 'Console connected to D1. Move Console cable to any device or create a Рубежка from this topology.' },
      ],
    };
  }
  if (preset === 'empty') {
    const nb = createSandboxDevice('notebook', [], 120, 420, 'Notebook', 'dev-notebook');
    return {
      devices: [nb],
      links: [],
      consoleLines: [
        { id: 'sb-init-1', type: 'system', text: 'eNSP Free Sandbox ready. Add Switches, Routers, and PCs from the left palette.' },
        { id: 'sb-init-2', type: 'hint', text: 'Tip: Enter "sy" or "system-view", configure VLANs, DHCP, OSPF, VRRP, ACL, NAT, STP, Eth-Trunk.' },
      ],
    };
  }

  if (preset === 'router-demo') {
    const devs: SandboxDevice[] = [];
    const ar1 = createSandboxDevice('router', devs, 420, 90, 'AR1', 'dev-ar1');
    devs.push(ar1);
    const sw1 = createSandboxDevice('access-switch', devs, 220, 240, 'SW1', 'dev-sw1');
    devs.push(sw1);
    const sw2 = createSandboxDevice('access-switch', devs, 620, 240, 'SW2', 'dev-sw2');
    devs.push(sw2);
    const pc1 = createSandboxDevice('pc', devs, 160, 400, 'PC1', 'dev-pc1');
    pc1.pcConfig = { mode: 'static', ip: '192.168.10.1', mask: '255.255.255.0', prefixLen: 24, gateway: '192.168.10.254' };
    devs.push(pc1);
    const pc2 = createSandboxDevice('pc', devs, 680, 400, 'PC2', 'dev-pc2');
    pc2.pcConfig = { mode: 'static', ip: '192.168.20.1', mask: '255.255.255.0', prefixLen: 24, gateway: '192.168.20.254' };
    devs.push(pc2);
    const nb = createSandboxDevice('notebook', devs, 420, 415, 'Notebook', 'dev-notebook');
    devs.push(nb);

    const links: SandboxLink[] = [
      { id: 'lk-1', from: { deviceId: ar1.id, port: 'G0/0/0' }, to: { deviceId: sw1.id, port: 'G0/0/24' }, cableType: 'copper' },
      { id: 'lk-2', from: { deviceId: ar1.id, port: 'G0/0/1' }, to: { deviceId: sw2.id, port: 'G0/0/24' }, cableType: 'copper' },
      { id: 'lk-3', from: { deviceId: sw1.id, port: 'G0/0/1' }, to: { deviceId: pc1.id, port: 'NIC' }, cableType: 'copper' },
      { id: 'lk-4', from: { deviceId: sw2.id, port: 'G0/0/1' }, to: { deviceId: pc2.id, port: 'NIC' }, cableType: 'copper' },
      { id: 'lk-con', from: { deviceId: nb.id, port: 'CONSOLE' }, to: { deviceId: ar1.id, port: 'CONSOLE' }, cableType: 'console' },
    ];

    return {
      devices: devs,
      links,
      consoleLines: [
        { id: 'sb-rd-1', type: 'system', text: '--- Console cable plugged into AR1 CONSOLE (9600 bps 8-N-1) ---' },
        { id: 'sb-rd-2', type: 'hint', text: 'Try "sy" -> configure IP, DHCP ("dhcp enable", "ip pool p1"), OSPF, ACL, NAT or switch console cable!' },
      ],
    };
  }

  const devs: SandboxDevice[] = [];
  const ad01 = createSandboxDevice('core-switch', devs, 250, 90, 'Ad01', 'dev-ad01');
  devs.push(ad01);
  const ad02 = createSandboxDevice('core-switch', devs, 590, 90, 'Ad02', 'dev-ad02');
  devs.push(ad02);
  const ae01 = createSandboxDevice('access-switch', devs, 250, 260, 'Ae01', 'dev-ae01');
  devs.push(ae01);
  const ae02 = createSandboxDevice('access-switch', devs, 590, 260, 'Ae02', 'dev-ae02');
  devs.push(ae02);

  const pc1 = createSandboxDevice('pc', devs, 140, 420, 'PC1', 'dev-pc1');
  pc1.pcConfig = { mode: 'static', ip: '172.17.10.1', mask: '255.255.255.0', prefixLen: 24, gateway: '172.17.10.253' };
  devs.push(pc1);
  const pc2 = createSandboxDevice('pc', devs, 290, 420, 'PC2', 'dev-pc2');
  pc2.pcConfig = { mode: 'static', ip: '172.17.20.1', mask: '255.255.255.0', prefixLen: 24, gateway: '172.17.20.253' };
  devs.push(pc2);
  const pc3 = createSandboxDevice('pc', devs, 540, 420, 'PC3', 'dev-pc3');
  pc3.pcConfig = { mode: 'static', ip: '172.17.10.2', mask: '255.255.255.0', prefixLen: 24, gateway: '172.17.10.253' };
  devs.push(pc3);
  const pc4 = createSandboxDevice('pc', devs, 690, 420, 'PC4', 'dev-pc4');
  pc4.pcConfig = { mode: 'static', ip: '172.17.20.2', mask: '255.255.255.0', prefixLen: 24, gateway: '172.17.20.253' };
  devs.push(pc4);

  const nb = createSandboxDevice('notebook', devs, 420, 430, 'Notebook', 'dev-notebook');
  devs.push(nb);

  const links: SandboxLink[] = [
    { id: 'sb-l1', from: { deviceId: ad01.id, port: 'G0/0/22' }, to: { deviceId: ad02.id, port: 'G0/0/22' }, cableType: 'copper' },
    { id: 'sb-l2', from: { deviceId: ad01.id, port: 'G0/0/23' }, to: { deviceId: ad02.id, port: 'G0/0/23' }, cableType: 'copper' },
    { id: 'sb-l3', from: { deviceId: ad01.id, port: 'G0/0/20' }, to: { deviceId: ae01.id, port: 'G0/0/24' }, cableType: 'copper' },
    { id: 'sb-l4', from: { deviceId: ad01.id, port: 'G0/0/21' }, to: { deviceId: ae02.id, port: 'G0/0/23' }, cableType: 'copper' },
    { id: 'sb-l5', from: { deviceId: ad02.id, port: 'G0/0/21' }, to: { deviceId: ae01.id, port: 'G0/0/23' }, cableType: 'copper' },
    { id: 'sb-l6', from: { deviceId: ad02.id, port: 'G0/0/20' }, to: { deviceId: ae02.id, port: 'G0/0/24' }, cableType: 'copper' },
    { id: 'sb-l7', from: { deviceId: ae01.id, port: 'G0/0/1' }, to: { deviceId: pc1.id, port: 'NIC' }, cableType: 'copper' },
    { id: 'sb-l8', from: { deviceId: ae01.id, port: 'G0/0/2' }, to: { deviceId: pc2.id, port: 'NIC' }, cableType: 'copper' },
    { id: 'sb-l9', from: { deviceId: ae02.id, port: 'G0/0/1' }, to: { deviceId: pc3.id, port: 'NIC' }, cableType: 'copper' },
    { id: 'sb-l10', from: { deviceId: ae02.id, port: 'G0/0/2' }, to: { deviceId: pc4.id, port: 'NIC' }, cableType: 'copper' },
    { id: 'sb-con', from: { deviceId: nb.id, port: 'CONSOLE' }, to: { deviceId: ad01.id, port: 'CONSOLE' }, cableType: 'console' },
  ];

  return {
    devices: devs,
    links,
    consoleLines: [
      { id: 'sb-m-1', type: 'system', text: '--- Console cable connected to Ad01 CONSOLE (9600 bps 8-N-1) ---' },
      { id: 'sb-m-2', type: 'hint', text: 'Free eNSP Sandbox: Move the green Console cable to any switch/router to configure it.' },
    ],
  };
}

function loadSavedSandbox(): {
  devices: SandboxDevice[];
  links: SandboxLink[];
  consoleLines: SandboxTerminalLine[];
} {
  try {
    const raw = localStorage.getItem(SANDBOX_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedSandboxState;
      if (parsed?.version === 1 && Array.isArray(parsed.devices) && Array.isArray(parsed.links)) {
        return {
          devices: parsed.devices.map(hydrateDevice),
          links: parsed.links,
          consoleLines: parsed.consoleLines || [],
        };
      }
    }
  } catch {
    // ignore corrupt storage
  }
  return buildPreset('router-demo');
}

export const SandboxProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initial = useMemo(() => loadSavedSandbox(), []);
  const [devices, setDevices] = useState<SandboxDevice[]>(initial.devices);
  const [links, setLinks] = useState<SandboxLink[]>(initial.links);
  const [consoleLines, setConsoleLines] = useState<SandboxTerminalLine[]>(initial.consoleLines);

  const [tool, setTool] = useState<SandboxTool>('select');
  const [subView, setSubView] = useState<SandboxSubView>('canvas');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);
  const [pendingPort, setPendingPort] = useState<SandboxPortRef | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);

  const [pendingExamToStart, setPendingExamToStart] = useState<CustomExamPackage | null>(() => {
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#exam=')) {
      return decodeExamFromUrlHash(window.location.hash);
    }
    return null;
  });
  const [activeExamSession, setActiveExamSession] = useState<ActiveStudentExamSession | null>(null);

  const showNotice = useCallback((kind: 'success' | 'error' | 'info' | 'warning', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((cur) => (cur?.text === text ? null : cur));
    }, 3800);
  }, []);

  const evaluation = useMemo(() => evaluateSandboxTopology(devices, links), [devices, links]);

  const notebookDevice = useMemo(() => devices.find((d) => d.kind === 'notebook') ?? null, [devices]);
  const consoleLink = useMemo(() => links.find((l) => l.cableType === 'console') ?? null, [links]);
  const consoleTargetDevice = useMemo(() => {
    if (!consoleLink) return null;
    const fromDev = devices.find((d) => d.id === consoleLink.from.deviceId);
    const toDev = devices.find((d) => d.id === consoleLink.to.deviceId);
    if (fromDev && fromDev.kind !== 'notebook') return fromDev;
    if (toDev && toDev.kind !== 'notebook') return toDev;
    return null;
  }, [consoleLink, devices]);

  const addDevice = useCallback(
    (kind: SandboxDeviceKind, x?: number, y?: number) => {
      const offset = (devices.length % 7) * 44;
      const newX = x ?? 180 + offset;
      const newY = y ?? 110 + ((devices.length % 5) * 60);
      const created = createSandboxDevice(kind, devices, newX, newY);
      setDevices((prev) => [...prev, created]);
      setSelectedDeviceId(created.id);
      showNotice('success', `Added ${created.name} to topology.`);
      return created;
    },
    [devices, showNotice]
  );

  const moveDevice = useCallback((id: string, x: number, y: number) => {
    setDevices((prev) => prev.map((d) => (d.id === id ? { ...d, x, y } : d)));
  }, []);

  const renameDevice = useCallback((id: string, name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setDevices((prev) => prev.map((d) => (d.id === id ? { ...d, name: clean } : d)));
  }, []);

  const toggleDevicePower = useCallback(
    (id: string) => {
      setDevices((prev) => prev.map((d) => (d.id === id ? { ...d, poweredOn: !d.poweredOn } : d)));
      const target = devices.find((d) => d.id === id);
      if (target) {
        const nextState = !target.poweredOn;
        if (consoleTargetDevice?.id === id) {
          setConsoleLines((prev) => [
            ...prev,
            {
              id: `pwr-${Date.now()}`,
              type: 'system',
              text: nextState
                ? `--- ${target.name} powered ON. Booting VRP... Ready. ---`
                : `--- ${target.name} powered OFF. Console signal lost. ---`,
            },
          ]);
        }
        showNotice('info', `${target.name} powered ${nextState ? 'ON' : 'OFF'}.`);
      }
    },
    [devices, consoleTargetDevice, showNotice]
  );

  const deleteDevice = useCallback(
    (id: string) => {
      const dev = devices.find((d) => d.id === id);
      setDevices((prev) => prev.filter((d) => d.id !== id));
      setLinks((prev) => prev.filter((l) => l.from.deviceId !== id && l.to.deviceId !== id));
      if (selectedDeviceId === id) setSelectedDeviceId(null);
      if (pendingPort?.deviceId === id) setPendingPort(null);
      if (dev) showNotice('info', `Removed ${dev.name} and its cables.`);
    },
    [devices, selectedDeviceId, pendingPort, showNotice]
  );

  const updatePcConfig = useCallback(
    (id: string, cfg: SandboxPcConfig) => {
      setDevices((prev) => prev.map((d) => (d.id === id ? { ...d, pcConfig: cfg } : d)));
      showNotice('success', `Updated PC config (${cfg.mode === 'dhcp' ? 'DHCP' : `${cfg.ip}/${cfg.prefixLen}`}).`);
    },
    [showNotice]
  );

  const requestPcDhcp = useCallback(
    (pcId: string): DhcpDiscoverResult => {
      const { result, updatedDevices } = requestDhcpLease(pcId, devices, links, evaluation);
      if (result.success) {
        setDevices(updatedDevices);
        showNotice('success', `DHCP assigned ${result.assignedIp}/${result.prefixLen} (GW ${result.gateway}) from ${result.serverName}.`);
      } else {
        showNotice('error', result.reason);
      }
      return result;
    },
    [devices, links, evaluation, showNotice]
  );

  const releasePcDhcp = useCallback(
    (pcId: string) => {
      setDevices((prev) =>
        prev.map((d) => {
          if (d.id === pcId && d.pcConfig) {
            return {
              ...d,
              pcConfig: { mode: 'dhcp', ip: '', mask: '', prefixLen: 24, gateway: '', dns: undefined, dhcpServerIp: undefined },
            };
          }
          if (d.dhcpLeases?.some((l) => l.clientDeviceId === pcId)) {
            return { ...d, dhcpLeases: d.dhcpLeases.filter((l) => l.clientDeviceId !== pcId) };
          }
          return d;
        })
      );
      showNotice('info', 'DHCP lease released.');
    },
    [showNotice]
  );

  const connectPorts = useCallback(
    (from: SandboxPortRef, to: SandboxPortRef, cableType: 'copper' | 'console'): { ok: boolean; message: string } => {
      if (from.deviceId === to.deviceId && from.port === to.port) return { ok: false, message: 'Cannot connect a port to itself.' };
      const dA = devices.find((d) => d.id === from.deviceId);
      const dB = devices.find((d) => d.id === to.deviceId);
      if (!dA || !dB) return { ok: false, message: 'Device not found.' };

      if (cableType === 'console') {
        const valid =
          (dA.kind === 'notebook' && to.port === 'CONSOLE' && (isSwitchKind(dB.kind) || dB.kind === 'router')) ||
          (dB.kind === 'notebook' && from.port === 'CONSOLE' && (isSwitchKind(dA.kind) || dA.kind === 'router'));
        if (!valid) {
          return { ok: false, message: 'Console cable must connect Notebook COM port to a Switch or Router CONSOLE port.' };
        }
        const target = dA.kind === 'notebook' ? dB : dA;
        const prevTarget = consoleTargetDevice;
        setLinks((prev) => [...prev.filter((l) => l.cableType !== 'console'), { id: `lk-con-${Date.now()}`, from, to, cableType: 'console' }]);
        setConsoleLines((prev) => [
          ...prev,
          ...(prevTarget && prevTarget.id !== target.id
            ? [{ id: `det-${Date.now()}`, type: 'system' as const, text: `--- Console cable detached from ${prevTarget.name} ---` }]
            : []),
          { id: `att-${Date.now() + 1}`, type: 'system', text: `--- Console cable plugged into ${target.name} CONSOLE (9600 bps 8-N-1) ---` },
        ]);
        return { ok: true, message: `Console connected to ${target.name} CONSOLE.` };
      }

      if (dA.kind === 'notebook' || dB.kind === 'notebook' || from.port === 'CONSOLE' || to.port === 'CONSOLE') {
        return { ok: false, message: 'Use the green Console cable for Notebook / CONSOLE ports.' };
      }

      const busy = links.some(
        (l) =>
          (l.from.deviceId === from.deviceId && l.from.port === from.port) ||
          (l.to.deviceId === from.deviceId && l.to.port === from.port) ||
          (l.from.deviceId === to.deviceId && l.from.port === to.port) ||
          (l.to.deviceId === to.deviceId && l.to.port === to.port)
      );
      if (busy) return { ok: false, message: 'One of the selected physical ports already has a cable plugged in.' };

      setLinks((prev) => [...prev, { id: `lk-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, from, to, cableType: 'copper' }]);
      return { ok: true, message: `Connected ${dA.name} ${from.port} ↔ ${dB.name} ${to.port}` };
    },
    [devices, links, consoleTargetDevice]
  );

  const plugConsoleToDevice = useCallback(
    (targetDeviceId: string) => {
      const target = devices.find((d) => d.id === targetDeviceId);
      if (!target || !(isSwitchKind(target.kind) || target.kind === 'router')) {
        showNotice('warning', 'Only Switches and Routers have a CONSOLE port.');
        return;
      }
      let nb = notebookDevice;
      if (!nb) nb = addDevice('notebook', 350, 420);
      const res = connectPorts({ deviceId: nb.id, port: 'CONSOLE' }, { deviceId: target.id, port: 'CONSOLE' }, 'console');
      showNotice(res.ok ? 'success' : 'error', res.message);
    },
    [devices, notebookDevice, addDevice, connectPorts, showNotice]
  );

  const unplugConsole = useCallback(() => {
    if (!consoleLink) return;
    const prevName = consoleTargetDevice?.name;
    setLinks((prev) => prev.filter((l) => l.cableType !== 'console'));
    setConsoleLines((prev) => [
      ...prev,
      { id: `unplug-${Date.now()}`, type: 'system', text: `--- Console cable unplugged${prevName ? ` from ${prevName}` : ''}. No serial carrier. ---` },
    ]);
    showNotice('info', 'Console cable unplugged.');
  }, [consoleLink, consoleTargetDevice, showNotice]);

  const deleteLink = useCallback(
    (linkId: string) => {
      const lk = links.find((l) => l.id === linkId);
      if (lk?.cableType === 'console') { unplugConsole(); return; }
      setLinks((prev) => prev.filter((l) => l.id !== linkId));
      showNotice('info', 'Cable disconnected.');
    },
    [links, unplugConsole, showNotice]
  );

  const saveSandbox = useCallback(() => {
    const payload: PersistedSandboxState = {
      version: 1,
      devices,
      links,
      consoleLines: consoleLines.slice(-140),
      savedAt: new Date().toISOString(),
    };
    localStorage.setItem(SANDBOX_STORAGE_KEY, JSON.stringify(payload));
    showNotice('success', 'Custom eNSP topology & device configs saved to localStorage.');
  }, [devices, links, consoleLines, showNotice]);

  const runConsoleCommand = useCallback(
    (cmd: string) => {
      if (!consoleTargetDevice) {
        showNotice('warning', 'No console cable connected! Plug the green Console cable into a switch or router first.');
        return;
      }
      if (!consoleTargetDevice.poweredOn) {
        setConsoleLines((prev) => [...prev, { id: `off-${Date.now()}`, type: 'error', text: `[No response: ${consoleTargetDevice.name} is powered OFF]` }]);
        return;
      }

      const prompt = getSandboxCliPrompt(consoleTargetDevice);
      const res = executeSandboxVrpCommand(cmd, consoleTargetDevice.id, devices, links);

      const trimmed = cmd.trim();
      if (trimmed && res.nextDevice.cliHistory[res.nextDevice.cliHistory.length - 1] !== trimmed) {
        res.nextDevice.cliHistory = [...res.nextDevice.cliHistory.slice(-80), trimmed];
      }

      const nextDevices = devices.map((d) => (d.id === res.nextDevice.id ? res.nextDevice : d));
      setDevices(nextDevices);

      if (res.triggerSave) {
        localStorage.setItem(
          SANDBOX_STORAGE_KEY,
          JSON.stringify({ version: 1, devices: nextDevices, links, consoleLines: consoleLines.slice(-140), savedAt: new Date().toISOString() })
        );
      }

      const ts = Date.now();
      if (res.clearScreen) {
        setConsoleLines([]);
      } else {
        setConsoleLines((prev) => [
          ...prev,
          { id: `c-${ts}`, type: 'command', text: `${prompt}${cmd}` },
          ...res.outputLines.map((o, idx) => ({ ...o, id: `o-${ts}-${idx}-${Math.random().toString(36).slice(2, 5)}` })),
        ]);
      }
    },
    [consoleTargetDevice, devices, links, consoleLines, showNotice]
  );

  const returnConsoleToUserView = useCallback(() => {
    if (!consoleTargetDevice || !consoleTargetDevice.poweredOn) return;
    if (consoleTargetDevice.cliContext.view === 'user') return;
    const prompt = getSandboxCliPrompt(consoleTargetDevice);
    setDevices((prev) => prev.map((d) => (d.id === consoleTargetDevice.id ? { ...d, cliContext: { view: 'user' } } : d)));
    setConsoleLines((prev) => [...prev, { id: `cz-${Date.now()}`, type: 'command', text: `${prompt}^Z` }]);
  }, [consoleTargetDevice]);

  const clearConsoleScreen = useCallback(() => setConsoleLines([]), []);

  const runDevicePing = useCallback(
    (sourceDeviceId: string, targetIp: string): SandboxPingResult =>
      simulateSandboxPing(sourceDeviceId, targetIp, devices, links, evaluation),
    [devices, links, evaluation]
  );

  const loadPreset = useCallback(
    (preset: 'empty' | 'mstp-lacp' | 'router-demo' | 'final-lab') => {
      const built = buildPreset(preset);
      setDevices(built.devices);
      setLinks(built.links);
      setConsoleLines(built.consoleLines);
      setPendingPort(null);
      setSelectedDeviceId(null);
      showNotice(
        'info',
        preset === 'empty'
          ? 'Cleared canvas to empty topology.'
          : preset === 'final-lab'
            ? 'Loaded Final Laboratory #2 Enterprise Campus topology.'
            : preset === 'router-demo'
              ? 'Loaded Router AR1 + 2 Switches template.'
              : 'Loaded 4-Switch MSTP + LACP free topology.'
      );
    },
    [showNotice]
  );

  const exportSandboxJson = useCallback(() => {
    const payload: PersistedSandboxState = { version: 1, devices, links, consoleLines: consoleLines.slice(-140), savedAt: new Date().toISOString() };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ensp-topology-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showNotice('success', 'Exported custom topology (.json).');
  }, [devices, links, consoleLines, showNotice]);

  const exportSandboxEnspTopo = useCallback(() => {
    const xml = exportEnspTopoXml(devices, links);
    const blob = new Blob([xml], { type: 'application/xml' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ensp-topology-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.topo`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showNotice('success', 'Exported Huawei eNSP topology (.topo XML).');
  }, [devices, links, showNotice]);

  const importSandboxFile = useCallback(
    (fileName: string, raw: string): boolean => {
      const lower = fileName.toLowerCase();
      const trimmed = raw.trimStart();

      // 1. Huawei eNSP .topo / XML topology file
      if (lower.endsWith('.topo') || lower.endsWith('.xml') || trimmed.startsWith('<?xml') || trimmed.startsWith('<topo')) {
        const res = parseEnspTopoXml(raw);
        if (!res.ok) {
          showNotice('error', res.summary);
          return false;
        }
        setDevices(res.devices);
        setLinks(res.links);
        setConsoleLines(res.consoleLines);
        setPendingPort(null);
        setSelectedDeviceId(null);
        showNotice('success', res.summary);
        return true;
      }

      // 2. Huawei vrpcfg.cfg / .txt configuration file -> apply to active Console device
      if (lower.endsWith('.cfg') || lower.endsWith('.txt')) {
        if (!consoleTargetDevice) {
          showNotice('warning', 'Plug the Console cable into a Switch or Router first to import a .cfg file onto it.');
          return false;
        }
        const { updatedDevices, appliedCount, skippedCount } = applyVrpCfgToDevice(
          raw,
          consoleTargetDevice.id,
          devices,
          links
        );
        setDevices(updatedDevices);
        setConsoleLines((prev) => [
          ...prev,
          {
            id: `cfg-${Date.now()}`,
            type: 'system',
            text: `--- Loaded "${fileName}" onto ${consoleTargetDevice.name} (${appliedCount} commands applied${skippedCount ? `, ${skippedCount} unsupported skipped` : ''}) ---`,
          },
        ]);
        showNotice('success', `Applied ${appliedCount} commands from ${fileName} to ${consoleTargetDevice.name}.`);
        return true;
      }

      // 3. Custom Exam package (.exam.json) OR Sandbox JSON file
      try {
        const parsed = JSON.parse(raw) as Partial<PersistedSandboxState & CustomExamPackage>;
        if (parsed && parsed.version === 1 && Array.isArray(parsed.starterDevices) && Array.isArray(parsed.criteria)) {
          setPendingExamToStart(parsed as CustomExamPackage);
          showNotice('info', `Loaded exam "${parsed.title}". Enter student name to begin.`);
          return true;
        }
        if (!Array.isArray(parsed.devices) || !Array.isArray(parsed.links)) {
          showNotice('error', 'Unrecognized JSON structure. Expected an exported eNSP Sandbox JSON, .exam.json, or .topo file.');
          return false;
        }
        setDevices(parsed.devices.map(hydrateDevice));
        setLinks(parsed.links);
        setConsoleLines(parsed.consoleLines || []);
        setPendingPort(null);
        setSelectedDeviceId(null);
        showNotice('success', `Imported topology (${parsed.devices.length} devices, ${parsed.links.length} links).`);
        return true;
      } catch {
        showNotice('error', 'Unsupported file format. Import Huawei eNSP .topo (XML), .cfg, .exam.json, or Sandbox .json.');
        return false;
      }
    },
    [consoleTargetDevice, devices, links, showNotice]
  );

  const startStudentExam = useCallback(
    (exam: CustomExamPackage, studentName: string, studentGroup: string) => {
      const clonedDevs = exam.starterDevices.map((d) => hydrateDevice(JSON.parse(JSON.stringify(d)) as SandboxDevice));
      const clonedLinks = JSON.parse(JSON.stringify(exam.starterLinks)) as SandboxLink[];
      setDevices(clonedDevs);
      setLinks(clonedLinks);
      setPendingPort(null);
      setSelectedDeviceId(null);
      setPendingExamToStart(null);
      setActiveExamSession({
        exam,
        studentName: studentName.trim() || 'Student',
        studentGroup: studentGroup.trim() || '—',
        startedAt: Date.now(),
        submitted: false,
      });
      setConsoleLines([
        {
          id: `exam-start-${Date.now()}`,
          type: 'system',
          text: `=== РУБЕЖНЫЙ КОНТРОЛЬ: ${exam.title} ===`,
        },
        {
          id: `exam-start-2-${Date.now()}`,
          type: 'system',
          text: `Студент: ${studentName.trim() || 'Student'} (${studentGroup.trim() || '—'}) · Режим: БЕЗ ПОДСКАЗОК`,
        },
      ]);
      // Clear URL hash so refreshing doesn't lose progress prompt unexpectedly
      if (typeof window !== 'undefined' && window.location.hash.startsWith('#exam=')) {
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
      showNotice('info', `Рубежка "${exam.title}" запущена. Удачи!`);
    },
    [showNotice]
  );

  const exitStudentExam = useCallback(() => {
    setActiveExamSession(null);
    showNotice('info', 'Вы вышли из режима рубежного контроля.');
  }, [showNotice]);

  const loadInspectionTopology = useCallback(
    (devs: SandboxDevice[], lks: SandboxLink[], label: string) => {
      setDevices(devs.map((d) => hydrateDevice(JSON.parse(JSON.stringify(d)) as SandboxDevice)));
      setLinks(JSON.parse(JSON.stringify(lks)) as SandboxLink[]);
      setActiveExamSession(null);
      setPendingPort(null);
      setSelectedDeviceId(null);
      setConsoleLines([
        { id: `insp-${Date.now()}`, type: 'system', text: `--- Загружена работа на проверку: ${label} ---` },
      ]);
      showNotice('success', `Топология "${label}" открыта на холсте для инспекции.`);
    },
    [showNotice]
  );

  return (
    <SandboxContext.Provider
      value={{
        devices,
        links,
        evaluation,
        tool,
        setTool,
        subView,
        setSubView,
        selectedDeviceId,
        setSelectedDeviceId,
        pendingPort,
        setPendingPort,
        notebookDevice,
        consoleLink,
        consoleTargetDevice,
        consoleLines,
        addDevice,
        moveDevice,
        renameDevice,
        toggleDevicePower,
        deleteDevice,
        updatePcConfig,
        requestPcDhcp,
        releasePcDhcp,
        connectPorts,
        plugConsoleToDevice,
        unplugConsole,
        deleteLink,
        runConsoleCommand,
        returnConsoleToUserView,
        clearConsoleScreen,
        runDevicePing,
        loadPreset,
        saveSandbox,
        exportSandboxJson,
        exportSandboxEnspTopo,
        importSandboxFile,
        pendingExamToStart,
        setPendingExamToStart,
        activeExamSession,
        startStudentExam,
        exitStudentExam,
        loadInspectionTopology,
        notice,
        showNotice,
      }}
    >
      {children}
    </SandboxContext.Provider>
  );
};

export function useSandbox(): SandboxContextValue {
  const ctx = useContext(SandboxContext);
  if (!ctx) throw new Error('useSandbox must be used inside SandboxProvider');
  return ctx;
}
