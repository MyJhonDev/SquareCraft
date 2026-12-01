export const CAMERA_MODES=['first','third','front'] as const;
export type CameraMode=typeof CAMERA_MODES[number];
export const CAMERA_LABELS:Record<CameraMode,string>={first:'Primeira pessoa',third:'Terceira pessoa',front:'Frontal'};
export function normalizeCameraMode(value:unknown):CameraMode{return CAMERA_MODES.includes(value as CameraMode)?value as CameraMode:'first';}
export function nextCameraMode(mode:CameraMode):CameraMode{return CAMERA_MODES[(CAMERA_MODES.indexOf(mode)+1)%CAMERA_MODES.length];}
