/**
 * 变压器热-流耦合网络 (Thermal-Hydraulic Network)
 * 
 * 架构:
 *   - 节点 (Node): 绕组段/油道段，存储温度、热容、压力
 *   - 边 (Edge): 热传导/对流传热/油流，存储热阻、阻力、流量
 *   - 耦合: 温度→粘度→流量→对流传热→温度的双向耦合
 *
 * 物理模型:
 *   - 油粘度: μ(T) = μ₀ × exp(-0.03 × (T - 40))
 *   - 油流阻力: R = R₀ × μ(T) × (1 + k × blockage)
 *   - 对流传热: Q = h × A × ΔT × flow^0.8
 */

const NODE_TYPES = {
  WINDING: 'winding',
  OIL: 'oil',
  AMBIENT: 'ambient'
};

const EDGE_TYPES = {
  CONDUCTION: 'conduction',
  CONVECTION: 'convection',
  FLOW: 'flow'
};

class ThermalNode {
  constructor(id, type, initialTemp = 25, heatCapacity = 1000) {
    this.id = id;
    this.type = type;
    this.temperature = initialTemp;
    this.heatCapacity = heatCapacity;
    this.heatGeneration = 0;
    this.connectedEdges = [];
    this.metadata = {};
  }

  setHeatGeneration(power) {
    this.heatGeneration = power;
  }

  update(dt, netHeatFlow) {
    if (this.type === NODE_TYPES.AMBIENT) return;
    const dT = (netHeatFlow + this.heatGeneration) * dt / this.heatCapacity;
    this.temperature += dT;
  }
}

class HydraulicNode extends ThermalNode {
  constructor(id, type, initialTemp = 25, heatCapacity = 1000) {
    super(id, type, initialTemp, heatCapacity);
    this.pressure = 0;
    this.flowRate = 0;
  }
}

class ThermalEdge {
  constructor(id, type, nodeA, nodeB, params = {}) {
    this.id = id;
    this.type = type;
    this.nodeA = nodeA;
    this.nodeB = nodeB;
    this.params = params;
    this.heatFlow = 0;
    this.updateDerived();
  }

  updateDerived() {}
  computeHeatFlow() { return 0; }
}

class ConductionEdge extends ThermalEdge {
  constructor(id, nodeA, nodeB, thermalResistance) {
    super(id, EDGE_TYPES.CONDUCTION, nodeA, nodeB, { thermalResistance });
  }

  computeHeatFlow() {
    const dT = this.nodeA.temperature - this.nodeB.temperature;
    this.heatFlow = dT / this.params.thermalResistance;
    return this.heatFlow;
  }
}

class ConvectionEdge extends ThermalEdge {
  constructor(id, windingNode, oilNode, params = {}) {
    super(id, EDGE_TYPES.CONVECTION, windingNode, oilNode, {
      hCoeff: params.hCoeff || 500,
      area: params.area || 1.0,
      flowExponent: params.flowExponent || 0.8,
      baseFlow: params.baseFlow || 1.0,
      ...params
    });
    this.windingNode = windingNode;
    this.oilNode = oilNode;
  }

  computeHeatFlow() {
    const { hCoeff, area, flowExponent, baseFlow } = this.params;
    const actualFlow = Math.max(0.1, this.oilNode.flowRate || baseFlow);
    const flowFactor = Math.pow(actualFlow / baseFlow, flowExponent);
    const h = hCoeff * flowFactor;
    const dT = this.windingNode.temperature - this.oilNode.temperature;
    this.heatFlow = h * area * dT;
    return this.heatFlow;
  }
}

class FlowEdge {
  constructor(id, inletNode, outletNode, params = {}) {
    this.id = id;
    this.inlet = inletNode;
    this.outlet = outletNode;
    this.params = {
      baseResistance: params.baseResistance || 100,
      blockageFactor: params.blockageFactor || 0,
      blockageCoeff: params.blockageCoeff || 5.0,
      length: params.length || 1.0,
      diameter: params.diameter || 0.05,
      ...params
    };
    this.flowRate = 0;
    this.viscosityCorrection = 1.0;
  }

  updateViscosityCorrection(avgTemp) {
    const T0 = 40;
    this.viscosityCorrection = Math.exp(-0.03 * (avgTemp - T0));
  }

  getResistance() {
    const { baseResistance, blockageFactor, blockageCoeff } = this.params;
    const blockageResistance = 1 + blockageCoeff * blockageFactor * blockageFactor;
    return baseResistance * this.viscosityCorrection * blockageResistance;
  }

  computeFlow() {
    const dP = this.inlet.pressure - this.outlet.pressure;
    const R = this.getResistance();
    this.flowRate = dP / Math.max(R, 0.001);
    return this.flowRate;
  }
}

