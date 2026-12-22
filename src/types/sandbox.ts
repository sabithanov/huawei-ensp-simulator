export type SandboxDeviceKind = 'core-switch' | 'access-switch' | 'router' | 'pc' | 'notebook';

export type SandboxTool = 'select' | 'pan' | 'copper' | 'console' | 'delete';
export type SandboxSubView = 'canvas' | 'rack';

export interface VrrpGroupConfig {
  vrid: number;
  virtualIp: string;
  priority: number;
  preemptDelay?: number;
}

export interface SandboxInterfaceConfig {
  name: string; // e.g. GigabitEthernet0/0/1, GigabitEthernet0/0/0.10, LoopBack0
  shortName: string; // e.g. G0/0/1, G0/0/0.10, Lo0
  linkType: 'hybrid' | 'access' | 'trunk' | 'routed';
  defaultVlan: number;
  trunkAllowedVlans: number[];
  trunkPvid?: number;
  hybridUntaggedVlans?: number[];
  hybridTaggedVlans?: number[];
  ethTrunkId: number | null;
  stpEdgedPort: boolean;
  shutdown: boolean;
  ip?: string;
  mask?: string;
  prefixLen?: number;
  description?: string;
  // Sub-interface (Router-on-a-Stick)
  dot1qVid?: number;
  arpBroadcastEnable?: boolean;
  // DHCP per-interface
  dhcpSelect?: 'global' | 'interface' | 'relay';
  dhcpRelayServerIp?: string;
  dhcpDnsList?: string[];
  dhcpExcludedRanges?: { start: string; end: string }[];
  // VRRP
  vrrpGroups?: Record<number, VrrpGroupConfig>;
  // NAT & ACL
  natOutboundAcl?: number;
  trafficFilterIn?: number;
  trafficFilterOut?: number;
}

export interface SandboxEthTrunkConfig {
  id: number;
  mode: 'manual' | 'lacp-static';
  members: string[];
  linkType: 'hybrid' | 'access' | 'trunk';
  defaultVlan: number;
  trunkAllowedVlans: number[];
  maxActiveLinkNumber?: number;
  lacpPreempt?: boolean;
  shutdown: boolean;
}

export interface SandboxVlanifConfig {
  vlanId: number;
  ip: string;
  mask: string;
  prefixLen: number;
  shutdown?: boolean;
  dhcpSelect?: 'global' | 'interface' | 'relay';
  dhcpRelayServerIp?: string;
  dhcpDnsList?: string[];
  vrrpGroups?: Record<number, VrrpGroupConfig>;
  trafficFilterIn?: number;
  trafficFilterOut?: number;
}

export interface SandboxStaticRoute {
  destination: string;
  mask: string;
  prefixLen: number;
  nextHop: string;
  preference?: number;
}

export interface DhcpLease {
  ip: string;
  mac: string;
  clientDeviceId: string;
  clientName: string;
  poolName: string;
  leasedAt: number;
}

export interface DhcpPoolConfig {
  name: string;
  network?: string;
  mask?: string;
  prefixLen?: number;
  gateway?: string;
  dnsList: string[];
  excludedRanges: { start: string; end: string }[];
  leaseDays: number;
  staticBinds: Record<string, string>; // mac -> ip
}

export interface OspfAreaConfig {
  areaId: string; // e.g. "0.0.0.0"
  networks: { network: string; wildcard: string }[];
}

export interface OspfProcessConfig {
  processId: number;
  routerId?: string;
  defaultRouteAdvertise?: boolean;
  areas: Record<string, OspfAreaConfig>;
}

export interface RipProcessConfig {
  processId: number;
  version: 1 | 2;
  undoSummary: boolean;
  networks: string[];
}

export interface AclRule {
  id: number;
  action: 'permit' | 'deny';
  protocol: 'ip' | 'icmp' | 'tcp' | 'udp';
  sourceIp?: string;
  sourceWildcard?: string;
  destIp?: string;
  destWildcard?: string;
}

export interface AclConfig {
  number: number;
  rules: AclRule[];
}

export interface NatStaticEntry {
  globalIp: string;
  insideIp: string;
}

export interface SandboxMstpConfig {
  enabled: boolean;
  mode: 'stp' | 'rstp' | 'mstp';
  stagedRegionName: string;
  stagedRevisionLevel: number;
  stagedInstanceVlanMap: Record<number, number[]>;
  activeRegionName: string;
  activeRevisionLevel: number;
  activeInstanceVlanMap: Record<number, number[]>;
  regionActivated: boolean;
  instancePriorities: Record<number, number>;
  instanceRootRoles: Record<number, 'primary' | 'secondary' | 'normal'>;
}

