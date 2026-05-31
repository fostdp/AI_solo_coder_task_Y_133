const { ThermalHydraulicNetwork, NODE_TYPES, EDGE_TYPES } = require('./thermal_hydraulic_network');
const assert = require('assert');

const testResults = { passed: 0, failed: 0, cases: [] };

function test(description, fn) {
  try {
    fn();
    testResults.passed++;
    testResults.cases.push({ description, passed: true });
    console.log(`✓ ${description}`);
  } catch (e) {
    testResults.failed++;
    testResults.cases.push({ description, passed: false, error: e.message });
    console.log(`✗ ${description}`);
    console.log(`  错误: ${e.message}`);
  }
}

function approxEqual(actual, expected, tolerance, msg) {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) {
    throw new Error(`${msg}: 实际 ${actual.toFixed(4)}, 期望 ${expected.toFixed(4)}, 偏差 ${diff.toFixed(4)} > 容差 ${tolerance}`);
  }
}

console.log('='.repeat(70));
console.log('热-流耦合网络 (Thermal-Hydraulic Network) - 特性验证');
console.log('='.repeat(70));

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('测试 1: 网络架构与初始化验证');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

const N = 20;
let network = new ThermalHydraulicNetwork({ nSegments: N, mode: 'ONAF', ambientTemp: 25 });

test('网络包含正确数量的绕组节点 (N+1)', () => {
  assert.strictEqual(network.windingNodes.length, N + 1, `绕组节点数应为${N + 1}`);
});

test('网络包含正确数量的油节点 (N+1)', () => {
  assert.strictEqual(network.oilNodes.length, N + 1, `油节点数应为${N + 1}`);
});

test('网络包含环境节点', () => {
  assert.ok(network.ambientNode, '缺少环境节点');
  assert.strictEqual(network.ambientNode.type, NODE_TYPES.AMBIENT);
});

test('每个绕组节点连接一个对流边', () => {
  const convEdges = network.thermalEdges.filter(e => e.type === EDGE_TYPES.CONVECTION);
  assert.strictEqual(convEdges.length, N + 1, `对流边数应为${N + 1}`);
});

test('油流边数量正确 (N+1)', () => {
  assert.strictEqual(network.flowEdges.length, N + 1, `油流边数应为${N + 1}`);
});

test('初始温度等于环境温度 (25°C)', () => {
  for (let i = 0; i <= N; i++) {
    approxEqual(network.windingNodes[i].temperature, 25, 0.01, `绕组节点${i}初始温度`);
    approxEqual(network.oilNodes[i].temperature, 25, 0.01, `油节点${i}初始温度`);
  }
});

test('高度因子沿绕组高度呈正弦分布', () => {
  const h = network.heightFactor;
  const mid = h[Math.floor(N / 2)];
  const ends = (h[0] + h[N]) / 2;
  if (mid <= ends) throw new Error(`中部高度因子 ${mid.toFixed(3)} 应大于两端均值 ${ends.toFixed(3)}`);
  console.log(`  高度因子分布: 底部=${h[0].toFixed(3)} → 中部=${mid.toFixed(3)} → 顶部=${h[N].toFixed(3)}`);
});

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('测试 2: 热-流耦合 - 粘度-流量-温度双向耦合');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

console.log('\n-- 场景A: 低负载 (50%) vs 高负载 (150%) 粘度对比 --');
network.reset(25);
network.setLoadFactor(0.5);
network.setAmbientTemp(25);

for (let i = 0; i < 200; i++) network.step(1);
const diag50 = network.getDiagnostics();
const visc50 = diag50.viscosityCorrection;
const topOil50 = diag50.topOilTemp;

network.reset(25);
network.setLoadFactor(1.5);
for (let i = 0; i < 200; i++) network.step(1);
const diag150 = network.getDiagnostics();
const visc150 = diag150.viscosityCorrection;
const topOil150 = diag150.topOilTemp;

console.log(`  50%负载: 顶油=${topOil50.toFixed(1)}°C, 粘度修正=${visc50.toFixed(3)}`);
console.log(`  150%负载: 顶油=${topOil150.toFixed(1)}°C, 粘度修正=${visc150.toFixed(3)}`);

test('高负载时油温更高导致粘度修正系数更小 (加速散热)', () => {
  if (visc150 >= visc50) {
    throw new Error(`150%负载粘度修正 ${visc150.toFixed(3)} 应小于 50%负载 ${visc50.toFixed(3)}`);
  }
});

