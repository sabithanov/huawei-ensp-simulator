export type SwitchId = 'Ad01' | 'Ad02' | 'Ae01' | 'Ae02';
export type PcId = 'PC1' | 'PC2' | 'PC3' | 'PC4';
export type DeviceId = SwitchId | PcId | 'Notebook';

export type CableType = 'twisted-pair' | 'console';

export type LabView = 'cabling' | 'config';
export type LearningMode = 'guided' | 'exam';
export type StartMode = 'progressive' | 'full';
export type TopologyInstanceFilter = 'all' | 'msti1' | 'msti2';

export interface PortEndpoint {
  device: DeviceId;
  port: string; // e.g., "G0/0/22", "NIC", "CONSOLE", "SFP1"
}

export interface RequiredLinkSpec {
  id: string; // L1 .. L10
  from: PortEndpoint;
  to: PortEndpoint;
  cableType: 'twisted-pair';
  description: string;
}

export interface ConnectedCable {
  id: string;
  linkSpecId?: string; // L1..L10 for ethernet, undefined for console
  from: PortEndpoint;
  to: PortEndpoint;
  cableType: CableType;
}

export interface PcSpec {
  id: PcId;
  department: 'Finance' | 'Marketing';
  vlan: 10 | 20;
  ip: string;
  mask: string;
  cidr: string;
  gateway: string;
  connectedSwitch: SwitchId;
  connectedPort: string;
}

export interface InterfaceConfig {
  name: string; // "GigabitEthernet0/0/1"
  shortName: string; // "G0/0/1"
  linkType: 'hybrid' | 'access' | 'trunk';
  defaultVlan: number;
  trunkAllowedVlans: number[];
  ethTrunkId: number | null;
  stpEdgedPort: boolean;
  shutdown: boolean;
  description?: string;
}

export interface EthTrunkConfig {
  id: number;
  mode: 'manual' | 'lacp-static';
  members: string[]; // shortNames e.g. ["G0/0/22", "G0/0/23"]
  linkType: 'hybrid' | 'access' | 'trunk';
  defaultVlan: number;
  trunkAllowedVlans: number[];
  shutdown: boolean;
}

export interface VlanifConfig {
  vlanId: number;
  ip: string;
  mask: string;
  prefixLen: number;
}

export interface MstpConfig {
  enabled: boolean;
  mode: 'stp' | 'rstp' | 'mstp';
  regionName: string;
  revisionLevel: number;
  // Staged (pending active region-configuration)
  stagedRegionName: string;
  stagedRevisionLevel: number;
  stagedInstanceVlanMap: Record<number, number[]>;
  // Active (committed via active region-configuration)
  activeRegionName: string;
  activeRevisionLevel: number;
  activeInstanceVlanMap: Record<number, number[]>;
  regionActivated: boolean;
  // Root bridge settings: instanceId -> priority (0 = primary, 4096 = secondary, default 32768)
  instancePriorities: Record<number, number>;
  instanceRootRoles: Record<number, 'primary' | 'secondary' | 'normal'>;
}

export type CliContext =
  | { view: 'user' }
  | { view: 'system' }
  | { view: 'vlan'; vlanId: number }
  | { view: 'interface'; ifName: string } // e.g., GigabitEthernet0/0/1
  | { view: 'eth-trunk'; trunkId: number }
  | { view: 'vlanif'; vlanId: number }
  | { view: 'mst-region' };

export interface TerminalLine {
  id: string;
  type: 'info' | 'command' | 'output' | 'error' | 'success' | 'hint';
  text: string;
}

export interface SwitchConfig {
  id: SwitchId;
  sysname: string;
  role: 'core' | 'access';
  vlans: number[];
  interfaces: Record<string, InterfaceConfig>; // keyed by shortName "G0/0/1".."G0/0/24"
  ethTrunks: Record<number, EthTrunkConfig>;
  vlanifs: Record<number, VlanifConfig>;
  mstp: MstpConfig;
}

export interface SwitchCliSession {
  context: CliContext;
  lines: TerminalLine[];
  history: string[];
}

export interface PingResultRecord {
  id: string;
  source: PcId;
  targetIp: string;
  targetLabel: string;
  success: boolean;
  timestamp: number;
  reason: string;
  pathSummary: string;
  rttMs: number[];
  isL2Direct: boolean;
}

export interface LinkEvalStatus {
  linkId: string;
  from: PortEndpoint;
  to: PortEndpoint;
  state: 'unconfigured' | 'partial' | 'eth-trunk-up' | 'forwarding' | 'blocking' | 'dual-mstp';
  badgeLabel: string;
  msti1State: 'unconfigured' | 'forwarding' | 'blocking';
  msti2State: 'unconfigured' | 'forwarding' | 'blocking';
  msti1Role?: string;
  msti2Role?: string;
  detail: string;
}

export interface ConnectivityChecks {
  mstpDualInstance: boolean;
  ethTrunk: boolean;
  financeComm: boolean;
  marketingComm: boolean;
  l2Isolation: boolean;
}

export interface LabTaskStatus {
  id: number;
  title: string;
  shortTitle: string;
  description: string;
  targetDevices: SwitchId[];
  completed: boolean;
  details: string;
  hints: string[];
}

export interface SimulationResult {
  ethTrunkUp: boolean;
  ethTrunkId: number | null;
  ethTrunkReason: string;
  mstpRegionUnified: boolean;
  mstpRegionName: string | null;
  mstpRootsValid: boolean;
  mstpConverged: boolean;
  links: Record<string, LinkEvalStatus>;
  pcConnected: Record<PcId, boolean>;
  connectivity: ConnectivityChecks;
  tasks: LabTaskStatus[];
  completedCount: number;
  totalTasks: number;
  progressPercent: number;
  activeTaskIndex: number; // first incomplete task index (0..10), or 10 if all done
}

export interface ToastMessage {
  id: string;
  kind: 'success' | 'error' | 'info' | 'warning';
  text: string;
}

export interface PersistedLabState {
  version: number;
  view: LabView;
  cables: ConnectedCable[];
  switches: Record<SwitchId, SwitchConfig>;
  cliSessions: Record<SwitchId, SwitchCliSession>;
  activeSwitch: SwitchId;
  learningMode: LearningMode;
  startMode: StartMode;
  pingRecords: PingResultRecord[];
  savedAt?: string;
}
