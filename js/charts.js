/* ==========================================================================
   HydroEye Scientific HiDPI Canvas Charting Suite
   1. Interactive Log-Log P20 vs G20 Coupling Scatter (with click-to-fly)
   2. Radial Multi-Scale NDVI Disjoint-Ring vs Cumulative Profile
   3. 5-Axis GeoAI Environmental Fingerprint Radar
   4. Interactive 2D PCA Biplot with 5 Feature Loading Vectors
   5. WGS84 Latitude Ellipsoidal Area Contraction & Density Bias Curve
   ========================================================================== */
(function () {
  function setupHiDPI(canvas, cssW, cssH) {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  function palette(theme) {
    return theme === "dark"
      ? {
          text: "#e2e8f0",
          muted: "#8499b3",
          grid: "rgba(148, 179, 214, 0.14)",
          axis: "rgba(148, 179, 214, 0.38)",
          bg: "#0b1524",
          inactive: "rgba(148, 163, 184, 0.16)",
          accent: "#38bdf8",
          amber: "#fbbf24",
          emerald: "#34d399",
        }
      : {
          text: "#0f2742",
          muted: "#64748b",
          grid: "rgba(100, 116, 139, 0.14)",
          axis: "#94a3b8",
          bg: "#f8fafc",
          inactive: "rgba(148, 163, 184, 0.22)",
          accent: "#0d7490",
          amber: "#d97706",
          emerald: "#059669",
        };
  }

  /* ------------------------------------------------------------------------
     1. Interactive Log-Log P20 vs G20 Scatterplot
     ------------------------------------------------------------------------ */
  function drawPopGdpScatter(canvas, data, activeIds, selectedId, theme, onSelect) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const W = Math.max(260, Math.floor(rect.width));
    const H = 216;
    const ctx = setupHiDPI(canvas, W, H);
    const pal = palette(theme);

    const pad = { l: 38, r: 14, t: 18, b: 30 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    const xMin = 2.6, xMax = 7.1; // log10(P20)
    const yMin = 0.8, yMax = 5.2; // log10(G20)
    const sx = (v) => pad.l + ((v - xMin) / (xMax - xMin)) * pw;
    const sy = (v) => pad.t + ph - ((v - yMin) / (yMax - yMin)) * ph;

    // Gridlines
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    ctx.font = "10px Arial, sans-serif";
    ctx.fillStyle = pal.muted;
    for (let xv = 3; xv <= 7; xv++) {
      const x = sx(xv);
      ctx.beginPath();
      ctx.moveTo(x, pad.t);
      ctx.lineTo(x, pad.t + ph);
      ctx.stroke();
      ctx.fillText(`10^${xv}`, x - 11, pad.t + ph + 13);
    }
    for (let yv = 1; yv <= 5; yv++) {
      const y = sy(yv);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(pad.l + pw, y);
      ctx.stroke();
      ctx.fillText(`10^${yv}`, 5, y + 3.5);
    }

    // Axes
    ctx.strokeStyle = pal.axis;
    ctx.strokeRect(pad.l, pad.t, pw, ph);
    ctx.fillStyle = pal.muted;
    ctx.font = "10.5px 'Microsoft YaHei', sans-serif";
    ctx.fillText("周边 20 km 人口总量 P20 (人，对数坐标)", pad.l + pw * 0.2, H - 4);

    // Inactive points
    ctx.fillStyle = pal.inactive;
    for (const r of data.reservoirs) {
      if (activeIds.has(r.id) || r.logP <= 0 || r.logG <= 0) continue;
      ctx.beginPath();
      ctx.arc(sx(r.logP), sy(r.logG), 2.0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Active points + OLS fit
    const activePts = [];
    let sumX = 0, sumY = 0;
    for (const r of data.reservoirs) {
      if (!activeIds.has(r.id) || r.logP <= 0 || r.logG <= 0) continue;
      const px = sx(r.logP);
      const py = sy(r.logG);
      activePts.push({ r, px, py });
      sumX += r.logP;
      sumY += r.logG;

      ctx.beginPath();
      ctx.arc(px, py, r.id === selectedId ? 5.2 : 2.7, 0, Math.PI * 2);
      ctx.fillStyle = data.clusters[r.cluster].color;
      ctx.globalAlpha = r.id === selectedId ? 1.0 : 0.78;
      ctx.fill();
      ctx.globalAlpha = 1.0;
    }

    // OLS regression line on active subset
    if (activePts.length >= 3) {
      const mx = sumX / activePts.length;
      const my = sumY / activePts.length;
      let num = 0, den = 0;
      for (const p of activePts) {
        num += (p.r.logP - mx) * (p.r.logG - my);
        den += (p.r.logP - mx) * (p.r.logP - mx);
      }
      if (den > 1e-6) {
        const slope = num / den;
        const inter = my - slope * mx;
        const yA = slope * 3.0 + inter;
        const yB = slope * 6.95 + inter;
        ctx.save();
        ctx.strokeStyle = pal.amber;
        ctx.lineWidth = 1.9;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(sx(3.0), sy(Math.max(yMin, Math.min(yMax, yA))));
        ctx.lineTo(sx(6.95), sy(Math.max(yMin, Math.min(yMax, yB))));
        ctx.stroke();
        ctx.restore();
      }
    }

    // Highlight selected point on top
    if (selectedId) {
      const sp = activePts.find((p) => p.r.id === selectedId);
      if (sp) {
        ctx.beginPath();
        ctx.arc(sp.px, sp.py, 7.2, 0, Math.PI * 2);
        ctx.strokeStyle = pal.amber;
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }
    }

    // Spearman annotation
    const rho = window.HydroNL2GIS.computeSpearman(
      activePts.map((p) => p.r.p20),
      activePts.map((p) => p.r.g20)
    );
    ctx.fillStyle = pal.text;
    ctx.font = "bold 11px Arial, 'Microsoft YaHei', sans-serif";
    ctx.fillText(
      `Spearman ρ = ${rho.toFixed(3)} (n = ${activePts.length})`,
      pad.l + 8,
      pad.t + 15
    );

    canvas.onclick = (e) => {
      const br = canvas.getBoundingClientRect();
      const mx = e.clientX - br.left;
      const my = e.clientY - br.top;
      let best = null, bestD2 = 100;
      for (const p of activePts) {
        const d2 = (p.px - mx) ** 2 + (p.py - my) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = p.r;
        }
      }
      if (best && onSelect) onSelect(best);
    };
  }

  /* ------------------------------------------------------------------------
     2. Radial Multi-Scale NDVI Disjoint-Ring vs Cumulative Profile
     ------------------------------------------------------------------------ */
  function drawRadialNdviProfile(canvas, r, theme) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const W = Math.max(260, Math.floor(rect.width));
    const H = 188;
    const ctx = setupHiDPI(canvas, W, H);
    const pal = palette(theme);

    const pad = { l: 38, r: 18, t: 22, b: 30 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    const vals = [r.v10, r.r1025, r.r2550, r.v25, r.v50, 0.534, 0.519, 0.513];
    const yMin = Math.max(0, Math.floor((Math.min(...vals) - 0.06) * 20) / 20);
    const yMax = Math.min(0.95, Math.ceil((Math.max(...vals) + 0.06) * 20) / 20);

    const xPos = [pad.l + pw * 0.1, pad.l + pw * 0.5, pad.l + pw * 0.9];
    const sy = (v) => pad.t + ph - ((v - yMin) / Math.max(0.1, yMax - yMin)) * ph;

    // Horizontal gridlines
    ctx.strokeStyle = pal.grid;
    ctx.fillStyle = pal.muted;
    ctx.font = "10px Arial, sans-serif";
    for (let i = 0; i <= 4; i++) {
      const v = yMin + ((yMax - yMin) * i) / 4;
      const y = sy(v);
      ctx.beginPath();
      ctx.moveTo(pad.l, y);
      ctx.lineTo(pad.l + pw, y);
      ctx.stroke();
      ctx.fillText(v.toFixed(2), 6, y + 3.5);
    }

    // X labels
    const labels = ["0–10 km 近岸", "10–25 km 独立环", "25–50 km 外围环"];
    ctx.font = "10.8px 'Microsoft YaHei', sans-serif";
    labels.forEach((lb, idx) => {
      const tw = ctx.measureText(lb).width;
      ctx.fillStyle = pal.text;
      ctx.fillText(lb, xPos[idx] - tw * 0.5, H - 9);
    });

    // National median baseline (0.534 -> 0.519 -> 0.513)
    const natMed = [0.534, 0.519, 0.513];
    ctx.save();
    ctx.strokeStyle = pal.muted;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    natMed.forEach((v, i) => {
      if (i === 0) ctx.moveTo(xPos[i], sy(v));
      else ctx.lineTo(xPos[i], sy(v));
    });
    ctx.stroke();
    ctx.restore();

    // Cumulative curve (V10 -> V25 -> V50) subtle secondary line
    const cumVals = [r.v10, r.v25, r.v50];
    ctx.save();
    ctx.strokeStyle = pal.amber;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    cumVals.forEach((v, i) => {
      if (i === 0) ctx.moveTo(xPos[i], sy(v));
      else ctx.lineTo(xPos[i], sy(v));
    });
    ctx.stroke();
    ctx.restore();

    // Disjoint Ring primary curve (V10 -> R1025 -> R2550) with gradient fill
    const ringVals = [r.v10, r.r1025, r.r2550];
    ctx.save();
    ctx.beginPath();
    ringVals.forEach((v, i) => {
      if (i === 0) ctx.moveTo(xPos[i], sy(v));
      else ctx.lineTo(xPos[i], sy(v));
    });
    ctx.lineTo(xPos[2], pad.t + ph);
    ctx.lineTo(xPos[0], pad.t + ph);
    ctx.closePath();
    ctx.fillStyle = theme === "dark" ? "rgba(52, 211, 153, 0.16)" : "rgba(5, 150, 105, 0.13)";
    ctx.fill();

    ctx.beginPath();
    ringVals.forEach((v, i) => {
      if (i === 0) ctx.moveTo(xPos[i], sy(v));
      else ctx.lineTo(xPos[i], sy(v));
    });
    ctx.strokeStyle = pal.emerald;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    ringVals.forEach((v, i) => {
      const y = sy(v);
      ctx.beginPath();
      ctx.arc(xPos[i], y, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = pal.emerald;
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = pal.text;
      ctx.font = "bold 11px Arial, sans-serif";
      ctx.fillText(v.toFixed(3), xPos[i] - 14, y - 9);
    });
    ctx.restore();

    // Mini top legend
    ctx.font = "10px 'Microsoft YaHei', sans-serif";
    ctx.fillStyle = pal.emerald;
    ctx.fillText("● 独立环带 NDVI", pad.l + 4, 13);
    ctx.fillStyle = pal.amber;
    ctx.fillText("·· 累计区(0–25/50)", pad.l + 102, 13);
    ctx.fillStyle = pal.muted;
    ctx.fillText("-- 全国中位基线", pad.l + 206, 13);
  }

  /* ------------------------------------------------------------------------
     3. 5-Axis GeoAI Environmental Fingerprint Radar
     ------------------------------------------------------------------------ */
  function drawSiteRadar(canvas, r, clusterObj, theme) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const W = Math.max(240, Math.floor(rect.width));
    const H = 192;
    const ctx = setupHiDPI(canvas, W, H);
    const pal = palette(theme);

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    const cx = W * 0.5;
    const cy = H * 0.54;
    const R = Math.min(W, H) * 0.34;
    const axes = ["库容分位", "人口密度", "地均 GDP", "近岸 NDVI", "外环梯度"];

    // Site 0..1 scores
    const siteScores = [
      r.capPct / 100.0,
      r.popPct / 100.0,
      r.gdpPct / 100.0,
      r.ndviPct / 100.0,
      Math.max(0.08, Math.min(0.98, (r.outerDiff + 0.08) / 0.16)),
    ];

    // Cluster centroid Z mapped via sigmoid to 0..1
    const sig = (z) => 1.0 / (1.0 + Math.exp(-0.9 * z));
    const zc = clusterObj.zCenter; // [logPDens, logGDens, v10, outerDiff, logCap]
    const clusScores = [sig(zc[4]), sig(zc[0]), sig(zc[1]), sig(zc[2]), sig(zc[3])];

    // Concentric pentagons
    ctx.strokeStyle = pal.grid;
    ctx.lineWidth = 1;
    for (let ring = 1; ring <= 4; ring++) {
      const rr = (R * ring) / 4;
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI * 0.5 + (i * Math.PI * 2) / 5;
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    }

    // Spokes + labels
    ctx.font = "10.8px 'Microsoft YaHei', sans-serif";
    ctx.fillStyle = pal.secondary || pal.text;
    for (let i = 0; i < 5; i++) {
      const a = -Math.PI * 0.5 + (i * Math.PI * 2) / 5;
      const x = cx + Math.cos(a) * R;
      const y = cy + Math.sin(a) * R;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(x, y);
      ctx.strokeStyle = pal.axis;
      ctx.stroke();

      const lx = cx + Math.cos(a) * (R + 22);
      const ly = cy + Math.sin(a) * (R + 15);
      const tw = ctx.measureText(axes[i]).width;
      ctx.fillStyle = pal.text;
      ctx.fillText(axes[i], lx - tw * 0.5, ly + 4);
    }

    // Cluster baseline polygon
    const drawPoly = (vals, stroke, fill, dash = []) => {
      ctx.save();
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI * 0.5 + (i * Math.PI * 2) / 5;
        const rr = R * Math.max(0.08, vals[i]);
        const x = cx + Math.cos(a) * rr;
        const y = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      ctx.setLineDash(dash);
      ctx.stroke();
      ctx.restore();
    };

    drawPoly(clusScores, clusterObj.color, null, [4, 3]);
    drawPoly(
      siteScores,
      pal.accent,
      theme === "dark" ? "rgba(56, 189, 248, 0.24)" : "rgba(13, 116, 144, 0.20)"
    );

    ctx.font = "10px 'Microsoft YaHei', sans-serif";
    ctx.fillStyle = pal.accent;
    ctx.fillText("■ 当前水库画像", 10, 14);
    ctx.fillStyle = clusterObj.color;
    ctx.fillText(`-- ${clusterObj.code} 谱系中心`, 98, 14);
  }

  /* ------------------------------------------------------------------------
     4. Interactive 2D PCA Biplot with 5 Loading Vectors
     ------------------------------------------------------------------------ */
  function drawPcaBiplot(canvas, data, activeCluster, selectedId, theme, onSelect) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const W = Math.max(260, Math.floor(rect.width));
    const H = 236;
    const ctx = setupHiDPI(canvas, W, H);
    const pal = palette(theme);

    const pad = { l: 34, r: 14, t: 18, b: 28 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    const xMin = -4.2, xMax = 4.5;
    const yMin = -3.6, yMax = 4.2;
    const sx = (v) => pad.l + ((v - xMin) / (xMax - xMin)) * pw;
    const sy = (v) => pad.t + ph - ((v - yMin) / (yMax - yMin)) * ph;

    // Zero crosshairs
    ctx.strokeStyle = pal.axis;
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(sx(0), pad.t);
    ctx.lineTo(sx(0), pad.t + ph);
    ctx.moveTo(pad.l, sy(0));
    ctx.lineTo(pad.l + pw, sy(0));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeRect(pad.l, pad.t, pw, ph);

    // Scatter points
    const hitPts = [];
    for (const r of data.reservoirs) {
      const isActive = activeCluster === null || r.cluster === activeCluster;
      const px = sx(Math.max(xMin, Math.min(xMax, r.pc1)));
      const py = sy(Math.max(yMin, Math.min(yMax, r.pc2)));
      hitPts.push({ r, px, py });

      ctx.beginPath();
      ctx.arc(px, py, r.id === selectedId ? 5.2 : isActive ? 2.6 : 1.9, 0, Math.PI * 2);
      ctx.fillStyle = isActive ? data.clusters[r.cluster].color : pal.inactive;
      ctx.globalAlpha = isActive ? 0.82 : 0.35;
      ctx.fill();
      ctx.globalAlpha = 1.0;
    }

    // 5 Feature Loading Vectors
    const ox = sx(0);
    const oy = sy(0);
    const vecScale = 3.2;
    const placedVecLabels = [];
    ctx.save();
    for (const f of data.meta.pca.features) {
      const tx = sx(f.pc1 * vecScale);
      const ty = sy(f.pc2 * vecScale);
      ctx.strokeStyle = theme === "dark" ? "#f8fafc" : "#0f172a";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(tx, ty);
      ctx.stroke();

      // Arrowhead
      const ang = Math.atan2(ty - oy, tx - ox);
      ctx.beginPath();
      ctx.moveTo(tx, ty);
      ctx.lineTo(tx - 6 * Math.cos(ang - 0.4), ty - 6 * Math.sin(ang - 0.4));
      ctx.lineTo(tx - 6 * Math.cos(ang + 0.4), ty - 6 * Math.sin(ang + 0.4));
      ctx.closePath();
      ctx.fillStyle = theme === "dark" ? "#f8fafc" : "#0f172a";
      ctx.fill();

      ctx.font = "bold 10px 'Microsoft YaHei', sans-serif";
      const tw = ctx.measureText(f.label).width;
      const lx = Math.max(pad.l + 3, Math.min(pad.l + pw - tw - 3, tx >= ox ? tx + 5 : tx - tw - 5));
      let ly = ty >= oy ? ty + 12 : ty - 5;
      for (let pass = 0; pass < 4; pass++) {
        let hit = false;
        for (const pl of placedVecLabels) {
          if (lx < pl.x + pl.w + 4 && lx + tw + 4 > pl.x && Math.abs(ly - pl.y) < 13) {
            ly = ly >= oy ? pl.y + 14 : pl.y - 14;
            hit = true;
          }
        }
        if (!hit) break;
      }
      placedVecLabels.push({ x: lx, y: ly, w: tw });
      ctx.fillText(f.label, lx, ly);
    }
    ctx.restore();

    // Axis titles
    ctx.fillStyle = pal.muted;
    ctx.font = "10.5px Arial, 'Microsoft YaHei', sans-serif";
    ctx.fillText(
      `PC1 (${data.meta.pca.pc1VarPct}% 方差解释度：人地集聚轴)`,
      pad.l + pw * 0.22,
      H - 6
    );
    ctx.fillText(`PC2 (${data.meta.pca.pc2VarPct}%)`, pad.l + 6, pad.t + 13);

    canvas.onclick = (e) => {
      const br = canvas.getBoundingClientRect();
      const mx = e.clientX - br.left;
      const my = e.clientY - br.top;
      let best = null, bestD2 = 100;
      for (const p of hitPts) {
        const d2 = (p.px - mx) ** 2 + (p.py - my) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = p.r;
        }
      }
      if (best && onSelect) onSelect(best);
    };
  }

  /* ------------------------------------------------------------------------
     5. WGS84 Ellipsoidal Cell Area vs Latitude Distortion Curve
     ------------------------------------------------------------------------ */
  function drawLatDistortionCurve(canvas, data, selectedId, theme, onSelect) {
    const rect = canvas.parentElement.getBoundingClientRect();
    const W = Math.max(260, Math.floor(rect.width));
    const H = 190;
    const ctx = setupHiDPI(canvas, W, H);
    const pal = palette(theme);

    const pad = { l: 42, r: 16, t: 18, b: 28 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;

    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, W, H);

    const latMin = 17, latMax = 53;
    const aMin = 0.48, aMax = 0.90;
    const sx = (lat) => pad.l + ((lat - latMin) / (latMax - latMin)) * pw;
    const sy = (a) => pad.t + ph - ((a - aMin) / (aMax - aMin)) * ph;

    // Equatorial unadjusted reference line (0.8548 km2)
    ctx.save();
    ctx.strokeStyle = "#dc2626";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 4]);
    const yEq = sy(0.8548);
    ctx.beginPath();
    ctx.moveTo(pad.l, yEq);
    ctx.lineTo(pad.l + pw, yEq);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = "#dc2626";
    ctx.font = "10px 'Microsoft YaHei', sans-serif";
    ctx.fillText("赤道未修正像元面积 (0.855 km²)", pad.l + 8, yEq - 4);
    ctx.restore();

    // Grid & axes
    ctx.strokeStyle = pal.axis;
    ctx.strokeRect(pad.l, pad.t, pw, ph);
    ctx.fillStyle = pal.muted;
    ctx.font = "10px Arial, sans-serif";
    for (let l = 20; l <= 50; l += 10) {
      ctx.fillText(`${l}°N`, sx(l) - 10, H - 8);
    }
    for (const av of [0.55, 0.65, 0.75, 0.85]) {
      ctx.fillText(`${av.toFixed(2)}`, 6, sy(av) + 3);
    }

    // Theoretical WGS84 curve
    ctx.beginPath();
    for (let lat = latMin; lat <= latMax; lat += 0.5) {
      const rad = (lat * Math.PI) / 180.0;
      const cellKm2 =
        (0.854797 * Math.cos(rad)) / Math.pow(1 - 0.006694 * Math.pow(Math.sin(rad), 2), 2);
      const x = sx(lat);
      const y = sy(cellKm2);
      if (lat === latMin) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Plot all 920 reservoirs along the curve
    const pts = [];
    for (const r of data.reservoirs) {
      if (r.p20n <= 0) continue;
      const avgCell = r.p20Area / r.p20n;
      const px = sx(r.lat);
      const py = sy(Math.max(aMin, Math.min(aMax, avgCell)));
      pts.push({ r, px, py });
      ctx.beginPath();
      ctx.arc(px, py, r.id === selectedId ? 5.5 : 2.3, 0, Math.PI * 2);
      ctx.fillStyle = r.id === selectedId ? pal.amber : pal.emerald;
      ctx.globalAlpha = r.id === selectedId ? 1.0 : 0.6;
      ctx.fill();
      ctx.globalAlpha = 1.0;
    }

    canvas.onclick = (e) => {
      const br = canvas.getBoundingClientRect();
      const mx = e.clientX - br.left;
      const my = e.clientY - br.top;
      let best = null, bestD2 = 100;
      for (const p of pts) {
        const d2 = (p.px - mx) ** 2 + (p.py - my) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = p.r;
        }
      }
      if (best && onSelect) onSelect(best);
    };
  }

  window.HydroCharts = {
    drawPopGdpScatter,
    drawRadialNdviProfile,
    drawSiteRadar,
    drawPcaBiplot,
    drawLatDistortionCurve,
  };
})();