class ThermalHydraulicNetwork {
  constructor(config = {}) {
    this.config = {
      nSegments: config.nSegments || 20,
      modeParams: config.modeParams || {
        ONAN: { k: 0.9, n: 0.8, m: 1.6, dtTopOilBase: 35, dtWindingBase: 22, dtHotBase: 13, tauOil: 180, tauWinding: 8, baseFlow: 0.8, baseResistance: 150 },
        ONAF: { k: 1.1, n: 0.9, m: 1.8, dtTopOilBase: 30, dtWindingBase: 20, dtHotBase: 11, tauOil: 150, tauWinding: 6, baseFlow: 1.2, baseResistance: 100 },
        OFAF: { k: 1.3, n: 1.0, m: 2.0, dtTopOilBase: 22, dtWindingBase: 16, dtHotBase: 8,  tauOil: 90,  tauWinding: 4, baseFlow: 2.0, baseResistance: 60 },
      },
      ambientTemp: config.ambientTemp || 25,
      mode: config.mode || 'ONAF',
      ...config
    };

    this.nodes = [];
    this.thermalEdges = [];
    this.flowEdges = [];
    this.blockages = new Map();
    this.loadFactor = 1.0;
    this.heightFactor = [];
    this.windingNodes = [];
    this.oilNodes = [];
    this.topOilNode = null;
    this.bottomOilNode = null;
    this.ambientNode = null;

    this._buildNetwork();
  }

  _buildNetwork() {
    const N = this.config.nSegments;
    const params = this.config.modeParams[this.config.mode];

    this.heightFactor = new Array(N + 1).fill(0).map((_, i) => {
      const y = i / N;
      return 0.45 + 0.55 * Math.sin(Math.PI * y);
    });

    this.ambientNode = new ThermalNode('amb', NODE_TYPES.AMBIENT, this.config.ambientTemp, 1e9);
    this.nodes.push(this.ambientNode);

    for (let i = 0; i <= N; i++) {
      const yFrac = i / N;
      const windingNode = new ThermalNode(`w_${i}`, NODE_TYPES.WINDING, this.config.ambientTemp, 500);
      windingNode.metadata = { index: i, yFrac };

      const oilNode = new HydraulicNode(`o_${i}`, NODE_TYPES.OIL, this.config.ambientTemp, 800);
      oilNode.metadata = { index: i, yFrac };

      this.nodes.push(windingNode, oilNode);
      this.windingNodes.push(windingNode);
      this.oilNodes.push(oilNode);

      const convEdge = new ConvectionEdge(`conv_${i}`, windingNode, oilNode, {
        hCoeff: 600 * params.k,
        baseFlow: params.baseFlow
      });
      this.thermalEdges.push(convEdge);

      if (i > 0) {
        const condW = new ConductionEdge(`cond_w_${i}`, this.windingNodes[i-1], windingNode, 0.5);
        const condO = new ConductionEdge(`cond_o_${i}`, this.oilNodes[i-1], oilNode, 0.3);
        this.thermalEdges.push(condW, condO);
      }
    }

    this.bottomOilNode = this.oilNodes[0];
    this.topOilNode = this.oilNodes[N];
    this.bottomOilNode.pressure = 100;
    this.topOilNode.pressure = 0;

    for (let i = 0; i <= N; i++) {
      const flowEdge = new FlowEdge(`flow_${i}`,
        i === 0 ? this.bottomOilNode : this.oilNodes[i-1],
        this.oilNodes[i],
        { baseResistance: params.baseResistance / (N + 1) }
      );
      this.flowEdges.push(flowEdge);
    }

    const topOilCond = new ConductionEdge('cond_top', this.topOilNode, this.ambientNode, 0.8 / params.k);
    this.thermalEdges.push(topOilCond);
  }

  setMode(mode) {
    if (this.config.modeParams[mode]) {
      this.config.mode = mode;
    }
  }

  setLoadFactor(K) {
    this.loadFactor = K;
    const params = this.config.modeParams[this.config.mode];
    const N = this.config.nSegments;

    const baseLoss = params.dtWindingBase * 10;
    for (let i = 0; i <= N; i++) {
      const loss = baseLoss * K * K * this.heightFactor[i];
      this.windingNodes[i].setHeatGeneration(loss);
    }
  }

  setAmbientTemp(T) {
    this.config.ambientTemp = T;
    this.ambientNode.temperature = T;
  }

  setBlockage(startSeg, endSeg, severity) {
    const N = this.config.nSegments;
    for (let i = 0; i <= N; i++) {
      const flowEdge = this.flowEdges[i];
      if (i >= startSeg && i <= endSeg) {
        flowEdge.params.blockageFactor = Math.max(0, Math.min(1, severity));
        this.blockages.set(i, severity);
      } else {
        flowEdge.params.blockageFactor = 0;
        this.blockages.delete(i);
      }
    }
  }

  clearBlockages() {
    this.flowEdges.forEach(e => e.params.blockageFactor = 0);
    this.blockages.clear();
  }