export type SandboxCliContext =
  | { view: 'user' }
  | { view: 'system' }
  | { view: 'vlan'; vlanId: number }
  | { view: 'interface'; ifName: string }
  | { view: 'eth-trunk'; trunkId: number }
  | { view: 'vlanif'; vlanId: number }
  | { view: 'mst-region' }
  | { view: 'ip-pool'; poolName: string }
  | { view: 'ospf'; processId: number }
  | { view: 'ospf-area'; processId: number; areaId: string }
  | { view: 'rip'; processId: number }
  | { view: 'acl'; aclNumber: number }
  | { view: 'port-group'; members: string[] }
  | { view: 'aaa' }
  | { view: 'user-interface'; uiName: string };

export interface SandboxTerminalLine {
  id: string;
  type: 'info' | 'command' | 'output' | 'error' | 'success' | 'hint' | 'system';
  text: string;
}

export interface SandboxPcConfig {
  mode: 'static' | 'dhcp';
  ip: string;
  mask: string;
  prefixLen: number;
  gateway: string;
  dns?: string;
  dhcpServerIp?: string;
}

export interface SandboxDevice {
  id: string;
  kind: SandboxDeviceKind;
  name: string;
  mac: string;
  x: number;
  y: number;
  poweredOn: boolean;
  portCount: number;
  vlans: number[];
  interfaces: Record<string, SandboxInterfaceConfig>;
  ethTrunks: Record<number, SandboxEthTrunkConfig>;
  vlanifs: Record<number, SandboxVlanifConfig>;
  staticRoutes: SandboxStaticRoute[];
  mstp: SandboxMstpConfig;
  // Extended eNSP protocols
  dhcpEnabled: boolean;
  dhcpPools: Record<string, DhcpPoolConfig>;
  dhcpLeases: DhcpLease[];
  ospfProcesses: Record<number, OspfProcessConfig>;
  ripProcesses: Record<number, RipProcessConfig>;
  acls: Record<number, AclConfig>;
  natStatics: NatStaticEntry[];
  lldpEnabled: boolean;
  infoCenterEnabled: boolean;
  aaaUsers: Record<string, { password: string; privilege: number; services: string[] }>;
  sshEnabled?: boolean;
  telnetEnabled?: boolean;
  rsaKeyCreated?: boolean;
  vtyAuthMode?: string;
  pcConfig?: SandboxPcConfig;
  cliContext: SandboxCliContext;
  cliHistory: string[];
}

export interface SandboxPortRef {
  deviceId: string;
  port: string;
}

export interface SandboxLink {
  id: string;
  from: SandboxPortRef;
  to: SandboxPortRef;
  cableType: 'copper' | 'console';
}

export interface EvaluatedSandboxLink {
  linkId: string;
  physicalUp: boolean;
  isEthTrunk: boolean;
  ethTrunkUp: boolean;
  ethTrunkLabel?: string;
  stpState: 'forwarding' | 'blocking' | 'n/a';
  badgeText: string;
  badgeTone: 'emerald' | 'sky' | 'amber' | 'rose' | 'slate';
  detail: string;
}

export interface EvaluatedStpPort {
  mstId: number;
  port: string;
  role: 'ROOT' | 'DESI' | 'ALTE';
  state: 'FORWARDING' | 'DISCARDING';
}

export interface DynamicRouteEntry {
  destination: string;
  prefixLen: number;
  mask: string;
  proto: 'OSPF' | 'RIP';
  cost: number;
  nextHop: string;
  nextHopDeviceId: string;
  outInterface: string;
}

export interface SandboxEvalResult {
  links: Record<string, EvaluatedSandboxLink>;
  stpByDevice: Record<string, EvaluatedStpPort[]>;
  rootBridgeByInstance: Record<number, string | null>;
  dynamicRoutesByDevice: Record<string, DynamicRouteEntry[]>;
  ospfNeighborsByDevice: Record<string, { peerId: string; peerName: string; peerRouterId: string; peerIp: string; areaId: string; state: string }[]>;
}

export interface SandboxPingResult {
  success: boolean;
  targetIp: string;
  hops: string[];
  reason: string;
  ttl: number;
  rttMs: number[];
}

export interface DhcpDiscoverResult {
  success: boolean;
  assignedIp?: string;
  mask?: string;
  prefixLen?: number;
  gateway?: string;
  dns?: string;
  serverDeviceId?: string;
  serverName?: string;
  serverIp?: string;
  poolName?: string;
  reason: string;
}

export interface PersistedSandboxState {
  version: number;
  devices: SandboxDevice[];
  links: SandboxLink[];
  consoleLines: SandboxTerminalLine[];
  savedAt?: string;
}
