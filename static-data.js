"use strict";

window.atlasStatic = (() => {
  let grid, years, animals, blocks, stops;
  const maps = new Map();
  const samples = new Map();
  const detailMaps = new Map();
  const costZones = new Map();
  const detailImages = new Map();
  let detailIndex;
  let rendered = null;

  async function read(path) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`Could not load ${path}`);
    return response;
  }

  function readFloats(cache, key, path, limit=6, ArrayType=Float32Array) {
    if (!cache.has(key)) {
      const task = read(path).then(async response => {
        const stream = response.body.pipeThrough(new DecompressionStream("gzip"));
        const buffer = await new Response(stream).arrayBuffer();
        return new ArrayType(buffer);
      }).catch(error => {
        cache.delete(key);
        throw error;
      });
      cache.set(key, task);
      if (cache.size > limit) cache.delete(cache.keys().next().value);
    }
    return cache.get(key);
  }

  async function load() {
    const atlas = await (await read("atlas.json")).json();
    grid = atlas.staticGrid;
    years = atlas.years;
    animals = atlas.animals;
    blocks = new Set(grid.blocks);
    stops = grid.stops.map(Math.log1p);
    detailIndex = new Map(Object.entries(grid.detail || {}).map(([year,tiles])=>[+year,new Set(tiles)]));
    return atlas;
  }

  function layer(year, active) {
    const key = `${year}/${active.join(",")}`;
    if (rendered?.key === key) return rendered;
    const result = {key, canvas:null};
    rendered = result;
    const ids = active.map(animal=>animals.indexOf(animal));
    readFloats(maps, year, `maps/${year}.bin.gz`).then(data=>{
      if (rendered !== result) return;
      const stride = grid.overviewStride || 1;
      result.canvas = paint(data,ids,grid.width/stride,grid.height/stride);
      queueMap();
    }).catch(()=>{
      if (rendered === result) $("mapStatus").textContent = "Could not load the sampled emissions map.";
    });
    return result;
  }

  function paint(data,ids,width,height) {
    const image = document.createElement("canvas");
    image.width = width;
    image.height = height;
    const context = image.getContext("2d");
    const pixels = context.createImageData(width,height);
    const count = width*height;
    for (let i=0; i<count; i++) {
      let sum = 0, valid = false;
      for (const id of ids) {
        const value = data[id*count+i];
        if (!Number.isFinite(value)) continue;
        sum += value;
        valid = true;
      }
      if (!valid) continue;
      const transformed = Math.log1p(sum);
      let end = 1;
      while (end<stops.length-1 && transformed>stops[end]) end++;
      const fraction = Math.min(1,(transformed-stops[end-1])/(stops[end]-stops[end-1]));
      for (let channel=0; channel<3; channel++) {
        const first = grid.colors[end-1][channel];
        pixels.data[i*4+channel] = first + fraction*(grid.colors[end][channel]-first);
      }
      pixels.data[i*4+3] = 255;
    }
    context.putImageData(pixels,0,0);
    return image;
  }

  function drawDetail(context,year,active,scale,originX,originY,width,height,cost=null) {
    const visible = detailIndex.get(year);
    if (!visible) return;
    const size = grid.tileSize*scale;
    const ids = (cost?.species || active).map(animal=>animals.indexOf(animal));
    for (let y=Math.floor(originY/size); y<(originY+height)/size; y++) {
      for (let x=Math.floor(originX/size); x<(originX+width)/size; x++) {
        const tile = `${x}-${y}`;
        if (!visible.has(tile)) continue;
        const key = `${year}-${tile}`;
        const style = `${key}/${cost ? "cost:"+cost.key : active.join(",")}`;
        if (!detailImages.has(style)) {
          const entry = {canvas:null};
          detailImages.set(style,entry);
          if (detailImages.size>96) detailImages.delete(detailImages.keys().next().value);
          const raster=readFloats(detailMaps,key,`detail/${key}.bin.gz`,48);
          const zones=cost ? readFloats(costZones,tile,`cost-zones/${tile}.bin.gz`,48,Uint16Array) : null;
          Promise.all([raster,zones]).then(([data,mask])=>{
            entry.canvas = cost ? costCanvas(data,ids,mask,grid.tileSize,cost) :
              paint(data,ids,grid.tileSize,grid.tileSize);
            queueMap();
          }).catch(()=>{
            if (state.year===year && state.active.join(",")===active.join(","))
              $("mapStatus").textContent = cost ? "Could not load a pixel cost map block." : "Could not load a 5 km map block.";
          });
        }
        const canvas = detailImages.get(style).canvas;
        if (canvas) context.drawImage(canvas,x*size-originX,y*size-originY,size,size);
      }
    }
  }

  function draw(context, year, active, zoom, originX, originY, width, height, detailed=false) {
    const scale = 2**(zoom-grid.zoom);
    if (grid.detail && (detailed || zoom>=grid.zoom-1)) {
      drawDetail(context,year,active,scale,originX,originY,width,height);
      return;
    }
    const result = layer(year,active);
    if (!result.canvas) return;
    context.drawImage(result.canvas,grid.x*scale-originX,grid.y*scale-originY,
                      grid.width*scale,grid.height*scale);
  }

  async function pixel(worldX,worldY) {
    const x = Math.floor(worldX*2**grid.zoom)-grid.x;
    const y = Math.floor(worldY*2**grid.zoom)-grid.y;
    const values = {headcounts:{}};
    if (x<0 || y<0 || x>=grid.width || y>=grid.height) return values;
    const bx = Math.floor(x/grid.block), by = Math.floor(y/grid.block);
    const key = `${bx}-${by}`;
    if (!blocks.has(key)) return values;
    const data = await readFloats(samples,key,`samples/${key}.bin.gz`);
    const width = Math.min(grid.block,grid.width-bx*grid.block);
    const cell = (y%grid.block)*width+x%grid.block;
    for (const [i,year] of years.entries()) {
      const offset = (cell*years.length+i)*animals.length*2;
      for (const [j,animal] of animals.entries()) {
        const key = `${year}/${animal}`;
        const emission = data[offset+j];
        const headcount = data[offset+animals.length+j];
        if (Number.isFinite(emission)) values[key] = emission;
        if (Number.isFinite(headcount)) values.headcounts[key] = headcount;
      }
    }
    return values;
  }

  function drawCost(context,cost,zoom,originX,originY,width,height) {
    if (!grid.tileSize) return;
    drawDetail(context,2022,[],2**(zoom-grid.zoom),originX,originY,width,height,cost);
  }

  return {load,draw,drawCost,pixel};
})();
