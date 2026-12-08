"use strict";

const $ = id => document.getElementById(id);
const names = {cattle:"Cattle", goat:"Goats", sheep:"Sheep", buffalo:"Buffaloes"};
const colors = {cattle:"#15776d", goat:"#d78638", sheep:"#7662ab", buffalo:"#366a9d"};
const regionLabel = () => state.data.subset ? "Loaded areas" : "World";
const regionalUnit = "Gg CH₄ yr⁻¹";
const pixelUnit = "kg CH₄ km⁻² yr⁻¹";
const number = new Intl.NumberFormat("en", {maximumFractionDigits: 3});
const compact = new Intl.NumberFormat("en", {notation:"compact", maximumFractionDigits:1});
const format = value => value == null ? "—" : value > 0 && value < .001 ? value.toExponential(2) : number.format(value);
const canvas = $("canvas");
const ctx = canvas.getContext("2d");
const map = {z:3, x:0, y:0, width:0, height:0, dpr:1, frame:0};
const state = {data:null, active:[], year:2022, country:null, province:null,
               view:"region", mode:"inspect", pixel:null, opacity:0.7};
const tiles = new Map();
const liveCostTiles = new Map();
const worldRgb = new Image();
worldRgb.onload = queueMap;
worldRgb.src = "world-rgb.webp";
const staticAtlas = window.atlasStatic;
const nativeAtlas = window.atlasNative;
let pixelRequest = 0;
let adminRequest=0;
const adminCache=new Map();
const adminSelectors=[["state","adminState"],["municipality","adminMunicipality"]];
let adminAreas=[];
let adminCatalog=null;

