// @ts-check
// Finite-difference temperatures of a duct bank: conduits as heated cells in soil under a convecting grade,
// with other heat sources held at their own temperature. No DOM: the page passes in the drawing size.
import { CONDUIT_SPECS, fahrenheitToCelsius, finiteNumber } from './thermalPrimitives.js';

/** @typedef {{ conduit_id: string, conduit_type: string, trade_size: string, x: any, y: any }} DuctbankConduit */

/** Grid nodes across the drawing when the page gives no setting. */
const DEFAULT_GRID_SIZE=20;

/**
 * Conduit and concrete thermal resistance by trade size, K·m/W. thermalWorker.js carries its own copy.
 * @type {Record<string, Record<string, number>>}
 */
export const DUCT_RESISTANCE_TABLE={
  PVC:{"1/2":0.12,"3/4":0.115,"1":0.11,"1-1/4":0.105,"1-1/2":0.10,"2":0.095,"2-1/2":0.09,"3":0.085,"3-1/2":0.082,"4":0.08,"5":0.078,"6":0.075},
  steel:{"1/2":0.09,"3/4":0.085,"1":0.08,"1-1/4":0.075,"1-1/2":0.07,"2":0.065,"2-1/2":0.06,"3":0.058,"3-1/2":0.056,"4":0.055,"5":0.053,"6":0.05},
  concrete:{"1/2":0.10,"3/4":0.10,"1":0.095,"1-1/4":0.09,"1-1/2":0.088,"2":0.085,"2-1/2":0.082,"3":0.08,"3-1/2":0.078,"4":0.075,"5":0.072,"6":0.07}
};

/**
 * Whether a heat source row has everything the solver needs.
 * @param {Record<string, any> | null | undefined} src
 */
export function isCompleteHeatSource(src){
 const width=parseFloat(src?.width);
 const height=parseFloat(src?.height);
 const temperature=parseFloat(src?.temperature);
 const x=parseFloat(src?.x);
 const y=parseFloat(src?.y);
 return Number.isFinite(width) && width > 0
   && Number.isFinite(height) && height > 0
   && Number.isFinite(temperature)
   && Number.isFinite(x)
   && Number.isFinite(y);
}

// <relax-kernel>
// Far-field temperature (C) at grid node (i,j) from every conduit treated as a
// line source with its image above the isothermal grade (IEC 60287-2-1 /
// Kennelly): T = Te + sum P*rho/(2 pi) * ln(d_image / d).
function ductbankFarFieldTemperature(heatMap,opts){
  const {earthT,rho,dx,offsetXm,offsetYm}=opts;
  const sources=Object.values(heatMap).filter(h=>h&&h.power>0).map(h=>({
    x:h.cx+offsetXm,y:h.cy+offsetYm,c:h.power*rho/(2*Math.PI),r:Math.max(h.r,dx/2)
  }));
  return (i,j)=>{
    const x=i*dx,y=j*dx;
    let t=earthT;
    for(const s of sources){
      const d=Math.max(Math.hypot(x-s.x,y-s.y),s.r);
      t+=s.c*Math.log(Math.hypot(x-s.x,y+s.y)/d);
    }
    return t;
  };
}

