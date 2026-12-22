// Worker for finite-difference ductbank thermal solver
let GRID_SIZE = 20; // number of grid nodes across the ductbank
const CONDUIT_SPECS={
 "EMT":{"1/2":0.304,"3/4":0.533,"1":0.864,"1-1/4":1.496,"1-1/2":2.036,"2":3.356,"2-1/2":5.858,"3":8.846,"3-1/2":11.545,"4":14.753},
 "RMC":{"1/2":0.314,"3/4":0.549,"1":0.887,"1-1/4":1.526,"1-1/2":2.071,"2":3.408,"2-1/2":4.866,"3":7.499,"3-1/2":10.01,"4":12.882,"5":20.212,"6":29.158},
 "PVC Sch 40":{"1/2":0.285,"3/4":0.508,"1":0.832,"1-1/4":1.453,"1-1/2":1.986,"2":3.291,"2-1/2":4.695,"3":7.268,"3-1/2":9.737,"4":12.554,"5":19.761,"6":28.567}
};
const RDUCT_TABLE={
  PVC:{"1/2":0.12,"3/4":0.115,"1":0.11,"1-1/4":0.105,"1-1/2":0.10,"2":0.095,"2-1/2":0.09,"3":0.085,"3-1/2":0.082,"4":0.08,"5":0.078,"6":0.075},
  steel:{"1/2":0.09,"3/4":0.085,"1":0.08,"1-1/4":0.075,"1-1/2":0.07,"2":0.065,"2-1/2":0.06,"3":0.058,"3-1/2":0.056,"4":0.055,"5":0.053,"6":0.05},
  concrete:{"1/2":0.10,"3/4":0.10,"1":0.095,"1-1/4":0.09,"1-1/2":0.088,"2":0.085,"2-1/2":0.082,"3":0.08,"3-1/2":0.078,"4":0.075,"5":0.072,"6":0.07}
};
let CONDUCTOR_PROPS={};
const AWG_AREA={"22":642,"20":1020,"18":1624,"16":2583,"14":4107,"12":6530,"10":10380,"8":16510,"6":26240,"4":41740,"3":52620,"2":66360,"1":83690,"1/0":105600,"2/0":133100,"3/0":167800,"4/0":211600,"250":250000,"350":350000,"500":500000,"750":750000,"1000":1000000};
const BASE_RESISTIVITY={cu:0.017241,al:0.028264};
const TEMP_COEFF={cu:0.00393,al:0.00403};
const RESISTANCE_TABLE={cu:{},al:{}};
for(const sz in AWG_AREA){
  const areaMM2=AWG_AREA[sz]*0.0005067;
  RESISTANCE_TABLE.cu[sz]=BASE_RESISTIVITY.cu/areaMM2;
  RESISTANCE_TABLE.al[sz]=BASE_RESISTIVITY.al/areaMM2;
}