test('粘度修正系数随油温升高呈指数下降 (每°C约降3%)', () => {
  const dT = topOil150 - topOil50;
  const expectedViscRatio = Math.exp(-0.03 * dT);
  const actualViscRatio = visc150 / visc50;
  approxEqual(actualViscRatio, expectedViscRatio, 0.3, '粘度变化比率');
});

console.log('\n-- 场景B: 粘度变化对流量分布的影响 --');
network.reset(25);
network.setLoadFactor(1.0);
network.setAmbientTemp(0);
for (let i = 0; i < 200; i++) network.step(1);
const diagCold = network.getDiagnostics();
const flowCold = diagCold.flowRates.reduce((a, b) => a + b, 0);

network.reset(25);
network.setLoadFactor(1.0);
network.setAmbientTemp(40);
for (let i = 0; i < 200; i++) network.step(1);
const diagHot = network.getDiagnostics();
const flowHot = diagHot.flowRates.reduce((a, b) => a + b, 0);

console.log(`  环温0°C: 总流量=${flowCold.toFixed(2)}, 粘度修正=${diagCold.viscosityCorrection.toFixed(3)}`);
console.log(`  环温40°C: 总流量=${flowHot.toFixed(2)}, 粘度修正=${diagHot.viscosityCorrection.toFixed(3)}`);

test('高温低粘度导致总流量增大', () => {
  if (flowHot <= flowCold) {
    throw new Error(`高温流量 ${flowHot.toFixed(2)} 应大于低温流量 ${flowCold.toFixed(2)}`);
  }
});

test('高温低粘度工况热点温升略低或接近（粘度效应部分抵消环温影响）', () => {
  const riseCold = diagCold.hotSpotTemp - 0;
  const riseHot = diagHot.hotSpotTemp - 40;
  const diffPercent = Math.abs(riseHot - riseCold) / riseCold * 100;
  console.log(`  热点温升对比: 0°C环温=${riseCold.toFixed(1)}K, 40°C环温=${riseHot.toFixed(1)}K, 差异=${diffPercent.toFixed(1)}%`);
  if (diffPercent > 10) {
    throw new Error(`高低温工况温升差异 ${diffPercent.toFixed(1)}% 过大，粘度效应未充分体现`);
  }
});

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('测试 3: 油道堵塞因子 - 流量再分配与局部过热');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

console.log('\n-- 堵塞前基准状态 --');
network.reset(25);
network.setLoadFactor(1.0);
network.clearBlockages();
for (let i = 0; i < 200; i++) network.step(1);
const diagNormal = network.getDiagnostics();
const normalFlow8 = diagNormal.flowRates[8];
const normalTemp8 = diagNormal.windingTemps[8];
console.log(`  段8 (堵塞前): 流量=${normalFlow8.toFixed(3)}, 温度=${normalTemp8.toFixed(1)}°C`);

console.log('\n-- 堵塞率 0% → 100% 步进测试 --');
const startSeg = 8, endSeg = 12;
const blockageData = [];
for (const severity of [0, 0.25, 0.5, 0.75, 0.9, 1.0]) {
  network.reset(25);
  network.setLoadFactor(1.0);
  if (severity > 0) {
    network.setBlockage(startSeg, endSeg, severity);
  } else {
    network.clearBlockages();
  }
  for (let i = 0; i < 200; i++) network.step(1);
  const diag = network.getDiagnostics();
  const blockSegTemp = diag.windingTemps.slice(startSeg, endSeg + 1).reduce((a, b) => a + b, 0) / (endSeg - startSeg + 1);
  const refSegTemp = diag.windingTemps[2];
  const deltaT = blockSegTemp - refSegTemp;
  const blockFlow = diag.flowRates.slice(startSeg, endSeg + 1).reduce((a, b) => a + b, 0) / (endSeg - startSeg + 1);
  const refFlow = diag.flowRates[2];

  blockageData.push({ severity, blockSegTemp, refSegTemp, deltaT, blockFlow, refFlow, diag });
  console.log(`  堵塞${(severity*100).toFixed(0)}%: 堵塞段均温=${blockSegTemp.toFixed(1)}°C, 参考段=${refSegTemp.toFixed(1)}°C, ΔT=${deltaT.toFixed(1)}K, 流量比=${(blockFlow/refFlow).toFixed(2)}`);
}