function el(tag, content, className) {
  const node = document.createElement(tag);
  if (content != null) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function mercator(lon, lat) {
  const radians = lat * Math.PI / 180;
  return [(lon+180)*256/360, (1-Math.asinh(Math.tan(radians))/Math.PI)*128];
}

function unproject(x, y) {
  return [x*360/256-180, Math.atan(Math.sinh(Math.PI*(1-y/128)))*180/Math.PI];
}

function boundariesPath(geometry) {
  const path = new Path2D();
  const polygons = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  for (const polygon of polygons) {
    for (const ring of polygon) {
      ring.forEach(([lon,lat], i) => {
        const [x,y] = mercator(lon,lat);
        if (i) path.lineTo(x,y);
        else path.moveTo(x,y);
      });
      path.closePath();
    }
  }
  return path;
}

function fit(bounds) {
  let [left,bottom,right,top] = bounds;
  if (bounds===state.data?.extent) { bottom=-58; top=82; }
  const [x0,y0] = mercator(left,top);
  const [x1,y1] = mercator(right,bottom);
  const ratio = Math.min((map.width*.94)/Math.max(x1-x0,.001),
                         (map.height*.92)/Math.max(y1-y0,.001));
  map.z = Math.max(-2, Math.min(11, Math.log2(ratio)));
  map.x = (x0+x1)/2;
  map.y = (y0+y1)/2;
  queueMap();
}

function queueMap() {
  if (!map.frame) map.frame = requestAnimationFrame(drawMap);
}

function resizeMap() {
  const bbox = $("map").getBoundingClientRect();
  const start = !map.width;
  map.dpr = Math.min(2, window.devicePixelRatio || 1);
  map.width = bbox.width;
  map.height = bbox.height;
  canvas.width = Math.round(map.width*map.dpr);
  canvas.height = Math.round(map.height*map.dpr);
  if (start && state.data) fit(state.data.extent);
  queueMap();
}

function shownProvinces() {
  return !mitigation && state.country ? state.provinces.get(state.country.iso) || [] : [];
}

function hasActiveFiles() {
  return state.active.length && state.active.every(a => state.available.has(`${state.year}/${a}`));
}

function tileImage(z,x,y) {
  const url = `/tiles/${z}/${x}/${y}.png?v=4&year=${state.year}&animals=${state.active.join(",")}`;
  if (!tiles.has(url)) {
    const entry = {image:new Image(), ready:false};
    entry.image.onload = () => {entry.ready=true; queueMap();};
    entry.image.onerror = () => {
      if (url.endsWith(`year=${state.year}&animals=${state.active.join(",")}`))
        $("mapStatus").textContent = "Some map tiles could not be loaded.";
    };
    entry.image.src = url;
    tiles.set(url,entry);
    if (tiles.size > 275) tiles.delete(tiles.keys().next().value);
  }
  return tiles.get(url);
}

function costCanvas(data,ids,zones,size,cost) {
  const image=document.createElement("canvas");
  image.width=image.height=size;
  const context=image.getContext("2d");
  const pixels=context.createImageData(size,size);
  const rgb=new Map(), values={};
  const count=size*size;
  for (let i=0;i<count;i++) {
    if (!zones[i]) continue;
    for (let j=0;j<ids.length;j++) values["2022/"+cost.species[j]]=data[ids[j]*count+i];
    const hex=cost.paint(zones[i],values);
    if (!hex) continue;
    if (!rgb.has(hex)) rgb.set(hex,hex.slice(1).match(/../g).map(pair=>parseInt(pair,16)));
    pixels.data.set(rgb.get(hex),i*4);
    pixels.data[i*4+3]=255;
  }
  context.putImageData(pixels,0,0);
  return image;
}

function drawLiveCost(cost,z,originX,originY,width,height) {
  const zoom=Math.min(8,Math.max(2,Math.floor(z)));
  const size=256*2**(z-zoom);
  const count=256*256;
  for (let y=Math.max(0,Math.floor(originY/size));y<Math.min(2**zoom,(originY+height)/size);y++) {
    for (let x=Math.max(0,Math.floor(originX/size));x<Math.min(2**zoom,(originX+width)/size);x++) {
      const key=`${zoom}/${x}/${y}/${cost.key}`;
      if (!liveCostTiles.has(key)) {
        const entry={canvas:null};
        liveCostTiles.set(key,entry);
        if (liveCostTiles.size>128) liveCostTiles.delete(liveCostTiles.keys().next().value);
        fetch(`/api/cost-tiles/${zoom}/${x}/${y}.bin.gz?animals=${cost.species.join(",")}`)
          .then(async response=>{
            if (!response.ok) throw new Error("Cost tile request failed");
            const stream=response.body.pipeThrough(new DecompressionStream("gzip"));
            const bytes=await new Response(stream).arrayBuffer();
            if (bytes.byteLength!==count*(2+4*cost.species.length)) throw new Error("Invalid tile size");
            const zones=new Uint16Array(bytes,0,count);
            const data=new Float32Array(bytes,count*2);
            entry.canvas=costCanvas(data,cost.species.map((_,i)=>i),zones,256,cost);
            queueMap();
          }).catch(()=>{
            if (mac.mapLayer()==="pixelCost" && mac.pixelStyle().key===cost.key)
              $("mapStatus").textContent="Could not load a local pixel cost tile.";
          });
      }
      const image=liveCostTiles.get(key).canvas;
      if (image) ctx.drawImage(image,x*size-originX,y*size-originY,size,size);
    }
  }
}

function drawMap() {
  map.frame = 0;
  if (!state.data || !map.width) return;
  const {width,height,dpr,z} = map;
  const scale = 2**z;
  const originX = map.x*scale - width/2;
  const originY = map.y*scale - height/2;
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.fillStyle = "#e1ebef";
  ctx.fillRect(0,0,width,height);
  ctx.setTransform(dpr*scale,0,0,dpr*scale,-originX*dpr,-originY*dpr);
  const hasRgb=worldRgb.complete && worldRgb.naturalWidth>0;
  if (hasRgb) {
    ctx.imageSmoothingEnabled=true;
    ctx.drawImage(worldRgb,0,0,256,256);
  }
  ctx.lineWidth = .6/scale;
  ctx.strokeStyle = hasRgb ? "#f2f7fa44" : "#b6cbd2";
  ctx.beginPath();
  for (let lon=-180; lon<=180; lon+=30) {
    const [x,y] = mercator(lon,85);
    ctx.moveTo(x,y); ctx.lineTo(x,mercator(lon,-85)[1]);
  }
  for (let lat=-60; lat<=60; lat+=30) {
    const [x,y] = mercator(-180,lat);
    ctx.moveTo(x,y); ctx.lineTo(256,y);
  }
  ctx.stroke();
  if (!hasRgb) {
    ctx.fillStyle = "#f7f6f0";
    for (const feature of state.countries) ctx.fill(feature.path,"evenodd");
  }

  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = state.opacity;
  const mitigationLayer=mitigation ? mac.mapLayer() : "emissions";
  if (mitigationLayer==="pixelCost") {
    if (state.opacity>0 && hasActiveFiles()) {
      const cost=mac.pixelStyle();
      if (staticAtlas) {
        if (z>=state.data.staticGrid.zoom-2)
          staticAtlas.drawCost(ctx,cost,z,originX,originY,width,height);
      } else {
        drawLiveCost(cost,z,originX,originY,width,height);
      }
    }
  } else if (mitigationLayer!=="emissions") {
    ctx.setTransform(dpr*scale,0,0,dpr*scale,-originX*dpr,-originY*dpr);
    mac.paint(ctx);
  } else if (!mitigation && state.opacity>0 && hasActiveFiles() && nativeAtlas && z>=7) {
    nativeAtlas.draw(ctx,state.year,state.active,z,originX,originY,width,height);
  } else if (state.opacity>0 && hasActiveFiles() && staticAtlas) {
    staticAtlas.draw(ctx,state.year,state.active,z,originX,originY,width,height);
  } else if (state.opacity>0 && hasActiveFiles()) {
    const tileZoom = Math.max(0,Math.floor(z));
    const size = 256*2**(z-tileZoom);
    for (let y=Math.max(0,Math.floor(originY/size)); y<Math.min(2**tileZoom,(originY+height)/size); y++) {
      for (let x=Math.max(0,Math.floor(originX/size)); x<Math.min(2**tileZoom,(originX+width)/size); x++) {
        const tile = tileImage(tileZoom,x,y);
        if (tile.ready) ctx.drawImage(tile.image,Math.round(x*size-originX),Math.round(y*size-originY),size,size);
      }
    }
  }

  ctx.setTransform(dpr*scale,0,0,dpr*scale,-originX*dpr,-originY*dpr);
  ctx.globalAlpha = 1;
  const stroke = (features, color, line) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = line/scale;
    for (const feature of features) ctx.stroke(feature.path);
  };
  stroke(state.countries,"#526b65ac",1);

  const region = state.province || state.country;
  if (region) {
    stroke([region],"#fff9dc",4);
    stroke([region],"#194d46",2);
  }
  if (state.pixel) {
    const [x,y] = mercator(state.pixel.lon,state.pixel.lat);
    ctx.beginPath(); ctx.arc(x,y,5.5/scale,0,2*Math.PI);
    ctx.fillStyle = "#be592d"; ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 2/scale; ctx.stroke();
  }
  ctx.setTransform(1,0,0,1,0,0);
}