// Successive over-relaxation for  k * laplacian(T) = -q  on the node grid.
// Side and bottom edges are held at the far-field temperature (edgeTemp), not at
// the undisturbed earth temperature: an edge only one burial depth from the bank
// forced the domain too cool by 13-19%. Iterates until the largest per-sweep
// change is below RELAX_TOLERANCE_C (the previous Jacobi loop stopped on 0.01 C
// per sweep and 2000 sweeps, so finer grids returned badly under-converged results).
function relaxDuctbankGrid(state,progressCb){
  const {grid,powerGrid,sourceMask,sourceTemp,nx,ny,airT,Bi,edgeTemp}=state;
  const RELAX_TOLERANCE_C=1e-4,MAX_SWEEPS=20000;
  const N=nx*ny;
  const t=new Float64Array(N),pw=new Float64Array(N),fixed=new Uint8Array(N);
  for(let j=0;j<ny;j++){
    for(let i=0;i<nx;i++){
      const n=j*nx+i;
      pw[n]=powerGrid[j][i];
      if(sourceMask[j][i]){fixed[n]=1;t[n]=sourceTemp[j][i];}
      else if(j===ny-1||i===0||i===nx-1){fixed[n]=1;t[n]=edgeTemp(i,j);}
      else t[n]=edgeTemp(i,j);
    }
  }
  const omega=Math.min(1.98,2/(1+Math.sin(Math.PI/Math.max(nx,ny))));
  let diff=Infinity,iter=0;
  while(iter<MAX_SWEEPS&&(iter<4||diff>RELAX_TOLERANCE_C)){
    diff=0;
    for(let j=0;j<ny;j++){
      const base=j*nx;
      for(let i=0;i<nx;i++){
        const n=base+i;
        if(fixed[n])continue;
        let val;
        if(j===0){
          val=(t[n+nx]+Bi*airT)/(1+Bi);
        }else{
          const target=0.25*(t[n-1]+t[n+1]+t[n-nx]+t[n+nx]+pw[n]);
          val=t[n]+omega*(target-t[n]);
        }
        const change=Math.abs(val-t[n]);
        if(change>diff)diff=change;
        t[n]=val;
      }
    }
    iter++;
    if(progressCb&&iter%25===0)progressCb(iter,MAX_SWEEPS);
  }
  for(let j=0;j<ny;j++){
    for(let i=0;i<nx;i++)grid[j][i]=t[j*nx+i];
  }
  return {iter,diff};
}
// </relax-kernel>

/**
 * Conduit wall and encasement resistance, K·m/W.
 * @param {Partial<DuctbankConduit> | undefined} conduit
 * @param {{ concreteEncasement?: boolean }} params
 */
export function ductWallResistance(conduit,params){
  if(!conduit||!conduit.conduit_type)return params.concreteEncasement?0.1:0.08;
  const mat=conduit.conduit_type.includes('PVC')?'PVC':'steel';
  const base=(DUCT_RESISTANCE_TABLE[mat]||{})[conduit.trade_size || ''];
  let val=base!==undefined?base:(mat==='PVC'?0.1:0.08);
  if(params.concreteEncasement){
    const extra=DUCT_RESISTANCE_TABLE.concrete[conduit.trade_size || ''];
    val+=(extra!==undefined?extra:0.05);
  }
  return val;
}

/**
 * Solves the conduit temperatures of a bank and samples the part of the grid the drawing shows. The
 * browser normally runs the same method in thermalWorker.js; this copy runs when a worker can't start.
 * @param {object} options
 * @param {DuctbankConduit[]} options.conduits
 * @param {Record<string, any>[]} options.cables each one's `heat_loss_w_per_m`, where it has one, is used in place of its load
 * @param {Record<string, any>} options.params soil, burial and grid settings; temperatures in Celsius
 * @param {number} options.width drawing width, pixels
 * @param {number} options.height drawing height, pixels
 * @param {(cable: Record<string, any>, amps?: number) => number} options.heatLoss W/m at a current
 * @param {(iteration: number, maxIterations: number) => void} [options.onProgress]
 * @returns {{ grid: number[][], conduitTemps: Record<string, number>, iter: number, diff: number, ambient: number }}
 */