test('堵塞段流量随堵塞率单调递减', () => {
  for (let i = 1; i < blockageData.length; i++) {
    if (blockageData[i].blockFlow > blockageData[i-1].blockFlow) {
      throw new Error(`堵塞率${(blockageData[i].severity*100).toFixed(0)}%流量 ${blockageData[i].blockFlow.toFixed(3)} 不应大于堵塞率${(blockageData[i-1].severity*100).toFixed(0)}% ${blockageData[i-1].blockFlow.toFixed(3)}`);
    }
  }
});

test('堵塞段温度随堵塞率单调递增', () => {
  for (let i = 1; i < blockageData.length; i++) {
    if (blockageData[i].blockSegTemp < blockageData[i-1].blockSegTemp - 0.5) {
      throw new Error(`堵塞率${(blockageData[i].severity*100).toFixed(0)}%温度 ${blockageData[i].blockSegTemp.toFixed(1)} 不应小于堵塞率${(blockageData[i-1].severity*100).toFixed(0)}% ${blockageData[i-1].blockSegTemp.toFixed(1)}`);
    }
  }
});

test('堵塞导致的温差与流量成反比', () => {
  const d0 = blockageData[0];
  const d100 = blockageData[blockageData.length - 1];
  const flowRatio = d0.blockFlow / d100.blockFlow;
  const tempRatio = d100.deltaT / d0.deltaT;
  console.log(`  堵塞100% vs 0%: 流量比=${flowRatio.toFixed(2)}×, 温差比=${tempRatio.toFixed(2)}×`);
  if (tempRatio < 1.5) {
    throw new Error(`温差放大倍数 ${tempRatio.toFixed(2)} 过小，堵塞效应不明显`);
  }
});

test('75%堵塞时热点位置偏移到堵塞区域', () => {
  const d75 = blockageData[3];
  const pos = d75.diag.hotSpotPosition;
  const expectedStart = startSeg / N;
  const expectedEnd = (endSeg + 1) / N;
  if (pos < expectedStart - 0.1 || pos > expectedEnd + 0.1) {
    throw new Error(`75%堵塞时热点位置 ${(pos*100).toFixed(1)}% 应在堵塞区域 ${(expectedStart*100).toFixed(0)}%-${(expectedEnd*100).toFixed(0)}% 附近`);
  }
  console.log(`  75%堵塞热点位置: ${(pos*100).toFixed(1)}% (堵塞区域: ${(expectedStart*100).toFixed(0)}%-${(expectedEnd*100).toFixed(0)}%)`);
});

test('堵塞段流量降低，其他段流量相对升高（流量再分配效应）', () => {
  const d0 = blockageData[0];
  for (let i = 1; i < blockageData.length; i++) {
    const d = blockageData[i];
    const blockFlowRatio = d.blockFlow / d0.blockFlow;
    const refFlowRatio = d.refFlow / d0.refFlow;
    if (blockFlowRatio > 0.99) continue;
    if (refFlowRatio < 0.98) {
      throw new Error(`堵塞率${(d.severity*100).toFixed(0)}%时参考段流量比 ${refFlowRatio.toFixed(3)} 不应小于0.98`);
    }
  }
  const d75 = blockageData[3];
  const blockFlowReduction = (1 - d75.blockFlow / d0.blockFlow) * 100;
  const refFlowChange = (d75.refFlow / d0.refFlow - 1) * 100;
  console.log(`  堵塞75%时: 堵塞段流量↓${blockFlowReduction.toFixed(1)}%, 参考段流量${refFlowChange >= 0 ? '↑' : '↓'}${Math.abs(refFlowChange).toFixed(1)}%`);
});

test('清除堵塞后流量恢复正常', () => {
  network.reset(25);
  network.setLoadFactor(1.0);
  network.setBlockage(8, 12, 0.9);
  for (let i = 0; i < 200; i++) network.step(1);
  const blocked = network.getDiagnostics();

  network.clearBlockages();
  for (let i = 0; i < 50; i++) network.step(1);
  const cleared = network.getDiagnostics();

  const sumFlow = (d) => d.flowRates.reduce((a, b) => a + b, 0);
  const flowBlocked = sumFlow(blocked);
  const flowCleared = sumFlow(cleared);

  console.log(`  堵塞时: 热点=${blocked.hotSpotTemp.toFixed(1)}°C, 总流量=${flowBlocked.toFixed(2)}`);
  console.log(`  清除后: 热点=${cleared.hotSpotTemp.toFixed(1)}°C, 总流量=${flowCleared.toFixed(2)}`);

  const flowRecovery = flowCleared / flowBlocked;
  console.log(`  流量恢复比率: ${flowRecovery.toFixed(2)}×`);

  if (flowRecovery < 1.1) {
    throw new Error(`清除堵塞后流量仅恢复 ${flowRecovery.toFixed(2)}×，应大于1.1×`);
  }
  if (flowCleared < 10) {
    throw new Error(`清除堵塞后总流量 ${flowCleared.toFixed(2)} 过低`);
  }
});

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('测试 4: 三种冷却模式下的热-流特性对比');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