function zoom(amount, x=map.width/2, y=map.height/2) {
  const before = 2**map.z;
  map.z = Math.max(-2,Math.min(11,map.z+amount));
  const delta = 1/before-1/(2**map.z);
  map.x += (x-map.width/2)*delta;
  map.y += (y-map.height/2)*delta;
  queueMap();
}

function move(x,y) {
  map.x = Math.max(0,Math.min(256,map.x+x/2**map.z));
  map.y = Math.max(0,Math.min(256,map.y+y/2**map.z));
  queueMap();
}

function options(select, features, label) {
  const first = new Option(label,"");
  select.replaceChildren(first,...features.map(f => new Option(f.name,String(f.id))));
}

function selectArea(country,province=null,location=null) {
  if (mitigation) {
    state.country=country;
    mac.updateArea(country,"",location);
    refresh();
    fit(country?.bbox || state.data.extent);
    return;
  }
  state.country = country;
  state.province = province;
  $("country").value = country?.id || "";
  const request=++adminRequest;
  adminAreas=[];
  $("adminCredit").replaceChildren();
  $("adminStatus").textContent="";
  for (const [,id] of adminSelectors) {
    const select=$(id);
    select.disabled=true;
    options(select,[],country ? "Loading areas…" : "Select a country first");
  }
  setView("region");
  fit(country?.bbox || state.data.extent);
  if (country) loadAdminAreas(country,request);
}

function adminData(url) {
  if (!adminCache.has(url)) {
    const pending=fetch(url).then(async response=>{
      if (!response.ok) throw new Error("Could not load administrative data.");
      return response.json();
    }).catch(error=>{adminCache.delete(url);throw error;});
    adminCache.set(url,pending);
  }
  return adminCache.get(url);
}

async function staticData(url) {
  if (!adminCache.has(url)) {
    const pending=fetch(url).then(async response=>{
      if (!response.ok) throw Object.assign(new Error("Could not load administrative data."),{status:response.status});
      const stream=response.body.pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).json();
    }).catch(error=>{adminCache.delete(url);throw error;});
    adminCache.set(url,pending);
  }
  return adminCache.get(url);
}

function areaChildren(iso,level) {
  return staticAtlas ? staticData(`admin/children/${iso}-${level}.json.gz`) :
    adminData(`/api/admin/children/${iso}/${level}`);
}

async function areaSummary(iso,level,index) {
  if (!staticAtlas) return adminData(`/api/admin/summary/${iso}/${level}/${index}`);
  const areas=await staticData(`admin/summary/${iso}-${level}.json.gz`);
  return areas[index] || {emissions:{},headcounts:{}};
}

