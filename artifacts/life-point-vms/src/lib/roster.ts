export type Branch = {
  id: string;
  code: string;
  name: string;
  tailscale_domain: string | null;
  archive_url?: string | null;
  created_at?: string;
  updated_at?: string;
};
export type CameraBrand = 'hikvision' | 'ezviz' | 'unknown';
export type Camera = {
  id: string;
  branch_id: string;
  code: string;
  name: string;
  zone: string;
  stream_key: string | null;
  brand?: CameraBrand;
  camera_local_ip?: string | null;
  resolution: string;
  online: boolean;
  created_at?: string;
  updated_at?: string;
};

export const demoBranches: Branch[] = [
  { id: 'b1', code: 'LP-01', name: 'Main HQ Branch', tailscale_domain: null },
  { id: 'b2', code: 'LP-02', name: 'Downtown Clinic', tailscale_domain: null },
  { id: 'b3', code: 'LP-03', name: 'Northgate Mall', tailscale_domain: null },
  { id: 'b4', code: 'LP-04', name: 'Westside Plaza', tailscale_domain: null },
  { id: 'b5', code: 'LP-05', name: 'Eastview Medical', tailscale_domain: null },
  { id: 'b6', code: 'LP-06', name: 'Harborview', tailscale_domain: null },
  { id: 'b7', code: 'LP-07', name: 'Central Depot', tailscale_domain: null },
];

const camerasByBranch: [string, [string, string, boolean][]][] = [
  ['b1', [['CAM-01','Dispensary Counter',true],['CAM-02','Main Entrance',true],['CAM-03','Cash Register 01',true],['CAM-04','Vault Storage',true]]],
  ['b2', [['CAM-05','Reception Lobby',true],['CAM-06','Rx Pickup Window',true],['CAM-07','Retail Aisle A',true]]],
  ['b3', [['CAM-08','Mall Entry Gate',true],['CAM-09','OTC Health Shelves',true],['CAM-10','POS Terminal 02',false]]],
  ['b4', [['CAM-11','Drive-Thru Lane',true],['CAM-12','Compounding Lab',true],['CAM-13','Front Parking Lot',true]]],
  ['b5', [['CAM-14','Waiting Lounge',true],['CAM-15','Cold Chain Fridge',true],['CAM-16','Rear Emergency Exit',true]]],
  ['b6', [['CAM-17','Dispensary Desk',true],['CAM-18','Loading Bay Dock',false]]],
  ['b7', [['CAM-19','Central Warehouse',true],['CAM-20','Dispatch Gate 01',true]]],
];
export const demoCameras: Camera[] = camerasByBranch.flatMap(([branch_id, rows]) => rows.map(([code, name, online], i) => ({
  id: code.toLowerCase(), branch_id, code, name, zone: name, stream_key: null, resolution: i === 3 ? 'SD' : 'HD', online,
})));
