/* ==========================================================================
   HydroEye NL2GIS Natural-Language Spatial Semantic Parser & Query Engine
   Translates Chinese / English compound spatial queries into transparent
   predicates, rankings, and diagnostic summaries — works 100% offline.
   ========================================================================== */
(function () {
  const REGION_PROVS = {
    西北: ["新疆维吾尔自治区", "青海省", "甘肃省", "宁夏回族自治区", "陕西省"],
    西南: ["四川省", "重庆市", "云南省", "贵州省", "西藏自治区"],
    西部: [
      "新疆维吾尔自治区", "青海省", "甘肃省", "宁夏回族自治区", "陕西省",
      "四川省", "重庆市", "云南省", "贵州省", "西藏自治区", "广西壮族自治区", "内蒙古自治区",
    ],
    东北: ["黑龙江省", "吉林省", "辽宁省"],
    华南: ["广东省", "广西壮族自治区", "海南省"],
    华东: ["浙江省", "江苏省", "安徽省", "福建省", "江西省", "山东省", "台湾省"],
    华中: ["湖北省", "湖南省", "河南省"],
    华北: ["北京市", "天津市", "河北省", "山西省", "内蒙古自治区"],
    长江中下游: ["湖北省", "湖南省", "江西省", "安徽省", "江苏省", "浙江省"],
    长三角: ["江苏省", "浙江省", "安徽省", "上海市"],
    珠三角: ["广东省"],
    京津冀: ["北京市", "天津市", "河北省"],
  };

  const PROV_ALIASES = [
    ["湖北", "湖北省"], ["湖南", "湖南省"], ["江西", "江西省"], ["四川", "四川省"],
    ["重庆", "重庆市"], ["云南", "云南省"], ["贵州", "贵州省"], ["广西", "广西壮族自治区"],
    ["广东", "广东省"], ["浙江", "浙江省"], ["福建", "福建省"], ["江苏", "江苏省"],
    ["安徽", "安徽省"], ["山东", "山东省"], ["河南", "河南省"], ["河北", "河北省"],
    ["山西", "山西省"], ["陕西", "陕西省"], ["甘肃", "甘肃省"], ["青海", "青海省"],
    ["新疆", "新疆维吾尔自治区"], ["西藏", "西藏自治区"], ["宁夏", "宁夏回族自治区"],
    ["内蒙古", "内蒙古自治区"], ["辽宁", "辽宁省"], ["吉林", "吉林省"], ["黑龙江", "黑龙江省"],
    ["北京", "北京市"], ["天津", "天津市"], ["海南", "海南省"], ["台湾", "台湾省"],
  ];

  const PRESET_QUERIES = [
    {
      title: "高人口暴露防洪/供水枢纽",
      query: "周边20km人口超200万的防洪或供水水库",
      desc: "P20 ≥ 200万 ∧ 用途 ∈ {防洪, 供水}",
    },
    {
      title: "跨省归属变化的 8 座水库",
      query: "坝址归属与最大库面归属不一致的跨省水库",
      desc: "Prov ≠ AltProv（三峡、丹江口、溪洛渡等）",
    },
    {
      title: "西部近岸裸露型大型水电",
      query: "西部库容大于10亿且外围植被更高的水电站",
      desc: "西部省区 ∧ 水力发电 ∧ CAP ≥ 1000 MCM ∧ Diff > 0.02",
    },
    {
      title: "都市圈高GDP密度核心场址",
      query: "都市圈高密经济辐射型中地均GDP前20的水库",
      desc: "GeoAI 谱系 = C1 ∧ 按 G20Dens 排序 Top 20",
    },
    {
      title: "中朝界河补判的 3 座边界水库",
      query: "空间连接未命中需按面积补判的3座边界水库",
      desc: "Join_Count = 0 补判样本（云峰、水丰、太平湾）",
    },
    {
      title: "2000年后新建百亿级巨型枢纽",
      query: "2000年以后建成的库容超100亿立方米水库",
      desc: "YEAR ≥ 2000 ∧ CAP ≥ 10,000 MCM",
    },
  ];

  // Distance to Hu Huanyong line: >0 means northwest of Heihe-Tengchong line
  function isNorthwestOfHuLine(lon, lat) {
    // Line from (98.5, 25.02) to (127.5, 50.25)
    const cross = (127.5 - 98.5) * (lat - 25.02) - (50.25 - 25.02) * (lon - 98.5);
    return cross > 0;
  }

  function parseNaturalQuery(rawQuery, data) {
    const q = (rawQuery || "").trim();
    if (!q) {
      return {
        matchedIds: data.reservoirs.map((r) => r.id),
        chips: [],
        directHit: null,
        specialMode: null,
        summaryNote: "当前显示全国全部 920 座水库样本。",
      };
    }

    const qLower = q.toLowerCase();
    const preds = [];
    const chips = [];
    let sortKey = null;
    let topLimit = null;
    let specialMode = null;

    // 1. Check exact GRAND_ID or direct Reservoir Name match first if short query
    if (/^\d{4}$/.test(q)) {
      const idNum = parseInt(q, 10);
      const exact = data.reservoirs.find((r) => r.id === idNum);
      if (exact) {
        return {
          matchedIds: [exact.id],
          chips: [`GRAND_ID = ${exact.id}`],
          directHit: exact,
          specialMode: null,
          summaryNote: `已精准定位水库 ${exact.name}（GRAND_ID: ${exact.id}）。`,
        };
      }
    }

    // 2. Special Methodology concepts
    if (/跨省|归属不一致|归属变化|最大库面|altprov/i.test(q)) {
      preds.push((r) => r.provChanged === 1);
      chips.push("Prov ≠ AltProv (跨省归属变化)");
      specialMode = "provShift";
    }
    if (/边界|界河|补判|join_count|中朝|鸭绿江/i.test(q)) {
      if (/3座|三座|补判|join_count/i.test(q)) {
        preds.push((r) => r.isBorder3 === 1);
        chips.push("Join_Count = 0 边界补判 (3座)");
        specialMode = "border3";
      } else if (/鸭绿江/.test(q)) {
        preds.push((r) => /yalu/i.test(r.river));
        chips.push("流域 = 鸭绿江");
      }
    }
    if (/重叠|交集|常庄.*尖岗|5271.*5273/.test(q)) {
      preds.push((r) => r.id === 5271 || r.id === 5273);
      chips.push("邻库20km重叠典型对 (5271 & 5273)");
      specialMode = "overlap";
    }
    if (/keep80|稳健|覆盖率.*80/i.test(q)) {
      preds.push((r) => r.keep80 === 1);
      chips.push("Keep80 (5层有效覆盖率 ≥ 80%)");
    }

    // 3. Regions, Hu Huanyong Line & Provinces
    if (/胡焕庸线西北|胡焕庸线以西/.test(q)) {
      preds.push((r) => isNorthwestOfHuLine(r.lon, r.lat));
      chips.push("方位 = 胡焕庸线西北侧");
    } else if (/胡焕庸线东南|胡焕庸线以东/.test(q)) {
      preds.push((r) => !isNorthwestOfHuLine(r.lon, r.lat));
      chips.push("方位 = 胡焕庸线东南侧");
    }

    const matchedProvs = new Set();
    for (const regName of Object.keys(REGION_PROVS)) {
      if (q.includes(regName)) {
        REGION_PROVS[regName].forEach((p) => matchedProvs.add(p));
        chips.push(`区域 ∈ ${regName}`);
      }
    }
    for (const [shortP, fullP] of PROV_ALIASES) {
      if (q.includes(shortP)) {
        matchedProvs.add(fullP);
        chips.push(`省份 = ${fullP}`);
      }
    }
    if (matchedProvs.size > 0) {
      preds.push((r) => matchedProvs.has(r.prov));
    }

    // 4. Functional Uses (UseName)
    const wantedUses = [];
    const useLabels = [];
    if (/水电|发电|水力|hydro/i.test(q)) {
      wantedUses.push("Hydroelectricity");
      useLabels.push("水力发电");
    }
    if (/灌溉|农灌|农业|irri/i.test(q)) {
      wantedUses.push("Irrigation");
      useLabels.push("农业灌溉");
    }
    if (/防洪|flood/i.test(q)) {
      wantedUses.push("Flood control");
      useLabels.push("防洪");
    }
    if (/供水|水源|饮水|supply/i.test(q)) {
      wantedUses.push("Water supply");
      useLabels.push("供水");
    }
    if (wantedUses.length > 0) {
      preds.push((r) => wantedUses.includes(r.use));
      chips.push(`主用途 ∈ {${useLabels.join(", ")}}`);
    }

    // 5. GeoAI Clusters
    if (/都市圈|高密经济|c1/i.test(q)) {
      preds.push((r) => r.cluster === 0);
      chips.push("GeoAI谱系 = C1 都市高密型");
    } else if (/丘陵农灌|c2/i.test(q)) {
      preds.push((r) => r.cluster === 1);
      chips.push("GeoAI谱系 = C2 丘陵农灌型");
    } else if (/峡谷.*枢纽|梯级枢纽|c3/i.test(q)) {
      preds.push((r) => r.cluster === 2);
      chips.push("GeoAI谱系 = C3 峡谷枢纽型");
    } else if (/干旱.*绿洲|高原绿洲|c4/i.test(q)) {
      preds.push((r) => r.cluster === 3);
      chips.push("GeoAI谱系 = C4 干旱绿洲型");
    }

    // 6. Numeric Thresholds: Population (P20)
    const popMatch = q.match(/人口(?:总量)?\s*(?:超|大于|高于|不少于|>=|>)\s*(\d+(?:\.\d+)?)\s*(万)?/);
    if (popMatch) {
      const val = parseFloat(popMatch[1]) * (popMatch[2] || valBelow1000(popMatch[1]) ? 10000 : 1);
      preds.push((r) => r.p20 >= val);
      chips.push(`P20 ≥ ${(val / 10000).toFixed(0)} 万人`);
    }
    const popLtMatch = q.match(/人口(?:总量)?\s*(?:少于|小于|低于|不足|<=|<)\s*(\d+(?:\.\d+)?)\s*(万)?/);
    if (popLtMatch) {
      const val = parseFloat(popLtMatch[1]) * (popLtMatch[2] || valBelow1000(popLtMatch[1]) ? 10000 : 1);
      preds.push((r) => r.p20 <= val);
      chips.push(`P20 ≤ ${(val / 10000).toFixed(1)} 万人`);
    }

    // 7. Numeric Thresholds: Capacity (CAP_MCM)
    const capYiMatch = q.match(/库容\s*(?:超|大于|高于|>=|>)\s*(\d+(?:\.\d+)?)\s*亿/);
    if (capYiMatch) {
      const mcm = parseFloat(capYiMatch[1]) * 100.0; // 1 亿 m3 = 100 MCM
      preds.push((r) => r.cap >= mcm);
      chips.push(`库容 ≥ ${capYiMatch[1]} 亿 m³`);
    } else if (/百亿/.test(q)) {
      preds.push((r) => r.cap >= 10000);
      chips.push("库容 ≥ 100 亿 m³");
    } else if (/大型水库|大库/.test(q) && !capYiMatch) {
      preds.push((r) => r.cap >= 100);
      chips.push("大型水库 (库容 ≥ 1 亿 m³)");
    }

    // 8. NDVI & Radial Gradient (Diff)
    if (/外围植被更高|近岸裸露|近岸更稀疏|diff\s*>\s*0\.02/i.test(q)) {
      const thr = q.match(/diff\s*>\s*(-?\d+(?:\.\d+)?)/i);
      const v = thr ? parseFloat(thr[1]) : 0.02;
      preds.push((r) => r.diff > v);
      chips.push(`NDVI尺度差 Diff > +${v}`);
    } else if (/外围城镇化|向外递减|diff\s*<\s*-0\.02/i.test(q)) {
      preds.push((r) => r.diff < -0.02);
      chips.push("NDVI尺度差 Diff < -0.02");
    }

    const ndviGt = q.match(/ndvi\s*(?:>|大于|超)\s*(0\.\d+)/i);
    if (ndviGt) {
      const v = parseFloat(ndviGt[1]);
      preds.push((r) => r.v10 >= v);
      chips.push(`V10 ≥ ${v}`);
    }
    const ndviLt = q.match(/ndvi\s*(?:<|小于|低于)\s*(0\.\d+)/i);
    if (ndviLt) {
      const v = parseFloat(ndviLt[1]);
      preds.push((r) => r.v10 <= v);
      chips.push(`V10 ≤ ${v}`);
    }

    // 9. Year / Construction Era
    const yrAfter = q.match(/(\d{4})\s*年\s*(?:以后|之后|后|以来)/);
    if (yrAfter) {
      const y = parseInt(yrAfter[1], 10);
      preds.push((r) => r.year >= y);
      chips.push(`建成年份 ≥ ${y}`);
    }
    const decadeMatch = q.match(/(19[5-9]0|2000|2010)\s*(?:年代|s)/i);
    if (decadeMatch) {
      const y0 = parseInt(decadeMatch[1], 10);
      preds.push((r) => r.year >= y0 && r.year <= y0 + 9);
      chips.push(`年代 = ${y0}–${y0 + 9}`);
    }

    // 10. Top-N Ranking
    const topMatch = q.match(/(?:top|前)\s*(\d+)/i);
    if (topMatch) {
      topLimit = Math.max(1, Math.min(200, parseInt(topMatch[1], 10)));
      if (/地均\s*gdp|gdp\s*密度/i.test(q)) {
        sortKey = "g20Dens";
        chips.push(`按地均 GDP 排序 Top ${topLimit}`);
      } else if (/gdp/i.test(q)) {
        sortKey = "g20";
        chips.push(`按 20km GDP 排序 Top ${topLimit}`);
      } else if (/人口密度/.test(q)) {
        sortKey = "p20Dens";
        chips.push(`按人口密度排序 Top ${topLimit}`);
      } else if (/人口/.test(q)) {
        sortKey = "p20";
        chips.push(`按 20km 人口排序 Top ${topLimit}`);
      } else if (/暴露/.test(q)) {
        sortKey = "expScore";
        chips.push(`按综合暴露指数 Top ${topLimit}`);
      } else {
        sortKey = "cap";
        chips.push(`按总库容排序 Top ${topLimit}`);
      }
    }

    // 11. Fallback text search on reservoir name / river / city if no structured rules matched
    if (preds.length === 0 && !topLimit) {
      const fuzzy = data.reservoirs.filter(
        (r) =>
          (r.cn && r.cn.includes(q)) ||
          r.en.toLowerCase().includes(qLower) ||
          r.name.toLowerCase().includes(qLower) ||
          r.river.toLowerCase().includes(qLower) ||
          r.city.toLowerCase().includes(qLower) ||
          r.prov.includes(q)
      );
      return {
        matchedIds: fuzzy.map((r) => r.id),
        chips: [`关键词匹配: "${q}"`],
        directHit: fuzzy.length === 1 ? fuzzy[0] : fuzzy[0] || null,
        specialMode: null,
        summaryNote:
          fuzzy.length > 0
            ? `关键词「${q}」共匹配到 ${fuzzy.length} 座水库。`
            : `未找到与「${q}」直接匹配的水库，请尝试调整条件。`,
      };
    }

    let list = data.reservoirs.filter((r) => preds.every((fn) => fn(r)));
    if (sortKey) {
      list.sort((a, b) => b[sortKey] - a[sortKey]);
    } else {
      list.sort((a, b) => b.cap - a.cap);
    }
    if (topLimit) {
      list = list.slice(0, topLimit);
    }

    return {
      matchedIds: list.map((r) => r.id),
      chips,
      directHit: list.length === 1 ? list[0] : null,
      specialMode,
      summaryNote: `NL2GIS 空间语义解析命中 ${list.length} 座水库。`,
    };
  }

  function valBelow1000(numStr) {
    return parseFloat(numStr) < 2000;
  }

  // Exact Spearman rank correlation computed dynamically on any subset!
  function computeSpearman(arrX, arrY) {
    const n = arrX.length;
    if (n < 3) return 0;
    const rank = (arr) => {
      const indexed = arr.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
      const r = new Float64Array(n);
      let k = 0;
      while (k < n) {
        let j = k;
        while (j + 1 < n && indexed[j + 1].v === indexed[k].v) j++;
        const avgRank = 0.5 * (k + j) + 1;
        for (let m = k; m <= j; m++) r[indexed[m].i] = avgRank;
        k = j + 1;
      }
      return r;
    };
    const rx = rank(arrX);
    const ry = rank(arrY);
    let mx = 0, my = 0;
    for (let i = 0; i < n; i++) {
      mx += rx[i];
      my += ry[i];
    }
    mx /= n;
    my /= n;
    let num = 0, dx2 = 0, dy2 = 0;
    for (let i = 0; i < n; i++) {
      const a = rx[i] - mx;
      const b = ry[i] - my;
      num += a * b;
      dx2 += a * a;
      dy2 += b * b;
    }
    return dx2 > 0 && dy2 > 0 ? num / Math.sqrt(dx2 * dy2) : 0;
  }

  window.HydroNL2GIS = {
    PRESET_QUERIES,
    parseNaturalQuery,
    computeSpearman,
  };
})();