function normalizeSizeKey(size){
  const s=size?size.toString().trim():'';
  if(CONDUCTOR_PROPS[s]) return s;
  const alt=s.replace(/^#/, '');
  if(CONDUCTOR_PROPS[alt]) return alt;
  return s;
}
function sizeToArea(size){
  if(!size) return 0;
  let s=size.toString().trim();
  if(CONDUCTOR_PROPS[s]) return CONDUCTOR_PROPS[s].area_cm;
  if(/mm|sq/i.test(s)) return 0; // metric: the page sends heat_loss_w_per_m instead
  s=s.replace(/^#/, '');
  if(/kcmil/i.test(s)) return parseFloat(s)*1000;
  const m=s.match(/(\d+(?:\/0)?)/);
  if(!m) return 0;
  return AWG_AREA[m[1]]||0;
}
function dcResistance(size,material,temp=20){
  const key=normalizeSizeKey(size);
  const mat=material&&material.toLowerCase().includes('al')?'al':'cu';
  let base;
  const props=CONDUCTOR_PROPS[key];
  if(props){
    base=(mat==='al'?props.rdc_al:props.rdc_cu);
  }else{
    base=RESISTANCE_TABLE[mat][key];
    if(base===undefined){
      const areaCM=sizeToArea(size);
      if(!areaCM) return 0;
      const areaMM2=areaCM*0.0005067;
      base=BASE_RESISTIVITY[mat]/areaMM2;
    }
  }
  return base*(1+TEMP_COEFF[mat]*(temp-20));
}

function getRduct(conduit,params){
  if(!conduit||!conduit.conduit_type)return params.concreteEncasement?0.1:0.08;
  const mat=conduit.conduit_type.includes('PVC')?'PVC':'steel';
  const base=(RDUCT_TABLE[mat]||{})[conduit.trade_size];
  let val=base!==undefined?base:(mat==='PVC'?0.1:0.08);
  if(params.concreteEncasement){
    const extra=RDUCT_TABLE.concrete[conduit.trade_size];
    val+=(extra!==undefined?extra:0.05);
  }
  return val;
}

function fToC(f){ return (f-32)/1.8; }

const INSULATION_TEMP_LIMIT={
  THHN:90,
  XLPE:90,
  PVC:75,
  XHHW:90,
  'XHHW-2':90,
  'THWN-2':90,
  THW:75,
  'THWN':75,
  TW:60,
  UF:60
};

function finiteNumber(value,fallback=0){
  const num=parseFloat(value);
  return Number.isFinite(num)?num:fallback;
}

function cableTemperatureRating(cable){
  const direct=parseFloat(cable?.insulation_rating);
  if(Number.isFinite(direct) && direct>0) return direct;
  const type=String(cable?.insulation_type||'').trim().toUpperCase();
  return INSULATION_TEMP_LIMIT[type] || 90;
}

function cableCurrentCarryingConductors(cable){
  return Math.max(1,finiteNumber(cable?.conductors,1));
}

function skinEffect(size){
  const area=sizeToArea(size)/1000;
  if(!area) return 0;
  const table=[
    [0,0],[100,0],[250,0.05],[500,0.1],
    [1000,0.15],[2000,0.2]
  ];
  for(let i=1;i<table.length;i++){
    const a=table[i-1];
    const b=table[i];
    if(area<=b[0]){
      const t=(area-a[0])/(b[0]-a[0]);
      return a[1]+t*(b[1]-a[1]);
    }
  }
  return table[table.length-1][1];
}

function cableHeatLoss(cable,current=finiteNumber(cable?.est_load,0),rating=cableTemperatureRating(cable)){
  const Rdc=dcResistance(cable.conductor_size,cable.conductor_material,rating);
  if(!Number.isFinite(Rdc) || Rdc<=0) return 0;
  return current*current*Rdc*(1+skinEffect(cable.conductor_size))*cableCurrentCarryingConductors(cable);
}

function isCompleteHeatSource(src){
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

function solve(conduits,cables,params,width,height,gridSize,ductRes,progressCb,heatSources){
  heatSources=heatSources||[];
  const scale=40,margin=20;
  GRID_SIZE=gridSize||GRID_SIZE;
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
  const requestedStep=Math.ceil(Math.max(solverWidth,solverHeight)/GRID_SIZE);
  const referenceStep=Math.ceil(Math.max(referenceSolverWidth,referenceSolverHeight)/GRID_SIZE);
  // Resolve the smallest conduit with about 4 cells across its radius (the grid
  // setting alone gave a 4 in conduit a single cell), within a cell budget.
  let minRadiusPx=Infinity;
  conduits.forEach(cd=>{
    const area=CONDUIT_SPECS[cd.conduit_type]?.[cd.trade_size];
    if(Number.isFinite(area)&&area>0)minRadiusPx=Math.min(minRadiusPx,Math.sqrt(area/Math.PI)*scale);
  });
  let step=Math.max(4,Math.min(requestedStep,referenceStep,scale*2));
  if(Number.isFinite(minRadiusPx))step=Math.max(4,Math.min(step,Math.floor(minRadiusPx/4)));
  while((solverWidth/step)*(solverHeight/step)>120000)step+=2;
  const dx=(0.0254/scale)*step;
  const nx=Math.ceil(solverWidth/step);
  const ny=Math.ceil(solverHeight/step);
  let soil=(params.soilResistivity)||90;
  soil*=1-Math.min(params.moistureContent||0,100)/200;
  const k=100/soil;
  const hConv=10;
  const Bi=hConv*dx/k;
  const earthT=Number.isFinite(params.earthTemp)?params.earthTemp:20;
  const airT=isNaN(params.airTemp)?earthT:params.airTemp;
  const grid=Array.from({length:ny},()=>Array(nx).fill(earthT));
  const newGrid=Array.from({length:ny},()=>Array(nx).fill(earthT));
  const powerGrid=Array.from({length:ny},()=>Array(nx).fill(0));
  const conduitCells={};
  const sourceMask=Array.from({length:ny},()=>Array(nx).fill(false));
  const sourceTemp=Array.from({length:ny},()=>Array(nx).fill(earthT));
  const heatMap={};

  // Precompute cell locations for each conduit
  conduits.forEach(cd=>{
    const Rin=Math.sqrt(CONDUIT_SPECS[cd.conduit_type][cd.trade_size]/Math.PI);
    const cx=(cd.x+Rin)*0.0254;
    const cy=(cd.y+Rin)*0.0254;
    const cxPx=Math.round((cx/0.0254*scale+margin+boundaryPadPx)/step);
    const cyPx=Math.round((cy/0.0254*scale+margin+coverOffsetPx)/step);
    const rPx=Math.max(1,Math.round((Rin*scale)/step));
    const cells=[];
    for(let j=Math.max(0,cyPx-rPx);j<=Math.min(ny-1,cyPx+rPx);j++){
      for(let i=Math.max(0,cxPx-rPx);i<=Math.min(nx-1,cxPx+rPx);i++){
        const dxp=i-cxPx,dyp=j-cyPx;
        if(dxp*dxp+dyp*dyp<=rPx*rPx){
          cells.push([j,i]);
        }
      }
    }
    conduitCells[cd.conduit_id]=cells;
    heatMap[cd.conduit_id]={cx,cy,r:Rin*0.0254,power:0};
  });

  // Distribute heat generation from each cable
  cables.forEach(c=>{
    const h=heatMap[c.conduit_id];
    if(!h) return;
    const current=parseFloat(c.est_load)||0;
    const power=Number.isFinite(c.heat_loss_w_per_m)?c.heat_loss_w_per_m:cableHeatLoss(c,current);
    h.power+=power;
    // Spread the heat over the cells actually used to represent the conduit, so the
    // total injected equals the cable loss whatever the grid resolution
    // (dividing by the analytic circle area does not conserve heat on a coarse grid).
    const cells=conduitCells[c.conduit_id];
    const q=power/(cells.length*k);
    cells.forEach(([j,i])=>{ powerGrid[j][i]+=q; });
  });

  (heatSources||[]).filter(isCompleteHeatSource).forEach(src=>{
    const tempC=fToC(parseFloat(src.temperature));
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
            newGrid[j][i]=tempC;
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
          newGrid[j][i]=tempC;
        }
      }
    }
  });
  const edgeTemp=ductbankFarFieldTemperature(heatMap,{
    earthT,rho:1/k,dx,
    offsetXm:(margin+boundaryPadPx)/scale*0.0254,
    offsetYm:(margin+coverOffsetPx)/scale*0.0254
  });
  const {iter,diff}=relaxDuctbankGrid({grid,powerGrid,sourceMask,sourceTemp,nx,ny,airT,Bi,edgeTemp},progressCb);
  const temps={};
  Object.keys(conduitCells).forEach(cid=>{
    const cells=conduitCells[cid];
    let sum=0;
    cells.forEach(([j,i])=>{sum+=grid[j][i];});
    const base=sum/cells.length;
    const p=heatMap[cid].power||0;
    const cd=conduits.find(c=>c.conduit_id===cid)||{};
    // duct wall + cable-to-duct air gap (supplied by the page from the ampacity model) + user addition
    const rduct=getRduct(cd,params)+((params.ductGapByConduit||{})[cid]||0)+(ductRes||0);
    temps[cid]=base+p*rduct;
  });
  const cropCols=Math.max(1,GRID_SIZE);
  const cropRows=Math.max(1,Math.ceil((height/Math.max(width,1))*GRID_SIZE));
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
  return {grid:visibleGrid,conduitTemps:temps,iter,residual:diff,ambient:earthT};
}

self.onmessage=e=>{
  const {conduits,cables,params,width,height,gridSize,ductThermRes,conductorProps,heatSources}=e.data;
  if(conductorProps) CONDUCTOR_PROPS=conductorProps;
  const res=solve(conduits,cables,params,width,height,gridSize,ductThermRes,(it,max)=>{
    self.postMessage({type:'progress',iter:it,maxIter:max});
  },heatSources);
  self.postMessage({type:'result',grid:res.grid,conduitTemps:res.conduitTemps,iter:res.iter,residual:res.residual,ambient:res.ambient});
};
