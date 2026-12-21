import type {
  EthTrunkConfig,
  InterfaceConfig,
  MstpConfig,
  PcId,
  PcSpec,
  RequiredLinkSpec,
  SwitchCliSession,
  SwitchConfig,
  SwitchId,
} from '../types/lab';

export const SWITCH_IDS: SwitchId[] = ['Ad01', 'Ad02', 'Ae01', 'Ae02'];
export const PC_IDS: PcId[] = ['PC1', 'PC2', 'PC3', 'PC4'];

export const REQUIRED_LINKS: RequiredLinkSpec[] = [
  {
    id: 'L1',
    from: { device: 'Ad01', port: 'G0/0/22' },
    to: { device: 'Ad02', port: 'G0/0/22' },
    cableType: 'twisted-pair',
    description: 'Core Eth-Trunk Link 1',
  },
  {
    id: 'L2',
    from: { device: 'Ad01', port: 'G0/0/23' },
    to: { device: 'Ad02', port: 'G0/0/23' },
    cableType: 'twisted-pair',
    description: 'Core Eth-Trunk Link 2',
  },
  {
    id: 'L3',
    from: { device: 'Ad01', port: 'G0/0/20' },
    to: { device: 'Ae01', port: 'G0/0/24' },
    cableType: 'twisted-pair',
    description: 'Core Ad01 to Access Ae01 Primary Uplink',
  },
  {
    id: 'L4',
    from: { device: 'Ad01', port: 'G0/0/21' },
    to: { device: 'Ae02', port: 'G0/0/23' },
    cableType: 'twisted-pair',
    description: 'Core Ad01 to Access Ae02 Cross Uplink',
  },
  {
    id: 'L5',
    from: { device: 'Ad02', port: 'G0/0/21' },
    to: { device: 'Ae01', port: 'G0/0/23' },
    cableType: 'twisted-pair',
    description: 'Core Ad02 to Access Ae01 Cross Uplink',
  },
  {
    id: 'L6',
    from: { device: 'Ad02', port: 'G0/0/20' },
    to: { device: 'Ae02', port: 'G0/0/24' },
    cableType: 'twisted-pair',
    description: 'Core Ad02 to Access Ae02 Primary Uplink',
  },
  {
    id: 'L7',
    from: { device: 'Ae01', port: 'G0/0/1' },
    to: { device: 'PC1', port: 'NIC' },
    cableType: 'twisted-pair',
    description: 'Access Ae01 to PC1 (Finance · VLAN 10)',
  },
  {
    id: 'L8',
    from: { device: 'Ae01', port: 'G0/0/2' },
    to: { device: 'PC2', port: 'NIC' },
    cableType: 'twisted-pair',
    description: 'Access Ae01 to PC2 (Marketing · VLAN 20)',
  },
  {
    id: 'L9',
    from: { device: 'Ae02', port: 'G0/0/1' },
    to: { device: 'PC3', port: 'NIC' },
    cableType: 'twisted-pair',
    description: 'Access Ae02 to PC3 (Finance · VLAN 10)',
  },
  {
    id: 'L10',
    from: { device: 'Ae02', port: 'G0/0/2' },
    to: { device: 'PC4', port: 'NIC' },
    cableType: 'twisted-pair',
    description: 'Access Ae02 to PC4 (Marketing · VLAN 20)',
  },
];

export const PC_SPECS: Record<PcId, PcSpec> = {
  PC1: {
    id: 'PC1',
    department: 'Finance',
    vlan: 10,
    ip: '172.17.10.1',
    mask: '255.255.255.0',
    cidr: '172.17.10.1/24',
    gateway: '172.17.10.253',
    connectedSwitch: 'Ae01',
    connectedPort: 'G0/0/1',
  },
  PC2: {
    id: 'PC2',
    department: 'Marketing',
    vlan: 20,
    ip: '172.17.20.1',
    mask: '255.255.255.0',
    cidr: '172.17.20.1/24',
    gateway: '172.17.20.253',
    connectedSwitch: 'Ae01',
    connectedPort: 'G0/0/2',
  },
  PC3: {
    id: 'PC3',
    department: 'Finance',
    vlan: 10,
    ip: '172.17.10.2',
    mask: '255.255.255.0',
    cidr: '172.17.10.2/24',
    gateway: '172.17.10.253',
    connectedSwitch: 'Ae02',
    connectedPort: 'G0/0/1',
  },
  PC4: {
    id: 'PC4',
    department: 'Marketing',
    vlan: 20,
    ip: '172.17.20.2',
    mask: '255.255.255.0',
    cidr: '172.17.20.2/24',
    gateway: '172.17.20.253',
    connectedSwitch: 'Ae02',
    connectedPort: 'G0/0/2',
  },
};

export interface TargetVlanifSpec {
  vlanId: number;
  ip: string;
  mask: string;
  prefixLen: number;
  label: string;
}

export const TARGET_VLANIFS: Record<SwitchId, TargetVlanifSpec[]> = {
  Ad01: [
    { vlanId: 10, ip: '172.17.10.253', mask: '255.255.255.0', prefixLen: 24, label: 'Vlanif10 172.17.10.253/24' },
    { vlanId: 20, ip: '172.17.20.253', mask: '255.255.255.0', prefixLen: 24, label: 'Vlanif20 172.17.20.253/24' },
    { vlanId: 100, ip: '10.10.100.253', mask: '255.255.255.0', prefixLen: 24, label: 'Vlanif100 10.10.100.253/24' },
  ],
  Ad02: [
    { vlanId: 10, ip: '172.17.10.252', mask: '255.255.255.0', prefixLen: 24, label: 'Vlanif10 172.17.10.252/24' },
    { vlanId: 20, ip: '172.17.20.252', mask: '255.255.255.0', prefixLen: 24, label: 'Vlanif20 172.17.20.252/24' },
    { vlanId: 100, ip: '10.10.100.252', mask: '255.255.255.0', prefixLen: 24, label: 'Vlanif100 10.10.100.252/24' },
  ],
  Ae01: [
    { vlanId: 100, ip: '10.10.100.1', mask: '255.255.255.0', prefixLen: 24, label: 'Vlanif100 10.10.100.1/24' },
  ],
  Ae02: [
    { vlanId: 100, ip: '10.10.100.2', mask: '255.255.255.0', prefixLen: 24, label: 'Vlanif100 10.10.100.2/24' },
  ],
};

