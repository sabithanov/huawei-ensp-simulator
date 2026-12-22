import type { SandboxDevice, SandboxLink } from './sandbox';

export type ExamCriterionType =
  | 'vlan'
  | 'port-access'
  | 'port-trunk'
  | 'eth-trunk'
  | 'mstp-region'
  | 'mstp-root'
  | 'interface-ip'
  | 'dhcp-server'
  | 'ospf-neighbor'
  | 'static-route'
  | 'vrrp'
  | 'acl'
  | 'ping-pass'
  | 'ping-fail';

export interface ExamCriterion {
  id: string;
  title: string;
  points: number;
  type: ExamCriterionType;
  deviceName?: string; // Target device hostname (e.g. "SW1", "AR1", "PC1")
  port?: string; // e.g. "G0/0/1", "Vlanif10", "G0/0/0.10"
  vlans?: number[]; // Expected VLANs
  ip?: string; // Expected IP, target ping IP, virtual IP, or destination network
  prefixLen?: number; // Expected mask prefix
  instanceId?: number; // MSTP instance ID
  role?: 'primary' | 'secondary'; // MSTP root role
}

export interface CustomExamPackage {
  version: 1;
  id: string;
  title: string;
  description: string;
  author: string;
  timeLimitMinutes: number; // 0 = unlimited
  strictNoHints: boolean;
  stripCables: boolean;
  starterDevices: SandboxDevice[];
  starterLinks: SandboxLink[];
  criteria: ExamCriterion[];
  createdAt: string;
}

export interface CriterionEvalResult {
  criterion: ExamCriterion;
  passed: boolean;
  earnedPoints: number;
  detail: string;
}

export interface ExamEvalReport {
  totalEarned: number;
  totalPossible: number;
  percent: number;
  passedCount: number;
  totalCount: number;
  results: CriterionEvalResult[];
}

export interface ExamSubmissionPackage {
  version: 1;
  kind: 'ensp-exam-submission';
  exam: CustomExamPackage;
  studentName: string;
  studentGroup: string;
  submittedAt: string;
  elapsedSeconds: number;
  devices: SandboxDevice[];
  links: SandboxLink[];
  reportedScore: number;
  reportedMaxScore: number;
  checksum: string;
}

export interface ActiveStudentExamSession {
  exam: CustomExamPackage;
  studentName: string;
  studentGroup: string;
  startedAt: number;
  submitted: boolean;
}