function fillSelector(slot,parent=null) {
  const select=$(slot==="state" ? "adminState" : "adminMunicipality");
  const all=adminAreas.filter(feature=>feature.slot===slot);
  if (!all.length) return;
  const shown=parent==null ? all : all.filter(feature=>feature.parent===parent);
  const seen=new Map();
  for (const feature of shown) seen.set(feature.name,(seen.get(feature.name) || 0)+1);
  const states=new Map(adminAreas.filter(f=>f.slot==="state").map(f=>[f.id,f.name]));
  const labelled=shown.map(feature=>({id:feature.id,
    name:seen.get(feature.name)>1 && states.has(feature.parent) ? `${feature.name} (${states.get(feature.parent)})` : feature.name}));
  options(select,labelled,!shown.length ? "No equivalent in this state" :
    slot==="state" ? "All states or equivalent" : "All municipalities or equivalent");
  select.disabled=!shown.length;
}

async function loadAdminAreas(country,request) {
  const status=$("adminStatus");
  try {
    adminCatalog ??= staticAtlas ? await adminData("admin/index.json") : await adminData("/admin-catalog.json");
  } catch {
    if (request!==adminRequest) return;
    for (const [,id] of adminSelectors) options($(id),[],staticAtlas ? "Not included in this export" : "Administrative catalog unavailable");
    status.textContent=staticAtlas ? "This export has no subdivisions. See LEIA-ME to add them." :
      "Could not load the administrative catalog. Select the country again to retry.";
    return;
  }
  if (request!==adminRequest) return;
  const published=adminCatalog[country.iso] || [];
  const collator=new Intl.Collator("en");
  await Promise.all(adminSelectors.map(async ([slot,id])=>{
    const select=$(id);
    const entry=published.find(item=>item.slot===slot);
    if (!entry) {
      options(select,[],"No equivalent available");
      return;
    }
    const level=entry.level;
    try {
      const {features,source,license}=await areaChildren(country.iso,level);
      if (request!==adminRequest) return;
      const areas=features.map(feature=>({...feature,slot,remote:true}));
      areas.sort((a,b)=>collator.compare(a.name,b.name));
      adminAreas.push(...areas);
      if (!areas.length) options(select,[],"No equivalent available");
      else {
        const composite=source==="geoBoundaries CGAZ";
        const credit=el("a",`ADM${level} · ${composite ? "geoBoundaries CGAZ (simplified)" : "geoBoundaries gbOpen"}${license ? " · "+license : ""}`);
        credit.href=composite ? "https://www.geoboundaries.org/globalDownloads" : `https://www.geoboundaries.org/api/current/gbOpen/${country.iso}/ADM${level}/`;
        credit.target="_blank";
        credit.rel="noopener noreferrer";
        $("adminCredit").append(credit);
      }
    } catch {
      if (request!==adminRequest) return;
      options(select,[],"Could not load boundaries");
      status.textContent="Some boundaries could not be loaded. Select the country again to retry.";
    }
  }));
  if (request!==adminRequest) return;
  // Both levels are loaded here, so repeated names can carry the state name.
  for (const [slot] of adminSelectors) fillSelector(slot);
}

function selectSubdivision(feature) {
  state.province=feature;
  if (feature && !feature.path) feature.path=boundariesPath(feature.geometry);
  const parent=feature?.slot==="state" ? feature.id : feature?.parent ?? null;
  fillSelector("municipality",parent);
  $("adminState").value=parent==null ? "" : String(parent);
  $("adminMunicipality").value=feature?.slot==="municipality" ? String(feature.id) : "";
  if (feature) {
    feature.error=false;
    feature.loading=true;
    areaSummary(state.country.iso,feature.level,feature.id).then(summary=>{
      feature.aggregates=summary;
    }).catch(()=>{feature.error=true;}).finally(()=>{
      feature.loading=false;
      if (state.province===feature) drawDetails();
    });
  }
  setView("region");
  fit(feature?.bbox || state.country.bbox);
}

function setView(view) {
  state.view = view;
  $("regionTab").setAttribute("aria-pressed",view==="region");
  $("pixelTab").setAttribute("aria-pressed",view==="pixel");
  drawDetails();
}

function chooseMode(mode) {
  state.mode = mode;
  $("inspect").setAttribute("aria-pressed",mode==="inspect");
  $("select").setAttribute("aria-pressed",mode==="select");
}

