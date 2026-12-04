"use strict";

const mitigation = new URLSearchParams(location.search).get("view")==="mitigacao" ||
  (!location.search && document.documentElement.dataset.defaultView==="mitigacao");
const mac = (() => {
  const species={cattle:"Cattle",smallRuminants:"Sheep and goats",buffalo:"Buffaloes"};
  const groups={cattle:"Bovinos",smallRuminants:"Ovinos e caprinos"};
  const blocks={EastAfrica_region:"Eastern Africa",NorthAfrica_region:"Northern Africa",
                SouthernAfrica_region:"Southern Africa",WestAfrica_region:"Western Africa",
                Carribean_region:"Caribbean",CentralAmerica_region:"Central America",
                MiddleEast_region:"Middle East",EU27:"European Union (EU-27)",World:"World"};
  // IIASA–GAINS v4.1c workbook, Description sheet, rows 34–37.
  const members={
    Carribean_region:"AIA ATG BES CYM CUW DMA ABW BHS BRB CUB DOM GUF GRD GLP GUY HTI JAM VGB MTQ SXM PRI VCT SUR TTO VIR",
    CentralAmerica_region:"NIC PAN BLZ CRI SLV GTM HND",
    MiddleEast_region:"BHR IRQ JOR KWT LBN OMN PSE SYR QAT ARE YEM",
    EU27:"AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ROU SVK SVN ESP SWE",
    NorthAfrica_region:"MAR TUN DZA LBY ESH",
    EastAfrica_region:"BDI COM ERI ETH DJI MYT REU SYC SDN SSD MDG MUS RWA SOM UGA",
    SouthernAfrica_region:"AGO BWA LSO MWI MOZ NAM SWZ ZMB ZWE",
    WestAfrica_region:"BEN BFA CMR CPV CAF TCD COG CIV COD GNQ GAB GMB GHA GIN GNB LBR SHN MLI MRT NER SEN SLE TGO"
  };
  const countryBlocks=new Map(Object.entries(members).flatMap(([block,codes])=>codes.split(" ").map(code=>[code,block])));
  const countryKeys={"AFG":"Afghanistan","ALB":"Albania","ARG":"Argentina","ARM":"Armenia","AUS":"Australia","AZE":"Azerbaijan","BGD":"Bangladesh","BLR":"Belarus","BTN":"Bhutan","BOL":"Bolivia","BIH":"BosniaHerzegovina","BRA":"Brazil","KHM":"Cambodia","CAN":"Canada","CHL":"Chile","CHN":"China","COL":"Colombia","ECU":"Ecuador","EGY":"Egypt","GEO":"Georgia","ISL":"Iceland","IND":"India","IDN":"Indonesia","IRN":"Iran","ISR":"Israel","JPN":"Japan","KAZ":"Kazakhstan","KEN":"Kenya","XKX":"Kosovo","KGZ":"Kyrgyzstan","LAO":"Laos","MYS":"Malaysia","MEX":"Mexico","MDA":"Moldova","MNG":"Mongolia","MNE":"Montenegro","MMR":"Myanmar","NPL":"Nepal","NZL":"NewZealand","NGA":"Nigeria","PRK":"NorthKorea","MKD":"NorthMacedonia","NOR":"Norway","PAK":"Pakistan","PRY":"Paraguay","PER":"Peru","PHL":"Philippines","RUS":"Russia","SAU":"SaudiArabia","SRB":"Serbia","ZAF":"SouthAfrica","KOR":"SouthKorea","LKA":"SriLanka","CHE":"Switzerland","TWN":"Taiwan","TJK":"Tajikistan","TZA":"Tanzania","THA":"Thailand","TUR":"Turkiye","TKM":"Turkmenistan","USA":"USA","UKR":"Ukraine","GBR":"UnitedKingdom","URY":"Uruguay","UZB":"Uzbekistan","VEN":"Venezuela","VNM":"Vietnam"};
  const pt=new Intl.NumberFormat("en-US",{maximumFractionDigits:2});
  const measures={
    "Eficiência alimentar e aditivos":"Feed efficiency and additives",
    "Introdução de leguminosas nas pastagens":"Adding legumes to pastures",
    "Adaptação climática em sistemas pastoris":"Climate adaptation in pastoral systems"
  };
  const palette=["#006837","#73bd4c","#ffe66d","#fa8a31","#a50026"];
  const scales={
    annualCost:{field:"annual",min:0,max:1000,ticks:[0,10,100,1000]},
    unitCost:{field:"unit",min:0,max:10000,ticks:[0,100,1000,10000]},
    abatement:{field:"abatement",min:0,max:100,ticks:[0,1,10,100]},
    pixelCost:{min:10,max:100000,ticks:[10,100,1000,10000,100000]}
  };
  const pixelFloor=10;
  const channels=palette.map(color=>color.slice(1).match(/../g).map(value=>parseInt(value,16)));
  const gradient=Array.from({length:1025},(_,index)=>{
    const position=index*(channels.length-1)/1024;
    const segment=Math.min(Math.floor(position),channels.length-2);
    return "#"+channels[segment].map((start,c)=>
      Math.round(start+(position-segment)*(channels[segment+1][c]-start))
        .toString(16).padStart(2,"0")).join("");
  });
  let data=[], ready=false, error=false, area="", animal="cattle";
  let countryResults=new Map(), scopedRows=new Map(), point=null;

  function selectedRows() {
    const measure=$("macMeasure").value;
    return data.filter(row=>row.group===groups[animal] && (!measure || row.measure===measure));
  }

  function summarize(rows) {
    if (!rows.length) return null;
    const abatement=rows.reduce((total,r)=>total+r.abatement,0);
    const annual=rows.reduce((total,r)=>total+r.annual,0);
    const unit=rows.length===1 ? rows[0].cost : annual*1000/abatement;
    return {rows,abatement,annual,unit};
  }

  function speciesKeys() {
    return animal==="smallRuminants" ? ["sheep","goat"] : [animal];
  }

  function countryEmissions(country) {
    return Object.fromEntries(speciesKeys().map(species=>{
      const value=state.data.summary["2022/"+species]?.[country.id]?.[0];
      return [species,Number.isFinite(value) ? value : null];
    }));
  }

  function completeTotal(parts) {
    const values=Object.values(parts);
    return values.every(Number.isFinite) ? values.reduce((a,b)=>a+b,0) : null;
  }

  function updateMapValues() {
    scopedRows=new Map();
    for (const row of selectedRows()) {
      const rows=scopedRows.get(row.location) || [];
      rows.push(row);
      scopedRows.set(row.location,rows);
    }
    countryResults=new Map();
    const nationalEmissions=new Map(state.countries.map(country=>[country.id,countryEmissions(country)]));
    const blockEmissions=new Map();
    for (const country of state.countries) {
      const block=countryBlocks.get(country.iso);
      if (!block) continue;
      const record=blockEmissions.get(block) || {total:0,covered:0};
      const total=completeTotal(nationalEmissions.get(country.id));
      if (total!=null) {
        record.total+=total;
        record.covered++;
      }
      blockEmissions.set(block,record);
    }
    for (const country of state.countries) {
      const own=summarize(scopedRows.get(keyFor(country)) || []);
      const block=countryBlocks.get(country.iso);
      const estimate=own || summarize(scopedRows.get(block) || []);
      if (!estimate) continue;
      estimate.parts=nationalEmissions.get(country.id);
      estimate.emissions=completeTotal(estimate.parts);
      if (!own) {
        const baseline=blockEmissions.get(block);
        const share=estimate.emissions!=null && baseline?.total>0 ? estimate.emissions/baseline.total : null;
        estimate.fallback=block;
        estimate.covered=baseline?.covered ?? 0;
        estimate.share=share;
        estimate.annual=share==null ? null : estimate.annual*share;
        estimate.abatement=share==null ? null : estimate.abatement*share;
        estimate.rows=share==null ? [] : estimate.rows.map(row=>({
          ...row, annual:row.annual*share, abatement:row.abatement*share
        }));
      }
      countryResults.set(country.id,estimate);
    }
  }

  function mapLayer() {return $("macLayer").value;}

  function position(value,scale) {
    const bounded=Math.max(scale.min,Math.min(value,scale.max));
    return Math.log1p(bounded-scale.min)/Math.log1p(scale.max-scale.min);
  }

  function color(value,scale) {
    return Number.isFinite(value) ? gradient[Math.round(position(value,scale)*1024)] : "#d8dfdf";
  }

  function setupLegends() {
    for (const [name,scale] of Object.entries(scales)) {
      const legend=$(name+"Legend");
      const ramp=el("div",null,"mac-ramp");
      ramp.style.background=`linear-gradient(to right, ${palette.join(",")})`;
      const ticks=el("div",null,"mac-ramp-ticks");
      for (const value of scale.ticks) {
        const tick=el("span",`${value===scale.max?"≥":""}${new Intl.NumberFormat("en-US",{notation:"compact"}).format(value)}`);
        tick.style.left=`${100*position(value,scale)}%`;
        ticks.append(tick);
      }
      legend.append(ramp,ticks,el("p","Logarithmic color scale"));
      legend.append(el("p",name==="pixelCost" ? "Below 10 USD/year: shown as zero and transparent. Missing data are also transparent." : "Grey: no estimate."));
    }
  }

  function paint(context) {
    const scale=scales[mapLayer()];
    for (const country of state.countries) {
      const result=countryResults.get(country.id);
      context.fillStyle=color(result?.[scale.field],scale);
      context.fill(country.path,"evenodd");
    }
  }

  function pixelEmissions(values) {
    return Object.fromEntries(speciesKeys().map(species=>{
      const key="2022/"+species;
      const density=values[key];
      return [species,Number.isFinite(density) ? density*(state.data.sourceCellKm2?.[key] ?? 1) : null];
    }));
  }

  function validPixelTotal(parts) {
    const valid=Object.values(parts).filter(Number.isFinite);
    return valid.length ? valid.reduce((a,b)=>a+b,0) : null;
  }

  function allocate(countryId,kg) {
    const result=countryResults.get(countryId);
    if (kg==null || !(result?.emissions>0) || result.annual==null || result.abatement==null) return null;
    const fraction=kg/(result.emissions*1e6);
    return {cost:result.annual*1e6*fraction, avoided:result.abatement*1e6*fraction};
  }

  function pixelStyle() {
    return {
      key: `${animal}/${$("macMeasure").value}`,
      species: speciesKeys(),
      paint(countryId,values) {
        const value=allocate(countryId,validPixelTotal(pixelEmissions(values)));
        return value && value.cost>=pixelFloor ? color(value.cost,scales.pixelCost) : null;
      }
    };
  }

  function updateMapLabels() {
    const layer=mapLayer();
    const labels={
      annualCost:["Annual mitigation cost — 2030","Million 2024 USD per year","GAINS national estimates or regional costs allocated by 2022 emissions."],
      unitCost:["Mitigation cost per tonne — 2030","2024 USD per tonne CH₄ avoided","Country estimate or GAINS regional reference."],
      abatement:["Mitigation potential — 2030","kt CH₄ avoided per year","Regional estimates are allocated by each country’s share of 2022 emissions."],
      pixelCost:["Estimated annual cost by pixel","2024 USD/year per sampled source cell",
        hasActiveFiles() ? "GAINS 2030 costs allocated using 2022 emissions. Zoom in for cell detail." : "2022 emissions data are unavailable for this category."],
      emissions:["Emissions — 2022","kg CH₄ km⁻² yr⁻¹",hasActiveFiles() ?
        `Sampled on an approximately ${!staticAtlas ? 5 : state.data.staticGrid?.zoom===5 ? 5 : state.data.staticGrid?.zoom===3 ? 20 : 39} km grid near the equator.` : "The 2022 emissions raster is unavailable for this category."]
    };
    const [title,unit,status]=labels[layer];
    $("mapTitle").textContent=title;
    $("mapUnit").textContent=unit;
    $("emissionLegend").hidden=layer!=="emissions";
    for (const name of ["annualCost","unitCost","abatement","pixelCost"]) $(name+"Legend").hidden=layer!==name;
    $("mapStatus").textContent=error && layer!=="emissions" ? "Could not load the GAINS table." : status;
  }

  function isBlock(value) {return Object.hasOwn(blocks,value);}
  function keyFor(country) {return countryKeys[country?.iso] || country?.name || "";}

  function updateMeasures() {
    const select=$("macMeasure");
    const old=select.value;
    const available=[...new Set(data.filter(r=>r.group===groups[animal]).map(r=>r.measure))];
    select.replaceChildren(new Option("All measures",""),...available.sort((a,b)=>measures[a].localeCompare(measures[b])).map(m=>new Option(measures[m],m)));
    if (available.includes(old)) select.value=old;
    select.disabled=!available.length;
    updateMapValues();
  }

  function updateArea(country, block="", location=null) {
    point=location;
    if (point) {
      const request=point;
      request.pending=true;
      const read=staticAtlas ? staticAtlas.pixel(request.x,request.y) :
        fetch(`/api/pixel?lon=${request.lon}&lat=${request.lat}`).then(response=>{
          if (!response.ok) throw new Error("Could not read the source cell");
          return response.json();
        });
      read.then(values=>{request.values=values;})
        .catch(()=>{request.values={};})
        .finally(()=>{
          request.pending=false;
          if (point===request) drawDetails();
        });
    }
    area=block || keyFor(country);
    $("country").value=block ? `block:${block}` : country?.id || "";
    updateMeasures();
  }

  async function setup() {
    $("macPage").hidden=false;
    setupLegends();
    for (const id of ["yearControl","stateControl","municipalityControl","adminFeedback","emissionTabs","mapModes","animalControl"]) $(id).hidden=true;
    $("macNav").setAttribute("aria-current","page");
    $("atlasNav").removeAttribute("aria-current");
    $("mapTitle").textContent="Emissions — 2022";
    $("countryLabel").textContent="Country or regional block";
    $("country").options[0].textContent="Select a country or GAINS block";
    const group=el("optgroup"); group.label="GAINS regional blocks";
    for (const [key,label] of Object.entries(blocks)) group.append(new Option(label,`block:${key}`));
    $("country").append(group);
    $("macAnimal").append(...Object.entries(species).map(([key,label])=>new Option(label,key)));
    $("macAnimal").addEventListener("change",event=>{
      animal=event.target.value;
      state.active=speciesKeys();
      updateMeasures();
      refresh();
    });
    $("macMeasure").addEventListener("change",()=>{
      updateMapValues();
      refresh();
    });
    $("macLayer").addEventListener("change",refresh);
    try {
      const response=await fetch("mitigation-data.json");
      if (!response.ok) throw new Error("GAINS");
      data=await response.json();
    } catch {
      error=true;
    }
    ready=true;
    updateMeasures();
  }

  function curve(container,rows) {
    const total=rows.reduce((sum,r)=>sum+r.abatement,0);
    const min=Math.min(0,...rows.map(r=>r.cost));
    const max=Math.max(0,...rows.map(r=>r.cost));
    const span=max-min || 1;
    const y=value=>140-112*(value-min)/span;
    const zero=y(0);
    const svg=svgEl("svg",{viewBox:"0 0 375 184",class:"chart mac-curve",role:"img",
      "aria-label":"MAC curve with methane avoided on the horizontal axis and cost per tonne on the vertical axis"});
    for (const value of new Set([min,0,max])) {
      svg.append(svgEl("line",{x1:65,y1:y(value),x2:365,y2:y(value),stroke:"#b7c8c1"}),
                 svgEl("text",{x:60,y:y(value)+3,"text-anchor":"end"},pt.format(value)));
    }
    let cumulative=0;
    rows.forEach((row,i)=>{
      const width=300*row.abatement/total;
      const bar=svgEl("rect",{x:65+300*cumulative/total,y:Math.min(zero,y(row.cost)),width,
                   height:Math.max(1,Math.abs(zero-y(row.cost))),fill:row.combined?"#b55a25":"#197467",stroke:"#fff"});
      bar.append(svgEl("title",{},`${i+1}. ${measures[row.measure]} · ${pt.format(row.abatement)} kt CH₄/year · ${pt.format(row.cost)} USD/t CH₄`));
      svg.append(bar);
      cumulative+=row.abatement;
    });
    svg.append(svgEl("text",{x:65,y:157},"0"),
               svgEl("text",{x:365,y:157,"text-anchor":"end"},pt.format(total)),
               svgEl("text",{x:215,y:176,"text-anchor":"middle"},"Cumulative abatement (kt CH₄/year)"));
    container.append(svg);
  }

  function speciesBreakdown(detail,parts,total,cost,unit) {
    if (!parts || animal!=="smallRuminants") return;
    const list=el("ul",null,"mac-measures");
    for (const [species,emissions] of Object.entries(parts)) {
      const label=species==="sheep"?"Sheep":"Goats";
      const value=emissions==null ? "no emissions data" : `${pt.format(emissions)} ${unit}`;
      const amount=emissions!=null && cost!=null && total>0
        ? ` · ${pt.format(cost*emissions/total)} 2024 USD/year allocated` : "";
      list.append(el("li",`${label}: ${value}${amount}`));
    }
    detail.append(list);
  }

  function render(detail,country) {
    detail.replaceChildren(el("h2","Methane mitigation"));
    detail.append(el("p","Emissions — 2022","mac-year"),
                  el("p","Mitigation potential and costs — GAINS MTFR 2030","mac-year"),
                  el("p","2030 baseline: Current Legislation Emissions (CLE). Avoided CH₄ is the difference between the 2030 CLE and MTFR scenarios.","subtle"));
    if (!ready || error || !area) {
      detail.append(el("p",error?"Could not load the GAINS table.":!ready?
        "Loading GAINS data…":"Select a country or GAINS block to see its estimates.","subtle"));
      return;
    }
    detail.append(el("h3",blocks[area] || country?.name || area));
    detail.append(el("p",area==="World"?"Published GAINS world total":isBlock(area)?"GAINS regional block":"Country or territory","subtle"));
    if (animal==="buffalo") {
      detail.append(el("p","No species-specific mitigation estimate","mac-note"));
      return;
    }
    const result=country ? countryResults.get(country.id) : summarize(scopedRows.get(area) || []);
    if (!result) {
      detail.append(el("p","No estimate was published for this area and selection.","mac-note"));
      return;
    }
    const {rows: sourceRows,fallback,abatement,annual:cost,unit:unitCost}=result;
    const rows=[...sourceRows].sort((a,b)=>a.cost-b.cost);
    if (fallback)
      detail.append(el("p",`Regional reference: ${blocks[fallback]}. ${result.share==null ? "Country allocation unavailable because comparable 2022 emissions are missing." : `${pt.format(result.share*100)}% of the block’s available 2022 emissions. Annual cost and methane avoided use this share (${result.covered} of ${members[fallback].split(" ").length} block members with complete inputs).`}`,"mac-note"));
    if (animal==="smallRuminants")
      detail.append(el("p","Joint estimate for sheep and goats","mac-note"));
    if (country && Number.isFinite(result.emissions))
      detail.append(el("p",`2022 emissions used for allocation: ${pt.format(result.emissions)} kt CH₄/year.`,"subtle"));
    const stats=el("dl",null,"mac-stats");
    for (const [label,value] of [
      ["CH₄ avoided per year",abatement==null ? "Unavailable" : `${pt.format(abatement)} kt CH₄/year`],
      ["Annual net cost",cost==null ? "Unavailable" : `${pt.format(cost)} million 2024 USD/year`],
      [rows.length<=1?"Cost per tonne avoided":"Weighted cost per tonne avoided",`${pt.format(unitCost)} 2024 USD/t CH₄`]]) {
      const item=el("div");
      item.append(el("dt",label),el("dd",value));
      stats.append(item);
    }
    detail.append(stats);
    if (country) speciesBreakdown(detail,result.parts,result.emissions,
      cost==null ? null : cost*1e6,"kt CH₄/year");
    if (country && !fallback)
      detail.append(el("p","Annual totals published for this country by GAINS.","subtle"));
    if (point && country) {
      const parts=pixelEmissions(point.values || {});
      const total=validPixelTotal(parts);
      const estimate=allocate(country.id,total);
      const shownCost=estimate && estimate.cost<pixelFloor ? 0 : estimate?.cost;
      detail.append(el("h3","Clicked pixel"));
      detail.append(el("p",point.pending ? "Reading 2022 emissions…" : estimate ?
        `${pt.format(shownCost)} USD/year · ${pt.format(estimate.avoided)} kg CH₄ avoided/year` :
        "A pixel estimate requires valid 2022 emissions and an allocation total for its GAINS geography.","mac-note"));
      if (estimate) {
        if (estimate.cost<pixelFloor) detail.append(el("p","Annual costs below 10 USD are shown as zero.","subtle"));
        detail.append(el("p","Estimated using the sampled source cell’s share of 2022 emissions. Only species with data in the cell contribute.","subtle"));
        speciesBreakdown(detail,parts,total,shownCost,"kg CH₄/year");
      }
    }
    if (!abatement) return;
    if (rows.length>1)
      detail.append(el("p","Shown measures are added without adjusting for overlap. Their combined potential may be lower.","subtle"));
    detail.append(el("h3","MAC curve"),el("p","Bar height is in 2024 USD/t CH₄. Orange marks measures that include manure.","subtle"));
    curve(detail,rows);
    const list=el("ol",null,"mac-measures");
    for (const row of rows) {
      const item=el("li");
      item.append(el("strong",measures[row.measure]),
        el("span",`${pt.format(row.cost)} USD/t CH₄ · ${pt.format(row.abatement)} kt CH₄/year · ${pt.format(row.annual)} million USD/year`),
        el("span",row.combined?"Enteric and manure methane":"Enteric fermentation","subtle"));
      list.append(item);
    }
    const source=el("a","IIASA–GAINS data · MTFR scenario · CC BY-NC-SA","subtle");
    source.href="https://doi.org/10.5281/zenodo.21372813";
    source.target="_blank"; source.rel="noopener noreferrer";
    detail.append(list,source);
  }

  return {setup,render,updateArea,mapLayer,paint,pixelStyle,updateMapLabels};
})();
