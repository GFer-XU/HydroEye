/* ==========================================================================
   HydroEye Main Application Controller (4-in-1 Spatial Intelligence Platform)
   Coordinates Map Engine, NL2GIS Copilot, Site Digital Twin, GeoAI Clustering,
   Temporal Evolution Player & Rigorous GIS Methodology Sandbox
   ========================================================================== */
(function () {
  const DATA = window.HYDRO_DATA;
  if (!DATA) {
    alert("未能加载空间数据包 hydroeye_data.js");
    return;
  }

  const USE_CN = {
    Hydroelectricity: "水力发电",
    Irrigation: "农业灌溉",
    "Flood control": "防洪调蓄",
    "Water supply": "城乡供水",
    Unknown: "未标注用途",
  };

  const PERIOD_CN = {
    "01 Before1950": "1950年前",
    "02 1950-1959": "1950–1959",
    "03 1960-1969": "1960–1969",
    "04 1970-1979": "1970–1979",
    "05 1980-1989": "1980–1989",
    "06 1990-1999": "1990–1999",
    "07 2000-2009": "2000–2009",
    "08 2010-2016": "2010–2016",
    "99 Unknown": "年份未知",
  };

  const state = {
    mode: "overview", // 'overview' | 'site' | 'geoai' | 'lab'
    theme: "light",
    nlQueryIds: null, // null = all
    nlChips: [],
    provFilter: null,
    clusterFilter: null,
    keep80Only: false,
    maxYear: 2017, // 2017 means include ALL including -99 unknown; <=2016 filters year>0 && year<=maxYear
    playingTimeline: false,
    playTimer: null,
    rankTab: "prov", // 'prov' | 'exposure' | 'era'
    selectedSiteId: 5410, // Default site dossier: Three Gorges (5410)
  };

  const resById = new Map();
  DATA.reservoirs.forEach((r) => resById.set(r.id, r));

  // Initialize Map Engine
  const map = new window.HydroMapEngine({
    tileCanvas: document.getElementById("tileCanvas"),
    vecCanvas: document.getElementById("vectorCanvas"),
    data: DATA,
    onSelectReservoir: (r) => selectReservoir(r.id, true, true),
    onSelectProvince: (p) => toggleProvinceFilter(p.name, true),
    onHover: handleMapHover,
    onCursorMove: (lon, lat) => {
      document.getElementById("coordBadge").textContent = `${lon.toFixed(3)}°E , ${lat.toFixed(
        3
      )}°N  |  Z${map.zoom.toFixed(1)}`;
    },
    onViewChange: () => {
      updateScaleBar();
      document.getElementById("coordBadge").textContent = `${map.centerLon.toFixed(
        3
      )}°E , ${map.centerLat.toFixed(3)}°N  |  Z${map.zoom.toFixed(1)}`;
    },
  });

  /* ------------------------------------------------------------------------
     Combined Active Filter Pipeline
     ------------------------------------------------------------------------ */
  function computeActiveSet() {
    const nlSet = state.nlQueryIds ? new Set(state.nlQueryIds) : null;
    const active = [];
    for (const r of DATA.reservoirs) {
      if (nlSet && !nlSet.has(r.id)) continue;
      if (state.provFilter && r.prov !== state.provFilter) continue;
      if (state.clusterFilter !== null && r.cluster !== state.clusterFilter) continue;
      if (state.keep80Only && r.keep80 !== 1) continue;
      if (state.maxYear <= 2016) {
        if (r.year <= 0 || r.year > state.maxYear) continue;
      }
      active.push(r);
    }
    return active;
  }

  function medianOf(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : 0.5 * (s[mid - 1] + s[mid]);
  }

  function refreshAll() {
    const activeList = computeActiveSet();
    const activeIds = new Set(activeList.map((r) => r.id));
    map.filteredIds = activeIds;
    map.requestRender();

    // Update Left KPI Cards
    const totalCapYi = activeList.reduce((acc, r) => acc + r.cap, 0) / 100.0;
    const medPopWan = medianOf(activeList.map((r) => r.p20)) / 10000.0;
    const medV10 = medianOf(activeList.map((r) => r.v10));

    document.getElementById("kpiCount").innerHTML = `${activeList.length}<span class="kpi-unit">/ 920 座</span>`;
    document.getElementById("kpiCap").innerHTML = `${totalCapYi.toFixed(2)}<span class="kpi-unit">亿 m³</span>`;
    document.getElementById("kpiPop").innerHTML = `${medPopWan.toFixed(2)}<span class="kpi-unit">万人</span>`;
    document.getElementById("kpiNdvi").innerHTML = `${medV10.toFixed(3)}`;

    updateFilterBanner();
    updateLegend();
    updateScaleBar();
    updateOverviewDrawer(activeList, activeIds);
    if (state.mode === "site") {
      renderSiteDossier(state.selectedSiteId);
    } else if (state.mode === "geoai") {
      renderGeoAIDrawer();
    } else if (state.mode === "lab") {
      renderLabCharts();
    }
  }

  function updateFilterBanner() {
    const chips = [...state.nlChips];
    if (state.provFilter) chips.push(`省份 = ${state.provFilter}`);
    if (state.clusterFilter !== null) {
      const c = DATA.clusters[state.clusterFilter];
      chips.push(`谱系 = ${c.code} ${c.short}`);
    }
    if (state.keep80Only) chips.push("Keep80 稳健子集");
    if (state.maxYear <= 2016) chips.push(`年份 ≤ ${state.maxYear}`);

    const banner = document.getElementById("filterBanner");
    const box = document.getElementById("filterChips");
    const btnClearTop = document.getElementById("btnNlClear");

    if (chips.length === 0) {
      banner.classList.remove("visible");
      btnClearTop.style.display = "none";
    } else {
      banner.classList.add("visible");
      btnClearTop.style.display = "inline-flex";
      box.innerHTML = chips.map((c) => `<span class="filter-chip">${c}</span>`).join("");
    }
  }

  function clearAllFilters() {
    state.nlQueryIds = null;
    state.nlChips = [];
    state.provFilter = null;
    state.clusterFilter = null;
    state.keep80Only = false;
    state.maxYear = 2017;
    document.getElementById("nlInput").value = "";
    document.getElementById("chkKeep80").checked = false;
    document.getElementById("tlSlider").value = "2017";
    updateTimelineReadout();
    map.selectedProv = null;
    map.setSpecialOverlay(null);
    refreshAll();
  }

  /* ------------------------------------------------------------------------
     Overview Drawer (Diagnostic Summary + Log-Log Scatter + Rankings)
     ------------------------------------------------------------------------ */
  function updateOverviewDrawer(activeList, activeIds) {
    // 1. Dynamic Spatial Intelligence Summary
    const diagEl = document.getElementById("aiDiagnosticText");
    if (activeList.length === 0) {
      diagEl.innerHTML = "当前复合过滤条件下无命中水库，可点击右上角「重置全部筛选」恢复全样本。";
    } else {
      const sumCap = activeList.reduce((s, r) => s + r.cap, 0) / 100.0;
      const capShare = ((sumCap / DATA.meta.totalCap100) * 100).toFixed(1);
      const medP = (medianOf(activeList.map((r) => r.p20)) / 10000).toFixed(2);
      const medG = medianOf(activeList.map((r) => r.g20)).toFixed(0);
      const medDiff = medianOf(activeList.map((r) => r.diff));
      const rho = window.HydroNL2GIS.computeSpearman(
        activeList.map((r) => r.p20),
        activeList.map((r) => r.g20)
      );

      // Top province & dominant use in active subset
      const pCounts = {};
      const uCounts = {};
      activeList.forEach((r) => {
        pCounts[r.prov] = (pCounts[r.prov] || 0) + 1;
        uCounts[r.use] = (uCounts[r.use] || 0) + 1;
      });
      const topProv = Object.entries(pCounts).sort((a, b) => b[1] - a[1])[0];
      const knownUses = Object.entries(uCounts)
        .filter(([u]) => u !== "Unknown")
        .sort((a, b) => b[1] - a[1]);
      const topUse = knownUses[0] || Object.entries(uCounts).sort((a, b) => b[1] - a[1])[0];

      diagEl.innerHTML =
        `当前集合共 <strong>${activeList.length}</strong> 座水库，累计总库容 <strong>${sumCap.toFixed(
          2
        )} 亿 m³</strong>（占全国 ${capShare}%）；数量最多省份为 <strong>${topProv[0]}（${
          topProv[1]
        } 座）</strong>，主导功能为 <strong>${USE_CN[topUse[0]] || topUse[0]}</strong>。` +
        `<br>周边 20 km 人口中位数 <strong>${medP} 万人</strong>、GDP 中位数 <strong>${medG} 百万美元</strong>（秩相关 <strong>ρ = ${rho.toFixed(
          3
        )}</strong>），跨尺度植被梯度 ΔV 中位数 <strong>${
          medDiff >= 0 ? "+" : ""
        }${medDiff.toFixed(3)}</strong>。`;
    }

    // 2. Scatterplot
    if (state.mode === "overview") {
      window.HydroCharts.drawPopGdpScatter(
        document.getElementById("scatterCanvas"),
        DATA,
        activeIds,
        map.selectedId,
        state.theme,
        (r) => selectReservoir(r.id, true, true)
      );
    }

    // 3. Leaderboard List
    renderLeaderboard(activeList);
  }

  function renderLeaderboard(activeList) {
    const container = document.getElementById("rankListContainer");
    if (state.rankTab === "prov") {
      const useAlt = map.provMetric === "altCap";
      const provs = DATA.provinces
        .filter((p) => p.n > 0)
        .slice()
        .sort((a, b) => (useAlt ? b.altCap - a.altCap : b.cap100 - a.cap100));
      const maxVal = Math.max(1, useAlt ? provs[0].altCap : provs[0].cap100);
      container.innerHTML = provs
        .map((p, i) => {
          const val = useAlt ? p.altCap : p.cap100;
          const pct = Math.min(100, (val / maxVal) * 100).toFixed(1);
          const isSel = state.provFilter === p.name;
          return `<div class="rank-row" data-prov="${p.name}" style="${
            isSel ? "background:var(--bg-active);font-weight:700;" : ""
          }">
            <span class="rank-idx">${i + 1}</span>
            <span class="rank-name">${p.name.replace(/省|市|壮族自治区|维吾尔自治区|回族自治区|自治区/g, "")} <small style="color:var(--text-muted)">(${p.n}座)</small></span>
            <div class="rank-bar-bg"><div class="rank-bar-fg" style="width:${pct}%"></div></div>
            <span class="rank-val">${val.toFixed(1)} 亿</span>
          </div>`;
        })
        .join("");

      container.querySelectorAll("[data-prov]").forEach((el) => {
        el.onclick = () => toggleProvinceFilter(el.getAttribute("data-prov"), true);
      });
    } else if (state.rankTab === "exposure") {
      const topExp = (activeList.length ? activeList : DATA.reservoirs)
        .slice()
        .sort((a, b) => b.expScore - a.expScore)
        .slice(0, 20);
      container.innerHTML = topExp
        .map((r, i) => {
          const label = r.cn || r.en;
          const cl = DATA.clusters[r.cluster];
          return `<div class="rank-row" data-rid="${r.id}">
            <span class="rank-idx">${i + 1}</span>
            <span class="rank-name" title="${r.name}">${label}</span>
            <div class="rank-bar-bg"><div class="rank-bar-fg" style="width:${r.expScore}%;background:${cl.color}"></div></div>
            <span class="rank-val">${(r.p20 / 10000).toFixed(0)}万 / ${(r.cap / 100).toFixed(1)}亿</span>
          </div>`;
        })
        .join("");

      container.querySelectorAll("[data-rid]").forEach((el) => {
        el.onclick = () => selectReservoir(parseInt(el.getAttribute("data-rid"), 10), true, true);
      });
    } else {
      // Construction Era breakdown
      const maxCap = Math.max(...DATA.byPeriod.map((d) => d.cap100));
      container.innerHTML = DATA.byPeriod
        .map((d, i) => {
          const pct = ((d.cap100 / maxCap) * 100).toFixed(1);
          return `<div class="rank-row" style="cursor:default">
            <span class="rank-idx">${i + 1}</span>
            <span class="rank-name">${PERIOD_CN[d.period] || d.period} <small style="color:var(--text-muted)">(${d.n}座)</small></span>
            <div class="rank-bar-bg"><div class="rank-bar-fg" style="width:${pct}%"></div></div>
            <span class="rank-val">${d.cap100.toFixed(1)} 亿</span>
          </div>`;
        })
        .join("");
    }
  }

  /* ------------------------------------------------------------------------
     Site-Level Digital Twin Dossier (Mode 2: 场址穿透)
     ------------------------------------------------------------------------ */
  function selectReservoir(gid, fly = true, switchToSiteTab = true) {
    const r = resById.get(gid);
    if (!r) return;
    state.selectedSiteId = gid;
    map.selectedId = gid;

    if (switchToSiteTab) {
      setMode("site");
    } else {
      renderSiteDossier(gid);
    }

    if (fly) {
      const sh = DATA.shores[String(gid)];
      if (sh) {
        const span = Math.max(sh.b[2] - sh.b[0], sh.b[3] - sh.b[1]);
        const targetZ = span > 0.6 ? 7.6 : span > 0.2 ? 8.5 : 9.1;
        map.flyTo(r.lon, r.lat, targetZ, 580);
      } else {
        map.flyTo(r.lon, r.lat, 8.8, 580);
      }
    } else {
      map.requestRender();
    }
  }

  function renderSiteDossier(gid) {
    const r = resById.get(gid) || resById.get(5410);
    if (!r) return;
    const cl = DATA.clusters[r.cluster];

    // Badges
    const badges = [
      `<span class="badge badge-id">GRAND_ID #${r.id}</span>`,
      `<span class="badge" style="background:${cl.color}22;color:${cl.color}">${cl.code} · ${cl.short}</span>`,
      r.keep80
        ? `<span class="badge badge-ok">有效覆盖 ${r.minCov.toFixed(0)}% (Keep80)</span>`
        : `<span class="badge badge-warn">边界覆盖 ${r.minCov.toFixed(0)}%</span>`,
    ];
    if (r.provChanged) {
      badges.push(
        `<span class="badge badge-warn">跨省水库：坝址归${r.prov.slice(0, 2)} / 最大库面归${r.altProv.slice(
          0,
          2
        )}</span>`
      );
    }
    if (r.isBorder3) {
      badges.push(`<span class="badge badge-warn">中朝界河补判样本 (Join_Count=0)</span>`);
    }
    document.getElementById("siteBadges").innerHTML = badges.join("");
    document.getElementById("siteName").textContent = r.name;
    document.getElementById("siteMeta").innerHTML =
      `${r.prov}${r.city ? " · " + r.city : ""}  |  流域：${r.river || "—"} ${
        r.basin ? "(" + r.basin + ")" : ""
      }<br>` +
      `建成：<strong>${r.year > 0 ? r.year + " 年" : "年份未详"}</strong>  ·  主用途：<strong>${
        USE_CN[r.use] || r.use
      }</strong>  ·  坝高：<strong>${r.hgt > 0 ? r.hgt + " m" : "—"}</strong>  ·  水面：<strong>${r.areaSkm} km²</strong>`;

    // 4 Metric cards
    const capYi = r.cap / 100.0;
    document.getElementById("sCapVal").innerHTML =
      capYi >= 1
        ? `${capYi.toFixed(2)}<span class="kpi-unit">亿 m³</span>`
        : `${r.cap.toFixed(1)}<span class="kpi-unit">百万 m³</span>`;
    document.getElementById("sCapSub").textContent = `全国分位 ${r.capPct.toFixed(1)}% (${r.cap.toFixed(
      0
    )} MCM)`;
    document.getElementById("sCapBar").style.width = `${r.capPct}%`;

    document.getElementById("sPopVal").innerHTML = `${(r.p20 / 10000).toFixed(
      2
    )}<span class="kpi-unit">万人</span>`;
    document.getElementById(
      "sPopSub"
    ).textContent = `椭球密度 ${r.p20Dens.toFixed(1)} 人/km² (分位 ${r.popPct.toFixed(0)}%)`;
    document.getElementById("sPopBar").style.width = `${r.popPct}%`;

    document.getElementById("sGdpVal").innerHTML = `${r.g20.toFixed(
      0
    )}<span class="kpi-unit">M$</span>`;
    document.getElementById(
      "sGdpSub"
    ).textContent = `地均 ${r.g20Dens.toFixed(2)} M$/km² (分位 ${r.gdpPct.toFixed(0)}%)`;
    document.getElementById("sGdpBar").style.width = `${r.gdpPct}%`;

    const dSign = r.diff >= 0 ? "+" : "";
    document.getElementById("sNdviVal").innerHTML = `${r.v10.toFixed(
      3
    )}<span class="kpi-unit">Δ ${dSign}${r.diff.toFixed(3)}</span>`;
    let regime = "尺度平稳带 (|ΔV| ≤ 0.02)";
    if (r.diff < -0.02) regime = "外围城镇/农田递减型 (ΔV < -0.02)";
    else if (r.diff > 0.02) regime = "河谷近岸裸露·外围递增型 (ΔV > +0.02)";
    document.getElementById("sNdviSub").textContent = regime;
    document.getElementById("sNdviBar").style.width = `${r.ndviPct}%`;

    // Radial NDVI Profile & Diagnosis
    window.HydroCharts.drawRadialNdviProfile(
      document.getElementById("ndviProfileCanvas"),
      r,
      state.theme
    );
    document.getElementById("siteNdviNote").innerHTML =
      `独立环带序列：近岸 0–10 km <strong>${r.v10.toFixed(3)}</strong> → 中环 10–25 km <strong>${r.r1025.toFixed(
        3
      )}</strong> → 外环 25–50 km <strong>${r.r2550.toFixed(
        3
      )}</strong>（有效陆域面积 P20Area = <strong>${r.p20Area.toFixed(1)} km²</strong>）。`;

    // 5-Axis Radar & GeoAI Twins
    window.HydroCharts.drawSiteRadar(document.getElementById("radarCanvas"), r, cl, state.theme);
    const twinsHtml = (r.twins || [])
      .map((tid) => {
        const tr = resById.get(tid);
        if (!tr) return "";
        const lb = tr.cn || tr.en;
        return `<button class="pill-btn" data-twin="${tr.id}">${lb} (${tr.prov.slice(0, 2)})</button>`;
      })
      .join("");
    document.getElementById("twinsRow").innerHTML = twinsHtml;
    document.querySelectorAll("[data-twin]").forEach((btn) => {
      btn.onclick = () => selectReservoir(parseInt(btn.getAttribute("data-twin"), 10), true, false);
    });
  }

  /* ------------------------------------------------------------------------
     GeoAI Unsupervised Clustering & PCA Biplot Drawer (Mode 3)
     ------------------------------------------------------------------------ */
  function renderGeoAIDrawer() {
    window.HydroCharts.drawPcaBiplot(
      document.getElementById("pcaCanvas"),
      DATA,
      state.clusterFilter,
      map.selectedId,
      state.theme,
      (r) => selectReservoir(r.id, true, false)
    );

    const listEl = document.getElementById("clusterList");
    listEl.innerHTML = DATA.clusters
      .map((c) => {
        const sel = state.clusterFilter === c.id ? "selected" : "";
        return `<div class="cluster-card ${sel}" data-cid="${c.id}">
          <div class="cluster-card-top">
            <div class="cluster-dot-title">
              <span class="legend-dot" style="background:${c.color};width:11px;height:11px"></span>
              <span>${c.code} · ${c.name}</span>
            </div>
            <span class="card-tag">${c.count} 座 (${c.pct}%)</span>
          </div>
          <p style="font-size:11.3px;color:var(--text-secondary);line-height:1.45">${c.desc}</p>
          <div class="cluster-stats-mini">
            <div><span>中位库容</span><strong>${c.medCap} MCM</strong></div>
            <div><span>人口密度</span><strong>${c.medP20Dens} /km²</strong></div>
            <div><span>地均 GDP</span><strong>${c.medG20Dens} M$</strong></div>
            <div><span>近岸 NDVI</span><strong>${c.medV10}</strong></div>
          </div>
        </div>`;
      })
      .join("");

    listEl.querySelectorAll("[data-cid]").forEach((card) => {
      card.onclick = () => {
        const cid = parseInt(card.getAttribute("data-cid"), 10);
        state.clusterFilter = state.clusterFilter === cid ? null : cid;
        map.pointColorBy = "cluster";
        document.getElementById("selPointColor").value = "cluster";
        refreshAll();
      };
    });
  }

  /* ------------------------------------------------------------------------
     Rigorous GIS Methodology Sandbox (Mode 4)
     ------------------------------------------------------------------------ */
  function renderLabCharts() {
    // Changed7 Table
    const changedProvs = DATA.provinces
      .filter((p) => Math.abs(p.dCap) > 0.005)
      .sort((a, b) => Math.abs(b.dCap) - Math.abs(a.dCap));
    document.getElementById("changed7Body").innerHTML = changedProvs
      .map((p) => {
        const cls = p.dCap >= 0 ? "val-pos" : "val-neg";
        const sign = p.dCap >= 0 ? "+" : "";
        return `<tr data-cprov="${p.name}">
          <td><strong>${p.name.replace(/省|市/g, "")}</strong></td>
          <td>${p.cap100.toFixed(2)}</td>
          <td>${p.altCap.toFixed(2)}</td>
          <td class="${cls}">${sign}${p.dCap.toFixed(2)}</td>
        </tr>`;
      })
      .join("");

    document.querySelectorAll("[data-cprov]").forEach((tr) => {
      tr.onclick = () => {
        const pObj = DATA.provinces.find((x) => x.name === tr.getAttribute("data-cprov"));
        if (pObj) map.fitBBox(pObj.bbox, 1.35, 7.2);
      };
    });

    // Shifted 8 reservoirs pills
    const shifted8 = DATA.reservoirs.filter((r) => r.provChanged === 1);
    document.getElementById("shifted8Pills").innerHTML = shifted8
      .map((r) => {
        const lb = r.cn || r.en;
        return `<button class="pill-btn" data-shiftid="${r.id}">${lb} (${r.prov.slice(
          0,
          1
        )}→${r.altProv.slice(0, 1)})</button>`;
      })
      .join("");
    document.querySelectorAll("[data-shiftid]").forEach((b) => {
      b.onclick = () => selectReservoir(parseInt(b.getAttribute("data-shiftid"), 10), true, false);
    });

    // Latitude distortion curve & live site readout
    const curR = resById.get(state.selectedSiteId) || resById.get(7230) || DATA.reservoirs[0];
    window.HydroCharts.drawLatDistortionCurve(
      document.getElementById("latCurveCanvas"),
      DATA,
      curR.id,
      state.theme,
      (r) => {
        state.selectedSiteId = r.id;
        map.selectedId = r.id;
        map.flyTo(r.lon, r.lat, 7.2, 500);
        renderLabCharts();
      }
    );
    document.getElementById("latReadoutBox").innerHTML =
      `当前场址：<strong>${curR.name}</strong>（纬度 <strong>${curR.lat.toFixed(2)}°N</strong>）<br>` +
      `未修正赤道面积：<strong>${curR.eqArea.toFixed(1)} km²</strong>  →  WGS84 椭球修正面积：<strong>${curR.p20Area.toFixed(
        1
      )} km²</strong><br>` +
      `真实人口密度 <strong>${curR.p20Dens.toFixed(
        1
      )} 人/km²</strong> vs 未修正 ${curR.eqDens.toFixed(
        1
      )} 人/km²（若不修正将低估 <strong class="val-neg">+${curR.latBiasPct.toFixed(1)}%</strong>）`;
  }

  /* ------------------------------------------------------------------------
     Dynamic Legend, Scale Bar & Hover Tooltip
     ------------------------------------------------------------------------ */
  function updateLegend() {
    const el = document.getElementById("legendContent");
    let html = "";

    if (map.pointColorBy === "cluster") {
      html += `<div class="legend-title">水库点色：GeoAI 空间谱系</div>`;
      DATA.clusters.forEach((c) => {
        html += `<div class="legend-row"><span class="legend-dot" style="background:${c.color}"></span><span>${c.code} ${c.short} (${c.count})</span></div>`;
      });
    } else if (map.pointColorBy === "use") {
      html += `<div class="legend-title">水库点色：主要功能用途</div>`;
      const pairs = [
        ["Hydroelectricity", "#0284c7"],
        ["Irrigation", "#059669"],
        ["Flood control", "#dc2626"],
        ["Water supply", "#d97706"],
        ["Unknown", "#64748b"],
      ];
      pairs.forEach(([u, col]) => {
        html += `<div class="legend-row"><span class="legend-dot" style="background:${col}"></span><span>${USE_CN[u]}</span></div>`;
      });
    } else if (map.pointColorBy === "v10") {
      html += `<div class="legend-title">近岸 0–10 km 平均 NDVI</div>
        <div style="height:8px;border-radius:4px;background:linear-gradient(90deg,#ca8a04,#84cc16,#10b981,#047857);margin:4px 0"></div>
        <div style="display:flex;justify-content:space-between;font-size:10px"><span>0.12 稀疏</span><span>0.45</span><span>0.68+ 茂密</span></div>`;
    } else if (map.pointColorBy === "diff") {
      html += `<div class="legend-title">尺度梯度 Diff (V50 − V10)</div>
        <div style="height:8px;border-radius:4px;background:linear-gradient(90deg,#dc2626,#f59e0b,#94a3b8,#10b981,#0284c7);margin:4px 0"></div>
        <div style="display:flex;justify-content:space-between;font-size:10px"><span>-0.08 外围递减</span><span>0</span><span>+0.08 外围递增</span></div>`;
    } else {
      html += `<div class="legend-title">20 km 地均 GDP (百万美元/km²)</div>
        <div style="height:8px;border-radius:4px;background:linear-gradient(90deg,#3b82f6,#8b5cf6,#ec4899,#f59e0b);margin:4px 0"></div>
        <div style="display:flex;justify-content:space-between;font-size:10px"><span>0.1 低密</span><span>2.5</span><span>60+ 极化</span></div>`;
    }

    if (map.provMetric !== "none" && map.basemap !== "satellite") {
      const mNames = {
        cap100: "省底色：坝址归属总库容 (亿 m³)",
        altCap: "省底色：最大库面归属库容 (亿 m³)",
        n: "省底色：收录水库数量 (座)",
        dCap: "省底色：归属口径库容差 ΔCap",
      };
      html += `<div style="margin-top:6px;padding-top:5px;border-top:1px dashed var(--border);font-size:10.4px;color:var(--text-muted)">${
        mNames[map.provMetric] || ""
      }</div>`;
    }
    el.innerHTML = html;
  }

  function updateScaleBar() {
    const mpp = map.metersPerPixel();
    const targetKm = (mpp * 70) / 1000.0;
    const niceSteps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
    let best = niceSteps[0];
    for (const s of niceSteps) {
      if (s <= targetKm * 1.35) best = s;
    }
    const px = Math.max(36, Math.min(115, (best * 1000) / mpp));
    document.getElementById("scaleLine").style.width = `${Math.round(px)}px`;
    document.getElementById("scaleLabel").textContent = `${best} km`;
  }

  function handleMapHover(hit) {
    const tt = document.getElementById("mapTooltip");
    if (!hit) {
      tt.classList.remove("show");
      return;
    }
    tt.classList.add("show");
    const left = Math.min(map.width - 260, hit.x + 14);
    const top = Math.max(12, hit.y - 24);
    tt.style.left = `${left}px`;
    tt.style.top = `${top}px`;

    if (hit.type === "reservoir") {
      const r = hit.item;
      const cl = DATA.clusters[r.cluster];
      tt.innerHTML = `
        <div class="tt-title">${r.name}</div>
        <div class="tt-sub">#${r.id} · ${r.prov} · ${cl.code} ${cl.short}</div>
        <div class="tt-grid">
          <div><span>总库容：</span><strong>${(r.cap / 100).toFixed(2)} 亿m³</strong></div>
          <div><span>主用途：</span><strong>${USE_CN[r.use]}</strong></div>
          <div><span>20km人口：</span><strong>${(r.p20 / 10000).toFixed(2)} 万人</strong></div>
          <div><span>20km GDP：</span><strong>${r.g20.toFixed(0)} M$</strong></div>
          <div><span>10km NDVI：</span><strong>${r.v10.toFixed(3)}</strong></div>
          <div><span>尺度差 ΔV：</span><strong>${r.diff >= 0 ? "+" : ""}${r.diff.toFixed(3)}</strong></div>
        </div>`;
    } else {
      const p = hit.item;
      tt.innerHTML = `
        <div class="tt-title">${p.name}</div>
        <div class="tt-sub">${p.n > 0 ? "点击可筛选该省水库样本" : "未收录样本省区"}</div>
        <div class="tt-grid">
          <div><span>水库数量：</span><strong>${p.n} 座</strong></div>
          <div><span>总库容：</span><strong>${p.cap100.toFixed(2)} 亿m³</strong></div>
          <div><span>最大面归属：</span><strong>${p.altCap.toFixed(2)} 亿m³</strong></div>
          <div><span>归属差值：</span><strong>${p.dCap >= 0 ? "+" : ""}${p.dCap.toFixed(2)}</strong></div>
        </div>`;
    }
  }

  /* ------------------------------------------------------------------------
     Mode, NL2GIS, Province Filter & Timeline Bindings
     ------------------------------------------------------------------------ */
  function setMode(mode) {
    state.mode = mode;
    document.querySelectorAll(".mode-tab").forEach((b) => {
      b.classList.toggle("active", b.getAttribute("data-mode") === mode);
    });
    document.querySelectorAll(".drawer-view").forEach((v) => {
      v.classList.toggle("active", v.id === `view-${mode}`);
    });

    if (mode !== "lab" && map.specialOverlay) {
      map.setSpecialOverlay(null);
      if (map.provMetric === "dCap" || map.provMetric === "altCap") {
        map.provMetric = "cap100";
        document.getElementById("selProvMetric").value = "cap100";
      }
    }
    refreshAll();
  }

  function toggleProvinceFilter(provName, fly = false) {
    if (state.provFilter === provName) {
      state.provFilter = null;
      map.selectedProv = null;
      if (fly) map.resetChinaView();
    } else {
      state.provFilter = provName;
      map.selectedProv = provName;
      if (fly) {
        const pObj = DATA.provinces.find((x) => x.name === provName);
        if (pObj) map.fitBBox(pObj.bbox, 1.35, 7.5);
      }
    }
    refreshAll();
  }

  function executeNLQuery(rawText) {
    const q = (rawText || "").trim();
    document.getElementById("nlInput").value = q;
    document.getElementById("nlDropdown").classList.remove("open");

    if (!q) {
      state.nlQueryIds = null;
      state.nlChips = [];
      map.setSpecialOverlay(null);
      refreshAll();
      return;
    }

    const res = window.HydroNL2GIS.parseNaturalQuery(q, DATA);
    state.nlQueryIds = res.matchedIds;
    state.nlChips = res.chips;

    if (res.specialMode === "overlap") {
      setMode("lab");
      triggerOverlapSandbox();
      return;
    } else if (res.specialMode === "provShift") {
      map.setSpecialOverlay("provShift");
      map.provMetric = "dCap";
      document.getElementById("selProvMetric").value = "dCap";
      map.resetChinaView();
    } else if (res.specialMode === "border3") {
      map.setSpecialOverlay("border3");
      map.flyTo(125.3, 40.8, 7.2, 580);
    } else {
      map.setSpecialOverlay(null);
    }

    refreshAll();

    if (res.directHit && res.matchedIds.length === 1) {
      selectReservoir(res.directHit.id, true, true);
    } else if (res.matchedIds.length > 1 && !res.specialMode) {
      // Fit bounding box of matched reservoirs
      let xmin = 180, ymin = 90, xmax = -180, ymax = -90;
      res.matchedIds.forEach((id) => {
        const r = resById.get(id);
        if (!r) return;
        xmin = Math.min(xmin, r.lon);
        xmax = Math.max(xmax, r.lon);
        ymin = Math.min(ymin, r.lat);
        ymax = Math.max(ymax, r.lat);
      });
      if (xmin < xmax) {
        map.fitBBox([xmin - 0.8, ymin - 0.6, xmax + 0.8, ymax + 0.6], 1.35, 7.8);
      }
    }
  }

  function updateTimelineReadout() {
    const v = state.maxYear;
    const titleEl = document.getElementById("tlYearText");
    const subEl = document.getElementById("tlYearSub");
    if (v >= 2017) {
      titleEl.textContent = "全部年代 (920座)";
      subEl.textContent = "含 140 座年份未详样本";
    } else {
      const cnt = DATA.reservoirs.filter((r) => r.year > 0 && r.year <= v).length;
      titleEl.textContent = `截至 ${v} 年`;
      subEl.textContent = `累计已建 ${cnt} 座 (已知年份)`;
    }
  }

  function triggerOverlapSandbox() {
    map.setSpecialOverlay("overlap");
    map.selectedId = null;
    map.flyTo(113.575, 34.735, 10.15, 620);
  }

  /* ------------------------------------------------------------------------
     DOM Event Wiring
     ------------------------------------------------------------------------ */
  function initUI() {
    // Mode tabs
    document.querySelectorAll(".mode-tab").forEach((btn) => {
      btn.onclick = () => setMode(btn.getAttribute("data-mode"));
    });

    // Theme toggle
    document.getElementById("btnTheme").onclick = () => {
      state.theme = state.theme === "light" ? "dark" : "light";
      document.documentElement.setAttribute("data-theme", state.theme);
      map.theme = state.theme;
      document.getElementById("btnTheme").textContent =
        state.theme === "light" ? "🌙 遥感暗夜" : "☀️ 学术浅色";
      refreshAll();
    };

    // Theater / Collapse Left Panel toggles
    document.getElementById("btnToggleLeft").onclick = () => {
      document.getElementById("workbench").classList.toggle("left-collapsed");
      setTimeout(() => map.resize(), 240);
    };
    document.getElementById("btnTheater").onclick = () => {
      const wb = document.getElementById("workbench");
      wb.classList.toggle("theater-mode");
      setTimeout(() => map.resize(), 240);
    };

    // Basemap HUD buttons
    document.querySelectorAll("[data-basemap]").forEach((btn) => {
      btn.onclick = () => {
        const bm = btn.getAttribute("data-basemap");
        map.basemap = bm;
        document.querySelectorAll("[data-basemap]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-basemap") === bm);
        });
        updateLegend();
        map.requestRender();
      };
    });

    // Zoom buttons
    document.getElementById("btnZoomIn").onclick = () =>
      map.flyTo(map.centerLon, map.centerLat, map.zoom + 0.9, 260);
    document.getElementById("btnZoomOut").onclick = () =>
      map.flyTo(map.centerLon, map.centerLat, map.zoom - 0.9, 260);
    document.getElementById("btnZoomReset").onclick = () => map.resetChinaView();

    // Left rail layer selects
    document.getElementById("selProvMetric").onchange = (e) => {
      map.provMetric = e.target.value;
      refreshAll();
    };
    document.getElementById("selPointColor").onchange = (e) => {
      map.pointColorBy = e.target.value;
      updateLegend();
      map.requestRender();
    };
    document.getElementById("selPointSize").onchange = (e) => {
      map.pointSizeBy = e.target.value;
      map.requestRender();
    };

    // Ring & overlay checkboxes
    ["10", "20", "25", "50"].forEach((k) => {
      document.getElementById(`chkRing${k}`).onchange = (e) => {
        map.showRings[k] = e.target.checked;
        map.requestRender();
      };
    });
    document.getElementById("chkShore").onchange = (e) => {
      map.showShore = e.target.checked;
      map.requestRender();
    };
    document.getElementById("chkHuLine").onchange = (e) => {
      map.showHuLine = e.target.checked;
      map.requestRender();
    };
    document.getElementById("chkKeep80").onchange = (e) => {
      state.keep80Only = e.target.checked;
      refreshAll();
    };

    // Quick-jump benchmark pills
    document.querySelectorAll("[data-jump]").forEach((btn) => {
      btn.onclick = () => {
        const target = btn.getAttribute("data-jump");
        if (target === "overlap") {
          setMode("lab");
          triggerOverlapSandbox();
        } else {
          map.setSpecialOverlay(null);
          selectReservoir(parseInt(target, 10), true, true);
        }
      };
    });

    // Clear filter buttons
    document.getElementById("btnClearFilters").onclick = clearAllFilters;
    document.getElementById("btnNlClear").onclick = clearAllFilters;

    // NL2GIS Query Input & Presets Dropdown
    const nlInput = document.getElementById("nlInput");
    const nlDrop = document.getElementById("nlDropdown");
    const presetGrid = document.getElementById("nlPresetGrid");
    presetGrid.innerHTML = window.HydroNL2GIS.PRESET_QUERIES.map(
      (p, idx) => `<button class="nl-preset-item" data-pidx="${idx}">
        <strong>${p.title}</strong>
        <span>${p.desc}</span>
      </button>`
    ).join("");
    presetGrid.querySelectorAll("[data-pidx]").forEach((btn) => {
      btn.onclick = () => {
        const pq = window.HydroNL2GIS.PRESET_QUERIES[parseInt(btn.getAttribute("data-pidx"), 10)];
        executeNLQuery(pq.query);
      };
    });

    document.getElementById("btnNlPreset").onclick = (e) => {
      e.stopPropagation();
      nlDrop.classList.toggle("open");
    };
    nlInput.addEventListener("focus", () => nlDrop.classList.add("open"));
    nlInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        executeNLQuery(nlInput.value);
      } else if (e.key === "Escape") {
        nlDrop.classList.remove("open");
      }
    });
    nlInput.addEventListener("input", () => {
      const q = nlInput.value.trim().toLowerCase();
      const quickBox = document.getElementById("nlQuickResults");
      if (!q) {
        quickBox.classList.remove("has-items");
        quickBox.innerHTML = "";
        return;
      }
      const hits = DATA.reservoirs
        .filter(
          (r) =>
            String(r.id).includes(q) ||
            (r.cn && r.cn.includes(q)) ||
            r.en.toLowerCase().includes(q) ||
            r.city.toLowerCase().includes(q)
        )
        .slice(0, 6);
      if (hits.length > 0) {
        quickBox.classList.add("has-items");
        quickBox.innerHTML = hits
          .map(
            (r) => `<div class="nl-hit-row" data-hitid="${r.id}">
              <span><strong>${r.name}</strong> <small style="color:var(--text-muted)">#${r.id} · ${r.prov}</small></span>
              <span style="font-size:11px;color:var(--accent)">${(r.cap / 100).toFixed(1)} 亿m³ →</span>
            </div>`
          )
          .join("");
        quickBox.querySelectorAll("[data-hitid]").forEach((row) => {
          row.onclick = () => {
            nlDrop.classList.remove("open");
            selectReservoir(parseInt(row.getAttribute("data-hitid"), 10), true, true);
          };
        });
      } else {
        quickBox.classList.remove("has-items");
      }
    });

    document.getElementById("btnNlRun").onclick = () => executeNLQuery(nlInput.value);
    document.addEventListener("click", (e) => {
      if (!document.getElementById("nlWrap").contains(e.target)) {
        nlDrop.classList.remove("open");
      }
    });

    // Global keyboard shortcut '/' or Ctrl+K
    window.addEventListener("keydown", (e) => {
      if ((e.ctrlKey && e.key.toLowerCase() === "k") || (e.key === "/" && document.activeElement !== nlInput)) {
        e.preventDefault();
        nlInput.focus();
      }
    });

    // Ranking tabs
    document.querySelectorAll("[data-ranktab]").forEach((btn) => {
      btn.onclick = () => {
        state.rankTab = btn.getAttribute("data-ranktab");
        document.querySelectorAll("[data-ranktab]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-ranktab") === state.rankTab);
        });
        refreshAll();
      };
    });

    // Site dossier action buttons
    document.getElementById("btnSiteSatellite").onclick = () => {
      const r = resById.get(state.selectedSiteId);
      if (!r) return;
      map.basemap = "satellite";
      document.querySelectorAll("[data-basemap]").forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-basemap") === "satellite");
      });
      const sh = DATA.shores[String(r.id)];
      if (sh) {
        map.fitBBox(sh.b, 2.2, 11.4);
      } else {
        map.flyTo(r.lon, r.lat, 10.6, 560);
      }
      updateLegend();
    };

    document.getElementById("btnSiteRing50").onclick = () => {
      const r = resById.get(state.selectedSiteId);
      if (!r) return;
      map.flyTo(r.lon, r.lat, 8.1, 520);
    };

    document.getElementById("btnExportSite").onclick = () => {
      const r = resById.get(state.selectedSiteId);
      if (!r) return;
      const blob = new Blob([JSON.stringify(r, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `HydroEye_Reservoir_${r.id}.json`;
      a.click();
    };

    // GeoAI clear cluster button
    document.getElementById("btnAllClusters").onclick = () => {
      state.clusterFilter = null;
      refreshAll();
    };

    // Methodology Lab controls
    document.querySelectorAll("[data-provmode]").forEach((btn) => {
      btn.onclick = () => {
        const m = btn.getAttribute("data-provmode");
        document.querySelectorAll("[data-provmode]").forEach((b) => {
          b.classList.toggle("active", b.getAttribute("data-provmode") === m);
        });
        if (m === "dam") {
          map.provMetric = "cap100";
          map.setSpecialOverlay(null);
          map.resetChinaView();
        } else if (m === "area") {
          map.provMetric = "dCap";
          map.setSpecialOverlay("provShift");
          map.resetChinaView();
        } else if (m === "border3") {
          map.provMetric = "cap100";
          map.setSpecialOverlay("border3");
          map.flyTo(125.4, 40.85, 7.2, 580);
        }
        document.getElementById("selProvMetric").value = map.provMetric;
        refreshAll();
      };
    });

    document.getElementById("btnFlyOverlap").onclick = triggerOverlapSandbox;

    document.querySelectorAll("[data-latsite]").forEach((btn) => {
      btn.onclick = () => {
        const gid = parseInt(btn.getAttribute("data-latsite"), 10);
        state.selectedSiteId = gid;
        map.selectedId = gid;
        const r = resById.get(gid);
        if (r) map.flyTo(r.lon, r.lat, 6.8, 520);
        renderLabCharts();
      };
    });

    // Temporal Evolution Timeline Slider & Play Button
    const slider = document.getElementById("tlSlider");
    slider.oninput = () => {
      state.maxYear = parseInt(slider.value, 10);
      updateTimelineReadout();
      refreshAll();
    };

    const btnPlay = document.getElementById("btnPlayTl");
    btnPlay.onclick = () => {
      if (state.playingTimeline) {
        clearInterval(state.playTimer);
        state.playingTimeline = false;
        btnPlay.textContent = "▶ 时空推演";
        return;
      }
      state.playingTimeline = true;
      btnPlay.textContent = "⏸ 暂停";
      if (state.maxYear >= 2016) state.maxYear = 1949;
      state.playTimer = setInterval(() => {
        state.maxYear += 1;
        if (state.maxYear > 2017) {
          clearInterval(state.playTimer);
          state.playingTimeline = false;
          state.maxYear = 2017;
          btnPlay.textContent = "▶ 时空推演";
        }
        slider.value = String(state.maxYear);
        updateTimelineReadout();
        refreshAll();
      }, 150);
    };
  }

  initUI();
  updateTimelineReadout();
  refreshAll();
})();