async function clickMap(e) {
  const x = map.x+(e.offsetX-map.width/2)/2**map.z;
  const y = map.y+(e.offsetY-map.height/2)/2**map.z;
  const [lon,lat] = unproject(x,y);
  if (state.mode==="select") {
    const slots=state.province?.slot==="state" ? ["state","municipality"] : ["municipality","state"];
    let subdivision;
    for (const slot of slots) {
      subdivision=adminAreas.find(feature=>{
        if (feature.slot!==slot) return false;
        const [west,south,east,north]=feature.bbox;
        if (lon<west || lon>east || lat<south || lat>north) return false;
        if (!feature.path) feature.path=boundariesPath(feature.geometry);
        return ctx.isPointInPath(feature.path,x,y,"evenodd");
      });
      if (subdivision) break;
    }
    if (subdivision) selectSubdivision(subdivision);
    else {
      const country = state.countries.reduce((result,f) =>
        f.id > (result?.id || 0) && ctx.isPointInPath(f.path,x,y,"evenodd") ? f : result, null);
      if (country) selectArea(country,null,mitigation ? {lon,lat,x,y} : null);
    }
    return;
  }
  const request = ++pixelRequest;
  state.pixel = {lon,lat,loading:true};
  setView("pixel");
  queueMap();
  try {
    let values;
    if (nativeAtlas) {
      values = await nativeAtlas.pixel(x,y);
    } else if (staticAtlas) {
      values = await staticAtlas.pixel(x,y);
    } else {
      const response = await fetch(`/api/pixel?lon=${lon}&lat=${lat}&headcounts=1`);
      if (!response.ok) throw new Error("Pixel request failed");
      values = await response.json();
    }
    if (request === pixelRequest) state.pixel = {lon,lat,values};
  } catch {
    if (request === pixelRequest) state.pixel = {lon,lat,error:true};
  }
  if (request === pixelRequest && state.view==="pixel") drawDetails();
}

function yearValue(year,animal,pixel,region,headcount=false) {
  const key = `${year}/${animal}`;
  if (pixel) {
    const values = headcount ? state.pixel?.values?.headcounts : state.pixel?.values;
    return values?.[key] ?? null;
  }
  if (region?.remote) return region.aggregates?.[headcount?"headcounts":"emissions"]?.[key]?.[0] ?? null;
  const summary = headcount ? state.data.headcountSummary : state.data.summary;
  const rows = summary?.[key];
  if (!rows) return null;
  if (region) return rows[region.id]?.[0] ?? null;
  const countries = state.countries.map(f => rows[f.id]).filter(Boolean);
  return countries.length ? countries.reduce((sum,r)=>sum+r[0],0) : null;
}

function totalOf(values, allowPartial) {
  const available = values.filter(value=>value!=null);
  return available.length && (allowPartial || available.length===values.length)
    ? available.reduce((a,b)=>a+b,0) : null;
}

function drawDetails() {
  if (!state.data) return;
  const detail = $("detail");
  if (mitigation) return mac.render(detail,state.country);
  const pixel = state.view==="pixel";
  const region = state.province || state.country;
  const unit = pixel ? pixelUnit : regionalUnit;
  detail.replaceChildren(el("h2",pixel ? "Selected pixel" : region?.name || regionLabel()));
  if (!pixel && region?.remote && (region.loading || region.error)) {
    detail.append(el("p",region.loading?"Calculating native-raster totals for 2000–2022…":
      "Could not calculate totals. Reselect the subdivision to retry.","subtle"));
    return;
  }
  const coords = state.pixel;
  if (pixel && (!coords || coords.loading || coords.error)) {
    detail.append(el("p",!coords ? "Click the map in Inspect pixel mode." : coords.loading ?
      "Reading the native raster time series…" : "The pixel could not be read. Click the map to retry.","subtle"));
    return;
  }
  if (pixel) detail.append(el("p",`${coords.lat.toFixed(4)}°, ${coords.lon.toFixed(4)}° (lat, lon)`,"subtle"));
  if (pixel && staticAtlas && !nativeAtlas)
    detail.append(el("p","Values come from the native cell sampled at the center of this web grid square.","subtle"));
  else if (state.province) detail.append(el("p",state.country.name,"subtle"));
  const unitYear = `${unit} · ${state.year}`;
  const series = state.data.years.map(year => ({
    year, values:state.active.map(animal=>yearValue(year,animal,pixel,region))
  }));
  series.forEach(row => {row.total=totalOf(row.values,pixel);});
  const current = series.find(row=>row.year===state.year);
  detail.append(el("p",format(current.total),"total"),el("p",`Total · ${unitYear}`,"subtle"));

  if (!state.active.length) detail.append(el("p","Select a livestock category to view emissions.","subtle"));
  else if (current.total==null) detail.append(el("p",pixel
    ? "No selected category has data in this pixel."
    : "No complete total is available for the selected categories.","subtle"));
  if (pixel && series.some(row=>row.total!=null && row.values.some(v=>v==null)))
    detail.append(el("p","Pixel totals and shares use available values for each year.","subtle"));
  if (!pixel && region?.remote)
    detail.append(el("p","Totals use valid source raster cells inside the selected geoBoundaries unit.","subtle"));
  if (!pixel && !region?.remote && state.active.some(a => {
    const rows=state.data.summary[`${state.year}/${a}`];
    const check=region?[region]:state.countries;
    return rows && check.some(f => !rows[f.id] || rows[f.id][1]<rows[f.id][2]);
  })) detail.append(el("p","Regional sums use valid raster cells only. Coverage varies by category or area.","subtle"));

  if (state.active.length) {
    const table=el("table");
    table.setAttribute("aria-label",`Livestock composition · ${unitYear}`);
    const header=table.createTHead().insertRow();
    ["Category","Emissions","Share"].forEach(label => header.append(el("th",label)));
    const rows=table.createTBody();
    state.active.forEach((animal,i)=>{
      const row=rows.insertRow();
      const name=row.insertCell();
      const swatch=el("i",null,"swatch");
      swatch.style.background=colors[animal];
      name.append(swatch,document.createTextNode(names[animal]));
      row.insertCell().textContent=format(current.values[i]);
      const share=current.total>0 && current.values[i]!=null ? 100*current.values[i]/current.total : null;
      row.insertCell().textContent=share==null ? "—" : `${share.toFixed(1)}%`;
    });
  }
  detail.append(el("h3","Annual emissions · 2000–2022"),el("p",`${unit} · Stacked categories and total`,"subtle"));
  drawChart(detail,series,"Annual methane emissions");

  const label = pixel ? "Estimated animals per pixel" : "Estimated animals in the selected area";
  detail.append(el("h3","Annual livestock headcount · 2000–2022"),el("p",label,"subtle"));
  if (!Object.keys(state.data.headcountSummary || {}).length) {
    detail.append(el("p","Livestock headcounts have not been prepared. Run prepare_headcounts.py, or start the Atlas with abrir_atlas.py and --heads-root.","subtle"));
    return;
  }
  if (pixel && coords.values?.headcountError) {
    detail.append(el("p","Headcounts could not be read for this pixel.","subtle"));
    return;
  }
  const headcounts = state.data.years.map(year => {
    const values = state.active.map(animal=>yearValue(year,animal,pixel,region,true));
    return {year, values, total:totalOf(values,true)};
  });
  drawChart(detail,headcounts,"Annual livestock headcount");
  if (headcounts.some(row=>row.total!=null && row.values.some(value=>value==null))) {
    detail.append(el("p","Headcount totals use the categories with data for each year.","subtle"));
  }
}