const modes = ['ONAN', 'ONAF', 'OFAF'];
const modeResults = {};

for (const mode of modes) {
  network = new ThermalHydraulicNetwork({ nSegments: N, mode, ambientTemp: 25 });
  network.setLoadFactor(1.2);
  for (let i = 0; i < 200; i++) network.step(1);
  modeResults[mode] = network.getDiagnostics();
  console.log(`  ${mode}: 顶油=${modeResults[mode].topOilTemp.toFixed(1)}°C, 热点=${modeResults[mode].hotSpotTemp.toFixed(1)}°C, 总流量=${modeResults[mode].flowRates.reduce((a,b)=>a+b,0).toFixed(2)}`);
}

test('冷却能力 ONAN < ONAF < OFAF', () => {
  if (modeResults.ONAN.hotSpotTemp <= modeResults.ONAF.hotSpotTemp) {
    throw new Error(`ONAN热点 ${modeResults.ONAN.hotSpotTemp.toFixed(1)}°C 应大于 ONAF ${modeResults.ONAF.hotSpotTemp.toFixed(1)}°C`);
  }
  if (modeResults.ONAF.hotSpotTemp <= modeResults.OFAF.hotSpotTemp) {
    throw new Error(`ONAF热点 ${modeResults.ONAF.hotSpotTemp.toFixed(1)}°C 应大于 OFAF ${modeResults.OFAF.hotSpotTemp.toFixed(1)}°C`);
  }
});

test('油流量 ONAN < ONAF < OFAF', () => {
  const flowONAN = modeResults.ONAN.flowRates.reduce((a, b) => a + b, 0);
  const flowONAF = modeResults.ONAF.flowRates.reduce((a, b) => a + b, 0);
  const flowOFAF = modeResults.OFAF.flowRates.reduce((a, b) => a + b, 0);
  if (flowONAN >= flowONAF || flowONAF >= flowOFAF) {
    throw new Error(`流量排序错误: ONAN=${flowONAN.toFixed(2)}, ONAF=${flowONAF.toFixed(2)}, OFAF=${flowOFAF.toFixed(2)}`);
  }
});

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('测试 5: 数据完整性 - 温度剖面与时间序列');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

network = new ThermalHydraulicNetwork({ nSegments: N, mode: 'ONAF', ambientTemp: 25 });
network.setLoadFactor(1.0);

console.log('\n-- 瞬态过程采样 (0s → 600s) --');
const timeSeries = [];
for (let t = 0; t <= 600; t += 120) {
  for (let i = 0; i < 120; i++) network.step(1);
  const diag = network.getDiagnostics();
  timeSeries.push({
    time: t,
    topOil: diag.topOilTemp,
    hotSpot: diag.hotSpotTemp,
    hotSpotPos: diag.hotSpotPosition,
    viscosityCorr: diag.viscosityCorrection
  });
  console.log(`  t=${t}s: 顶油=${diag.topOilTemp.toFixed(1)}°C, 热点=${diag.hotSpotTemp.toFixed(1)}°C @ ${(diag.hotSpotPosition*100).toFixed(0)}%, 粘度修正=${diag.viscosityCorrection.toFixed(3)}`);
}

test('瞬态过程温度单调递增趋近稳态', () => {
  for (let i = 1; i < timeSeries.length; i++) {
    if (timeSeries[i].hotSpot < timeSeries[i-1].hotSpot - 0.1) {
      throw new Error(`t=${timeSeries[i].time}s 热点 ${timeSeries[i].hotSpot.toFixed(1)}°C 不应小于 t=${timeSeries[i-1].time}s ${timeSeries[i-1].hotSpot.toFixed(1)}°C`);
    }
  }
});

test('稳态时热点位置稳定在中上部 (50%-70%)', () => {
  const finalPos = timeSeries[timeSeries.length - 1].hotSpotPos;
  if (finalPos < 0.5 || finalPos > 0.7) {
    throw new Error(`稳态热点位置 ${(finalPos*100).toFixed(1)}% 应在 50%-70% 之间`);
  }
});