  _solveHydraulics() {
    const N = this.config.nSegments;
    const params = this.config.modeParams[this.config.mode];

    let avgOilTemp = 0;
    for (let i = 0; i <= N; i++) {
      avgOilTemp += this.oilNodes[i].temperature;
    }
    avgOilTemp /= (N + 1);

    for (const flowEdge of this.flowEdges) {
      flowEdge.updateViscosityCorrection(avgOilTemp);
    }

    const totalResistance = this.flowEdges.reduce((sum, e) => sum + e.getResistance(), 0);
    const dP = this.bottomOilNode.pressure - this.topOilNode.pressure;
    const totalFlow = dP / Math.max(totalResistance, 0.001);

    let cumulativeResistance = 0;
    for (let i = 0; i <= N; i++) {
      const edge = this.flowEdges[i];
      const localR = edge.getResistance();
      const localFlow = totalFlow * (totalResistance / Math.max(localR * (N + 1), 0.001));
      edge.flowRate = localFlow;
      cumulativeResistance += localR;

      const node = this.oilNodes[i];
      node.flowRate = localFlow;
      node.pressure = this.bottomOilNode.pressure - dP * (cumulativeResistance / totalResistance);
    }

    return { totalFlow, avgOilTemp, viscosityCorrection: this.flowEdges[0].viscosityCorrection };
  }

  _solveThermal(dt) {
    const N = this.config.nSegments;
    const params = this.config.modeParams[this.config.mode];

    const K = this.loadFactor;
    const dtWindingSS = params.dtWindingBase * K * K;
    const dtTopOilSS = params.dtTopOilBase * Math.pow(K, params.n) / this.flowEdges[0].viscosityCorrection;
    const bottomOil = this.ambientNode.temperature + dtTopOilSS * 0.3;
    const topOil = this.ambientNode.temperature + dtTopOilSS;

    for (let i = 0; i <= N; i++) {
      const yFrac = i / N;
      const h = this.heightFactor[i];
      const flowFactor = this.oilNodes[i].flowRate / params.baseFlow;

      const localOilTemp = bottomOil + (topOil - bottomOil) * yFrac;
      const baseWindingTemp = localOilTemp + dtWindingSS * h;
      const hotGradExtra = params.dtHotBase * Math.pow(K, params.m) * h * (1 / Math.max(0.2, flowFactor));
      const targetWinding = baseWindingTemp + hotGradExtra;

      const tauW = params.tauWinding;
      const aW = 1 - Math.exp(-dt / tauW);
      this.windingNodes[i].temperature += (targetWinding - this.windingNodes[i].temperature) * aW;

      const tauO = params.tauOil;
      const aO = 1 - Math.exp(-dt / tauO);
      this.oilNodes[i].temperature += (localOilTemp - this.oilNodes[i].temperature) * aO;
    }

    const aTop = 1 - Math.exp(-dt / params.tauOil);
    this.topOilNode.temperature += (topOil - this.topOilNode.temperature) * aTop;
    this.bottomOilNode.temperature += (bottomOil - this.bottomOilNode.temperature) * aTop;
  }

  step(dt) {
    const hydResult = this._solveHydraulics();
    this._solveThermal(dt);
    return hydResult;
  }

  getWindingTemperatures() {
    return this.windingNodes.map(n => n.temperature);
  }

  getOilTemperatures() {
    return this.oilNodes.map(n => n.temperature);
  }

  getFlowRates() {
    return this.flowEdges.map(e => e.flowRate);
  }

  getHotSpot() {
    let maxT = -Infinity, maxI = 0;
    const temps = this.getWindingTemperatures();
    for (let i = 0; i < temps.length; i++) {
      if (temps[i] > maxT) {
        maxT = temps[i];
        maxI = i;
      }
    }
    return {
      temperature: maxT,
      index: maxI,
      position: maxI / this.config.nSegments
    };
  }

  getTopOilTemp() {
    return this.topOilNode.temperature;
  }

  getAvgWindingTemp() {
    const temps = this.getWindingTemperatures();
    return temps.reduce((a, b) => a + b, 0) / temps.length;
  }

  getDiagnostics() {
    const hotSpot = this.getHotSpot();
    return {
      topOilTemp: this.getTopOilTemp(),
      avgWindingTemp: this.getAvgWindingTemp(),
      hotSpotTemp: hotSpot.temperature,
      hotSpotPosition: hotSpot.position,
      hotSpotIndex: hotSpot.index,
      windingTemps: this.getWindingTemperatures(),
      oilTemps: this.getOilTemperatures(),
      flowRates: this.getFlowRates(),
      blockages: Object.fromEntries(this.blockages),
      viscosityCorrection: this.flowEdges[0]?.viscosityCorrection || 1.0,
      baseFlow: this.config.modeParams[this.config.mode].baseFlow
    };
  }

  reset(ambientTemp = null) {
    const T = ambientTemp !== null ? ambientTemp : this.config.ambientTemp;
    for (const node of this.nodes) {
      if (node.type !== NODE_TYPES.AMBIENT) {
        node.temperature = T;
      }
    }
    this.setLoadFactor(this.loadFactor);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    ThermalHydraulicNetwork,
    ThermalNode,
    HydraulicNode,
    ConductionEdge,
    ConvectionEdge,
    FlowEdge,
    NODE_TYPES,
    EDGE_TYPES
  };
}