function svgEl(tag, attrs={}, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg",tag);
  Object.entries(attrs).forEach(([k,v])=>node.setAttribute(k,v));
  if (text!=null) node.textContent=text;
  return node;
}

function drawChart(detail,series,title) {
  const hasData = series.some(row=>row.values.some(value=>value!=null));
  if (!hasData) {
    detail.append(el("p","No annual values are available for this selection.","subtle"));
    return;
  }
  const chart=svgEl("svg",{viewBox:"0 0 350 172",class:"chart",role:"img","aria-label":`${title} by species and total from 2000 through 2022`});
  const max = Math.max(...series.map(row=>row.values.reduce((sum,value)=>sum+(value ?? 0),0))) || 1;
  const x=i=>44+i*13.4;
  const y=v=>136-115*v/max;
  [0,.25,.5,.75,1].forEach(r=>{
    chart.append(svgEl("line",{x1:43,y1:y(max*r),x2:345,y2:y(max*r),stroke:"#e4ebe7"}),
                 svgEl("text",{x:39,y:y(max*r)+3,"text-anchor":"end"},compact.format(max*r)));
  });
  [0,5,10,15,22].forEach(i=>chart.append(svgEl("text",{x:x(i)+5,y:153,"text-anchor":"middle"},series[i].year)));
  const currentIndex=series.findIndex(row=>row.year===state.year);
  chart.append(svgEl("rect",{x:x(currentIndex)-1,y:16,width:12,height:121,fill:"#dae9e2"}));
  const points=[];
  const readout=el("p",null,"subtle chart-readout");
  const show=row=>{
    readout.textContent = `${row.year} · Total ${format(row.total)} · ${state.active.map((a,i)=>`${names[a]} ${format(row.values[i])}`).join(" · ")}`;
  };
  series.forEach((row,i)=>{
    const px=x(i), bar=svgEl("g");
    let base=0;
    row.values.forEach((value,j)=>{
      if (value==null) return;
      bar.append(svgEl("rect",{x:px,y:y(base+value),width:10,height:115*value/max,fill:colors[state.active[j]]}));
      base+=value;
    });
    if (row.total!=null) points.push({x:px+5,y:y(row.total),i});
    chart.append(bar);
  });
  points.forEach((point,i)=>{
    const prev=points[i-1];
    if (prev?.i===point.i-1) chart.append(svgEl("line",{x1:prev.x,y1:prev.y,x2:point.x,y2:point.y,stroke:"#172e28","stroke-width":1.6}));
    chart.append(svgEl("circle",{cx:point.x,cy:point.y,r:2,fill:"#172e28"}));
  });
  series.forEach((row,i)=>{
    const hit=svgEl("rect",{x:x(i)-1,y:15,width:13,height:123,fill:"transparent",tabindex:i===currentIndex?"0":"-1",
                         "aria-label":`${row.year}, total ${format(row.total)}`});
    hit.addEventListener("pointerenter",()=>show(row));
    hit.addEventListener("focus",()=>show(row));
    hit.addEventListener("keydown",event=>{
      const step=event.key==="ArrowRight"?1:event.key==="ArrowLeft"?-1:0;
      if (step && series[i+step]) {
        event.preventDefault();
        const next=hit[step>0?"nextElementSibling":"previousElementSibling"];
        hit.setAttribute("tabindex","-1"); next.setAttribute("tabindex","0"); next.focus();
      }
    });
    chart.append(hit);
  });
  show(series[currentIndex]);
  chart.addEventListener("pointerleave",()=>show(series[currentIndex]));
  detail.append(chart,readout);
  if (series.some(row=>row.total==null && row.values.some(v=>v!=null)))
    detail.append(el("p","Bars show available categories. The total line has gaps where a category is missing.","subtle"));
}

