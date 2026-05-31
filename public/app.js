(() => {
  const canvas = document.getElementById('canvas');
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;

  const heatmapCanvas = document.getElementById('heatmap-canvas');
  const heatmapCtx = heatmapCanvas.getContext('2d');
  const tsCanvas = document.getElementById('timeseries-canvas');
  const tsCtx = tsCanvas.getContext('2d');
  const colorbarCanvas = document.getElementById('colorbar');
  const colorbarCtx = colorbarCanvas.getContext('2d');

  const $ = id => document.getElementById(id);
  const N_SEGMENTS = 20;
  const MAX_TS_POINTS = 200;

  const state = {
    load: 1.0,
    amb: 25,
    mode: 'ONAF',
    running: false,
    t: 0,
    dt: 1,
    topOil: 25,
    avgWinding: 25,
    hotSpot: 25,
    hotSpotPos: 0.5,
    lifeLoss: 0,
    bubbles: [],
    simTime: 0,
    maxSimTime: 600,
    profiles: [],
    snapshots: [],
    snapTimer: 0,
    blockage: null,
    windingTemps: new Array(N_SEGMENTS + 1).fill(25),
    oilTemps: new Array(N_SEGMENTS + 1).fill(25),
    flowRates: new Array(N_SEGMENTS + 1).fill(1.0),
    viscosityCorr: 1.0,
    network: null,
    timeSeriesData: [],
    activeTab: 'winding',
    oilFlowParticles: [],
  };

  const CORE_TOP = 80, CORE_BOTTOM = 480;
  const CORE_X = 360;

  const modeParams = {
    ONAN: { k: 0.9, n: 0.8, m: 1.6, dtTopOilBase: 35, dtWindingBase: 22, dtHotBase: 13, tauOil: 180, tauWinding: 8, baseFlow: 0.8 },
    ONAF: { k: 1.1, n: 0.9, m: 1.8, dtTopOilBase: 30, dtWindingBase: 20, dtHotBase: 11, tauOil: 150, tauWinding: 6, baseFlow: 1.2 },
    OFAF: { k: 1.3, n: 1.0, m: 2.0, dtTopOilBase: 22, dtWindingBase: 16, dtHotBase: 8,  tauOil: 90,  tauWinding: 4, baseFlow: 2.0 },
  };

  function initNetwork() {
    state.network = new ThermalHydraulicNetwork({
      nSegments: N_SEGMENTS,
      modeParams,
      mode: state.mode,
      ambientTemp: state.amb
    });
    state.network.setLoadFactor(state.load);
  }

  function agingRate(T) {
    return Math.pow(2, (T - 98) / 6);
  }

  function updateUI() {
    $('load-val').textContent = Math.round(state.load * 100);
    $('amb-val').textContent = state.amb;
    $('r-top').textContent = state.topOil.toFixed(1);
    $('r-avg').textContent = state.avgWinding.toFixed(1);
    $('r-hot').textContent = state.hotSpot.toFixed(1);
    $('r-grad').textContent = (state.hotSpot - state.topOil).toFixed(1);
    $('r-age').textContent = agingRate(state.hotSpot).toFixed(2);
    $('r-life').textContent = state.lifeLoss.toFixed(3);
    $('r-time').textContent = Math.floor(state.simTime);
    $('r-visc').textContent = state.viscosityCorr.toFixed(3);
    $('r-flow').textContent = state.blockage ? '堵塞中' : '正常';
  }

  function stepThermal(dt) {
    if (!state.network) initNetwork();

    state.network.setMode(state.mode);
    state.network.setLoadFactor(state.load);
    state.network.setAmbientTemp(state.amb);

    if (state.blockage) {
      state.network.setBlockage(state.blockage.startSeg, state.blockage.endSeg, state.blockage.severity);
    } else {
      state.network.clearBlockages();
    }

    const hydResult = state.network.step(dt);

    const diag = state.network.getDiagnostics();
    state.topOil = diag.topOilTemp;
    state.avgWinding = diag.avgWindingTemp;
    state.hotSpot = diag.hotSpotTemp;
    state.hotSpotPos = diag.hotSpotPosition;
    state.viscosityCorr = diag.viscosityCorrection;

    const wt = diag.windingTemps;
    const ot = diag.oilTemps;
    const fr = diag.flowRates;
    for (let i = 0; i <= N_SEGMENTS; i++) {
      state.windingTemps[i] = wt[i];
      state.oilTemps[i] = ot[i];
      state.flowRates[i] = fr[i];
    }

    const rate = agingRate(state.hotSpot);
    state.lifeLoss += rate * (dt / 3600) * (100 / 180000);

    const bubbleTemp = Math.max(state.hotSpot, state.windingTemps[Math.floor(N_SEGMENTS / 2)]);
    if (bubbleTemp > 90 && Math.random() < 0.35) spawnBubble();
    if (state.blockage && bubbleTemp > 80) spawnBubble();
  }

  function spawnBubble() {
    const coreY = CORE_TOP + Math.random() * (CORE_BOTTOM - CORE_TOP) * 0.7;
    const side = Math.random() < 0.5 ? -1 : 1;
    const x = CORE_X + side * (20 + Math.random() * 30);
    state.bubbles.push({
      x, y: coreY,
      vy: -0.4 - Math.random() * 0.9,
      r: 1.5 + Math.random() * 3,
      wobble: Math.random() * Math.PI * 2,
      life: 1,
    });
  }

  function colorTemp(T) {
    if (T < 50) return `hsl(210, 85%, ${55 + (50 - T) * 0.6}%)`;
    if (T < 75) {
      const t = (T - 50) / 25;
      return `hsl(${210 - t * 170}, 80%, 60%)`;
    }
    if (T < 100) {
      const t = (T - 75) / 25;
      return `hsl(${40 - t * 30}, 90%, ${60 - t * 10}%)`;
    }
    return `hsl(0, 85%, ${Math.max(35, 55 - (T - 100) * 0.5)}%)`;
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);

    ctx.fillStyle = '#0a1a2d';
    ctx.fillRect(CORE_X - 170, 50, 340, 450);
    ctx.strokeStyle = '#294866';
    ctx.lineWidth = 2;
    ctx.strokeRect(CORE_X - 170, 50, 340, 450);

    ctx.save();
    ctx.fillStyle = '#3d2a1f';
    ctx.fillRect(CORE_X - 28, CORE_TOP, 56, CORE_BOTTOM - CORE_TOP);
    ctx.strokeStyle = '#6b4a32';
    ctx.lineWidth = 1;
    for (let y = CORE_TOP; y <= CORE_BOTTOM; y += 6) {
      ctx.beginPath();
      ctx.moveTo(CORE_X - 28, y);
      ctx.lineTo(CORE_X + 28, y);
      ctx.stroke();
    }
    ctx.restore();

    drawOilChannels();
    drawWinding('HV', CORE_X - 90, CORE_TOP, CORE_BOTTOM);
    drawWinding('LV', CORE_X + 90, CORE_TOP, CORE_BOTTOM);
    drawOilFlowParticles();
    drawBlockageIndicator();
    drawBubbles();
    drawLabels();
    drawHotSpotMarker();
  }

  function drawOilChannels() {
    const leftX = CORE_X - 50;
    const rightX = CORE_X + 50;
    const H = CORE_BOTTOM - CORE_TOP;

    const grad = ctx.createLinearGradient(0, CORE_TOP, 0, CORE_BOTTOM);
    for (let i = 0; i <= N_SEGMENTS; i++) {
      const yFrac = i / N_SEGMENTS;
      grad.addColorStop(yFrac, colorTemp(state.oilTemps[i]));
    }

    ctx.fillStyle = grad;
    ctx.fillRect(leftX, CORE_TOP, 22, H);
    ctx.fillRect(rightX - 22, CORE_TOP, 22, H);

    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    ctx.strokeRect(leftX, CORE_TOP, 22, H);
    ctx.strokeRect(rightX - 22, CORE_TOP, 22, H);

    drawFlowArrows(leftX + 11, CORE_TOP, CORE_BOTTOM);
    drawFlowArrows(rightX - 11, CORE_TOP, CORE_BOTTOM);
  }

  function drawFlowArrows(cx, top, bottom) {
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    const dir = state.mode === 'OFAF' ? 1 : -1;
    const count = 6;
    for (let i = 0; i < count; i++) {
      const t = (i + (state.simTime * 0.5) % 1) / count;
      const y = dir > 0 ? top + t * (bottom - top) : bottom - t * (bottom - top);
      ctx.beginPath();
      if (dir < 0) {
        ctx.moveTo(cx, y - 5);
        ctx.lineTo(cx - 4, y + 2);
        ctx.lineTo(cx + 4, y + 2);
      } else {
        ctx.moveTo(cx, y + 5);
        ctx.lineTo(cx - 4, y - 2);
        ctx.lineTo(cx + 4, y - 2);
      }
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function drawWinding(kind, cx, top, bottom) {
    const W = 36;
    const H = bottom - top;
    const segments = N_SEGMENTS;
    const segH = H / segments;

    for (let i = 0; i < segments; i++) {
      const y = top + i * segH;
      const T = state.windingTemps[i];
      ctx.fillStyle = colorTemp(T);
      ctx.fillRect(cx - W / 2, y, W, segH + 0.5);
    }

    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 0.5;
    for (let i = 0; i <= segments; i += 2) {
      const y = top + i * segH;
      ctx.beginPath();
      ctx.moveTo(cx - W / 2, y);
      ctx.lineTo(cx + W / 2, y);
      ctx.stroke();
    }

    ctx.strokeStyle = '#2a2a2a';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - W / 2, top, W, H);

    ctx.fillStyle = '#fff';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(kind, cx, top - 8);
  }

  function drawBlockageIndicator() {
    if (!state.blockage) return;
    const { startSeg, endSeg, severity } = state.blockage;
    const H = CORE_BOTTOM - CORE_TOP;
    const startY = CORE_TOP + (startSeg / N_SEGMENTS) * H;
    const endY = CORE_TOP + ((endSeg + 1) / N_SEGMENTS) * H;

    ctx.save();
    ctx.strokeStyle = '#ff5252';
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(CORE_X - 60, startY, 120, endY - startY);
    ctx.setLineDash([]);

    ctx.fillStyle = '#ff5252';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`油道堵塞 ${Math.round(severity * 100)}%`, CORE_X, startY - 6);
    ctx.restore();
  }

  function drawBubbles() {
    ctx.save();
    for (const b of state.bubbles) {
      ctx.beginPath();
      const offset = Math.sin(b.wobble + state.simTime * 2) * 1.2;
      ctx.arc(b.x + offset, b.y, b.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(178, 235, 242, ${0.7 * b.life})`;
      ctx.fill();
      ctx.strokeStyle = `rgba(129, 212, 250, ${0.9 * b.life})`;
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawLabels() {
    ctx.fillStyle = '#8ea4bd';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('铁芯', CORE_X - 12, CORE_BOTTOM + 22);

    ctx.save();
    ctx.translate(CORE_X - 135, (CORE_TOP + CORE_BOTTOM) / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#81d4fa';
    ctx.fillText('↑ 冷却油流 (上升)', 0, 0);
    ctx.restore();

    ctx.fillStyle = '#a7bfd6';
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('变压器绕组横截面', CORE_X, 30);

    ctx.fillStyle = '#ffca28';
    ctx.font = '13px sans-serif';
    ctx.fillText(`热点温度: ${state.hotSpot.toFixed(1)} °C (位置: ${Math.round(state.hotSpotPos * 100)}%)`, CORE_X, H - 20);
  }

  function drawHotSpotMarker() {
    const y = CORE_TOP + state.hotSpotPos * (CORE_BOTTOM - CORE_TOP);
    ctx.save();
    ctx.strokeStyle = '#ff1744';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(CORE_X - 160, y);
    ctx.lineTo(CORE_X + 160, y);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#ff1744';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('● 热点位置', CORE_X + 160, y - 4);
    ctx.restore();
  }

  function tempToColor(T) {
    const t = Math.max(0, Math.min(1, (T - 25) / 115));
    if (t < 0.25) {
      const f = t / 0.25;
      return `rgb(${Math.round(40 + f * 60)}, ${Math.round(120 + f * 80)}, 255)`;
    } else if (t < 0.5) {
      const f = (t - 0.25) / 0.25;
      return `rgb(${Math.round(100 + f * 100)}, ${Math.round(200 - f * 50)}, ${Math.round(255 - f * 100)})`;
    } else if (t < 0.75) {
      const f = (t - 0.5) / 0.25;
      return `rgb(${Math.round(200 + f * 55)}, ${Math.round(150 - f * 80)}, ${Math.round(155 - f * 100)})`;
    } else {
      const f = (t - 0.75) / 0.25;
      return `rgb(255, ${Math.round(70 - f * 50)}, ${Math.round(55 - f * 40)})`;
    }
  }

  function drawHeatmap() {
    heatmapCtx.clearRect(0, 0, W, H);

    heatmapCtx.fillStyle = '#0a1a2d';
    heatmapCtx.fillRect(0, 0, W, H);

    const padding = { left: 100, right: 100, top: 60, bottom: 60 };
    const plotW = W - padding.left - padding.right;
    const plotH = H - padding.top - padding.bottom;
    const nRadial = 5;
    const cellW = plotW / nRadial;
    const cellH = plotH / (N_SEGMENTS + 1);

    for (let r = 0; r < nRadial; r++) {
      for (let h = 0; h <= N_SEGMENTS; h++) {
        let temp;
        if (r < 2) {
          temp = state.oilTemps[h] || state.amb;
        } else {
          const radialFactor = 1 - Math.abs(r - nRadial/2) / (nRadial/2) * 0.2;
          temp = (state.windingTemps[h] || state.amb) * radialFactor;
        }
        const x = padding.left + r * cellW;
        const y = padding.top + (N_SEGMENTS - h) * cellH;
        heatmapCtx.fillStyle = tempToColor(temp);
        heatmapCtx.fillRect(x, y, cellW + 0.5, cellH + 0.5);
      }
    }

    heatmapCtx.strokeStyle = 'rgba(255,255,255,0.1)';
    heatmapCtx.lineWidth = 1;
    for (let r = 0; r <= nRadial; r++) {
      const x = padding.left + r * cellW;
      heatmapCtx.beginPath();
      heatmapCtx.moveTo(x, padding.top);
      heatmapCtx.lineTo(x, padding.top + plotH);
      heatmapCtx.stroke();
    }
    for (let h = 0; h <= N_SEGMENTS; h += 4) {
      const y = padding.top + (N_SEGMENTS - h) * cellH;
      heatmapCtx.beginPath();
      heatmapCtx.moveTo(padding.left, y);
      heatmapCtx.lineTo(padding.left + plotW, y);
      heatmapCtx.stroke();
    }

    heatmapCtx.fillStyle = '#a7bfd6';
    heatmapCtx.font = '12px sans-serif';
    heatmapCtx.textAlign = 'center';
    heatmapCtx.fillText('径向 →', padding.left + plotW / 2, padding.top - 15);
    heatmapCtx.fillText('温度热力图 (径向×高度截面)', W / 2, 30);

    heatmapCtx.save();
    heatmapCtx.translate(30, padding.top + plotH / 2);
    heatmapCtx.rotate(-Math.PI / 2);
    heatmapCtx.fillText('高度方向 ↑ 顶部', 0, 0);
    heatmapCtx.restore();

    for (let h = 0; h <= N_SEGMENTS; h += 4) {
      const y = padding.top + (N_SEGMENTS - h) * cellH;
      heatmapCtx.fillStyle = '#8ea4bd';
      heatmapCtx.font = '10px sans-serif';
      heatmapCtx.textAlign = 'right';
      heatmapCtx.fillText(`${Math.round(h / N_SEGMENTS * 100)}%`, padding.left - 8, y + 4);
    }

    const labels = ['油道', '油道', '绕组', '绕组', '绕组'];
    for (let r = 0; r < nRadial; r++) {
      const x = padding.left + (r + 0.5) * cellW;
      heatmapCtx.fillStyle = '#8ea4bd';
      heatmapCtx.font = '10px sans-serif';
      heatmapCtx.textAlign = 'center';
      heatmapCtx.fillText(labels[r], x, padding.top + plotH + 18);
    }

    drawColorbar(padding, plotW);

    const hsY = padding.top + (N_SEGMENTS - Math.round(state.hotSpotPos * N_SEGMENTS)) * cellH;
    heatmapCtx.strokeStyle = '#ff1744';
    heatmapCtx.lineWidth = 2;
    heatmapCtx.setLineDash([5, 3]);
    heatmapCtx.beginPath();
    heatmapCtx.moveTo(padding.left - 50, hsY);
    heatmapCtx.lineTo(padding.left + plotW + 50, hsY);
    heatmapCtx.stroke();
    heatmapCtx.setLineDash([]);
    heatmapCtx.fillStyle = '#ff1744';
    heatmapCtx.font = 'bold 11px sans-serif';
    heatmapCtx.textAlign = 'left';
    heatmapCtx.fillText(`● 热点 ${state.hotSpot.toFixed(1)}°C`, padding.left + plotW + 55, hsY + 4);
  }

  function drawColorbar(padding, plotW) {
    const cbW = plotW;
    const cbH = 20;
    const cbX = padding.left;
    const cbY = padding.top + 480;

    for (let i = 0; i < cbW; i++) {
      const t = i / cbW;
      const temp = 25 + t * 115;
      colorbarCtx.fillStyle = tempToColor(temp);
      colorbarCtx.fillRect(i, 5, 1, cbH);
    }

    colorbarCtx.strokeStyle = 'rgba(255,255,255,0.3)';
    colorbarCtx.lineWidth = 1;
    colorbarCtx.strokeRect(0, 5, cbW, cbH);

    colorbarCtx.fillStyle = '#8ea4bd';
    colorbarCtx.font = '10px sans-serif';
    colorbarCtx.textAlign = 'left';
    colorbarCtx.fillText('25°C', 0, cbH + 18);
    colorbarCtx.textAlign = 'center';
    colorbarCtx.fillText('82.5°C', cbW / 2, cbH + 18);
    colorbarCtx.textAlign = 'right';
    colorbarCtx.fillText('140°C', cbW, cbH + 18);

    $('temp-min').textContent = '25°C';
    $('temp-max').textContent = '140°C';
  }

  function drawTimeSeries() {
    tsCtx.clearRect(0, 0, W, H);

    tsCtx.fillStyle = '#0a1a2d';
    tsCtx.fillRect(0, 0, W, H);

    const padding = { left: 60, right: 40, top: 60, bottom: 60 };
    const plotW = W - padding.left - padding.right;
    const plotH = H - padding.top - padding.bottom;

    const data = state.timeSeriesData;
    if (data.length < 2) {
      tsCtx.fillStyle = '#a7bfd6';
      tsCtx.font = '14px sans-serif';
      tsCtx.textAlign = 'center';
      tsCtx.fillText('等待数据... 启动仿真后将显示时间序列', W / 2, H / 2);
      tsCtx.fillText('热点温度时间序列图', W / 2, 30);
      return;
    }

    const allTemps = data.flatMap(d => [d.hotSpot, d.topOil, d.avgWinding]);
    const tempMin = Math.floor(Math.min(...allTemps) / 5) * 5 - 5;
    const tempMax = Math.ceil(Math.max(...allTemps) / 5) * 5 + 5;
    const tempRange = tempMax - tempMin;

    tsCtx.strokeStyle = 'rgba(255,255,255,0.08)';
    tsCtx.lineWidth = 1;
    for (let t = tempMin; t <= tempMax; t += 10) {
      const y = padding.top + plotH - (t - tempMin) / tempRange * plotH;
      tsCtx.beginPath();
      tsCtx.moveTo(padding.left, y);
      tsCtx.lineTo(padding.left + plotW, y);
      tsCtx.stroke();
    }

    for (let i = 0; i <= 5; i++) {
      const x = padding.left + (i / 5) * plotW;
      tsCtx.beginPath();
      tsCtx.moveTo(x, padding.top);
      tsCtx.lineTo(x, padding.top + plotH);
      tsCtx.stroke();
    }

    tsCtx.strokeStyle = 'rgba(255,255,255,0.3)';
    tsCtx.lineWidth = 1;
    tsCtx.strokeRect(padding.left, padding.top, plotW, plotH);

    const drawLine = (key, color) => {
      tsCtx.beginPath();
      tsCtx.strokeStyle = color;
      tsCtx.lineWidth = 2;
      data.forEach((d, i) => {
        const x = padding.left + (i / (data.length - 1)) * plotW;
        const y = padding.top + plotH - (d[key] - tempMin) / tempRange * plotH;
        if (i === 0) tsCtx.moveTo(x, y);
        else tsCtx.lineTo(x, y);
      });
      tsCtx.stroke();

      tsCtx.fillStyle = color;
      data.forEach((d, i) => {
        if (i % Math.max(1, Math.floor(data.length / 30)) !== 0) return;
        const x = padding.left + (i / (data.length - 1)) * plotW;
        const y = padding.top + plotH - (d[key] - tempMin) / tempRange * plotH;
        tsCtx.beginPath();
        tsCtx.arc(x, y, 3, 0, Math.PI * 2);
        tsCtx.fill();
      });
    };

    drawLine('topOil', '#4fc3f7');
    drawLine('avgWinding', '#ffca28');
    drawLine('hotSpot', '#ef5350');

    tsCtx.fillStyle = '#ef5350';
    tsCtx.font = 'bold 12px sans-serif';
    tsCtx.textAlign = 'left';
    tsCtx.fillText(`● 热点: ${state.hotSpot.toFixed(1)}°C`, padding.left, padding.top - 25);
    tsCtx.fillStyle = '#4fc3f7';
    tsCtx.fillText(`● 顶油: ${state.topOil.toFixed(1)}°C`, padding.left + 160, padding.top - 25);
    tsCtx.fillStyle = '#ffca28';
    tsCtx.fillText(`● 平均绕组: ${state.avgWinding.toFixed(1)}°C`, padding.left + 310, padding.top - 25);

    tsCtx.fillStyle = '#8ea4bd';
    tsCtx.font = '11px sans-serif';
    tsCtx.textAlign = 'right';
    for (let t = tempMin; t <= tempMax; t += 10) {
      const y = padding.top + plotH - (t - tempMin) / tempRange * plotH;
      tsCtx.fillText(`${t}°C`, padding.left - 8, y + 4);
    }

    if (data.length > 0) {
      const startTime = data[0].simTime;
      const endTime = data[data.length - 1].simTime;
      tsCtx.textAlign = 'center';
      for (let i = 0; i <= 5; i++) {
        const x = padding.left + (i / 5) * plotW;
        const t = startTime + (i / 5) * (endTime - startTime);
        tsCtx.fillText(`${Math.round(t)}s`, x, padding.top + plotH + 20);
      }
    }

    tsCtx.fillStyle = '#a7bfd6';
    tsCtx.font = '14px sans-serif';
    tsCtx.textAlign = 'center';
    tsCtx.fillText('热点温度时间序列', W / 2, 30);

    tsCtx.save();
    tsCtx.translate(25, padding.top + plotH / 2);
    tsCtx.rotate(-Math.PI / 2);
    tsCtx.fillText('温度 (°C)', 0, 0);
    tsCtx.restore();

    tsCtx.fillText('仿真时间 (s)', W / 2, padding.top + plotH + 45);

    const limit98 = padding.top + plotH - (98 - tempMin) / tempRange * plotH;
    tsCtx.strokeStyle = 'rgba(255, 152, 0, 0.5)';
    tsCtx.lineWidth = 1;
    tsCtx.setLineDash([8, 4]);
    tsCtx.beginPath();
    tsCtx.moveTo(padding.left, limit98);
    tsCtx.lineTo(padding.left + plotW, limit98);
    tsCtx.stroke();
    tsCtx.setLineDash([]);
    tsCtx.fillStyle = '#ff9800';
    tsCtx.font = '10px sans-serif';
    tsCtx.textAlign = 'left';
    tsCtx.fillText('98°C 正常限值', padding.left + 5, limit98 - 3);

    const limit120 = padding.top + plotH - (120 - tempMin) / tempRange * plotH;
    if (limit120 > padding.top && limit120 < padding.top + plotH) {
      tsCtx.strokeStyle = 'rgba(244, 67, 54, 0.5)';
      tsCtx.lineWidth = 1;
      tsCtx.setLineDash([8, 4]);
      tsCtx.beginPath();
      tsCtx.moveTo(padding.left, limit120);
      tsCtx.lineTo(padding.left + plotW, limit120);
      tsCtx.stroke();
      tsCtx.setLineDash([]);
      tsCtx.fillStyle = '#f44336';
      tsCtx.font = '10px sans-serif';
      tsCtx.textAlign = 'left';
      tsCtx.fillText('120°C 紧急限值', padding.left + 5, limit120 - 3);
    }
  }

  function initOilFlowParticles() {
    state.oilFlowParticles = [];
    const channels = [
      { x: CORE_X - 39, dir: 1 },
      { x: CORE_X + 39, dir: 1 },
      { x: CORE_X - 90, dir: -1 },
      { x: CORE_X + 90, dir: -1 },
    ];
    for (let i = 0; i < 30; i++) {
      const ch = channels[Math.floor(Math.random() * channels.length)];
      const y = CORE_TOP + Math.random() * (CORE_BOTTOM - CORE_TOP);
      state.oilFlowParticles.push({
        x: ch.x + (Math.random() - 0.5) * 15,
        y: y,
        vy: ch.dir * (0.5 + Math.random() * 1.2),
        r: 1.5 + Math.random() * 2,
        channel: ch,
        opacity: 0.3 + Math.random() * 0.4,
      });
    }
  }

  function updateOilFlowParticles() {
    for (const p of state.oilFlowParticles) {
      const baseSpeed = state.mode === 'OFAF' ? 2 : state.mode === 'ONAF' ? 1.2 : 0.7;
      const viscEffect = state.viscosityCorr;
      const segmentIdx = Math.floor((p.y - CORE_TOP) / (CORE_BOTTOM - CORE_TOP) * N_SEGMENTS);
      const segIdx = Math.max(0, Math.min(N_SEGMENTS, segmentIdx));
      const flowFactor = state.flowRates[segIdx] || 1;
      const blockageEffect = state.blockage && 
        segIdx >= state.blockage.startSeg && 
        segIdx <= state.blockage.endSeg ? 
        (1 - state.blockage.severity * 0.8) : 1;

      p.vy = p.channel.dir * baseSpeed * viscEffect * flowFactor * blockageEffect;
      p.y += p.vy;

      if (p.channel.dir > 0 && p.y > CORE_BOTTOM) {
        p.y = CORE_TOP;
        p.x = p.channel.x + (Math.random() - 0.5) * 15;
      } else if (p.channel.dir < 0 && p.y < CORE_TOP) {
        p.y = CORE_BOTTOM;
        p.x = p.channel.x + (Math.random() - 0.5) * 15;
      }
    }
  }

  function drawOilFlowParticles() {
    for (const p of state.oilFlowParticles) {
      const speedRatio = Math.abs(p.vy) / 2;
      const color = speedRatio > 1.5 ? '#81d4fa' : speedRatio > 0.5 ? '#4fc3f7' : '#29b6f6';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = color.replace(')', `, ${p.opacity})`).replace('rgb', 'rgba');
      ctx.fill();
    }
  }

  function updateTimeSeries() {
    state.timeSeriesData.push({
      simTime: state.simTime,
      realTime: Date.now(),
      hotSpot: state.hotSpot,
      topOil: state.topOil,
      avgWinding: state.avgWinding,
      load: state.load,
      viscosityCorr: state.viscosityCorr,
    });
    if (state.timeSeriesData.length > MAX_TS_POINTS) {
      state.timeSeriesData.shift();
    }
  }

  function switchTab(tabName) {
    state.activeTab = tabName;
    document.querySelectorAll('.tab').forEach(t => {
      t.classList.toggle('active', t.dataset.tab === tabName);
    });
    document.querySelectorAll('.tab-content').forEach(c => {
      c.classList.toggle('active', c.dataset.tab === tabName);
    });
    drawAll();
  }

  function drawAll() {
    if (state.activeTab === 'winding') {
      draw();
    } else if (state.activeTab === 'heatmap') {
      drawHeatmap();
    } else if (state.activeTab === 'timeseries') {
      drawTimeSeries();
    }
  }

  function tick() {
    if (!state.running) return;

    const realDt = 1 / 60;
    const simSpeed = state.maxSimTime / 30;
    const simDt = realDt * simSpeed;
    state.simTime += simDt;

    for (let i = 0; i < 3; i++) {
      stepThermal(simDt / 3);
    }

    for (let i = state.bubbles.length - 1; i >= 0; i--) {
      const b = state.bubbles[i];
      b.y += b.vy;
      b.life -= 0.01;
      if (b.y < CORE_TOP - 10 || b.life <= 0) state.bubbles.splice(i, 1);
    }

    updateOilFlowParticles();

    if (state.timeSeriesData.length === 0 || 
        state.simTime - state.timeSeriesData[state.timeSeriesData.length - 1].simTime >= 2) {
      updateTimeSeries();
    }

    state.snapTimer += simDt;
    if (state.snapTimer >= 5) {
      state.snapTimer = 0;
      saveSnapshot(false);
    }

    if (state.simTime >= state.maxSimTime) {
      state.running = false;
    }

    updateUI();
    drawAll();
    requestAnimationFrame(tick);
  }

  async function saveSnapshot(silent) {
    const snap = {
      profile_id: null,
      ambient_temp: state.amb,
      load_factor: state.load,
      top_oil_temp: state.topOil,
      avg_winding_temp: state.avgWinding,
      hot_spot_temp: state.hotSpot,
      hot_spot_pos: state.hotSpotPos,
      aging_rate: agingRate(state.hotSpot),
      viscosity_corr: state.viscosityCorr,
      winding_temps: state.windingTemps,
      oil_temps: state.oilTemps,
      flow_rates: state.flowRates,
      blockage: state.blockage,
    };
    try {
      await fetch('/api/snapshots', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(snap)
      });
      if (!silent) loadSnapshots();
    } catch (e) {
      console.warn('快照保存失败', e);
    }
  }

  async function loadProfiles() {
    try {
      const res = await fetch('/api/profiles');
      state.profiles = await res.json();
      renderProfiles();
    } catch (e) { console.warn(e); }
  }

  async function loadSnapshots() {
    try {
      const res = await fetch('/api/snapshots');
      state.snapshots = await res.json();
      renderSnapshots();
    } catch (e) { console.warn(e); }
  }

  function renderProfiles() {
    const ul = $('profile-list');
    ul.innerHTML = '';
    state.profiles.forEach(p => {
      const li = document.createElement('li');
      li.innerHTML = `<span>${p.name} <small style="color:#6c7e92">${Math.round(p.load_factor*100)}% / ${p.ambient_temp}°C</small></span><span class="del">×</span>`;
      li.querySelector('span').onclick = () => {
        $('load').value = p.load_factor * 100;
        $('amb').value = p.ambient_temp;
        state.load = p.load_factor;
        state.amb = p.ambient_temp;
        if (state.network) {
          state.network.setLoadFactor(state.load);
          state.network.setAmbientTemp(state.amb);
        }
        updateUI();
      };
      li.querySelector('.del').onclick = async (e) => {
        e.stopPropagation();
        await fetch(`/api/profiles/${p.id}`, { method: 'DELETE' });
        loadProfiles();
      };
      ul.appendChild(li);
    });
  }

  function renderSnapshots() {
    const tbody = $('snap-table').querySelector('tbody');
    tbody.innerHTML = '';
    state.snapshots.slice(0, 30).forEach(s => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${s.timestamp.slice(11,19)}</td>
        <td>${Math.round(s.load_factor*100)}%</td>
        <td>${s.ambient_temp.toFixed(0)}</td>
        <td style="color:#ff7043">${s.hot_spot_temp.toFixed(1)}</td>
        <td>${s.hot_spot_pos ? Math.round(s.hot_spot_pos * 100) + '%' : '-'}</td>
        <td><button class="btn-view" data-id="${s.id}">查看</button></td>`;
      tr.querySelector('.btn-view').onclick = () => viewSnapshot(s.id);
      tbody.appendChild(tr);
    });
  }

  async function viewSnapshot(id) {
    try {
      const res = await fetch(`/api/snapshots/${id}/heatmap`);
      const data = await res.json();
      showModal(`
        <h3>快照 #${id} 温度剖面详情</h3>
        <p><strong>时间:</strong> ${data.timestamp}</p>
        <p><strong>负载:</strong> ${Math.round(data.load_factor * 100)}%, <strong>热点:</strong> ${data.hot_spot_temp.toFixed(1)}°C @ ${Math.round(data.hot_spot_pos * 100)}%</p>
        <p><strong>温度范围:</strong> ${data.temp_min.toFixed(1)}°C ~ ${data.temp_max.toFixed(1)}°C</p>
        <h4>绕组温度剖面 (沿高度方向):</h4>
        <div style="max-height: 200px; overflow-y: auto; background: #0a1a2d; padding: 10px; border-radius: 4px;">
          <table style="width:100%; font-size: 12px;">
            <thead><tr><th>位置</th><th>绕组温度</th><th>油温</th><th>流量</th></tr></thead>
            <tbody>
              ${data.winding_temps.map((t, i) => `
                <tr>
                  <td>${Math.round(i / (data.winding_temps.length - 1) * 100)}%</td>
                  <td style="color: ${t > 98 ? '#ff7043' : '#81d4fa'}">${t.toFixed(1)}°C</td>
                  <td>${(data.oil_temps[i] || 0).toFixed(1)}°C</td>
                  <td>${(data.flow_rates[i] || 0).toFixed(2)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `);
    } catch (e) {
      console.error('查看快照失败', e);
    }
  }

  function showModal(content) {
    $('modal-body').innerHTML = content;
    $('modal').classList.remove('hidden');
  }

  function hideModal() {
    $('modal').classList.add('hidden');
  }

  async function showLoadGuide() {
    try {
      const res = await fetch(`/api/load-guide?hot_spot_temp=${state.hotSpot}&top_oil_temp=${state.topOil}&load_factor=${state.load}&ambient_temp=${state.amb}`);
      const guide = await res.json();
      
      const riskColor = guide.risk_assessment.hot_spot_risk === 'low' ? '#4caf50' : 
                       guide.risk_assessment.hot_spot_risk === 'medium' ? '#ff9800' : '#f44336';
      
      showModal(`
        <h3>📋 变压器负荷管理指南</h3>
        <div style="display: grid; gap: 15px;">
          <div style="background: #0a1a2d; padding: 15px; border-radius: 8px;">
            <h4 style="margin-top: 0; color: #81d4fa;">当前运行状态</h4>
            <p>热点温度: <strong>${guide.current_state.hot_spot_temp.toFixed(1)}°C</strong></p>
            <p>顶层油温: <strong>${guide.current_state.top_oil_temp.toFixed(1)}°C</strong></p>
            <p>负载率: <strong>${Math.round(guide.current_state.load_factor * 100)}%</strong></p>
            <p>环境温度: <strong>${guide.current_state.ambient_temp.toFixed(1)}°C</strong></p>
          </div>
          
          <div style="background: #0a1a2d; padding: 15px; border-radius: 8px;">
            <h4 style="margin-top: 0; color: #ffca28;">热极限值</h4>
            <p>正常热点限值: <strong>${guide.thermal_limits.normal_hot_spot}°C</strong></p>
            <p>紧急热点限值: <strong>${guide.thermal_limits.emergency_hot_spot}°C</strong></p>
            <p>正常顶油限值: <strong>${guide.thermal_limits.normal_top_oil}°C</strong></p>
          </div>
          
          <div style="background: #0a1a2d; padding: 15px; border-radius: 8px;">
            <h4 style="margin-top: 0; color: ${riskColor};">风险评估</h4>
            <p>热点风险等级: <strong style="color: ${riskColor};">${{low: '低', medium: '中', high: '高'}[guide.risk_assessment.hot_spot_risk]}</strong></p>
            <p>绝缘老化率: <strong>${guide.risk_assessment.aging_rate.toFixed(2)}×</strong></p>
            <p style="font-size: 18px; font-weight: bold; color: ${riskColor};">
              建议: ${guide.risk_assessment.recommendation}
            </p>
          </div>
          
          <div style="background: #0a1a2d; padding: 15px; border-radius: 8px;">
            <h4 style="margin-top: 0; color: #4caf50;">负载能力</h4>
            <p>最大可持续负载: <strong>${Math.round(guide.load_capability.max_sustainable_load * 100)}%</strong></p>
            <p>允许紧急运行时长: <strong>${guide.load_capability.emergency_duration_hours.toFixed(1)}小时</strong></p>
          </div>
          
          <div style="background: #0a1a2d; padding: 15px; border-radius: 8px;">
            <h4 style="margin-top: 0; color: #29b6f6;">冷却状态</h4>
            <p>油粘度修正系数: <strong>${guide.cooling_status.viscosity_correction.toFixed(3)}×</strong></p>
            <p>冷却效果评价: <strong>${guide.cooling_status.cooling_effectiveness}</strong></p>
          </div>
        </div>
      `);
    } catch (e) {
      console.error('获取负荷指南失败', e);
    }
  }

  async function checkStatus() {
    try {
      const res = await fetch('/api/health');
      const j = await res.json();
      if (j.ok) {
        $('status-dot').className = 'dot on';
        $('status-text').textContent = '后端已连接';
      }
    } catch {
      $('status-dot').className = 'dot off';
      $('status-text').textContent = '后端未连接';
    }
  }

  function reset() {
    state.t = 0;
    state.simTime = 0;
    state.topOil = state.amb;
    state.avgWinding = state.amb;
    state.hotSpot = state.amb;
    state.hotSpotPos = 0.5;
    state.lifeLoss = 0;
    state.bubbles = [];
    state.snapTimer = 0;
    state.viscosityCorr = 1.0;
    state.timeSeriesData = [];
    for (let i = 0; i <= N_SEGMENTS; i++) {
      state.windingTemps[i] = state.amb;
      state.oilTemps[i] = state.amb;
      state.flowRates[i] = 1.0;
    }
    if (state.network) state.network.reset(state.amb);
    initOilFlowParticles();
    updateUI();
    drawAll();
  }

  function bind() {
    $('load').addEventListener('input', e => {
      state.load = Number(e.target.value) / 100;
      if (state.network) state.network.setLoadFactor(state.load);
      updateUI();
      if (state.activeTab === 'heatmap') drawHeatmap();
    });
    $('amb').addEventListener('input', e => {
      state.amb = Number(e.target.value);
      if (state.network) state.network.setAmbientTemp(state.amb);
      updateUI();
      if (state.activeTab === 'heatmap') drawHeatmap();
    });
    $('oil-mode').addEventListener('change', e => {
      state.mode = e.target.value;
      if (state.network) state.network.setMode(state.mode);
    });
    $('duration').addEventListener('change', e => {
      state.maxSimTime = Number(e.target.value) || 600;
    });
    $('blockage-severity').addEventListener('input', e => {
      $('blockage-val').textContent = e.target.value;
    });
    $('btn-start').addEventListener('click', () => {
      if (!state.running) {
        state.running = true;
        if (state.timeSeriesData.length === 0) updateTimeSeries();
        requestAnimationFrame(tick);
      }
    });
    $('btn-stop').addEventListener('click', () => {
      state.running = false;
    });
    $('btn-save').addEventListener('click', () => saveSnapshot(true));
    $('btn-load-guide').addEventListener('click', showLoadGuide);
    $('btn-save-profile').addEventListener('click', async () => {
      const name = $('profile-name').value.trim();
      if (!name) return alert('请输入档案名称');
      await fetch('/api/profiles', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, load_factor: state.load, ambient_temp: state.amb })
      });
      $('profile-name').value = '';
      loadProfiles();
    });

    $('btn-blockage-on').addEventListener('click', () => {
      const startSeg = parseInt($('blockage-start').value) || 8;
      const endSeg = parseInt($('blockage-end').value) || 12;
      const severity = parseFloat($('blockage-severity').value) / 100 || 0.7;
      state.blockage = {
        startSeg: Math.max(0, Math.min(N_SEGMENTS, startSeg)),
        endSeg: Math.max(0, Math.min(N_SEGMENTS, endSeg)),
        severity: Math.max(0, Math.min(1, severity)),
      };
      updateUI();
      drawAll();
    });
    $('btn-blockage-off').addEventListener('click', () => {
      state.blockage = null;
      if (state.network) state.network.clearBlockages();
      updateUI();
      drawAll();
    });

    document.querySelectorAll('.tab').forEach(tab => {
      tab.addEventListener('click', () => switchTab(tab.dataset.tab));
    });

    document.querySelector('.modal .close').addEventListener('click', hideModal);
    $('modal').addEventListener('click', e => {
      if (e.target.id === 'modal') hideModal();
    });
  }

  async function init() {
    bind();
    initNetwork();
    initOilFlowParticles();
    reset();
    updateUI();
    drawAll();
    await checkStatus();
    loadProfiles();
    loadSnapshots();
    setInterval(checkStatus, 5000);
    setInterval(loadSnapshots, 10000);
  }

  init();
})();