export function solveDuctbankTemperatures({conduits,cables,params,width,height,heatLoss,onProgress}){
  const scale=40,margin=20;
  const gridSize=params.gridSize||DEFAULT_GRID_SIZE;
  let minCenterIn=Infinity;
  conduits.forEach(cd=>{
    const area=CONDUIT_SPECS[cd.conduit_type]?.[cd.trade_size];
    if(!Number.isFinite(area) || area<=0) return;
    const Rin=Math.sqrt(area/Math.PI);
    minCenterIn=Math.min(minCenterIn,(finiteNumber(cd.y,0)+Rin));
  });
  if(!Number.isFinite(minCenterIn)) minCenterIn=0;
  const depthIn=Math.max(0,finiteNumber(params.ductbankDepth,0));
  const coverOffsetPx=Math.max(0,(depthIn-minCenterIn)*scale);
  const boundaryPadPx=Math.max(12,depthIn || 36)*scale;
  const solverWidth=width+2*boundaryPadPx;
  const solverHeight=height+coverOffsetPx+boundaryPadPx;
  const referenceWidth=Math.max(1,finiteNumber(params.solverReferenceWidth,width));
  const referenceHeight=Math.max(1,finiteNumber(params.solverReferenceHeight,height));
  const referenceSolverWidth=referenceWidth+2*boundaryPadPx;
  const referenceSolverHeight=referenceHeight+coverOffsetPx+boundaryPadPx;
  const requestedStep=Math.ceil(Math.max(solverWidth,solverHeight)/gridSize);
  const referenceStep=Math.ceil(Math.max(referenceSolverWidth,referenceSolverHeight)/gridSize);
  // Resolve the smallest conduit with about 4 cells across its radius (the grid
  // setting alone gave a 4 in conduit a single cell), within a cell budget.
  let minRadiusPx=Infinity;
  conduits.forEach(cd=>{
    const area=CONDUIT_SPECS[cd.conduit_type]?.[cd.trade_size];
    if(Number.isFinite(area)&&area>0)minRadiusPx=Math.min(minRadiusPx,Math.sqrt(area/Math.PI)*scale);
  });
  let step=Math.max(4,Math.min(requestedStep,referenceStep,scale*2)); // pixel step for solver grid
  if(Number.isFinite(minRadiusPx))step=Math.max(4,Math.min(step,Math.floor(minRadiusPx/4)));
  while((solverWidth/step)*(solverHeight/step)>120000)step+=2;
  const dx=(0.0254/scale)*step;
  const nx=Math.ceil(solverWidth/step);
  const ny=Math.ceil(solverHeight/step);
  /* Thermal resistivity model based on Neher-McGrath and IEEE Std 835
     see docs/AMPACITY_METHOD.md#soil-resistivity-ranges */
  let soil=(params.soilResistivity)||90;
  soil*=1-Math.min(params.moistureContent||0,100)/200;
  const k=100/soil;
  const hConv=10; // W/(m^2*K)
  const Bi=hConv*dx/k;
  const earthT=Number.isFinite(params.earthTemp)?params.earthTemp:20;
  const airT=isNaN(params.airTemp)?earthT:params.airTemp;

  const grid=new Array(ny).fill(0).map(()=>new Array(nx).fill(earthT));
  const powerGrid=new Array(ny).fill(0).map(()=>new Array(nx).fill(0));
  /** @type {Record<string, number[][]>} */
  const conduitCells={};
  const sourceMask=new Array(ny).fill(0).map(()=>new Array(nx).fill(false));
  const sourceTemp=new Array(ny).fill(0).map(()=>new Array(nx).fill(earthT));

  /** @type {Record<string, { cx: number, cy: number, r: number, power: number }>} */
  const heatMap={};
  cables.forEach(c=>{
    const cd=conduits.find(d=>d.conduit_id===c.conduit_id);
    if(!cd)return;
    const Rin=Math.sqrt(CONDUIT_SPECS[cd.conduit_type][cd.trade_size]/Math.PI);
    const cx=(cd.x+Rin)*0.0254,cy=(cd.y+Rin)*0.0254;
    const current=parseFloat(c.est_load)||0;
    const power=Number.isFinite(c.heat_loss_w_per_m)?c.heat_loss_w_per_m:heatLoss(c,current);
    if(!heatMap[c.conduit_id]){
      heatMap[c.conduit_id]={cx,cy,r:Rin*0.0254,power:0};
    }
    heatMap[c.conduit_id].power+=power;
  });

  Object.keys(heatMap).forEach(cid=>{
    const h=heatMap[cid];
    const cxPx=Math.round((h.cx/0.0254*scale+margin+boundaryPadPx)/step);
    const cyPx=Math.round((h.cy/0.0254*scale+margin+coverOffsetPx)/step);
    const rPx=Math.max(1,Math.round((h.r/0.0254*scale)/step));
    const cells=[];
    for(let j=Math.max(0,cyPx-rPx);j<=Math.min(ny-1,cyPx+rPx);j++){
      for(let i=Math.max(0,cxPx-rPx);i<=Math.min(nx-1,cxPx+rPx);i++){
        const dxp=i-cxPx,dyp=j-cyPx;
        if(dxp*dxp+dyp*dyp<=rPx*rPx)cells.push([j,i]);
      }
    }
    // Spread the heat over the cells actually used to represent the conduit, so the
    // total injected equals the cable loss whatever the grid resolution.
    if(cells.length){
      const q=h.power/(cells.length*k);
      cells.forEach(([j,i])=>{powerGrid[j][i]+=q;});
      conduitCells[cid]=cells;
    }
  });

  const heatSources=(params.heatSourceData||[]).filter(isCompleteHeatSource);
  heatSources.forEach(src=>{
    const tempC=fahrenheitToCelsius(parseFloat(src.temperature));
    const shape=(src.shape||'').toLowerCase();
    const x=parseFloat(src.x);
    const y=parseFloat(src.y);
    const w=parseFloat(src.width);
    const ht=parseFloat(src.height);
    if(shape==='circle'){
      const r=Math.max(w,ht)/2;
      const cx=x+r, cy=y+r;
      const cxPx=Math.round((cx*scale+margin+boundaryPadPx)/step);
      const cyPx=Math.round((cy*scale+margin+coverOffsetPx)/step);
      const rPx=Math.max(1,Math.round((r*scale)/step));
      for(let j=Math.max(0,cyPx-rPx);j<=Math.min(ny-1,cyPx+rPx);j++){
        for(let i=Math.max(0,cxPx-rPx);i<=Math.min(nx-1,cxPx+rPx);i++){
          const dxp=i-cxPx,dyp=j-cyPx;
          if(dxp*dxp+dyp*dyp<=rPx*rPx){
            sourceMask[j][i]=true;
            sourceTemp[j][i]=tempC;
            grid[j][i]=tempC;
          }
        }
      }
    }else{
      const x1=Math.round((x*scale+margin+boundaryPadPx)/step);
      const y1=Math.round((y*scale+margin+coverOffsetPx)/step);
      const x2=Math.round(((x+w)*scale+margin+boundaryPadPx)/step);
      const y2=Math.round(((y+ht)*scale+margin+coverOffsetPx)/step);
      for(let j=Math.max(0,y1);j<=Math.min(ny-1,y2);j++){
        for(let i=Math.max(0,x1);i<=Math.min(nx-1,x2);i++){
          sourceMask[j][i]=true;
          sourceTemp[j][i]=tempC;
          grid[j][i]=tempC;
        }
      }
    }
  });

  const edgeTemp=ductbankFarFieldTemperature(heatMap,{
    earthT,rho:1/k,dx,
    offsetXm:(margin+boundaryPadPx)/scale*0.0254,
    offsetYm:(margin+coverOffsetPx)/scale*0.0254
  });
  const {iter,diff}=relaxDuctbankGrid({grid,powerGrid,sourceMask,sourceTemp,nx,ny,airT,Bi,edgeTemp},onProgress);
  /** @type {Record<string, number>} */
  const temps={};
  Object.keys(conduitCells).forEach(cid=>{
    const cells=conduitCells[cid];
    let sum=0;
    cells.forEach(([j,i])=>{sum+=grid[j][i];});
    const base=sum/cells.length;
    const p=heatMap[cid].power||0;
    const cd=conduits.find(d=>d.conduit_id===cid)||{};
    const rduct=ductWallResistance(cd,params)+((params.ductGapByConduit||{})[cid]||0)+(params.ductThermRes||0);
    temps[cid]=base+p*rduct;
  });
  const cropCols=Math.max(1,gridSize);
  const cropRows=Math.max(1,Math.ceil((height/Math.max(width,1))*gridSize));
  const drawingOriginX=Number.isFinite(params.drawingOriginX)?params.drawingOriginX:margin;
  const drawingOriginY=Number.isFinite(params.drawingOriginY)?params.drawingOriginY:margin;
  const cropOriginX=boundaryPadPx+margin-drawingOriginX;
  const cropOriginY=coverOffsetPx+margin-drawingOriginY;
  const visibleGrid=[];
  for(let j=0;j<cropRows;j++){
    const yPx=cropOriginY+(cropRows===1?0:(j/(cropRows-1))*height);
    const sourceJ=Math.min(ny-1,Math.max(0,Math.round(yPx/step)));
    const sourceRow=grid[sourceJ] || [];
    const row=[];
    for(let i=0;i<cropCols;i++){
      const xPx=cropOriginX+(cropCols===1?0:(i/(cropCols-1))*width);
      const sourceI=Math.min(nx-1,Math.max(0,Math.round(xPx/step)));
      row.push(Number.isFinite(sourceRow[sourceI])?sourceRow[sourceI]:earthT);
    }
    visibleGrid.push(row);
  }
  return {grid:visibleGrid,conduitTemps:temps,iter,diff,ambient:earthT};
}
