/*
 * DemAI Workspace — 2 *illustrative* map options, not routes stored in PostgreSQL.
 * The API comparison (fastest/cleanest) remains fully independent and authoritative.
 * Uses MapLibre already present in DemAI and optional OSRM public demo routing.
 */
let map = null;
let queued = null;
let generation = 0;
let controller = null;
let endpointMarkers = [];

const PREVIEW_A = 'demai-workspace-preview-a';
const PREVIEW_B = 'demai-workspace-preview-b';
const EMPTY = {type:'Feature', properties:{}, geometry:{type:'LineString',coordinates:[]}};
const KNOWN = new Map([
  ['medeu',[76.951,43.235]], ['medeu district',[76.951,43.235]],
  ['center',[76.920,43.243]], ['city center',[76.920,43.243]],
  ['central almaty',[76.920,43.243]], ['almaty central station',[76.920,43.243]],
  ['al farabi',[76.922,43.224]], ['al farabi almaty',[76.922,43.224]],
  ['sdu university',[76.669,43.207]], ['kaskelen',[76.669,43.207]],
  ['auezov',[76.876,43.235]], ['auezov district',[76.876,43.235]]
]);

function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'')
      .toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
}
function coordsOf(name, stations) {
  const key = normalize(name);
  const station = stations.find(s => normalize(s.name) === key || normalize(s.name) === `demo ${key}`);
  if (station && station.latitude != null && station.longitude != null &&
      Number.isFinite(Number(station.latitude)) && Number.isFinite(Number(station.longitude))) {
    return [Number(station.longitude), Number(station.latitude)];
  }
  return KNOWN.get(key) || null;
}
function status(message) {
  const el = document.getElementById('route-preview-status');
  if(el) el.textContent = message;
  const detail = document.getElementById('workspace-preview-detail');
  if(detail) detail.textContent = message;
}
function createLayer(id, color) {
  if (!map.getSource(id)) map.addSource(id,{type:'geojson',data:EMPTY});
  if (!map.getLayer(id+'-halo')) map.addLayer({id:id+'-halo',type:'line',source:id,
    layout:{'line-cap':'round','line-join':'round'},
    paint:{'line-color':color,'line-width':13,'line-opacity':0.25,'line-blur':6}});
  if (!map.getLayer(id+'-line')) map.addLayer({id:id+'-line',type:'line',source:id,
    layout:{'line-cap':'round','line-join':'round'},
    paint:{'line-color':color,'line-width':5,'line-opacity':0.98}});
}
function ready() {
  if (!map) return false;
  try { createLayer(PREVIEW_A,'#55e7ff'); createLayer(PREVIEW_B,'#75ffae'); return true; }
  catch (err) { console.warn('Workspace map previews unavailable:',err); return false; }
}
function draw(id, points, dashed) {
  if(!ready() || points.length < 2) return;
  map.getSource(id).setData({type:'Feature', properties:{illustrative:true},
    geometry:{type:'LineString',coordinates:points}});
  map.setPaintProperty(id+'-line','line-dasharray',dashed ? [1.5,1.5] : [1,0.01]);
}
function removeMarkers(){ endpointMarkers.forEach(marker=>marker.remove()); endpointMarkers=[]; }
function addEndpoint(point, kind, name){
  if(!window.maplibregl) return;
  const node=document.createElement('div');
  node.className='demai-map-endpoint demai-map-endpoint-'+kind;
  const dot=document.createElement('span'); dot.className='demai-endpoint-dot';
  dot.textContent=kind==='start'?'S':'E';
  const label=document.createElement('span'); label.className='demai-endpoint-label'; label.textContent=name;
  node.append(dot,label);
  node.title=(kind==='start'?'Start: ':'Destination: ')+name;
  node.setAttribute('aria-label',node.title);
  const marker=new window.maplibregl.Marker({element:node,anchor:'bottom'})
    .setLngLat(point).addTo(map);
  endpointMarkers.push(marker);
}
function camera(from,to,via){
  try{
    const bounds=new window.maplibregl.LngLatBounds(from,from);
    [to,via].forEach(pt=>bounds.extend(pt));
    map.fitBounds(bounds,{padding:{top:100,bottom:95,left:85,right:85},maxZoom:14.3,pitch:38,
       duration:window.matchMedia?.('(prefers-reduced-motion: reduce)').matches?0:800});
  }catch(err){console.info('Map bounds could not update:',err)}
}
// Perpendicular intermediate point: only a visual guide or routing *via point*, never a DB path.
function viaPoint(from,to){
  const lat=(from[1]+to[1])/2;
  const dlon=(to[0]-from[0])*Math.cos(lat*Math.PI/180);
  const dlat=to[1]-from[1];
  const dist=Math.hypot(dlon,dlat)||0.01;
  const offset=Math.max(.004,Math.min(.011,dist*.28));
  // True perpendicular in degree coordinates adjusted for longitude distortion.
  return [(from[0]+to[0])/2 + (-dlat/dist)*offset/Math.cos(lat*Math.PI/180),
          (from[1]+to[1])/2 + (dlon/dist)*offset];
}
function validPath(r){
  const c=r?.geometry?.coordinates;
  return Array.isArray(c)&&c.length>1&&c.every(pt=>Array.isArray(pt)&&pt.length>=2 &&
    Number.isFinite(pt[0])&&Number.isFinite(pt[1])) ? c : null;
}
async function getRoad(from,to,via,signal){
  const base='https://router.project-osrm.org/route/v1/driving/';
  const search='?overview=full&geometries=geojson';
  const path=[from,to].map(p=>p.join(',')).join(';');
  const response=await fetch(base+path+search+'&alternatives=true',{signal});
  if(!response.ok) throw new Error(`OSRM HTTP ${response.status}`);
  const data=await response.json();
  if(data.code!=='Ok') throw new Error(`OSRM: ${data.code}`);
  const first=validPath(data.routes?.[0]);
  if(!first) throw new Error('No road geometry returned');
  let second=validPath(data.routes?.[1]);
  if(!second){
    // Ask road service for a different route through a nearby waypoint.
    const viaPath=[from,via,to].map(p=>p.join(',')).join(';');
    const viaResponse=await fetch(base+viaPath+search,{signal});
    if(viaResponse.ok){const viaData=await viaResponse.json();second=validPath(viaData.routes?.[0]);}
  }
  // An alternate API response may repeat exactly the same path.
  // In that case keep the visibly distinct schematic guide, not a duplicate line.
  if(second && JSON.stringify(second)===JSON.stringify(first)) second=null;
  return {first,second};
}
export function registerWorkspaceMap(instance){
  map=instance;
  if(!ready()) return;
  if(queued){const [a,b,c]=queued;queued=null;void showWorkspaceRoutes(a,b,c);}
}
export function clearWorkspaceRoutes(){
  generation++;controller?.abort();controller=null;queued=null;
  removeMarkers();
  if(ready()) {map.getSource(PREVIEW_A).setData(EMPTY);map.getSource(PREVIEW_B).setData(EMPTY);}
  status('Choose a journey to see two illustrative previews');
}
export async function showWorkspaceRoutes(start,end,stations=[]){
  const current=++generation;
  controller?.abort();controller=null;
  const from=coordsOf(start,stations); const to=coordsOf(end,stations);
  if(!from || !to){
    removeMarkers();status('No map coordinates for this pair; route comparison is still available');return;
  }
  if(!map){queued=[start,end,stations];status('Waiting for the city map');return;}
  if(!ready()){queued=[start,end,stations];status('Waiting for map style');return;}
  const via=viaPoint(from,to);
  removeMarkers();addEndpoint(from,'start',start);addEndpoint(to,'end',end);
  // On unreliable networks immediately display two different but DASHED schematic guides.
  draw(PREVIEW_A,[from,to],true);
  draw(PREVIEW_B,[from,via,to],true);
  camera(from,to,via);
  status('Two dashed schematic guides — requesting road previews…');
  const ctl=new AbortController();controller=ctl;
  const timeout=setTimeout(()=>ctl.abort(),10500);
  try{
    const {first,second}=await getRoad(from,to,via,ctl.signal);
    if(current!==generation) return;
    draw(PREVIEW_A,first,false);
    if(second){draw(PREVIEW_B,second,false);status('Two road previews — not the stored database paths');}
    else {draw(PREVIEW_B,[from,via,to],true);status('One road preview + one dashed schematic guide');}
  }catch(err){
    if(current!==generation) return;
    console.info('OSRM road previews unavailable; retaining schematic guides:',err);
    status('Two dashed schematic guides — road service unavailable');
  }finally{clearTimeout(timeout);if(controller===ctl)controller=null;}
}
