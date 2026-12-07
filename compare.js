"use strict";

const comparing = new URLSearchParams(location.search).get("view")==="comparar";
if (comparing) document.body.classList.add("compare-view");

// Side by side comparison of countries, or of states and municipalities inside one country.
const compare = (() => {
  const palette = ["#0072B2","#E69F00","#009E73","#CC79A7"];
  const MIN = 2, MAX = 4;
  const modes = {
    country:{noun:"Country"},
    state:{noun:"State or equivalent", slot:"state"},
    municipality:{noun:"Municipality or equivalent", slot:"municipality"}
  };
  const cmp = {mode:"country", iso:"", slots:[], year:2022, index:false, areas:null};
  const ui = {};
  const collator = new Intl.Collator("en");
  const whole = new Intl.NumberFormat("en",{maximumFractionDigits:0});
  const fixed = (value,digits=1) => new Intl.NumberFormat("en",{maximumFractionDigits:digits}).format(value);
  let catalog = null;
  let sequence = 0;
  const areaCache = new Map();

  // Accent and case insensitive, so "Sao Paulo" and "São Paulo" find the same area.
  const norm = text => text.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();
  const sum = values => {
    const present = values.filter(value=>value!=null);
    return present.length ? present.reduce((a,b)=>a+b,0) : null;
  };
  const tick = v => Math.abs(v)>=100 ? compact.format(v) : new Intl.NumberFormat("en",{maximumSignificantDigits:2}).format(v);
  const ratio = (a,b) => a!=null && b!=null && b>0 && a>=0 ? a/b : null;

  async function loadCatalog() {
    if (catalog) return catalog;
    try {
      catalog = await adminData(staticAtlas ? "admin/index.json" : "/admin-catalog.json");
    } catch {
      return {};
    }
    return catalog;
  }

  function ensurePath(feature) {
    if (!feature.path) feature.path = boundariesPath(feature.geometry);
    return feature.path;
  }

  // Spherical polygon area in km². Uses the simplified display boundaries, so it is approximate.
  function areaKm2(feature) {
    if (feature.areaKm2 != null) return feature.areaKm2;
    const radians = degrees => degrees*Math.PI/180;
    const ring = points => {
      let total = 0;
      for (let i=0; i<points.length-1; i++) {
        const [x1,y1] = points[i], [x2,y2] = points[i+1];
        total += radians(x2-x1)*(2+Math.sin(radians(y1))+Math.sin(radians(y2)));
      }
      return Math.abs(total)*6371.0088**2/2;
    };
    const geometry = feature.geometry;
    const polygons = geometry.type==="Polygon" ? [geometry.coordinates] : geometry.coordinates;
    let total = 0;
    for (const polygon of polygons) polygon.forEach((points,i)=>{total += i ? -ring(points) : ring(points);});
    feature.areaKm2 = Math.max(total,0);
    return feature.areaKm2;
  }

  async function loadAreas(iso,slot) {
    const key = `${iso}/${slot}`;
    if (!areaCache.has(key)) {
      const task = (async () => {
        const entries = (await loadCatalog())[iso] || [];
        const entry = entries.find(item=>item.slot===slot);
        if (!entry) return {features:[],states:new Map()};
        const data = await areaChildren(iso,entry.level);
        let states = new Map();
        const parent = slot==="municipality" ? entries.find(item=>item.slot==="state") : null;
        if (parent) states = new Map((await areaChildren(iso,parent.level)).features.map(f=>[f.id,f]));
        const labels = new Map();
        const features = data.features.map(feature=>{
          const state = states.get(feature.parent);
          const label = state ? `${feature.name} (${state.name})` : feature.name;
          labels.set(label,(labels.get(label) || 0)+1);
          return {...feature,slot,remote:true,level:entry.level,iso,label,stateFeature:state || null};
        });
        for (const feature of features) if (labels.get(feature.label)>1) feature.label += ` [#${feature.id}]`;
        features.sort((a,b)=>collator.compare(a.label,b.label));
        return {features,states,
          byLabel:new Map(features.map(f=>[norm(f.label),f])),
          byName:features.reduce((map,f)=>map.set(norm(f.name),[...(map.get(norm(f.name)) || []),f]),new Map())};
      })().catch(error=>{areaCache.delete(key);throw error;});
      areaCache.set(key,task);
    }
    return areaCache.get(key);
  }

  function value(entity,year,animal,headcount=false) {
    const key = `${year}/${animal}`;
    if (entity.kind==="country") {
      const summary = headcount ? state.data.headcountSummary : state.data.summary;
      return summary?.[key]?.[entity.feature.id]?.[0] ?? null;
    }
    return entity.aggregates?.[headcount ? "headcounts" : "emissions"]?.[key]?.[0] ?? null;
  }

  function figures(entity,year) {
    const animals = state.data.animals;
    const emissions = animals.map(animal=>value(entity,year,animal));
    const heads = animals.map(animal=>value(entity,year,animal,true));
    const paired = animals.filter((_,i)=>emissions[i]!=null && heads[i]!=null && heads[i]>0);
    const pairedEmissions = sum(paired.map(animal=>emissions[animals.indexOf(animal)]));
    const pairedHeads = sum(paired.map(animal=>heads[animals.indexOf(animal)]));
    const total = sum(emissions);
    const area = areaKm2(entity.feature);
    return {emissions,heads,total,animalsTotal:sum(heads),
      perHead:animals.map((_,i)=>ratio(emissions[i]!=null ? emissions[i]*1e6 : null,heads[i])),
      perHeadTotal:ratio(pairedEmissions!=null ? pairedEmissions*1e6 : null,pairedHeads),
      density:area>0 && total!=null ? total*1e6/area : null, area};
  }

  function ready(entity) {
    return entity.kind==="country" || (entity.aggregates && !entity.error);
  }

  // ---- controls ----

  function eligibleCountries() {
    if (cmp.mode==="country") return state.countries;
    const slot = modes[cmp.mode].slot;
    return state.countries.filter(country=>(catalog?.[country.iso] || []).some(entry=>entry.slot===slot));
  }

  function newSlot() {
    return {text:"",entity:null,error:""};
  }

  function renderModes() {
    for (const button of ui.modes.querySelectorAll("button")) button.setAttribute("aria-pressed",String(button.dataset.mode===cmp.mode));
    ui.countryWrap.hidden = cmp.mode==="country";
  }

  async function setMode(mode) {
    cmp.mode = mode;
    cmp.slots = Array.from({length:MIN},newSlot);
    cmp.areas = null;
    renderModes();
    ui.status.textContent = "";
    if (mode!=="country") {
      ui.status.textContent = "Loading the list of countries…";
      await loadCatalog();
      if (cmp.mode!==mode) return;
      const countries = eligibleCountries();
      options(ui.country,countries,countries.length ? "Select a country" : "No subdivisions in this export");
      ui.status.textContent = countries.length ? "" : staticAtlas ? "This export has no subdivisions. See LEIA-ME to add them." : "Administrative boundaries could not be loaded.";
      cmp.iso = "";
      ui.country.value = "";
    }
    renderSlots();
    render();
  }

  async function setCountry(id) {
    const country = state.byId.get(+id);
    cmp.iso = country?.iso || "";
    cmp.slots = Array.from({length:MIN},newSlot);
    cmp.areas = null;
    ui.list.replaceChildren();
    renderSlots();
    render();
    if (!country) return;
    const iso = cmp.iso, mode = cmp.mode;
    ui.status.textContent = `Loading ${country.name} boundaries…`;
    try {
      const areas = await loadAreas(iso,modes[mode].slot);
      if (cmp.iso!==iso || cmp.mode!==mode) return;
      cmp.areas = areas;
      const fragment = document.createDocumentFragment();
      for (const feature of areas.features) fragment.append(new Option(feature.label));
      ui.list.replaceChildren(fragment);
      ui.status.textContent = areas.features.length ? `${whole.format(areas.features.length)} areas available. Start typing a name.` :
        "This country has no equivalent at this level.";
      renderSlots();
    } catch {
      if (cmp.iso===iso) ui.status.textContent = "Boundaries could not be loaded. Select the country again to retry.";
    }
  }

  function renderSlots() {
    ui.slots.replaceChildren();
    const mode = modes[cmp.mode];
    const enabled = cmp.mode==="country" || (cmp.areas && cmp.areas.features.length);
    cmp.slots.forEach((slot,i)=>{
      const wrap = el("div",null,"compare-slot");
      wrap.style.setProperty("--c",palette[i]);
      const label = el("label");
      const title = el("span",null,"compare-slot-title");
      title.append(el("i",null,"compare-dot"),document.createTextNode(`${mode.noun} ${i+1}`));
      let control;
      if (cmp.mode==="country") {
        control = el("select");
        options(control,state.countries,"Select a country");
        control.value = slot.entity ? String(slot.entity.feature.id) : "";
        control.addEventListener("change",()=>pick(i,control.value));
      } else {
        control = el("input");
        control.type = "text";
        control.setAttribute("list","compareList");
        control.autocomplete = "off";
        control.placeholder = enabled ? "Type to search" : "Select a country first";
        control.disabled = !enabled;
        control.value = slot.text;
        control.addEventListener("change",()=>pick(i,control.value.trim()));
      }
      label.append(title,control);
      const error = el("p",slot.error,"compare-error");
      error.setAttribute("role","alert");
      slot.errorNode = error;
      wrap.append(label);
      if (i>=MIN) {
        const remove = el("button","×","compare-remove");
        remove.type = "button";
        remove.setAttribute("aria-label",`Remove ${mode.noun.toLowerCase()} ${i+1}`);
        remove.addEventListener("click",()=>{cmp.slots.splice(i,1);renderSlots();render();});
        wrap.append(remove);
      }
      wrap.append(error);
      ui.slots.append(wrap);
    });
    if (cmp.slots.length<MAX) {
      const add = el("button","+ Add another","compare-add");
      add.type = "button";
      add.addEventListener("click",()=>{cmp.slots.push(newSlot());renderSlots();});
      ui.slots.append(add);
    }
  }

  function fail(slot,message) {
    slot.entity = null;
    slot.error = message;
    if (slot.errorNode) slot.errorNode.textContent = message;
    render();
  }

  async function pick(index,text) {
    const slot = cmp.slots[index];
    slot.error = "";
    slot.text = text;
    if (slot.errorNode) slot.errorNode.textContent = "";
    if (!text) {
      slot.entity = null;
      render();
      return;
    }
    let entity;
    if (cmp.mode==="country") {
      const feature = state.byId.get(+text);
      if (!feature) return fail(slot,"Choose a country from the list.");
      entity = {kind:"country",key:`c${feature.id}`,name:feature.name,sub:"Country",feature,bbox:feature.bbox,
        context:[]};
    } else {
      const areas = cmp.areas;
      if (!areas) return fail(slot,"Select a country first.");
      let feature = areas.byLabel.get(norm(text));
      if (!feature) {
        const same = areas.byName.get(norm(text)) || [];
        if (same.length>1) return fail(slot,"Several areas share this name. Pick one from the list.");
        feature = same[0];
      }
      if (!feature) return fail(slot,"Choose an area from the list.");
      slot.text = feature.label;
      const country = state.countries.find(item=>item.iso===cmp.iso);
      entity = {kind:cmp.mode,key:`${cmp.mode}:${feature.id}`,name:feature.name,
        sub:feature.stateFeature ? `${feature.stateFeature.name}, ${country.name}` : country.name,
        feature,bbox:feature.bbox,context:[country,feature.stateFeature].filter(Boolean),loading:true};
    }
    if (cmp.slots.some((other,i)=>i!==index && other.entity?.key===entity.key))
      return fail(slot,"Already selected in another slot.");
    entity.color = palette[index];
    slot.entity = entity;
    render();
    if (entity.kind==="country") return;
    try {
      entity.aggregates = await areaSummary(cmp.iso,entity.feature.level,entity.feature.id);
    } catch {
      entity.error = true;
    }
    entity.loading = false;
    if (slot.entity===entity) render();
  }

  // ---- drawing ----

  function drawMap(canvas,entity) {
    const context = canvas.getContext("2d");
    const {width,height} = canvas;
    context.setTransform(1,0,0,1,0,0);
    context.fillStyle = "#e1ebef";
    context.fillRect(0,0,width,height);
    const [west,south,east,north] = entity.bbox;
    const [x0,y0] = mercator(west,north), [x1,y1] = mercator(east,south);
    const spanX = Math.max(x1-x0,1e-7), spanY = Math.max(y1-y0,1e-7);
    const scale = Math.min(width/spanX,height/spanY)/1.35;
    const cx = (x0+x1)/2, cy = (y0+y1)/2;
    context.setTransform(scale,0,0,scale,width/2-cx*scale,height/2-cy*scale);
    const stroke = (feature,color,line) => {
      context.strokeStyle = color;
      context.lineWidth = line*canvas.width/480/scale;
      context.stroke(ensurePath(feature));
    };
    const faint = entity.kind==="country" ? state.countries : entity.context;
    context.fillStyle = "#f7f6f0";
    for (const feature of faint) {
      context.fill(ensurePath(feature),"evenodd");
      stroke(feature,"#9fb2ad",1);
    }
    context.globalAlpha = .7;
    context.fillStyle = entity.color;
    context.fill(ensurePath(entity.feature),"evenodd");
    context.globalAlpha = 1;
    stroke(entity.feature,"#12302a",1.6);
    if (spanX*scale<9 && spanY*scale<9) {
      context.setTransform(1,0,0,1,0,0);
      context.beginPath();
      context.arc(width/2,height/2,6*width/480,0,2*Math.PI);
      context.strokeStyle = "#12302a";
      context.lineWidth = 2*width/480;
      context.stroke();
    }
  }

  function card(entity) {
    const article = el("article",null,"compare-card");
    article.style.setProperty("--c",entity.color);
    const header = el("header");
    header.append(el("i",null,"compare-dot"),el("h3",entity.name));
    article.append(header,el("p",entity.sub,"subtle"));
    const canvas = el("canvas",null,"compare-map");
    canvas.width = 480;
    canvas.height = 300;
    canvas.setAttribute("role","img");
    canvas.setAttribute("aria-label",`Location of ${entity.name}`);
    article.append(canvas);
    drawMap(canvas,entity);
    if (entity.loading || entity.error) {
      article.append(el("p",entity.error ? "Could not calculate totals. Select the area again to retry." :
        "Calculating native-raster totals…","subtle"));
      return article;
    }
    const f = figures(entity,cmp.year);
    article.append(el("p",f.total==null ? "—" : format(f.total),"compare-total"),
      el("p",`Gg CH₄ yr⁻¹ · ${cmp.year}`,"subtle"));
    const hasHeads = Object.keys(state.data.headcountSummary || {}).length>0;
    if (hasHeads) article.append(el("p",f.animalsTotal==null ? "—" : `${whole.format(f.animalsTotal)} animals`,"compare-heads"));
    if (f.total>0) {
      const bar = el("div",null,"compare-stack");
      bar.setAttribute("role","img");
      bar.setAttribute("aria-label","Share of emissions by category");
      const legend = el("ul",null,"compare-legend");
      state.data.animals.forEach((animal,i)=>{
        const part = f.emissions[i];
        if (!part) return;
        const piece = el("span");
        piece.style.cssText = `width:${100*part/f.total}%;background:${colors[animal]}`;
        piece.title = `${names[animal]} ${fixed(100*part/f.total)}%`;
        bar.append(piece);
        const item = el("li");
        const swatch = el("i",null,"swatch");
        swatch.style.background = colors[animal];
        item.append(swatch,document.createTextNode(`${names[animal]} ${fixed(100*part/f.total)}%`));
        legend.append(item);
      });
      article.append(bar,legend);
    }
    return article;
  }

  function sentence(entities,figs) {
    const lines = [];
    const describe = (label,pick,format_) => {
      const rows = entities.map((entity,i)=>({entity,v:pick(figs[i])})).filter(row=>row.v!=null && row.v>0);
      if (rows.length<2) return;
      rows.sort((a,b)=>b.v-a.v);
      const high = rows[0], low = rows[rows.length-1];
      const times = high.v/low.v;
      if (rows.length===2) {
        lines.push(times<1.05 ? `${label}: about the same in ${high.entity.name} and ${low.entity.name} (${format_(high.v)} and ${format_(low.v)}).` :
          `${label}: ${high.entity.name} is ${fixed(times,times<10 ? 2 : 1)}× ${low.entity.name} (${format_(high.v)} vs ${format_(low.v)}).`);
      } else if (times<1.05) {
        lines.push(`${label}: about the same in all selected areas (${format_(low.v)} to ${format_(high.v)}).`);
      } else {
        lines.push(`${label}: highest in ${high.entity.name} (${format_(high.v)}), lowest in ${low.entity.name} (${format_(low.v)}), ${fixed(times,times<10 ? 2 : 1)}× apart.`);
      }
    };
    describe("Total emissions",f=>f.total,value_=>`${format(value_)} Gg`);
    describe("Animals",f=>f.animalsTotal,value_=>whole.format(value_));
    describe("Emissions per animal",f=>f.perHeadTotal,value_=>`${fixed(value_)} kg CH₄/head`);
    describe("Emission density",f=>f.density,value_=>`${fixed(value_)} kg CH₄/km²`);
    return lines;
  }

  function table(entities,figs) {
    const animals = state.data.animals;
    const hasHeads = Object.keys(state.data.headcountSummary || {}).length>0;
    const two = entities.length===2;
    const wrap = el("div",null,"compare-table-wrap");
    const t = el("table",null,"compare-table");
    t.setAttribute("aria-label",`Comparison · ${cmp.year}`);
    const head = t.createTHead().insertRow();
    head.append(el("th","Metric"));
    for (const entity of entities) {
      const th = el("th");
      th.style.setProperty("--c",entity.color);
      th.append(el("i",null,"compare-dot"),document.createTextNode(entity.name));
      head.append(th);
    }
    if (two) head.append(el("th",`${entities[0].name} ÷ ${entities[1].name}`));
    const body = t.createTBody();
    const section = title => {
      const row = body.insertRow();
      row.className = "section";
      const cell = row.insertCell();
      cell.colSpan = entities.length+1+(two ? 1 : 0);
      cell.textContent = title;
    };
    const line = (label,values,show,digits) => {
      const row = body.insertRow();
      row.append(el("th",label));
      const max = Math.max(0,...values.filter(v=>v!=null));
      values.forEach((v,i)=>{
        const cell = row.insertCell();
        cell.style.setProperty("--c",entities[i].color);
        cell.append(el("span",v==null ? "—" : show(v)));
        if (v!=null && max>0) {
          const bar = el("i",null,"compare-bar-fill");
          bar.style.width = `calc((100% - 24px) * ${Math.max(.015,v/max)})`;
          cell.append(bar);
        }
      });
      if (two) {
        const r = ratio(values[0],values[1]);
        row.insertCell().textContent = r==null ? "—" : `${fixed(r,r<10 ? 2 : 1)}×`;
      }
    };
    section(`Methane emissions · Gg CH₄ yr⁻¹ · ${cmp.year}`);
    animals.forEach((animal,i)=>line(names[animal],figs.map(f=>f.emissions[i]),format));
    line("Total",figs.map(f=>f.total),format);
    if (hasHeads) {
      section(`Livestock · animals · ${cmp.year}`);
      animals.forEach((animal,i)=>line(names[animal],figs.map(f=>f.heads[i]),v=>whole.format(v)));
      line("Total",figs.map(f=>f.animalsTotal),v=>whole.format(v));
      section("Emissions per animal · kg CH₄ head⁻¹ yr⁻¹");
      animals.forEach((animal,i)=>line(names[animal],figs.map(f=>f.perHead[i]),v=>fixed(v)));
      line("All categories",figs.map(f=>f.perHeadTotal),v=>fixed(v));
    }
    section("Area and density");
    line("Area · km² (approximate)",figs.map(f=>f.area>0 ? f.area : null),v=>whole.format(v));
    line("Emissions per area · kg CH₄ km⁻² yr⁻¹",figs.map(f=>f.density),v=>fixed(v));
    wrap.append(t);
    return wrap;
  }

  function trend(entities) {
    const years = state.data.years;
    const series = entities.map(entity=>years.map(year=>sum(state.data.animals.map(animal=>value(entity,year,animal)))));
    const base = series.map(values=>values.find(v=>v!=null && v>0));
    const plotted = series.map((values,i)=>values.map(v=>v==null ? null : cmp.index ? (base[i] ? 100*v/base[i] : null) : v));
    const box = el("section",null,"compare-trend");
    const top = el("div",null,"compare-trend-head");
    top.append(el("h3","Annual emissions · 2000–2022"));
    const toggle = el("div",null,"compare-toggle");
    for (const [index,label] of [[false,"Gg CH₄ yr⁻¹"],[true,"Index (first year = 100)"]]) {
      const button = el("button",label);
      button.type = "button";
      button.setAttribute("aria-pressed",String(cmp.index===index));
      button.addEventListener("click",()=>{cmp.index = index;renderResults();});
      toggle.append(button);
    }
    top.append(toggle);
    box.append(top);
    const all = plotted.flat().filter(v=>v!=null);
    if (!all.length) {
      box.append(el("p","No annual values are available for this selection.","subtle"));
      return box;
    }
    const lo = cmp.index ? Math.min(...all,100) : 0;
    const max = Math.max(...all) || 1;
    const span = max-lo || 1;
    const chart = svgEl("svg",{viewBox:"0 0 640 250",class:"chart compare-chart",role:"img",
      "aria-label":"Annual methane emissions of the compared areas"});
    const x = i => 56+i*(570/(years.length-1));
    const y = v => 210-180*(v-lo)/span;
    for (let step=0; step<=4; step++) {
      const v = lo+span*step/4;
      chart.append(svgEl("line",{x1:54,y1:y(v),x2:630,y2:y(v),stroke:"#e4ebe7"}),
        svgEl("text",{x:50,y:y(v)+3,"text-anchor":"end"},tick(v)));
    }
    years.forEach((year,i)=>{if (i%5===0 || i===years.length-1) chart.append(svgEl("text",{x:x(i),y:230,"text-anchor":"middle"},year));});
    const current = years.indexOf(cmp.year);
    if (current>=0) chart.append(svgEl("rect",{x:x(current)-5,y:16,width:10,height:194,fill:"#dae9e2"}));
    plotted.forEach((values,s)=>{
      let path = "";
      values.forEach((v,i)=>{path += v==null ? "" : `${path && values[i-1]!=null ? "L" : "M"}${x(i)},${y(v)}`;});
      if (path) chart.append(svgEl("path",{d:path,fill:"none",stroke:entities[s].color,"stroke-width":2.4}));
      if (current>=0 && values[current]!=null)
        chart.append(svgEl("circle",{cx:x(current),cy:y(values[current]),r:3.6,fill:entities[s].color}));
    });
    const readout = el("p",null,"subtle chart-readout");
    const show = i => {
      readout.textContent = `${years[i]} · ${entities.map((entity,s)=>`${entity.name} ${plotted[s][i]==null ? "—" : cmp.index ? fixed(plotted[s][i]) : format(plotted[s][i])}`).join(" · ")}`;
    };
    years.forEach((year,i)=>{
      const hit = svgEl("rect",{x:x(i)-6,y:12,width:12,height:200,fill:"transparent"});
      hit.addEventListener("pointerenter",()=>show(i));
      chart.append(hit);
    });
    chart.addEventListener("pointerleave",()=>show(Math.max(0,current)));
    show(Math.max(0,current));
    box.append(chart,readout);
    if (cmp.index && base.some(v=>v==null)) box.append(el("p","An area with no positive value cannot be indexed.","subtle"));
    return box;
  }

  function renderResults() {
    const entities = cmp.slots.map(slot=>slot.entity).filter(Boolean);
    ui.results.replaceChildren();
    if (entities.length<MIN) {
      ui.results.append(el("p","Select at least two areas to see the comparison.","compare-empty"));
      return;
    }
    if (entities.some(entity=>!ready(entity))) {
      ui.results.append(el("p",entities.some(entity=>entity.error) ? "Some totals could not be calculated." :
        "Calculating totals for the comparison…","compare-empty"));
      return;
    }
    const figs = entities.map(entity=>figures(entity,cmp.year));
    const summary = el("section",null,"compare-summary");
    summary.append(el("h3",`Comparison · ${cmp.year}`));
    const lines = sentence(entities,figs);
    if (lines.length) summary.append(el("ul",null,"compare-sentences"));
    for (const text of lines) summary.lastChild.append(el("li",text));
    if (!lines.length) summary.append(el("p","The selected areas have no values for this year.","subtle"));
    ui.results.append(summary,table(entities,figs),trend(entities));
    ui.results.append(el("p","Totals add the categories that have data. Area-based values use simplified boundaries. Subdivision totals sum the valid native raster cells inside each geoBoundaries unit, so they can differ slightly from national totals.","subtle"));
  }

  function render() {
    const entities = cmp.slots.map(slot=>slot.entity).filter(Boolean);
    ui.cards.replaceChildren(...entities.map(card));
    renderResults();
  }

  async function setup() {
    for (const id of ["comparePage","compareModes","compareCountryWrap","compareCountry","compareYear","compareYearLabel",
                      "compareSlots","compareList","compareStatus","compareCards","compareResults"])
      ui[id.replace("compare","").replace(/^./,c=>c.toLowerCase())] = $(id);
    ui.page.hidden = false;
    $("compareNav").setAttribute("aria-current","page");
    $("atlasNav").removeAttribute("aria-current");
    cmp.year = state.year;
    const years = state.data.years;
    ui.year.min = years[0];
    ui.year.max = years[years.length-1];
    ui.year.value = cmp.year;
    ui.yearLabel.textContent = cmp.year;
    ui.year.addEventListener("input",()=>{
      cmp.year = Number(ui.year.value);
      ui.yearLabel.textContent = cmp.year;
      render();
    });
    ui.modes.addEventListener("click",event=>{
      const button = event.target.closest("button");
      if (button && button.dataset.mode!==cmp.mode) setMode(button.dataset.mode);
    });
    ui.country.addEventListener("change",()=>setCountry(ui.country.value));
    $("aboutTitle").textContent = "Compare areas";
    $("emissionsMethod").hidden = true;
    $("compareMethod").hidden = false;
    await setMode("country");
  }

  return {setup};
})();
