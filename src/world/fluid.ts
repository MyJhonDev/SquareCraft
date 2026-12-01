export interface FluidState {level:number;source:boolean;falling:boolean;}
export type FluidEdit=[number,number,number,number,boolean];
export const fluidHeight=(state:FluidState):number=>state.source||state.falling?1:(8-state.level)/8;