function refresh() {
  $("yearLabel").textContent=state.year;
  $("mapTitle").textContent=`Enteric CH₄ emissions · ${state.year}`;
  const missing=state.active.filter(animal=>!state.available.has(`${state.year}/${animal}`));
  $("mapStatus").textContent=!state.active.length ? "No categories selected" :
    missing.length ? `Missing rasters: ${missing.map(a=>names[a]).join(", ")}` : "";
  if (staticAtlas && !$("mapStatus").textContent)
    $("mapStatus").textContent=nativeAtlas ? "1 km data on click and at close zoom" : state.data.staticGrid?.detail ? `Approx. ${state.data.staticGrid.zoom===5?5:state.data.staticGrid.zoom===3?20:39} km sampling at close zoom and on click` : "Sampled web map · regional totals use the original rasters";
  if (mitigation) mac.updateMapLabels();
  drawDetails();
  queueMap();
}

function listeners() {
  for (const [slot,id] of adminSelectors) $(id).addEventListener("change",event=>{
    let feature=adminAreas.find(item=>item.slot===slot && String(item.id)===event.target.value);
    // Clearing the municipality returns to the selected state.
    if (!feature && slot==="municipality" && $("adminState").value)
      feature=adminAreas.find(item=>item.slot==="state" && String(item.id)===$("adminState").value);
    selectSubdivision(feature || null);
  });
  $("opacity").addEventListener("input",event=>{
    const percent=Number(event.target.value);
    state.opacity=percent/100;
    $("opacityValue").value=`${percent}%`;
    queueMap();
  });
  $("year").addEventListener("input",event=>{state.year=Number(event.target.value);refresh();});
  $("country").addEventListener("change",event=>{
    const value=event.target.value;
    if (mitigation && value.startsWith("block:")) {
      state.country=null;
      mac.updateArea(null,value.slice(6));
      refresh();
      fit(state.data.extent);
    } else {
      selectArea(state.byId.get(+value)||null);
    }
  });
  $("regionTab").addEventListener("click",()=>setView("region"));
  $("pixelTab").addEventListener("click",()=>{setView("pixel");chooseMode("inspect");});
  $("inspect").addEventListener("click",()=>chooseMode("inspect"));
  $("select").addEventListener("click",()=>chooseMode("select"));
  $("in").onclick=()=>zoom(1);
  $("out").onclick=()=>zoom(-1);
  $("reset").onclick=()=>fit(state.data.extent);
  canvas.addEventListener("wheel",event=>{event.preventDefault();zoom(event.deltaY<0?1:-1,event.offsetX,event.offsetY);},{passive:false});
  canvas.addEventListener("keydown",event=>{
    const moves={ArrowLeft:[-55,0],ArrowRight:[55,0],ArrowUp:[0,-55],ArrowDown:[0,55]};
    if (Object.hasOwn(moves,event.key)) {event.preventDefault();move(...moves[event.key]);}
    else if (["+", "=","-"].includes(event.key)) {event.preventDefault();zoom(event.key==="-"?-1:1);}
  });
  let drag=null;
  canvas.addEventListener("pointerdown",event=>{
    if (!event.isPrimary || event.button!==0) return;
    drag={x:event.clientX,y:event.clientY,moved:false};
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove",event=>{
    if (!drag || !event.isPrimary) return;
    const dx=event.clientX-drag.x, dy=event.clientY-drag.y;
    if (!drag.moved && Math.hypot(dx,dy)<4) return;
    move(-dx,-dy);
    drag={x:event.clientX,y:event.clientY,moved:true};
    canvas.classList.add("dragging");
  });
  canvas.addEventListener("pointerup",event=>{
    if (!event.isPrimary || !drag) return;
    if (!drag.moved) clickMap(event);
    drag=null; canvas.classList.remove("dragging");
  });
  canvas.addEventListener("pointercancel",()=>{drag=null;canvas.classList.remove("dragging");});
}

