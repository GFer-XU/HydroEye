/* ==========================================================================
   HydroEye Web-Mercator (EPSG:3857) Dual-Canvas Spatial Rendering Engine
   Supports Offline Vector Cartography + Live Esri Satellite / Terrain Tiles,
   Real 920 Reservoir Shorelines, True Geodesic Outer Buffer Rings & Overlays
   ========================================================================== */
(function () {
  const TILE_SIZE = 256;
  const MAX_LAT = 85.05112878;

  const TILE_SOURCES = {
    satellite: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
    terrain: (z, x, y) =>
      `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`,
  };

  const USE_COLORS = {
    Hydroelectricity: "#0284c7",
    Irrigation: "#059669",
    "Flood control": "#dc2626",
    "Water supply": "#d97706",
    Unknown: "#64748b",
  };

  function lonToNormX(lon) {
    return (lon + 180.0) / 360.0;
  }

  function latToNormY(lat) {
    const clamped = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
    const rad = (clamped * Math.PI) / 180.0;
    return (1.0 - Math.log(Math.tan(rad) + 1.0 / Math.cos(rad)) / Math.PI) / 2.0;
  }

  function normXToLon(nx) {
    return nx * 360.0 - 180.0;
  }

  function normYToLat(ny) {
    const n = Math.PI - 2.0 * Math.PI * ny;
    return (180.0 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  function lerpColor(hexA, hexB, t) {
    const c = Math.max(0, Math.min(1, t));
    const a = parseInt(hexA.slice(1), 16);
    const b = parseInt(hexB.slice(1), 16);
    const r = Math.round(((a >> 16) & 255) * (1 - c) + ((b >> 16) & 255) * c);
    const g = Math.round(((a >> 8) & 255) * (1 - c) + ((b >> 8) & 255) * c);
    const bl = Math.round((a & 255) * (1 - c) + (b & 255) * c);
    return `rgb(${r},${g},${bl})`;
  }

  function multiStopRamp(stops, t) {
    const v = Math.max(0, Math.min(1, t));
    if (v >= 1) return stops[stops.length - 1];
    const scaled = v * (stops.length - 1);
    const idx = Math.floor(scaled);
    return lerpColor(stops[idx], stops[idx + 1], scaled - idx);
  }

  function pointInRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1];
      const xj = ring[j][0], yj = ring[j][1];
      const intersect =
        yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  class HydroMapEngine {
    constructor(opts) {
      this.tileCanvas = opts.tileCanvas;
      this.vecCanvas = opts.vecCanvas;
      this.tCtx = this.tileCanvas.getContext("2d");
      this.vCtx = this.vecCanvas.getContext("2d");
      this.data = opts.data;
      this.onSelectReservoir = opts.onSelectReservoir || (() => {});
      this.onSelectProvince = opts.onSelectProvince || (() => {});
      this.onHover = opts.onHover || (() => {});
      this.onCursorMove = opts.onCursorMove || (() => {});
      this.onViewChange = opts.onViewChange || (() => {});

      this.centerLon = 104.2;
      this.centerLat = 35.4;
      this.zoom = 4.15;
      this.minZoom = 3.3;
      this.maxZoom = 13.4;

      this.basemap = "vector"; // 'vector' | 'satellite' | 'terrain'
      this.theme = "light";
      this.provMetric = "cap100"; // 'cap100' | 'n' | 'altCap' | 'dCap' | 'none'
      this.pointColorBy = "cluster"; // 'cluster' | 'use' | 'v10' | 'diff' | 'g20Dens'
      this.pointSizeBy = "cap"; // 'cap' | 'p20' | 'expScore'
      this.showRings = { "10": true, "20": true, "25": true, "50": true };
      this.showShore = true;
      this.showHuLine = true;

      // Special methodology overlays: null | 'provShift' | 'overlap' | 'border3'
      this.specialOverlay = null;

      this.filteredIds = new Set(this.data.reservoirs.map((r) => r.id));
      this.selectedId = null;
      this.hoveredId = null;
      this.selectedProv = null;
      this.hoveredProv = null;

      this.tileCache = new Map();
      this.animFrame = null;
      this.pulsePhase = 0;
      this.pulseTimer = null;

      this.resById = new Map();
      this.data.reservoirs.forEach((r) => this.resById.set(r.id, r));

      // Compute province centroids for cross-province shift arcs
      this.provCentroids = new Map();
      this.data.provinces.forEach((p) => {
        const cx = 0.5 * (p.bbox[0] + p.bbox[2]);
        const cy = 0.5 * (p.bbox[1] + p.bbox[3]);
        this.provCentroids.set(p.name, [cx, cy]);
      });

      this._bindEvents();
      this.resize();
    }

    resize() {
      const rect = this.vecCanvas.parentElement.getBoundingClientRect();
      this.dpr = window.devicePixelRatio || 1;
      this.width = Math.max(100, rect.width);
      this.height = Math.max(100, rect.height);
      [this.tileCanvas, this.vecCanvas].forEach((c) => {
        c.width = Math.round(this.width * this.dpr);
        c.height = Math.round(this.height * this.dpr);
        c.style.width = `${this.width}px`;
        c.style.height = `${this.height}px`;
      });
      this.requestRender();
    }

    worldScale() {
      return TILE_SIZE * Math.pow(2, this.zoom);
    }

    project(lon, lat) {
      const ws = this.worldScale();
      const cx = lonToNormX(this.centerLon) * ws;
      const cy = latToNormY(this.centerLat) * ws;
      return [
        lonToNormX(lon) * ws - cx + this.width * 0.5,
        latToNormY(lat) * ws - cy + this.height * 0.5,
      ];
    }

    unproject(px, py) {
      const ws = this.worldScale();
      const cx = lonToNormX(this.centerLon) * ws;
      const cy = latToNormY(this.centerLat) * ws;
      const nx = (px - this.width * 0.5 + cx) / ws;
      const ny = (py - this.height * 0.5 + cy) / ws;
      return [normXToLon(nx), normYToLat(ny)];
    }

    metersPerPixel() {
      const latRad = (this.centerLat * Math.PI) / 180.0;
      return (Math.cos(latRad) * 2 * Math.PI * 6378137) / this.worldScale();
    }

    flyTo(lon, lat, targetZoom, durationMs = 560) {
      if (this.flyAnim) cancelAnimationFrame(this.flyAnim);
      const sLon = this.centerLon;
      const sLat = this.centerLat;
      const sZ = this.zoom;
      const eZ = Math.max(this.minZoom, Math.min(this.maxZoom, targetZoom));
      const t0 = performance.now();

      const step = (now) => {
        const u = Math.min(1, (now - t0) / durationMs);
        const e = 1 - Math.pow(1 - u, 3);
        this.centerLon = sLon + (lon - sLon) * e;
        this.centerLat = sLat + (lat - sLat) * e;
        this.zoom = sZ + (eZ - sZ) * e;
        this.render();
        this.onViewChange();
        if (u < 1) {
          this.flyAnim = requestAnimationFrame(step);
        } else {
          this.flyAnim = null;
        }
      };
      this.flyAnim = requestAnimationFrame(step);
    }

    resetChinaView() {
      this.flyTo(104.2, 35.4, 4.15, 520);
    }

    fitBBox(bbox, padFactor = 1.6, maxZ = 10.6) {
      const [xmin, ymin, xmax, ymax] = bbox;
      const lon = 0.5 * (xmin + xmax);
      const lat = 0.5 * (ymin + ymax);
      const dx = Math.max(0.02, Math.abs(lonToNormX(xmax) - lonToNormX(xmin)) * padFactor);
      const dy = Math.max(0.02, Math.abs(latToNormY(ymin) - latToNormY(ymax)) * padFactor);
      const zx = Math.log2(this.width / (TILE_SIZE * dx));
      const zy = Math.log2(this.height / (TILE_SIZE * dy));
      const z = Math.min(maxZ, Math.max(this.minZoom, Math.min(zx, zy)));
      this.flyTo(lon, lat, z, 560);
    }

    setSpecialOverlay(mode) {
      this.specialOverlay = mode;
      if (mode === "overlap" || mode === "provShift" || mode === "border3") {
        if (!this.pulseTimer) {
          this.pulseTimer = setInterval(() => {
            this.pulsePhase = (this.pulsePhase + 0.12) % (Math.PI * 2);
            this.requestRender();
          }, 60);
        }
      } else if (this.pulseTimer) {
        clearInterval(this.pulseTimer);
        this.pulseTimer = null;
      }
      this.requestRender();
    }

    requestRender() {
      if (this.animFrame) return;
      this.animFrame = requestAnimationFrame(() => {
        this.animFrame = null;
        this.render();
      });
    }

    /* ----------------------------------------------------------------------
       Slippy Tile Layer Renderer (Esri Satellite & Topo with parent fallback)
       ---------------------------------------------------------------------- */
    _getTile(sourceKey, z, x, y) {
      const maxIdx = 1 << z;
      if (y < 0 || y >= maxIdx) return null;
      const wx = ((x % maxIdx) + maxIdx) % maxIdx;
      const key = `${sourceKey}:${z}:${wx}:${y}`;
      if (this.tileCache.has(key)) return this.tileCache.get(key);

      const urlFn = TILE_SOURCES[sourceKey];
      if (!urlFn) return null;
      const entry = { img: new Image(), loaded: false, failed: false };
      entry.img.crossOrigin = "Anonymous";
      entry.img.onload = () => {
        entry.loaded = true;
        this.requestRender();
      };
      entry.img.onerror = () => {
        entry.failed = true;
      };
      entry.img.src = urlFn(z, wx, y);
      if (this.tileCache.size > 420) {
        const firstKey = this.tileCache.keys().next().value;
        this.tileCache.delete(firstKey);
      }
      this.tileCache.set(key, entry);
      return entry;
    }

    _renderTiles() {
      const ctx = this.tCtx;
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.width, this.height);

      // Base background fill (always guarantees clean background even offline)
      ctx.fillStyle =
        this.basemap === "satellite"
          ? "#07101c"
          : this.theme === "dark"
          ? "#070e18"
          : "#e6eef6";
      ctx.fillRect(0, 0, this.width, this.height);

      if (this.basemap !== "vector" && TILE_SOURCES[this.basemap]) {
        const zInt = Math.max(2, Math.min(14, Math.round(this.zoom)));
        const scale = Math.pow(2, this.zoom - zInt);
        const tileScreen = TILE_SIZE * scale;
        const nTiles = 1 << zInt;
        const cxTile = lonToNormX(this.centerLon) * nTiles;
        const cyTile = latToNormY(this.centerLat) * nTiles;

        const halfCols = Math.ceil((this.width * 0.5) / tileScreen) + 1;
        const halfRows = Math.ceil((this.height * 0.5) / tileScreen) + 1;
        const minX = Math.floor(cxTile - halfCols);
        const maxX = Math.floor(cxTile + halfCols);
        const minY = Math.max(0, Math.floor(cyTile - halfRows));
        const maxY = Math.min(nTiles - 1, Math.floor(cyTile + halfRows));

        for (let tx = minX; tx <= maxX; tx++) {
          for (let ty = minY; ty <= maxY; ty++) {
            const sx = (tx - cxTile) * tileScreen + this.width * 0.5;
            const sy = (ty - cyTile) * tileScreen + this.height * 0.5;
            const entry = this._getTile(this.basemap, zInt, tx, ty);
            if (entry && entry.loaded) {
              ctx.drawImage(entry.img, sx, sy, tileScreen + 0.6, tileScreen + 0.6);
            } else if (zInt > 3) {
              // Parent tile fallback while child loads
              const pz = zInt - 1;
              const px = Math.floor(tx / 2);
              const py = Math.floor(ty / 2);
              const pEntry = this._getTile(this.basemap, pz, px, py);
              if (pEntry && pEntry.loaded) {
                const ox = ((tx % 2) + 2) % 2;
                const oy = ((ty % 2) + 2) % 2;
                ctx.drawImage(
                  pEntry.img,
                  ox * 128,
                  oy * 128,
                  128,
                  128,
                  sx,
                  sy,
                  tileScreen + 0.6,
                  tileScreen + 0.6
                );
              }
            }
          }
        }
      }
      ctx.restore();
    }

    /* ----------------------------------------------------------------------
       Color Encoders for Provinces & Reservoirs
       ---------------------------------------------------------------------- */
    getProvinceFill(p) {
      if (this.basemap === "satellite") {
        if (this.selectedProv === p.name) return "rgba(56, 189, 248, 0.22)";
        if (this.provMetric === "dCap" && Math.abs(p.dCap) > 0.01) {
          return p.dCap > 0 ? "rgba(16, 185, 129, 0.28)" : "rgba(239, 68, 68, 0.28)";
        }
        return "rgba(15, 25, 42, 0.06)";
      }

      if (this.provMetric === "none") {
        return this.theme === "dark" ? "rgba(18, 30, 48, 0.72)" : "rgba(255, 255, 255, 0.85)";
      }

      if (this.provMetric === "dCap") {
        if (Math.abs(p.dCap) < 0.01) {
          return this.theme === "dark" ? "rgba(20, 33, 52, 0.78)" : "#f2f5f9";
        }
        if (p.dCap > 0) {
          const t = Math.min(1, p.dCap / 400.0);
          return this.theme === "dark"
            ? `rgba(16, 185, 129, ${(0.22 + 0.32 * t).toFixed(2)})`
            : lerpColor("#d1fae5", "#059669", 0.22 + 0.65 * t);
        } else {
          const t = Math.min(1, Math.abs(p.dCap) / 740.0);
          return this.theme === "dark"
            ? `rgba(220, 38, 38, ${(0.24 + 0.34 * t).toFixed(2)})`
            : lerpColor("#fee2e2", "#dc2626", 0.22 + 0.65 * t);
        }
      }

      if (p.n === 0) {
        return this.theme === "dark" ? "rgba(28, 40, 56, 0.65)" : "#e3e9f0";
      }

      const alpha = this.basemap === "terrain" ? 0.58 : 0.92;
      if (this.provMetric === "n") {
        const t = Math.min(1, p.n / 96.0);
        const col =
          this.theme === "dark"
            ? multiStopRamp(["#132942", "#0e5a7a", "#38bdf8"], t)
            : multiStopRamp(["#eef5fb", "#93c5fd", "#1d4ed8", "#172554"], t);
        return alpha < 0.9 ? col.replace("rgb(", "rgba(").replace(")", `,${alpha})`) : col;
      }

      // cap100 or altCap
      const val = this.provMetric === "altCap" ? p.altCap : p.cap100;
      const t = Math.min(1, Math.pow(val / 1066.4, 0.62));
      const col =
        this.theme === "dark"
          ? multiStopRamp(["#11273b", "#0d6678", "#2dd4bf"], t)
          : multiStopRamp(["#edf7f7", "#88d2ce", "#0d7490", "#0b3854"], t);
      return alpha < 0.9 ? col.replace("rgb(", "rgba(").replace(")", `,${alpha})`) : col;
    }

    getReservoirColor(r) {
      if (this.pointColorBy === "cluster") {
        return this.data.clusters[r.cluster].color;
      }
      if (this.pointColorBy === "use") {
        return USE_COLORS[r.use] || USE_COLORS.Unknown;
      }
      if (this.pointColorBy === "v10") {
        const t = Math.max(0, Math.min(1, (r.v10 - 0.12) / 0.56));
        return multiStopRamp(["#ca8a04", "#84cc16", "#10b981", "#047857"], t);
      }
      if (this.pointColorBy === "diff") {
        const t = Math.max(0, Math.min(1, (r.diff + 0.08) / 0.16));
        return multiStopRamp(["#dc2626", "#f59e0b", "#94a3b8", "#10b981", "#0284c7"], t);
      }
      // g20Dens
      const t = Math.max(0, Math.min(1, Math.log10(r.g20Dens + 0.05) / 1.9 + 0.45));
      return multiStopRamp(["#3b82f6", "#8b5cf6", "#ec4899", "#f59e0b"], t);
    }

    getReservoirRadius(r) {
      const zBoost = Math.max(0.85, Math.min(2.1, (this.zoom - 3.2) * 0.28 + 0.85));
      if (this.pointSizeBy === "p20") {
        return (2.4 + Math.sqrt(r.p20 / 9115000.0) * 9.5) * zBoost;
      }
      if (this.pointSizeBy === "expScore") {
        return (2.2 + (r.expScore / 100.0) * 7.8) * zBoost;
      }
      // cap
      return (2.3 + Math.pow(r.cap / 39300.0, 0.36) * 9.2) * zBoost;
    }

    /* ----------------------------------------------------------------------
       Main Vector Cartography Render Pipeline
       ---------------------------------------------------------------------- */
    render() {
      this._renderTiles();
      const ctx = this.vCtx;
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.clearRect(0, 0, this.width, this.height);

      // 1. Graticule lines in vector mode
      if (this.basemap === "vector") {
        this._drawGraticule(ctx);
      }

      // 2. Provincial Choropleth & Borders
      this._drawProvinces(ctx);

      // 3. Hu Huanyong Line (黑河—腾冲线)
      if (this.showHuLine) {
        this._drawHuLine(ctx);
      }

      // 4. Reservoir Shoreline Polygons (when zoomed in or selected)
      if (this.showShore && this.zoom >= 6.4) {
        this._drawAllVisibleShores(ctx);
      }

      // 5. Special Methodology Overlays (Overlap 5271x5273 or Cross-Province Shift Arcs)
      if (this.specialOverlay === "overlap") {
        this._drawOverlapDemo(ctx);
      }

      // 6. Selected Reservoir Geodesic Outer Buffer Rings (10 / 20 / 25 / 50 km) + Shore
      if (this.selectedId && this.resById.has(this.selectedId)) {
        this._drawSelectedBuffersAndShore(ctx, this.resById.get(this.selectedId));
      }

      // 7. All 920 Reservoir Sites (background muted for non-filtered, vivid for active subset)
      this._drawReservoirPoints(ctx);

      // 8. Cross-province arcs drawn above points so arrows & labels are crisp
      if (this.specialOverlay === "provShift") {
        this._drawCrossProvShiftArcs(ctx);
      } else if (this.specialOverlay === "border3") {
        this._drawBorder3Callouts(ctx);
      }

      ctx.restore();
    }

    _drawGraticule(ctx) {
      ctx.save();
      ctx.strokeStyle = this.theme === "dark" ? "rgba(148,179,214,0.11)" : "rgba(100,128,160,0.15)";
      ctx.lineWidth = 0.8;
      ctx.setLineDash([3, 4]);
      ctx.fillStyle = this.theme === "dark" ? "rgba(148,179,214,0.45)" : "rgba(85,110,138,0.6)";
      ctx.font = "10px Consolas, Arial, sans-serif";

      for (let lon = 75; lon <= 135; lon += 10) {
        const [x0, y0] = this.project(lon, 54);
        const [, y1] = this.project(lon, 16);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x0, y1);
        ctx.stroke();
        if (x0 > 20 && x0 < this.width - 40) {
          ctx.fillText(`${lon}°E`, x0 + 3, 16);
        }
      }
      for (let lat = 20; lat <= 50; lat += 10) {
        const [x0, y0] = this.project(72, lat);
        const [x1] = this.project(136, lat);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y0);
        ctx.stroke();
        if (y0 > 24 && y0 < this.height - 70) {
          ctx.fillText(`${lat}°N`, 8, y0 - 3);
        }
      }
      ctx.restore();
    }

    _drawProvinces(ctx) {
      ctx.save();
      const strokeBase =
        this.basemap === "satellite"
          ? "rgba(226, 238, 252, 0.45)"
          : this.theme === "dark"
          ? "rgba(140, 172, 208, 0.36)"
          : "#8ea3ba";

      for (const p of this.data.provinces) {
        const [p0x, p0y] = this.project(p.bbox[0], p.bbox[3]);
        const [p1x, p1y] = this.project(p.bbox[2], p.bbox[1]);
        if (p1x < -20 || p0x > this.width + 20 || p1y < -20 || p0y > this.height + 20) continue;

        ctx.beginPath();
        for (const ring of p.rings) {
          for (let i = 0; i < ring.length; i++) {
            const [sx, sy] = this.project(ring[i][0], ring[i][1]);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
        }
        ctx.fillStyle = this.getProvinceFill(p);
        ctx.fill();

        const isSel = this.selectedProv === p.name;
        const isHov = this.hoveredProv === p.name;
        ctx.strokeStyle = isSel
          ? "#f59e0b"
          : isHov
          ? "#0ea5e9"
          : strokeBase;
        ctx.lineWidth = isSel ? 2.2 : isHov ? 1.5 : 0.8;
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawHuLine(ctx) {
      // Heihe (127.50E, 50.25N) to Tengchong (98.50E, 25.02N)
      const [x1, y1] = this.project(127.5, 50.25);
      const [x2, y2] = this.project(98.5, 25.02);
      ctx.save();
      ctx.strokeStyle =
        this.basemap === "satellite" || this.theme === "dark"
          ? "rgba(251, 191, 36, 0.78)"
          : "rgba(180, 83, 9, 0.72)";
      ctx.lineWidth = 1.8;
      ctx.setLineDash([7, 5]);
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Midpoint label
      const mx = x1 * 0.36 + x2 * 0.64;
      const my = y1 * 0.36 + y2 * 0.64;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      ctx.translate(mx, my);
      ctx.rotate(angle > Math.PI * 0.5 || angle < -Math.PI * 0.5 ? angle + Math.PI : angle);
      ctx.font = "bold 11px 'Microsoft YaHei', sans-serif";
      ctx.fillStyle =
        this.basemap === "satellite" || this.theme === "dark" ? "#fde68a" : "#92400e";
      ctx.fillText("胡焕庸线（黑河—腾冲）", -56, -6);
      ctx.restore();
    }

    _drawAllVisibleShores(ctx) {
      ctx.save();
      ctx.fillStyle =
        this.basemap === "satellite"
          ? "rgba(56, 189, 248, 0.45)"
          : "rgba(14, 165, 233, 0.5)";
      ctx.strokeStyle =
        this.basemap === "satellite" ? "#7dd3fc" : "#0284c7";
      ctx.lineWidth = 1.0;

      for (const r of this.data.reservoirs) {
        if (!this.filteredIds.has(r.id)) continue;
        const sh = this.data.shores[String(r.id)];
        if (!sh) continue;
        const [x0, y0] = this.project(sh.b[0], sh.b[3]);
        const [x1, y1] = this.project(sh.b[2], sh.b[1]);
        if (x1 < 0 || x0 > this.width || y1 < 0 || y0 > this.height) continue;
        if (x1 - x0 < 3 && y1 - y0 < 3) continue;

        ctx.beginPath();
        for (const ring of sh.r) {
          for (let i = 0; i < ring.length; i++) {
            const [sx, sy] = this.project(ring[i][0], ring[i][1]);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
        }
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawSelectedBuffersAndShore(ctx, r) {
      const gidStr = String(r.id);
      const exact = this.data.exactBuffers[gidStr];
      const sh = this.data.shores[gidStr];

      const ringConfigs = [
        { k: "50", km: 50, stroke: "#8b5cf6", fill: "rgba(139, 92, 246, 0.09)" },
        { k: "25", km: 25, stroke: "#10b981", fill: "rgba(16, 185, 129, 0.11)" },
        { k: "20", km: 20, stroke: "#f59e0b", fill: "rgba(245, 158, 11, 0.13)" },
        { k: "10", km: 10, stroke: "#0ea5e9", fill: "rgba(14, 165, 233, 0.16)" },
      ];

      const placedBadges = [];
      ctx.save();
      for (const cfg of ringConfigs) {
        if (!this.showRings[cfg.k]) continue;

        ctx.beginPath();
        let labelPos = null;

        if (exact && exact[cfg.k] && exact[cfg.k].length > 0) {
          // Draw exact ArcMap GEODESIC OUTSIDE_ONLY buffer rings (with inner hole punched out!)
          for (const part of exact[cfg.k]) {
            const coords = part.c || part;
            for (let i = 0; i < coords.length; i++) {
              const [sx, sy] = this.project(coords[i][0], coords[i][1]);
              if (i === 0) ctx.moveTo(sx, sy);
              else ctx.lineTo(sx, sy);
              if (!part.h && (!labelPos || sy < labelPos[1])) {
                labelPos = [sx, sy];
              }
            }
            ctx.closePath();
          }
        } else {
          // Compute true WGS84 geodesic ring offset around shoreline bbox/hull and punch out inner Shore
          const dLat = cfg.km / 110.574;
          const cosLat = Math.max(0.2, Math.cos((r.lat * Math.PI) / 180.0));
          const dLon = cfg.km / (111.32 * cosLat);
          const cx = sh ? 0.5 * (sh.b[0] + sh.b[2]) : r.lon;
          const cy = sh ? 0.5 * (sh.b[1] + sh.b[3]) : r.lat;
          const halfLon = (sh ? 0.5 * (sh.b[2] - sh.b[0]) : 0) + dLon;
          const halfLat = (sh ? 0.5 * (sh.b[3] - sh.b[1]) : 0) + dLat;

          const steps = 64;
          for (let i = 0; i <= steps; i++) {
            const ang = (i / steps) * Math.PI * 2;
            const px = cx + Math.cos(ang) * halfLon;
            const py = cy + Math.sin(ang) * halfLat;
            const [sx, sy] = this.project(px, py);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
            if (!labelPos || sy < labelPos[1]) labelPos = [sx, sy];
          }
          ctx.closePath();

          // Punch out inner reservoir shoreline waterbody (OUTSIDE_ONLY!)
          if (sh && sh.r) {
            for (const ring of sh.r) {
              for (let i = 0; i < ring.length; i++) {
                const [sx, sy] = this.project(ring[i][0], ring[i][1]);
                if (i === 0) ctx.moveTo(sx, sy);
                else ctx.lineTo(sx, sy);
              }
              ctx.closePath();
            }
          }
        }

        ctx.fillStyle = cfg.fill;
        ctx.fill("evenodd");
        ctx.strokeStyle = cfg.stroke;
        ctx.lineWidth = 1.6;
        ctx.setLineDash(cfg.k === "20" ? [] : [5, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        if (labelPos && this.zoom >= 6.0) {
          ctx.font = "bold 10.5px Arial, sans-serif";
          const tag = `+${cfg.km}km`;
          const tw = ctx.measureText(tag).width + 8;
          let bx = labelPos[0];
          let by = labelPos[1];
          // Avoid overlapping any already placed ring badge
          for (const prev of placedBadges) {
            if (Math.abs(bx - prev[0]) < tw + 4 && Math.abs(by - prev[1]) < 16) {
              bx = prev[0] + tw + 6;
            }
          }
          placedBadges.push([bx, by]);
          ctx.fillStyle = cfg.stroke;
          ctx.fillRect(bx - tw * 0.5, by - 14, tw, 14);
          ctx.fillStyle = "#ffffff";
          ctx.fillText(tag, bx - tw * 0.5 + 4, by - 3);
        }
      }

      // Draw actual Reservoir Shoreline Polygon (Shore) in vivid glowing cyan
      if (this.showShore && sh && sh.r) {
        ctx.beginPath();
        for (const ring of sh.r) {
          for (let i = 0; i < ring.length; i++) {
            const [sx, sy] = this.project(ring[i][0], ring[i][1]);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
        }
        ctx.fillStyle = "rgba(6, 182, 212, 0.72)";
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawOverlapDemo(ctx) {
      const exA = (this.data.exactBuffers["5271"] || {})["20"] || [];
      const exB = (this.data.exactBuffers["5273"] || {})["20"] || [];
      const both = this.data.meta.overlapDemo.both20 || [];

      const drawParts = (parts, fill, stroke, lw, dash = []) => {
        if (!parts.length) return;
        ctx.beginPath();
        for (const p of parts) {
          const coords = p.c || p;
          for (let i = 0; i < coords.length; i++) {
            const [sx, sy] = this.project(coords[i][0], coords[i][1]);
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
        }
        ctx.fillStyle = fill;
        ctx.fill("evenodd");
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lw;
        ctx.setLineDash(dash);
        ctx.stroke();
        ctx.setLineDash([]);
      };

      ctx.save();
      drawParts(exA, "rgba(14, 165, 233, 0.18)", "#0284c7", 2.0, [5, 3]);
      drawParts(exB, "rgba(245, 158, 11, 0.18)", "#d97706", 2.0, [5, 3]);

      const pulseAlpha = 0.30 + 0.18 * Math.sin(this.pulsePhase);
      drawParts(both, `rgba(220, 38, 38, ${pulseAlpha.toFixed(3)})`, "#dc2626", 2.4);

      // Shores of 5271 & 5273
      for (const gid of ["5271", "5273"]) {
        const sh = this.data.shores[gid];
        if (sh) drawParts(sh.r, "#06b6d4", "#ffffff", 1.5);
      }

      // Labels on map
      const rA = this.resById.get(5271);
      const rB = this.resById.get(5273);
      if (rA && rB) {
        const [ax, ay] = this.project(rA.lon, rA.lat);
        const [bx, by] = this.project(rB.lon, rB.lat);
        const mx = 0.5 * (ax + bx) + 28;
        const my = 0.5 * (ay + by) - 18;
        this._drawMapBadge(ctx, ax - 54, ay - 26, "常庄水库 (5271)", "#0284c7");
        this._drawMapBadge(ctx, bx + 48, by + 22, "尖岗水库 (5273)", "#d97706");
        this._drawMapBadge(
          ctx,
          mx,
          my,
          "重叠区 Both20：共享 1,677 像元 · 427.05 万人",
          "#dc2626"
        );
      }
      ctx.restore();
    }

    _drawCrossProvShiftArcs(ctx) {
      ctx.save();
      const shifted = this.data.reservoirs.filter((r) => r.provChanged === 1);
      for (const r of shifted) {
        const [x1, y1] = this.project(r.lon, r.lat);
        const targetCent = this.provCentroids.get(r.altProv);
        if (!targetCent) continue;
        const [x2, y2] = this.project(targetCent[0], targetCent[1]);
        const cx = 0.5 * (x1 + x2) - (y2 - y1) * 0.22;
        const cy = 0.5 * (y1 + y2) + (x2 - x1) * 0.22;

        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.quadraticCurveTo(cx, cy, x2, y2);
        ctx.stroke();

        // Pulsing halo at dam site
        const pr = 8 + 3 * Math.sin(this.pulsePhase);
        ctx.beginPath();
        ctx.arc(x1, y1, pr, 0, Math.PI * 2);
        ctx.strokeStyle = "#dc2626";
        ctx.lineWidth = 2.0;
        ctx.stroke();

        if (r.cap >= 300 || this.zoom >= 5.2) {
          const shortName = r.cn || r.en;
          const pA = r.prov.slice(0, 2);
          const pB = r.altProv.slice(0, 2);
          this._drawMapBadge(ctx, x1, y1 - 18, `${shortName} (${pA}→${pB})`, "#b45309");
        }
      }
      ctx.restore();
    }

    _drawBorder3Callouts(ctx) {
      ctx.save();
      for (const gid of [5882, 5902, 5905]) {
        const r = this.resById.get(gid);
        if (!r) continue;
        const [sx, sy] = this.project(r.lon, r.lat);
        const pr = 10 + 3.5 * Math.sin(this.pulsePhase);
        ctx.beginPath();
        ctx.arc(sx, sy, pr, 0, Math.PI * 2);
        ctx.strokeStyle = "#0ea5e9";
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
      const r5882 = this.resById.get(5882);
      const r5902 = this.resById.get(5902);
      const r5905 = this.resById.get(5905);
      if (r5882) {
        const [x, y] = this.project(r5882.lon, r5882.lat);
        this._drawMapBadge(ctx, x, y - 22, "5882 云峰水库 → 补判归吉林 (15.2 km²)", "#0369a1");
      }
      if (r5902) {
        const [x, y] = this.project(r5902.lon, r5902.lat);
        this._drawMapBadge(ctx, x + 28, y - 16, "5902 水丰水库 → 补判归辽宁 (134.4 km²)", "#0369a1");
      }
      if (r5905) {
        const [x, y] = this.project(r5905.lon, r5905.lat);
        this._drawMapBadge(ctx, x + 20, y + 24, "5905 太平湾水库 → 补判归辽宁 (16.1 km²)", "#0369a1");
      }
      ctx.restore();
    }

    _drawMapBadge(ctx, cx, cy, text, bgColor) {
      ctx.save();
      ctx.font = "bold 11px 'Microsoft YaHei', sans-serif";
      const padX = 8;
      const w = ctx.measureText(text).width + padX * 2;
      const h = 20;
      const x = cx - w * 0.5;
      const y = cy - h * 0.5;
      ctx.fillStyle = bgColor;
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(x, y, w, h, 5) : ctx.rect(x, y, w, h);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.fillText(text, x + padX, y + 14);
      ctx.restore();
    }

    _drawReservoirPoints(ctx) {
      ctx.save();
      const totalFiltered = this.filteredIds.size;
      const hasFilter = totalFiltered < this.data.reservoirs.length;

      // Pass 1: Muted filtered-out background dots
      if (hasFilter) {
        ctx.fillStyle =
          this.theme === "dark" || this.basemap === "satellite"
            ? "rgba(148, 163, 184, 0.18)"
            : "rgba(100, 116, 139, 0.18)";
        for (const r of this.data.reservoirs) {
          if (this.filteredIds.has(r.id)) continue;
          const [sx, sy] = this.project(r.lon, r.lat);
          if (sx < -10 || sx > this.width + 10 || sy < -10 || sy > this.height + 10) continue;
          ctx.beginPath();
          ctx.arc(sx, sy, 2.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Pass 2: Active subset sorted large-to-small so small points stay clickable
      const activeList = this.data.reservoirs
        .filter((r) => this.filteredIds.has(r.id))
        .sort((a, b) => b.cap - a.cap);

      for (const r of activeList) {
        const [sx, sy] = this.project(r.lon, r.lat);
        if (sx < -20 || sx > this.width + 20 || sy < -20 || sy > this.height + 20) continue;

        const rad = this.getReservoirRadius(r);
        const col = this.getReservoirColor(r);
        const isSel = r.id === this.selectedId;
        const isHov = r.id === this.hoveredId;

        ctx.beginPath();
        ctx.arc(sx, sy, isSel ? rad + 2.5 : isHov ? rad + 1.5 : rad, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.globalAlpha = isSel || isHov ? 1.0 : 0.86;
        ctx.fill();

        ctx.globalAlpha = 1.0;
        ctx.lineWidth = isSel ? 2.4 : isHov ? 1.8 : 0.85;
        ctx.strokeStyle =
          isSel
            ? "#fbbf24"
            : this.theme === "dark" || this.basemap === "satellite"
            ? "rgba(255,255,255,0.85)"
            : "rgba(255,255,255,0.95)";
        ctx.stroke();

        if (isSel) {
          ctx.beginPath();
          ctx.arc(sx, sy, rad + 6.5, 0, Math.PI * 2);
          ctx.strokeStyle = "#f59e0b";
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    /* ----------------------------------------------------------------------
       Pointer Hit-Testing, Panning & Wheel Zooming
       ---------------------------------------------------------------------- */
    _hitTestReservoir(px, py) {
      let best = null;
      let bestD2 = 14 * 14;
      for (const r of this.data.reservoirs) {
        if (!this.filteredIds.has(r.id)) continue;
        const [sx, sy] = this.project(r.lon, r.lat);
        const hitR = Math.max(7, this.getReservoirRadius(r) + 3);
        const dx = px - sx;
        const dy = py - sy;
        const d2 = dx * dx + dy * dy;
        if (d2 <= hitR * hitR && d2 < bestD2) {
          bestD2 = d2;
          best = r;
        }
      }
      return best;
    }

    _hitTestProvince(lon, lat) {
      for (const p of this.data.provinces) {
        if (lon < p.bbox[0] || lon > p.bbox[2] || lat < p.bbox[1] || lat > p.bbox[3]) continue;
        for (const ring of p.rings) {
          if (pointInRing(lon, lat, ring)) return p;
        }
      }
      return null;
    }

    _bindEvents() {
      let dragging = false;
      let moved = false;
      let lastX = 0;
      let lastY = 0;

      this.vecCanvas.addEventListener("mousedown", (e) => {
        if (e.button !== 0) return;
        dragging = true;
        moved = false;
        lastX = e.clientX;
        lastY = e.clientY;
        if (this.flyAnim) {
          cancelAnimationFrame(this.flyAnim);
          this.flyAnim = null;
        }
      });

      window.addEventListener("mousemove", (e) => {
        const rect = this.vecCanvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;

        if (dragging) {
          const dx = e.clientX - lastX;
          const dy = e.clientY - lastY;
          if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
          lastX = e.clientX;
          lastY = e.clientY;

          const ws = this.worldScale();
          const nx = lonToNormX(this.centerLon) - dx / ws;
          const ny = Math.max(0.05, Math.min(0.95, latToNormY(this.centerLat) - dy / ws));
          this.centerLon = normXToLon(nx);
          this.centerLat = normYToLat(ny);
          this.requestRender();
          this.onViewChange();
          return;
        }

        if (px < 0 || py < 0 || px > this.width || py > this.height) return;
        const [lon, lat] = this.unproject(px, py);
        this.onCursorMove(lon, lat);

        const hitRes = this._hitTestReservoir(px, py);
        if (hitRes) {
          this.vecCanvas.style.cursor = "pointer";
          if (this.hoveredId !== hitRes.id || this.hoveredProv !== null) {
            this.hoveredId = hitRes.id;
            this.hoveredProv = null;
            this.requestRender();
          }
          this.onHover({ type: "reservoir", item: hitRes, x: px, y: py });
        } else {
          const hitProv = this._hitTestProvince(lon, lat);
          this.vecCanvas.style.cursor = hitProv ? "pointer" : "grab";
          const pName = hitProv ? hitProv.name : null;
          if (this.hoveredId !== null || this.hoveredProv !== pName) {
            this.hoveredId = null;
            this.hoveredProv = pName;
            this.requestRender();
          }
          this.onHover(hitProv ? { type: "province", item: hitProv, x: px, y: py } : null);
        }
      });

      window.addEventListener("mouseup", (e) => {
        if (!dragging) return;
        dragging = false;
        if (moved) return;

        const rect = this.vecCanvas.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        if (px < 0 || py < 0 || px > this.width || py > this.height) return;

        const hitRes = this._hitTestReservoir(px, py);
        if (hitRes) {
          this.onSelectReservoir(hitRes);
          return;
        }
        const [lon, lat] = this.unproject(px, py);
        const hitProv = this._hitTestProvince(lon, lat);
        if (hitProv) {
          this.onSelectProvince(hitProv);
        }
      });

      this.vecCanvas.addEventListener("mouseleave", () => {
        this.hoveredId = null;
        this.hoveredProv = null;
        this.onHover(null);
        this.requestRender();
      });

      this.vecCanvas.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          if (this.flyAnim) {
            cancelAnimationFrame(this.flyAnim);
            this.flyAnim = null;
          }
          const rect = this.vecCanvas.getBoundingClientRect();
          const px = e.clientX - rect.left;
          const py = e.clientY - rect.top;
          const [anchorLon, anchorLat] = this.unproject(px, py);

          const delta = -e.deltaY * 0.0016;
          this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom + delta));

          // Keep anchorLon/anchorLat fixed under cursor
          const ws = this.worldScale();
          const nx = lonToNormX(anchorLon) - (px - this.width * 0.5) / ws;
          const ny = Math.max(
            0.05,
            Math.min(0.95, latToNormY(anchorLat) - (py - this.height * 0.5) / ws)
          );
          this.centerLon = normXToLon(nx);
          this.centerLat = normYToLat(ny);

          this.requestRender();
          this.onViewChange();
        },
        { passive: false }
      );

      window.addEventListener("resize", () => this.resize());
    }
  }

  window.HydroMapEngine = HydroMapEngine;
})();