export const SWITCH_MODELS: Record<SwitchId, { model: string; roleLabel: string; macBase: string }> = {
  Ad01: { model: 'CloudEngine S5735-L24T4X-A', roleLabel: 'Core Switch 1', macBase: '4c1f-cc10-0001' },
  Ad02: { model: 'CloudEngine S5735-L24T4X-A', roleLabel: 'Core Switch 2', macBase: '4c1f-cc10-0002' },
  Ae01: { model: 'CloudEngine S5735-L24T4X-A', roleLabel: 'Access Switch 1', macBase: '4c1f-cc20-0001' },
  Ae02: { model: 'CloudEngine S5735-L24T4X-A', roleLabel: 'Access Switch 2', macBase: '4c1f-cc20-0002' },
};

export function createInitialInterfaces(): Record<string, InterfaceConfig> {
  const map: Record<string, InterfaceConfig> = {};
  for (let i = 1; i <= 24; i++) {
    const shortName = `G0/0/${i}`;
    map[shortName] = {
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
  return map;
}

export function createInitialMstp(id: SwitchId): MstpConfig {
  const defaultRegion = `${SWITCH_MODELS[id].macBase.replace(/-/g, '')}`;
  return {
    enabled: true,
    mode: 'mstp',
    regionName: defaultRegion,
    revisionLevel: 0,
    stagedRegionName: '',
    stagedRevisionLevel: 0,
    stagedInstanceVlanMap: {},
    activeRegionName: '',
    activeRevisionLevel: 0,
    activeInstanceVlanMap: {},
    regionActivated: false,
    instancePriorities: { 0: 32768, 1: 32768, 2: 32768 },
    instanceRootRoles: { 0: 'normal', 1: 'normal', 2: 'normal' },
  };
}

export function createInitialSwitch(id: SwitchId): SwitchConfig {
  return {
    id,
    sysname: id,
    role: id === 'Ad01' || id === 'Ad02' ? 'core' : 'access',
    vlans: [1],
    interfaces: createInitialInterfaces(),
    ethTrunks: {},
    vlanifs: {},
    mstp: createInitialMstp(id),
  };
}

export function createInitialSwitches(): Record<SwitchId, SwitchConfig> {
  return {
    Ad01: createInitialSwitch('Ad01'),
    Ad02: createInitialSwitch('Ad02'),
    Ae01: createInitialSwitch('Ae01'),
    Ae02: createInitialSwitch('Ae02'),
  };
}

export function createInitialCliSession(id: SwitchId): SwitchCliSession {
  return {
    context: { view: 'user' },
    history: [],
    lines: [
      {
        id: `${id}-init-1`,
        type: 'info',
        text: 'Network online. Task: MSTP + LACP. Enter system-view.',
      },
      {
        id: `${id}-init-2`,
        type: 'hint',
        text: `Console is connected to ${id}, enter system-view to start configuration.`,
      },
    ],
  };
}

export function createInitialCliSessions(): Record<SwitchId, SwitchCliSession> {
  return {
    Ad01: createInitialCliSession('Ad01'),
    Ad02: createInitialCliSession('Ad02'),
    Ae01: createInitialCliSession('Ae01'),
    Ae02: createInitialCliSession('Ae02'),
  };
}

export function createDefaultEthTrunk(id: number): EthTrunkConfig {
  return {
    id,
    mode: 'manual',
    members: [],
    linkType: 'hybrid',
    defaultVlan: 1,
    trunkAllowedVlans: [1],
    shutdown: false,
  };
}

export const ALL_PING_TARGETS: { ip: string; label: string; group: string }[] = [
  { ip: '172.17.10.1', label: 'PC1 (Finance · VLAN 10)', group: 'End Hosts' },
  { ip: '172.17.10.2', label: 'PC3 (Finance · VLAN 10)', group: 'End Hosts' },
  { ip: '172.17.20.1', label: 'PC2 (Marketing · VLAN 20)', group: 'End Hosts' },
  { ip: '172.17.20.2', label: 'PC4 (Marketing · VLAN 20)', group: 'End Hosts' },
  { ip: '172.17.10.253', label: 'Ad01 Vlanif10 (Finance GW)', group: 'Gateways' },
  { ip: '172.17.20.253', label: 'Ad01 Vlanif20 (Marketing GW)', group: 'Gateways' },
  { ip: '172.17.10.252', label: 'Ad02 Vlanif10 (Backup Finance GW)', group: 'Gateways' },
  { ip: '172.17.20.252', label: 'Ad02 Vlanif20 (Backup Marketing GW)', group: 'Gateways' },
  { ip: '10.10.100.253', label: 'Ad01 Vlanif100 (Mgmt)', group: 'Management' },
  { ip: '10.10.100.252', label: 'Ad02 Vlanif100 (Mgmt)', group: 'Management' },
  { ip: '10.10.100.1', label: 'Ae01 Vlanif100 (Mgmt)', group: 'Management' },
  { ip: '10.10.100.2', label: 'Ae02 Vlanif100 (Mgmt)', group: 'Management' },
];