async function init() {
  try {
    if (staticAtlas) {
      state.data=await staticAtlas.load();
      if (nativeAtlas) nativeAtlas.setup(state.data);
    } else {
      const response=await fetch("/api/data");
      if (!response.ok) throw new Error("Could not load data");
      state.data=await response.json();
    }
    state.available=new Set(state.data.available);
    state.byId=new Map();
    state.provinces=new Map();
    state.countries=[];
    for (const feature of state.data.features) {
      feature.path=boundariesPath(feature.geometry);
      state.byId.set(feature.id,feature);
      if (!feature.level) state.countries.push(feature);
      else {
        if (!state.provinces.has(feature.iso)) state.provinces.set(feature.iso,[]);
        state.provinces.get(feature.iso).push(feature);
      }
    }
    state.countries.sort((a,b)=>a.name.localeCompare(b.name));
    state.year=mitigation ? 2022 : (Math.max(...state.data.available.map(key=>Number(key.split("/")[0]))) || 2022);
    if (!Number.isFinite(state.year)) state.year=2022;
    state.active=state.data.animals.filter(a=>state.available.has(`${state.year}/${a}`));
    $("year").value=state.year;
    $("coverage").textContent=state.available.size===92 ? "92 annual rasters" : `Partial dataset · ${state.available.size}/92 rasters`;
    const namedSource=state.data.sources.some(s=>s.gjDownloadURL);
    if (namedSource) {
      const anchor=el("a","geoBoundaries");
      anchor.href="https://www.geoboundaries.org/"; anchor.target="_blank"; anchor.rel="noopener noreferrer";
      $("credit").append("Boundaries © ",anchor," · gbOpen");
    }
    if (state.data.sources.some(s=>s.boundarySource==="Natural Earth")) {
      const anchor=el("a","Natural Earth");
      anchor.href="https://www.naturalearthdata.com/"; anchor.target="_blank"; anchor.rel="noopener noreferrer";
      $("credit").append(namedSource ? " · " : "Boundaries ",anchor);
    }
    if (!$("credit").textContent) $("credit").textContent="Boundaries supplied with the dataset";
    const imagery=el("a","NASA Blue Marble / GIBS");
    imagery.href="https://www.earthdata.nasa.gov/data/tools/gibs";
    imagery.target="_blank"; imagery.rel="noopener noreferrer";
    $("credit").append(" · Imagery ",imagery);
    options($("country"),state.countries,regionLabel());

    const filters = $("animals");
    const addCheckbox = (name, color, checked) => {
      const label=el("label");
      const input=el("input");
      input.type="checkbox";
      input.checked=checked;
      label.style.setProperty("--animal",color);
      label.append(input,document.createTextNode(name));
      filters.append(label);
      return input;
    };
    const total = addCheckbox("Total","#145749",false);
    const categories = state.data.animals.map(animal => {
      const input = addCheckbox(names[animal],colors[animal],state.active.includes(animal));
      input.dataset.animal = animal;
      return input;
    });
    const updateCategories = () => {
      state.active = categories.filter(input=>input.checked).map(input=>input.dataset.animal);
      total.checked = state.active.length===categories.length;
      total.indeterminate = state.active.length>0 && !total.checked;
    };
    total.addEventListener("change",()=>{
      categories.forEach(input=>{input.checked=total.checked;});
      updateCategories();
      refresh();
    });
    categories.forEach(input=>input.addEventListener("change",()=>{
      updateCategories();
      refresh();
    }));
    updateCategories();
    if (mitigation) {
      state.active=["cattle"];
      chooseMode("select");
      await mac.setup();
    }
    if (comparing) await compare.setup();
    listeners();
    new ResizeObserver(resizeMap).observe($("map"));
    resizeMap();
    refresh();
  } catch (error) {
    $("coverage").textContent="Dataset unavailable";
    $("detail").append(el("p",error.message,"subtle"));
  }
}

const aboutDialog = $("aboutDialog");
function openAbout() {
  aboutDialog.showModal();
  aboutDialog.focus();
  aboutDialog.scrollTop = 0;
  requestAnimationFrame(()=>{aboutDialog.scrollTop = 0;});
}
$("about").addEventListener("click",openAbout);
if (mitigation) {
  $("aboutTitle").textContent="Methane mitigation";
  $("emissionsMethod").hidden=true;
  $("mitigationMethod").hidden=false;
}
openAbout();

init();