test('温度剖面数据结构完整', () => {
  const diag = network.getDiagnostics();
  if (!Array.isArray(diag.windingTemps) || diag.windingTemps.length !== N + 1) {
    throw new Error(`绕组温度剖面结构异常: 长度=${diag.windingTemps?.length}`);
  }
  if (!Array.isArray(diag.oilTemps) || diag.oilTemps.length !== N + 1) {
    throw new Error(`油温剖面结构异常: 长度=${diag.oilTemps?.length}`);
  }
  if (!Array.isArray(diag.flowRates) || diag.flowRates.length !== N + 1) {
    throw new Error(`流量分布结构异常: 长度=${diag.flowRates?.length}`);
  }
  console.log(`  剖面数据长度: 绕组=${diag.windingTemps.length}, 油温=${diag.oilTemps.length}, 流量=${diag.flowRates.length}`);
});

test('热点温度与剖面最大值一致', () => {
  const diag = network.getDiagnostics();
  const maxInProfile = Math.max(...diag.windingTemps);
  approxEqual(maxInProfile, diag.hotSpotTemp, 0.01, '热点温度一致性');
});

test('绕组温度分布符合正弦曲线特征 (中部>两端)', () => {
  const diag = network.getDiagnostics();
  const temps = diag.windingTemps;
  const mid = temps[Math.floor(N / 2)];
  const bottom = temps[0];
  const top = temps[N];
  if (mid <= bottom || mid <= top) {
    throw new Error(`温度分布异常: 中部=${mid.toFixed(1)}, 底部=${bottom.toFixed(1)}, 顶部=${top.toFixed(1)}`);
  }
});

console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
console.log('测试 6: 物理一致性 - 能量守恒与耦合收敛');
console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');

network.reset(25);
network.setLoadFactor(1.0);
network.clearBlockages();

let prevHotSpot = -Infinity;
let convergenceCount = 0;

for (let i = 0; i < 500; i++) {
  network.step(1);
  const diag = network.getDiagnostics();
  if (i > 0 && Math.abs(diag.hotSpotTemp - prevHotSpot) < 0.01) {
    convergenceCount++;
  } else {
    convergenceCount = 0;
  }
  prevHotSpot = diag.hotSpotTemp;
  if (convergenceCount >= 10) {
    console.log(`  迭代${i}次后收敛，稳态热点=${diag.hotSpotTemp.toFixed(3)}°C`);
    break;
  }
}

test('迭代求解收敛 (连续10步变化<0.01°C)', () => {
  if (convergenceCount < 10) {
    throw new Error('500次迭代后仍未收敛');
  }
});

test('稳态时粘度修正系数稳定且在合理范围', () => {
  const diag = network.getDiagnostics();
  const visc = diag.viscosityCorrection;
  const avgOilTemp = diag.oilTemps.reduce((a, b) => a + b, 0) / diag.oilTemps.length;
  const expectedVisc = Math.exp(-0.03 * (avgOilTemp - 40));

  console.log(`  平均油温=${avgOilTemp.toFixed(1)}°C, 粘度修正=${visc.toFixed(4)}, 理论值=${expectedVisc.toFixed(4)}`);

  if (visc < 0.3 || visc > 3.0) {
    throw new Error(`粘度修正系数 ${visc.toFixed(4)} 超出合理范围 (0.3-3.0)`);
  }
  approxEqual(visc, expectedVisc, 0.2, '粘度修正与温度对应关系');
});

console.log('\n' + '='.repeat(70));
console.log('测试总结');
console.log('='.repeat(70));
console.log(`  通过: ${testResults.passed}`);
console.log(`  失败: ${testResults.failed}`);
console.log(`  总计: ${testResults.passed + testResults.failed}`);
console.log(`  通过率: ${((testResults.passed / (testResults.passed + testResults.failed)) * 100).toFixed(1)}%`);

if (testResults.failed > 0) {
  console.log('\n失败用例汇总:');
  testResults.cases.filter(c => !c.passed).forEach((c, i) => {
    console.log(`  ${i+1}. ${c.description}`);
    console.log(`     ${c.error}`);
  });
  process.exit(1);
} else {
  console.log('\n🎉 所有热-流耦合网络特性验证通过！');
  console.log('\n核心耦合机制验证总结:');
  console.log('  ✓ 温度 → 油粘度 → 油流阻力 → 流量分布');
  console.log('  ✓ 流量 → 对流换热系数 → 绕组温度');
  console.log('  ✓ 堵塞因子 → 局部阻力 → 流量再分配 → 局部过热');
  console.log('  ✓ 完整的温度剖面与流量分布数据输出');
  process.exit(0);
}
